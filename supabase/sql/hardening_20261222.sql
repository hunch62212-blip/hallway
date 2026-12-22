-- Security hardening, 2026-12-22. Safe to re-run. Apply AFTER realtime_private.sql.
-- Covers: suspended users and accounts without a Hallway profile (this project's logins are shared with TalkQuote)
-- could still read through Supabase directly, and private-server invite codes were readable by every member.
begin;

-- 1) One gate for every read: the caller needs a Hallway profile that isn't suspended.
create or replace function public.is_active() returns boolean language sql stable security definer set search_path = public as
  $$ select exists (select 1 from profiles where id = auth.uid() and not banned) $$;
create or replace function public.is_admin() returns boolean language sql stable security definer set search_path = public as
  $$ select exists (select 1 from profiles where id = auth.uid() and is_admin and not banned) $$;
create or replace function public.is_server_mod(s uuid) returns boolean language sql stable security definer set search_path = public as
  $$ select exists (select 1 from members where server_id = s and user_id = auth.uid() and role in ('mod', 'admin', 'owner')) $$;
revoke execute on function public.is_active(), public.is_admin(), public.is_server_mod(uuid), public.is_member(uuid), public.in_convo(uuid), public.can_see_message(uuid) from public, anon;
grant execute on function public.is_active(), public.is_admin(), public.is_server_mod(uuid), public.is_member(uuid), public.in_convo(uuid), public.can_see_message(uuid) to authenticated, service_role;

-- 2) Restrictive policies are ANDed with the existing ones. Browsers also lose write grants
--    (RLS already refused writes; this is a second lock). TalkQuote's tables are not touched.
do $$ declare t text; begin
  foreach t in array array['profiles','servers','members','channels','invites','convos','convo_members','messages','reactions',
    'poll_votes','friendships','blocks','reports','watch_rooms','read_marks','audit_log','ai_chats'] loop
    execute format('drop policy if exists active_only on public.%I', t);
    execute format('create policy active_only on public.%I as restrictive for select to authenticated using ((select public.is_active()))', t);
    execute format('revoke insert, update, delete, truncate, references, trigger on public.%I from anon, authenticated', t);
    execute format('revoke select on public.%I from anon', t);
  end loop;
end $$;
revoke all on public.app_settings from anon, authenticated;

-- 3) Private servers: only the people allowed to create invites can read the codes.
drop policy if exists r on public.invites;
create policy r on public.invites for select to authenticated using (
  public.is_server_mod(server_id)
  or (public.is_member(server_id) and exists (select 1 from public.servers s where s.id = server_id and s.visibility <> 'private')));

-- 4) Suspended users can't join private realtime rooms or presence either.
drop policy if exists "hallway: active only" on realtime.messages;
create policy "hallway: active only" on realtime.messages as restrictive for all to authenticated
  using ((select public.is_active())) with check ((select public.is_active()));

commit;
