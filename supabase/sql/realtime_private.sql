-- Private realtime channels for Hallway (typing + presence).
--
-- NOT a migration: apply this by hand (Supabase SQL editor or psql) on each project, then:
--   1. In the dashboard: Realtime -> Settings -> turn OFF "Allow public access" (so only private channels are allowed).
--   2. Set NEXT_PUBLIC_REALTIME_PRIVATE=1 in the app's environment and redeploy. The client then opens every
--      channel with `private: true`, and these policies decide who may join.
-- Until both are done the app keeps using public channels (the flag defaults off), so nothing breaks.
--
-- Topics used by the client (src/lib/store.tsx):
--   presence        - who is online. Any signed-in user may join and track.
--   room:<uuid>     - typing in one text channel or DM/group convo. Members of that room only.
-- Postgres-change subscriptions ("db" channel) are already filtered by table RLS and are not affected.

create or replace function public.realtime_room_member(room text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from channels c join members m on m.server_id = c.server_id
    where c.id::text = room and m.user_id = auth.uid()
  ) or exists (
    select 1 from convo_members cm where cm.convo_id::text = room and cm.user_id = auth.uid()
  );
$$;
revoke all on function public.realtime_room_member(text) from public;
grant execute on function public.realtime_room_member(text) to authenticated;

alter table realtime.messages enable row level security;

drop policy if exists "hallway: receive on allowed topics" on realtime.messages;
create policy "hallway: receive on allowed topics" on realtime.messages
  for select to authenticated
  using (
    realtime.messages.extension in ('broadcast', 'presence')
    and (
      (select realtime.topic()) = 'presence'
      or ((select realtime.topic()) like 'room:%' and public.realtime_room_member(substr((select realtime.topic()), 6)))
    )
  );

drop policy if exists "hallway: send on allowed topics" on realtime.messages;
create policy "hallway: send on allowed topics" on realtime.messages
  for insert to authenticated
  with check (
    (
      realtime.messages.extension = 'presence' and (select realtime.topic()) = 'presence'
    ) or (
      realtime.messages.extension = 'broadcast'
      and (select realtime.topic()) like 'room:%'
      and public.realtime_room_member(substr((select realtime.topic()), 6))
    )
  );
