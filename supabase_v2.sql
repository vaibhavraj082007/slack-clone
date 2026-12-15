-- Slackly v2 migration
-- Run this in the Supabase SQL Editor AFTER the main schema and supabase_extra.sql.
-- It is safe to re-run: every object below is created with IF NOT EXISTS or
-- dropped/recreated before creation.

-- ---------------------------------------------------------------------------
-- 1. Message editing
-- ---------------------------------------------------------------------------

alter table public.messages add column if not exists edited_at timestamptz;

-- Keep full-text search in sync when a message is edited. If `fts` is a
-- generated column the trigger is not needed (and is deliberately skipped).
do $$
begin
  if exists (
    select 1
    from pg_attribute
    where attrelid = 'public.messages'::regclass
      and attname = 'fts'
      and attgenerated = ''
  ) then
    create or replace function public.v2_messages_fts_sync()
    returns trigger
    language plpgsql
    set search_path = public
    as $fn$
    begin
      new.fts := to_tsvector('english', coalesce(new.content, ''));
      return new;
    end
    $fn$;

    drop trigger if exists v2_messages_fts_sync on public.messages;
    create trigger v2_messages_fts_sync
      before insert or update of content on public.messages
      for each row execute function public.v2_messages_fts_sync();
  end if;
end $$;

-- Authors may edit only their own messages.
drop policy if exists v2_messages_author_update on public.messages;
create policy v2_messages_author_update
  on public.messages for update to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id and public.is_channel_member(channel_id));

-- ---------------------------------------------------------------------------
-- 2. Private channels, invites and leaving
-- ---------------------------------------------------------------------------

-- Members of a channel can see each other (needed for the member list).
-- The creator can also see their own channel's membership before joining.
drop policy if exists v2_members_read_channel on public.channel_members;
create policy v2_members_read_channel
  on public.channel_members for select to authenticated
  using (
    public.is_channel_member(channel_id)
    or exists (
      select 1 from public.channels c
      where c.id = channel_id and c.created_by = auth.uid()
    )
  );

-- Public channels stay open for self-join. Private channels and DMs can only
-- be joined by invitation: DMs via add_dm_member(), private channels via
-- add_channel_member() (or directly by their creator below).
drop policy if exists v2_members_insert_channel on public.channel_members;
create policy v2_members_insert_channel
  on public.channel_members for insert to authenticated
  with check (
    user_id = auth.uid()
    and (
      exists (
        select 1 from public.channels c
        where c.id = channel_id and not c.is_private
      )
      or exists (
        select 1 from public.channels c
        where c.id = channel_id
          and c.is_private and not c.is_dm
          and c.created_by = auth.uid()
      )
    )
  );

-- A user can leave any channel; the creator can remove members from a private
-- channel they created.
drop policy if exists v2_members_delete_channel on public.channel_members;
create policy v2_members_delete_channel
  on public.channel_members for delete to authenticated
  using (
    user_id = auth.uid()
    or exists (
      select 1 from public.channels c
      where c.id = channel_id
        and c.is_private and not c.is_dm
        and c.created_by = auth.uid()
    )
  );

