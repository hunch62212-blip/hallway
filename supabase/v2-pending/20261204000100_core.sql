-- Hallway v2: core tables, helpers and read policies.
-- All writes go through security-definer RPCs (later migrations). Clients only SELECT, filtered by RLS.

-- ───────────────────────── people ─────────────────────────
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text not null unique check (username ~ '^[a-z0-9_]{3,20}$'),
  display_name text not null check (char_length(display_name) between 1 and 32),
  bio text not null default '' check (char_length(bio) <= 300),
  pronouns text not null default '' check (char_length(pronouns) <= 24),
  avatar_url text check (avatar_url is null or char_length(avatar_url) <= 300),
  accent text not null default '#f2c14e' check (accent ~ '^#[0-9a-f]{6}$'),
  banner text not null default '#2b2d36' check (banner ~ '^#[0-9a-f]{6}$'),
  status text not null default 'online' check (status in ('online','idle','dnd','invisible')),
  custom_status text not null default '' check (char_length(custom_status) <= 80),
  dm_policy text not null default 'friends' check (dm_policy in ('everyone','friends','nobody')),
  is_admin boolean not null default false,
  created_at timestamptz not null default now()
);

-- Moderation state. Only the user (own row) and admins (via RPC) can read it.
create table public.profile_private (
  id uuid primary key references public.profiles(id) on delete cascade,
  age_ok boolean not null default false,
  strikes int not null default 0,
  strike_at timestamptz,
  timeout_until timestamptz,
  banned_at timestamptz,
  ban_reason text,
  username_changed_at timestamptz
);

create table public.friendships (
  user_a uuid not null references public.profiles(id) on delete cascade,
  user_b uuid not null references public.profiles(id) on delete cascade,
  state text not null check (state in ('pending','accepted')),
  requested_by uuid not null,
  created_at timestamptz not null default now(),
  primary key (user_a, user_b),
  check (user_a < user_b)
);
create index friendships_b on public.friendships(user_b);

create table public.blocks (
  blocker_id uuid not null references public.profiles(id) on delete cascade,
  blocked_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id)
);
create index blocks_blocked on public.blocks(blocked_id);

-- ───────────────────────── servers & rooms ─────────────────────────
create table public.servers (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 2 and 40),
  description text not null default '' check (char_length(description) <= 200),
  icon_url text,
  color text not null default '#f2c14e' check (color ~ '^#[0-9a-f]{6}$'),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  visibility text not null default 'private' check (visibility in ('public','private','friends')),
  tags text[] not null default '{}' check (cardinality(tags) <= 5),
  member_count int not null default 0,
  featured boolean not null default false,
  last_active_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index servers_public on public.servers(visibility, last_active_at desc);

