-- Slackly database verification queries (read-only)
-- Paste into the Supabase SQL Editor after running setup.sql, supabase_extra.sql,
-- supabase_v2.sql, and supabase_v3.sql.

-- 1. Confirm expected tables and messages.edited_at column exist
select table_name, column_name, data_type
from information_schema.columns
where table_schema = 'public'
  and (
    (table_name = 'profiles' and column_name in ('id', 'username', 'avatar_url', 'created_at'))
    or (table_name = 'channels' and column_name in ('id', 'name', 'is_private', 'is_dm', 'created_by', 'created_at'))
    or (table_name = 'channel_members' and column_name in ('channel_id', 'user_id', 'last_read_at'))
    or (table_name = 'messages' and column_name in ('id', 'channel_id', 'user_id', 'content', 'parent_id', 'file_url', 'created_at', 'edited_at', 'fts'))
    or (table_name = 'reactions' and column_name in ('message_id', 'user_id', 'channel_id', 'emoji'))
  )
order by table_name, ordinal_position;

-- 2. Confirm RLS is enabled on all 5 core tables (expect relrowsecurity = true for all)
select c.relname as table_name, c.relrowsecurity as rls_enabled
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and c.relname in ('profiles', 'channels', 'channel_members', 'messages', 'reactions')
order by c.relname;

-- 3. Inspect RLS policies on public tables
--    Expect exactly: profiles=3 (select/insert/update), channel_members=4 (select/insert/update/delete), messages=4 (select/insert/update/delete)
select tablename, policyname, cmd, permissive, roles, qual, with_check
from pg_policies
where schemaname = 'public'
  and tablename in ('profiles', 'channels', 'channel_members', 'messages', 'reactions')
order by tablename, cmd, policyname;

-- 4. Inspect storage policies for avatars and attachments
select policyname, cmd, roles, qual, with_check
from pg_policies
where schemaname = 'storage'
  and tablename = 'objects'
order by policyname;

-- 5. Confirm helper and RPC functions exist (and check security definer)
select p.proname as function_name,
       pg_get_function_identity_arguments(p.oid) as args,
       p.prosecdef as security_definer
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in (
    'is_channel_member',
    'add_dm_member',
    'add_channel_member',
    'v2_fill_oauth_username',
    'v2_sync_oauth_profile',
    'v2_messages_fts_sync'
  )
order by p.proname;

-- 6. Confirm triggers exist on auth.users, public.channels, and public.messages
select event_object_schema, event_object_table, trigger_name, action_timing, event_manipulation
from information_schema.triggers
where (event_object_schema = 'auth' and event_object_table = 'users')
   or (event_object_schema = 'public' and event_object_table in ('channels', 'messages'))
order by event_object_schema, event_object_table, trigger_name;

-- 7. Confirm storage buckets exist (attachments, avatars)
select id, name, public, file_size_limit, allowed_mime_types
from storage.buckets
where id in ('attachments', 'avatars')
order by id;

-- 8. Confirm realtime publication tables and replica identity ('f' = full)
select p.pubname, p.schemaname, p.tablename, c.relreplident
from pg_publication_tables p
join pg_namespace n on n.nspname = p.schemaname
join pg_class c on c.relnamespace = n.oid and c.relname = p.tablename
where p.pubname = 'supabase_realtime'
  and p.schemaname = 'public'
order by p.tablename;