-- Invite helper: only the creator of a private channel may add someone.
create or replace function public.add_channel_member(cid uuid, uid uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if uid is null then
    raise exception 'A user is required';
  end if;
  if not exists (
    select 1 from public.channels c
    where c.id = cid
      and c.is_private
      and not c.is_dm
      and c.created_by = auth.uid()
  ) then
    raise exception 'Not allowed to invite members to this channel';
  end if;
  insert into public.channel_members (channel_id, user_id)
  values (cid, uid)
  on conflict do nothing;
end $$;

revoke all on function public.add_channel_member(uuid, uuid) from public;
grant execute on function public.add_channel_member(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Profiles / settings and OAuth (Google) profile creation
-- ---------------------------------------------------------------------------

drop policy if exists v2_profiles_insert_self on public.profiles;
create policy v2_profiles_insert_self
  on public.profiles for insert to authenticated
  with check (id = auth.uid());

drop policy if exists v2_profiles_update_self on public.profiles;
create policy v2_profiles_update_self
  on public.profiles for update to authenticated
  using (id = auth.uid())
  with check (id = auth.uid());

-- Google OAuth does not send the "username" signup field. Before a new
-- auth.users row is inserted, fill raw_user_meta_data.username from the Google
-- name when it is missing, so the existing signup trigger creates the profile
-- with a sensible username instead of NULL.
create or replace function public.v2_fill_oauth_username()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  desired text;
begin
  if coalesce(new.raw_user_meta_data->>'username', '') = '' then
    desired := coalesce(
      nullif(new.raw_user_meta_data->>'full_name', ''),
      nullif(new.raw_user_meta_data->>'name', ''),
      nullif(new.raw_user_meta_data->>'user_name', ''),
      nullif(new.raw_user_meta_data->>'preferred_username', ''),
      split_part(coalesce(new.email, 'member'), '@', 1)
    );
    new.raw_user_meta_data := jsonb_set(
      coalesce(new.raw_user_meta_data, '{}'::jsonb),
      '{username}',
      to_jsonb(desired),
      true
    );
  end if;
  return new;
end $$;

drop trigger if exists v2_fill_oauth_username on auth.users;
create trigger v2_fill_oauth_username
  before insert on auth.users
  for each row execute function public.v2_fill_oauth_username();

-- Called once per browser after sign-in (and safe to call any time). It
-- creates or refreshes the profile from Auth metadata (Google gives
-- `full_name` / `name` / `avatar_url`), keeps the display name in sync with
-- `username` metadata (Profile settings writes it back there), and makes sure
-- public channels are joined.
create or replace function public.v2_sync_oauth_profile()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  u auth.users%rowtype;
  desired_name text;
  desired_avatar text;
begin
  select * into u from auth.users where id = auth.uid();
  if not found then return; end if;

  -- `username` metadata is set by email signup, filled from the Google name by
  -- v2_fill_oauth_username, and refreshed by Profile settings when the user
  -- changes their display name. So it is always the name to display.
  desired_name := coalesce(
    nullif(u.raw_user_meta_data->>'username', ''),
    nullif(u.raw_user_meta_data->>'full_name', ''),
    nullif(u.raw_user_meta_data->>'name', ''),
    nullif(u.raw_user_meta_data->>'user_name', ''),
    nullif(u.raw_user_meta_data->>'preferred_username', ''),
    split_part(coalesce(u.email, 'member'), '@', 1)
  );
  desired_avatar := coalesce(
    nullif(u.raw_user_meta_data->>'avatar_url', ''),
    nullif(u.raw_user_meta_data->>'picture', '')
  );

  insert into public.profiles (id, username, avatar_url, created_at)
  values (u.id, desired_name, desired_avatar, now())
  on conflict (id) do update set
    username = excluded.username,
    avatar_url = coalesce(profiles.avatar_url, excluded.avatar_url);

  insert into public.channel_members (channel_id, user_id)
  select c.id, u.id
  from public.channels c
  where not c.is_private and not c.is_dm
  on conflict do nothing;
end $$;

revoke all on function public.v2_sync_oauth_profile() from public;
grant execute on function public.v2_sync_oauth_profile() to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Realtime publication changes
-- ---------------------------------------------------------------------------

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'messages'
  ) then
    alter publication supabase_realtime add table public.messages;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'reactions'
  ) then
    alter publication supabase_realtime add table public.reactions;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'channel_members'
  ) then
    alter publication supabase_realtime add table public.channel_members;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'profiles'
  ) then
    alter publication supabase_realtime add table public.profiles;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'channels'
  ) then
    alter publication supabase_realtime add table public.channels;
  end if;
end $$;

-- DELETE events need the old row for these tables.
alter table public.messages replica identity full;
alter table public.reactions replica identity full;
alter table public.channel_members replica identity full;

-- ---------------------------------------------------------------------------
-- 5. Avatar storage bucket and policies
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'avatars', 'avatars', true, 5242880,
  array['image/png', 'image/jpeg', 'image/gif', 'image/webp']
)
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- Public read for avatars.
drop policy if exists v2_avatars_public_read on storage.objects;
create policy v2_avatars_public_read
  on storage.objects for select to public
  using (bucket_id = 'avatars');

-- Users may only write inside their own /<user id>/ folder.
drop policy if exists v2_avatars_insert_own on storage.objects;
create policy v2_avatars_insert_own
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = (auth.uid()::text)
  );

drop policy if exists v2_avatars_update_own on storage.objects;
create policy v2_avatars_update_own
  on storage.objects for update to authenticated
  using (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = (auth.uid()::text)
  )
  with check (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = (auth.uid()::text)
  );

drop policy if exists v2_avatars_delete_own on storage.objects;
create policy v2_avatars_delete_own
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = (auth.uid()::text)
  );
