-- Security hardening. Run once in the Supabase SQL editor (staging first, then production).
-- Safe to re-run: everything is "if not exists" / "or replace".

-- 1) Shared rate-limit store used by src/lib/server/ratelimit.ts (works across all Vercel instances).
create table if not exists rate_limits (
  key text primary key,
  window_start timestamptz not null,
  count int not null
);
alter table rate_limits enable row level security;           -- no policies: browsers can never read or write it
revoke all on rate_limits from anon, authenticated;

create or replace function rl_hit(p_key text, p_limit int, p_window_seconds int)
returns table (allowed boolean, retry_after int)
language plpgsql security definer set search_path = public as $$
declare
  w timestamptz := to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds);
  c int;
begin
  insert into rate_limits as r (key, window_start, count) values (p_key, w, 1)
  on conflict (key) do update
    set count = case when r.window_start = excluded.window_start then r.count + 1 else 1 end,
        window_start = excluded.window_start
  returning r.count into c;
  return query select c <= p_limit,
    case when c <= p_limit then 0
         else greatest(1, ceil(extract(epoch from (w + make_interval(secs => p_window_seconds) - now()))))::int end;
end $$;
revoke execute on function rl_hit(text, int, int) from public, anon, authenticated;
grant execute on function rl_hit(text, int, int) to service_role;

-- 2) Defence in depth: browsers may never change privileged profile columns, even if a write path appears later.
--    (All writes already go through the service role; this blocks the anon/authenticated roles outright.)
revoke insert, update, delete on all tables in schema public from anon, authenticated;

-- 3) The security-definer helpers should not be callable with arbitrary ids by anon.
revoke execute on function is_admin(), is_member(uuid), in_convo(uuid), can_see_message(uuid) from anon;

-- 4) ai_chats: stop anyone (even via the service role code path) from re-owning a chat by id.
create or replace function ai_chats_keep_owner() returns trigger language plpgsql as $$
begin
  if new.user_id <> old.user_id then raise exception 'ai_chats.user_id is immutable'; end if;
  return new;
end $$;
drop trigger if exists ai_chats_keep_owner on ai_chats;
create trigger ai_chats_keep_owner before update on ai_chats for each row execute function ai_chats_keep_owner();