create table public.server_members (
  server_id uuid not null references public.servers(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  role text not null default 'member' check (role in ('owner','mod','member')),
  joined_at timestamptz not null default now(),
  primary key (server_id, user_id)
);
create index server_members_user on public.server_members(user_id);

create table public.server_bans (
  server_id uuid not null references public.servers(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  banned_by uuid,
  created_at timestamptz not null default now(),
  primary key (server_id, user_id)
);

create table public.rooms (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('text','watch','dm','group')),
  server_id uuid references public.servers(id) on delete cascade,
  name text not null default '' check (char_length(name) <= 32),
  topic text not null default '' check (char_length(topic) <= 200),
  position int not null default 0,
  slowmode_s int not null default 0 check (slowmode_s between 0 and 3600),
  dm_key text unique,
  created_by uuid references public.profiles(id) on delete set null,
  last_msg_id bigint not null default 0,
  last_msg_at timestamptz,
  created_at timestamptz not null default now(),
  check ((kind in ('text','watch')) = (server_id is not null))
);
create index rooms_server on public.rooms(server_id, position);

-- Members of DMs and group DMs (server rooms use server_members).
create table public.room_members (
  room_id uuid not null references public.rooms(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  hidden boolean not null default false,
  joined_at timestamptz not null default now(),
  primary key (room_id, user_id)
);
create index room_members_user on public.room_members(user_id);

create table public.invites (
  code text primary key check (code ~ '^[a-z0-9]{8}$'),
  server_id uuid not null references public.servers(id) on delete cascade,
  created_by uuid references public.profiles(id) on delete set null,
  max_uses int not null default 0 check (max_uses between 0 and 1000),
  uses int not null default 0,
  expires_at timestamptz,
  created_at timestamptz not null default now()
);
create index invites_server on public.invites(server_id);

-- ───────────────────────── messages ─────────────────────────
create table public.messages (
  id bigint generated always as identity primary key,
  room_id uuid not null references public.rooms(id) on delete cascade,
  author_id uuid references public.profiles(id) on delete set null,
  body text not null default '' check (char_length(body) <= 2000),
  reply_to bigint references public.messages(id) on delete set null,
  thread_root bigint references public.messages(id) on delete cascade,
  attachments jsonb not null default '[]'::jsonb,
  poll jsonb,
  embed jsonb,
  kind text not null default 'text' check (kind in ('text','system')),
  mod_state text not null default 'ok' check (mod_state in ('ok','held','removed')),
  mod_note text,
  nonce text check (nonce is null or char_length(nonce) <= 40),
  edited_at timestamptz,
  deleted_at timestamptz,
  pinned_at timestamptz,
  pinned_by uuid,
  reply_count int not null default 0,
  last_reply_at timestamptz,
  created_at timestamptz not null default now(),
  fts tsvector generated always as (to_tsvector('simple', body)) stored
);
create index messages_room_main on public.messages(room_id, id desc) where thread_root is null;
create index messages_thread on public.messages(thread_root, id) where thread_root is not null;
create index messages_fts on public.messages using gin(fts);
create index messages_pins on public.messages(room_id) where pinned_at is not null;
create index messages_author on public.messages(author_id, created_at desc);
create index messages_held on public.messages(created_at) where mod_state = 'held';

create table public.reactions (
  message_id bigint not null references public.messages(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  emoji text not null check (char_length(emoji) between 1 and 16),
  room_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (message_id, user_id, emoji)
);

create table public.poll_votes (
  message_id bigint not null references public.messages(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  option int not null check (option between 0 and 5),
  room_id uuid not null,
  primary key (message_id, user_id)
);

create table public.read_states (
  user_id uuid not null references public.profiles(id) on delete cascade,
  room_id uuid not null references public.rooms(id) on delete cascade,
  last_read_id bigint not null default 0,
  updated_at timestamptz not null default now(),
  primary key (user_id, room_id)
);

create table public.mentions (
  user_id uuid not null references public.profiles(id) on delete cascade,
  message_id bigint not null references public.messages(id) on delete cascade,
  room_id uuid not null references public.rooms(id) on delete cascade,
  primary key (user_id, message_id)
);
create index mentions_room on public.mentions(user_id, room_id);

-- ───────────────────────── safety ─────────────────────────
create table public.reports (
  id bigint generated always as identity primary key,
  reporter_id uuid references public.profiles(id) on delete set null,
  target_kind text not null check (target_kind in ('message','user','server','image','ai','system')),
  target_id text not null,
  message_id bigint references public.messages(id) on delete set null,
  subject_id uuid references public.profiles(id) on delete set null,
  reason text not null check (char_length(reason) <= 60),
  details text not null default '' check (char_length(details) <= 1000),
  severity text not null default 'normal' check (severity in ('low','normal','critical')),
  status text not null default 'open' check (status in ('open','resolved','dismissed')),
  handled_by uuid,
  handled_at timestamptz,
  created_at timestamptz not null default now()
);
create index reports_open on public.reports(status, severity, created_at desc);

create table public.audit_log (
  id bigint generated always as identity primary key,
  actor_id uuid,
  action text not null,
  target text,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table public.app_settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);

create table public.rate_limits (
  key text not null,
  bucket bigint not null,
  count int not null default 0,
  created_at timestamptz not null default now(),
  primary key (key, bucket)
);

-- ───────────────────────── media, games, AI ─────────────────────────
create table public.watch_state (
  room_id uuid primary key references public.rooms(id) on delete cascade,
  video_id text check (video_id is null or video_id ~ '^[A-Za-z0-9_-]{11}$'),
  title text not null default '',
  playing boolean not null default false,
  position_s double precision not null default 0,
  queue jsonb not null default '[]'::jsonb,
  skip_votes uuid[] not null default '{}',
  started_by uuid,
  version int not null default 0,
  updated_at timestamptz not null default now()
);

create table public.watch_listeners (
  room_id uuid not null references public.rooms(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  seen_at timestamptz not null default now(),
  primary key (room_id, user_id)
);

create table public.game_favorites (
  user_id uuid not null references public.profiles(id) on delete cascade,
  game_id text not null check (char_length(game_id) <= 64),
  created_at timestamptz not null default now(),
  primary key (user_id, game_id)
);

create table public.game_recents (
  user_id uuid not null references public.profiles(id) on delete cascade,
  game_id text not null check (char_length(game_id) <= 64),
  played_at timestamptz not null default now(),
  plays int not null default 1,
  primary key (user_id, game_id)
);

create table public.ai_chats (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  title text not null default 'New chat' check (char_length(title) <= 80),
  pin text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index ai_chats_user on public.ai_chats(user_id, updated_at desc);

create table public.ai_messages (
  id bigint generated always as identity primary key,
  chat_id uuid not null references public.ai_chats(id) on delete cascade,
  role text not null check (role in ('user','assistant')),
  content text not null default '' check (char_length(content) <= 40000),
  provider text,
  model text,
  finish text check (finish is null or finish in ('stop','length','stopped','error','blocked')),
  created_at timestamptz not null default now()
);
create index ai_messages_chat on public.ai_messages(chat_id, id);

create table public.ai_health (
  provider text primary key,
  fails int not null default 0,
  benched_until timestamptz,
  last_ok_at timestamptz,
  last_fail_at timestamptz,
  last_error text,
  latency_ms int,
  updated_at timestamptz not null default now()
);

-- ───────────────────────── helpers ─────────────────────────
create or replace function public.try_uuid(p text) returns uuid
language plpgsql immutable as $$
begin
  return p::uuid;
exception when others then
  return null;
end $$;

create or replace function public.is_admin(uid uuid default auth.uid()) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select p.is_admin from public.profiles p where p.id = uid), false)
$$;

create or replace function public.is_banned(uid uuid default auth.uid()) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select pp.banned_at is not null from public.profile_private pp where pp.id = uid), false)
$$;

create or replace function public.server_role(sid uuid, uid uuid default auth.uid()) returns text
language sql stable security definer set search_path = '' as $$
  select m.role from public.server_members m where m.server_id = sid and m.user_id = uid
$$;

create or replace function public.are_friends(a uuid, b uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.friendships f
    where f.user_a = least(a, b) and f.user_b = greatest(a, b) and f.state = 'accepted'
  )
$$;

create or replace function public.is_blocked_between(a uuid, b uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.blocks k
    where (k.blocker_id = a and k.blocked_id = b) or (k.blocker_id = b and k.blocked_id = a)
  )
$$;

create or replace function public.can_read_room(rid uuid, uid uuid default auth.uid()) returns boolean
language sql stable security definer set search_path = '' as $$
  select uid is not null
    and not public.is_banned(uid)
    and exists (
      select 1 from public.rooms r
      where r.id = rid and (
        (r.server_id is not null and exists (
          select 1 from public.server_members m where m.server_id = r.server_id and m.user_id = uid))
        or (r.server_id is null and exists (
          select 1 from public.room_members rm where rm.room_id = r.id and rm.user_id = uid))
      )
    )
$$;

create or replace function public.can_see_server(sid uuid, uid uuid default auth.uid()) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.servers s
    where s.id = sid and (
      s.visibility = 'public'
      or exists (select 1 from public.server_members m where m.server_id = s.id and m.user_id = uid)
      or (s.visibility = 'friends' and public.are_friends(s.owner_id, uid))
    )
  )
$$;

create or replace function public._audit(p_actor uuid, p_action text, p_target text, p_details jsonb default '{}')
returns void language sql security definer set search_path = '' as $$
  insert into public.audit_log(actor_id, action, target, details) values (p_actor, p_action, p_target, coalesce(p_details, '{}'))
$$;

-- Fixed-window rate limiter for API routes (service role only).
create or replace function public.rl_hit(p_key text, p_limit int, p_window_s int) returns boolean
language plpgsql security definer set search_path = '' as $$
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

-- ───────────────────────── new user → profile ─────────────────────────
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  base text := lower(regexp_replace(coalesce(new.raw_user_meta_data->>'username', ''), '[^a-zA-Z0-9_]', '', 'g'));
  uname text;
  dname text := left(btrim(coalesce(new.raw_user_meta_data->>'display_name', '')), 32);
  i int := 0;
begin
  if char_length(base) < 3 then base := 'user' || substr(replace(new.id::text, '-', ''), 1, 6); end if;
  base := left(base, 20);
  uname := base;
  while exists (select 1 from public.profiles where username = uname) loop
    i := i + 1;
    uname := left(base, 20 - char_length(i::text) - 1) || '_' || i;
  end loop;
  if dname = '' then dname := uname; end if;
  insert into public.profiles(id, username, display_name) values (new.id, uname, dname);
  insert into public.profile_private(id, age_ok) values (new.id, coalesce((new.raw_user_meta_data->>'age_ok')::boolean, false));
  return new;
end $$;

drop trigger if exists hallway_on_auth_user on auth.users;
create trigger hallway_on_auth_user after insert on auth.users
  for each row execute function public.handle_new_user();

-- ───────────────────────── RLS ─────────────────────────
alter table public.profiles enable row level security;
alter table public.profile_private enable row level security;
alter table public.friendships enable row level security;
alter table public.blocks enable row level security;
alter table public.servers enable row level security;
alter table public.server_members enable row level security;
alter table public.server_bans enable row level security;
alter table public.rooms enable row level security;
alter table public.room_members enable row level security;
alter table public.invites enable row level security;
alter table public.messages enable row level security;
alter table public.reactions enable row level security;
alter table public.poll_votes enable row level security;
alter table public.read_states enable row level security;
alter table public.mentions enable row level security;
alter table public.reports enable row level security;
alter table public.audit_log enable row level security;
alter table public.app_settings enable row level security;
alter table public.rate_limits enable row level security;
alter table public.watch_state enable row level security;
alter table public.watch_listeners enable row level security;
alter table public.game_favorites enable row level security;
alter table public.game_recents enable row level security;
alter table public.ai_chats enable row level security;
alter table public.ai_messages enable row level security;
alter table public.ai_health enable row level security;

create policy profiles_read on public.profiles for select to authenticated using (true);
create policy profile_private_own on public.profile_private for select to authenticated using (id = auth.uid());
create policy friendships_own on public.friendships for select to authenticated using (auth.uid() in (user_a, user_b));
create policy blocks_own on public.blocks for select to authenticated using (blocker_id = auth.uid());
create policy servers_read on public.servers for select to authenticated using (public.can_see_server(id));
create policy server_members_read on public.server_members for select to authenticated using (public.can_see_server(server_id));
create policy rooms_read on public.rooms for select to authenticated using (public.can_read_room(id));
create policy room_members_read on public.room_members for select to authenticated using (public.can_read_room(room_id));
create policy invites_read on public.invites for select to authenticated using (public.server_role(server_id) is not null);
create policy messages_read on public.messages for select to authenticated
  using (public.can_read_room(room_id) and (mod_state = 'ok' or author_id = auth.uid()));
create policy reactions_read on public.reactions for select to authenticated using (public.can_read_room(room_id));
create policy poll_votes_read on public.poll_votes for select to authenticated using (public.can_read_room(room_id));
create policy read_states_own on public.read_states for select to authenticated using (user_id = auth.uid());
create policy mentions_own on public.mentions for select to authenticated using (user_id = auth.uid());
create policy reports_own on public.reports for select to authenticated using (reporter_id = auth.uid());
create policy watch_state_read on public.watch_state for select to authenticated using (public.can_read_room(room_id));
create policy game_favorites_own on public.game_favorites for select to authenticated using (user_id = auth.uid());
create policy game_recents_own on public.game_recents for select to authenticated using (user_id = auth.uid());
create policy ai_chats_own on public.ai_chats for select to authenticated using (user_id = auth.uid());
create policy ai_messages_own on public.ai_messages for select to authenticated
  using (exists (select 1 from public.ai_chats c where c.id = chat_id and c.user_id = auth.uid()));
-- server_bans, audit_log, app_settings, rate_limits, watch_listeners, ai_health: no client access.

-- Clients never write tables directly.
do $$
declare t text;
begin
  foreach t in array array['profiles','profile_private','friendships','blocks','servers','server_members','server_bans',
    'rooms','room_members','invites','messages','reactions','poll_votes','read_states','mentions','reports','audit_log',
    'app_settings','rate_limits','watch_state','watch_listeners','game_favorites','game_recents','ai_chats','ai_messages','ai_health']
  loop
    execute format('revoke all on table public.%I from anon, authenticated', t);
    execute format('grant all on table public.%I to service_role', t);
  end loop;
  foreach t in array array['profiles','profile_private','friendships','blocks','servers','server_members','rooms','room_members',
    'invites','messages','reactions','poll_votes','read_states','mentions','reports','watch_state','game_favorites','game_recents',
    'ai_chats','ai_messages']
  loop
    execute format('grant select on table public.%I to authenticated', t);
  end loop;
end $$;

-- Don't expose the search vector column through the API.
revoke select on table public.messages from authenticated;
grant select (id, room_id, author_id, body, reply_to, thread_root, attachments, poll, embed, kind, mod_state, nonce,
  edited_at, deleted_at, pinned_at, pinned_by, reply_count, last_reply_at, created_at) on public.messages to authenticated;
