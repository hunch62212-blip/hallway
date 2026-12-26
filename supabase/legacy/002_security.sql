-- Fresh Hallway installations only. Never replace an incompatible live signature in place.
create table if not exists public.rate_limits (
  key text not null, bucket bigint not null, count int not null,
  created_at timestamptz not null default now(), primary key (key, bucket)
);
create index if not exists hallway_rate_created on public.rate_limits (created_at);
alter table public.rate_limits enable row level security;
revoke all on public.rate_limits from anon, authenticated;
create or replace function public.rl_hit(p_key text, p_limit integer, p_window_s integer)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  b bigint := floor(extract(epoch from now()) / p_window_s);
  c int;
begin
  insert into public.rate_limits(key, bucket, count) values (p_key, b, 1)
  on conflict (key, bucket) do update set count = public.rate_limits.count + 1
  returning count into c;
  if random() < 0.01 then
    delete from public.rate_limits where created_at < now() - interval '2 days';
  end if;
  return c <= p_limit;
end $$;
revoke execute on function public.rl_hit(text, int, int) from public, anon, authenticated;
grant execute on function public.rl_hit(text, int, int) to service_role;

-- Only Hallway's tables. Other applications use this public schema too.
revoke insert, update, delete on public.profiles, public.servers, public.members, public.channels,
  public.invites, public.convos, public.convo_members, public.messages, public.reactions, public.poll_votes,
  public.friendships, public.blocks, public.reports, public.watch_rooms, public.read_marks, public.audit_log,
  public.ai_chats from anon, authenticated;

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
