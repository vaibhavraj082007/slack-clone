-- Run this in Supabase SQL Editor AFTER the main schema (adds direct messages + live channel/profile updates)

-- Lets the creator of a DM channel add the other person to it
create or replace function add_dm_member(cid uuid, uid uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from channels where id = cid and is_dm and created_by = auth.uid()) then
    raise exception 'not allowed';
  end if;
  insert into channel_members (channel_id, user_id) values (cid, uid) on conflict do nothing;
end $$;

grant execute on function add_dm_member(uuid, uuid) to authenticated;

-- Live updates for new people and channels
alter publication supabase_realtime add table profiles, channels;

-- Realtime DELETE events need the full old row
alter table messages replica identity full;
alter table reactions replica identity full;
