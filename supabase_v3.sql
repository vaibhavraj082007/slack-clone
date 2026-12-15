-- Slackly v3 migration
-- Run this in the Supabase SQL Editor AFTER setup.sql, supabase_extra.sql, and supabase_v2.sql.
-- Idempotent: safe to re-run at any time.

-- ---------------------------------------------------------------------------
-- 1. Allow ANY current member of a private (non-DM) channel to invite others
-- ---------------------------------------------------------------------------
-- Previously (v2), add_channel_member() restricted invites to c.created_by = auth.uid().
-- If the creator left the private channel, no remaining member could invite anyone else.
-- Checking membership in channel_members lets any current member invite new members,
-- while still blocking invites to public channels (self-joinable) and DMs (use add_dm_member).

create or replace function public.add_channel_member(cid uuid, uid uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;
  if uid is null then
    raise exception 'A user is required';
  end if;
  if not exists (
    select 1 from public.channels c
    where c.id = cid
      and c.is_private
      and not c.is_dm
  ) then
    raise exception 'Invites are only supported for private channels';
  end if;
  if not exists (
    select 1 from public.channel_members m
    where m.channel_id = cid
      and m.user_id = auth.uid()
  ) then
    raise exception 'Only members of this private channel can invite others';
  end if;

  insert into public.channel_members (channel_id, user_id)
  values (cid, uid)
  on conflict do nothing;
end $$;

revoke all on function public.add_channel_member(uuid, uuid) from public;
grant execute on function public.add_channel_member(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Clean up duplicate/overlapping RLS policies on messages, channel_members,
--    and profiles, leaving exactly one clear policy per action
-- ---------------------------------------------------------------------------
-- Permissive RLS policies in PostgreSQL are OR'd together. Keeping both the
-- original setup.sql policies and v2_ policies meant permissive old rules (such
-- as allowing self-insert on any channel_id) could override stricter v2 rules.
-- Dropping every policy on these three tables first ensures no legacy policy
-- remains to weaken access control.

alter table public.messages enable row level security;
alter table public.channel_members enable row level security;
alter table public.profiles enable row level security;

do $$
declare
  pol record;
begin
  for pol in
    select schemaname, tablename, policyname
    from pg_policies
    where schemaname = 'public'
      and tablename in ('messages', 'channel_members', 'profiles')
  loop
    execute format(
      'drop policy if exists %I on %I.%I',
      pol.policyname,
      pol.schemaname,
      pol.tablename
    );
  end loop;
end $$;

-- --- profiles (3 policies: SELECT, INSERT, UPDATE) ---

-- Any signed-in user can view member usernames and avatars for chat, DMs, and invites.
create policy v3_profiles_select
  on public.profiles for select to authenticated
  using (true);

-- A user can only create their own profile row.
create policy v3_profiles_insert
  on public.profiles for insert to authenticated
  with check (id = auth.uid());

-- A user can only update their own display name and avatar URL.
create policy v3_profiles_update
  on public.profiles for update to authenticated
  using (id = auth.uid())
  with check (id = auth.uid());

-- --- channel_members (4 policies: SELECT, INSERT, UPDATE, DELETE) ---

-- Members of a channel or DM can see who else belongs to it.
-- Relying strictly on is_channel_member() (rather than created_by) prevents
-- a creator who left a private channel from reading its current member list.
create policy v3_channel_members_select
  on public.channel_members for select to authenticated
  using (public.is_channel_member(channel_id));

-- Users can only self-join public non-DM channels.
-- Private channels require add_channel_member() (member invite) and DMs require
-- add_dm_member() (DM creator), so:
--   1. Non-participants cannot self-join DMs even if they know a DM channel UUID.
--   2. Users (including the creator) who leave a private channel cannot rejoin without an invite.
create policy v3_channel_members_insert
  on public.channel_members for insert to authenticated
  with check (
    user_id = auth.uid()
    and exists (
      select 1 from public.channels c
      where c.id = channel_id
        and not c.is_private
        and not c.is_dm
    )
  );

-- Members can update only their own row (used to mark last_read_at).
create policy v3_channel_members_update
  on public.channel_members for update to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid() and public.is_channel_member(channel_id));

-- Any member can leave a channel by deleting their own membership row.
create policy v3_channel_members_delete
  on public.channel_members for delete to authenticated
  using (user_id = auth.uid());

-- --- messages (4 policies: SELECT, INSERT, UPDATE, DELETE) ---

-- Only current members of the channel/DM can read its messages.
create policy v3_messages_select
  on public.messages for select to authenticated
  using (public.is_channel_member(channel_id));

-- Only current members can post messages, and only under their own user_id.
create policy v3_messages_insert
  on public.messages for insert to authenticated
  with check (
    user_id = auth.uid()
    and public.is_channel_member(channel_id)
  );

-- Only the author (who is still a member of the channel) can edit their message.
create policy v3_messages_update
  on public.messages for update to authenticated
  using (
    user_id = auth.uid()
    and public.is_channel_member(channel_id)
  )
  with check (
    user_id = auth.uid()
    and public.is_channel_member(channel_id)
  );

-- Only the author (who is still a member of the channel) can delete their message.
create policy v3_messages_delete
  on public.messages for delete to authenticated
  using (
    user_id = auth.uid()
    and public.is_channel_member(channel_id)
  );
