-- Hallway schema. Run in the Supabase SQL editor.
-- Clients can only SELECT (row level security below). Every write goes through /api/action,
-- which runs the shared rules in src/lib/actions.ts with the service role key.

create extension if not exists pgcrypto;

create table profiles (
  id uuid primary key references auth.users on delete cascade,
  username text unique not null check (username ~ '^[a-z0-9_.]{3,20}$'),
  display_name text not null, bio text not null default '', pronouns text not null default '',
  avatar_color text not null default '#f5c542', banner_color text not null default '#2a2825',
  avatar_url text, avatar_status text,
  status text not null default 'online', custom_status text not null default '',
  dm_privacy text not null default 'friends' check (dm_privacy in ('everyone','friends','nobody')),
  is_admin boolean not null default false, strikes int not null default 0,
  muted_until timestamptz, banned boolean not null default false,
  birth_year int not null check (birth_year <= extract(year from now())::int - 13),
  playing text, created_at timestamptz not null default now()
);
create table servers (
  id uuid primary key default gen_random_uuid(), name text not null, description text not null default '',
  icon_color text not null, owner_id uuid not null references profiles on delete cascade,
  visibility text not null check (visibility in ('public','private','friends')),
  tags text[] not null default '{}', featured boolean not null default false, created_at timestamptz not null default now()
);
create table members (
  id uuid primary key default gen_random_uuid(), server_id uuid not null references servers on delete cascade,
  user_id uuid not null references profiles on delete cascade, role text not null default 'member',
  nickname text, joined_at timestamptz not null default now(), unique (server_id, user_id)
);
create table channels (
  id uuid primary key default gen_random_uuid(), server_id uuid not null references servers on delete cascade,
  name text not null, kind text not null default 'text', category text not null default 'Hangout',
  position int not null default 0, topic text not null default '', slowmode_seconds int not null default 0,
  mod_only boolean not null default false
);
create table invites (
  id uuid primary key default gen_random_uuid(), code text unique not null, server_id uuid not null references servers on delete cascade,
  created_by uuid not null references profiles on delete cascade, expires_at timestamptz, max_uses int, uses int not null default 0
);
create table convos (
  id uuid primary key default gen_random_uuid(), is_group boolean not null default false, name text,
  created_by uuid not null references profiles on delete cascade, created_at timestamptz not null default now()
);
create table convo_members (
  id uuid primary key default gen_random_uuid(), convo_id uuid not null references convos on delete cascade,
  user_id uuid not null references profiles on delete cascade, unique (convo_id, user_id)
);
create table messages (
  id uuid primary key default gen_random_uuid(),
  channel_id uuid references channels on delete cascade, convo_id uuid references convos on delete cascade,
  author_id uuid not null references profiles on delete cascade, content text not null default '' check (length(content) <= 2000),
  reply_to uuid, thread_root uuid, created_at timestamptz not null default now(), edited_at timestamptz,
  deleted boolean not null default false, pinned boolean not null default false,
  image_url text, image_status text, image_note text, poll jsonb, system boolean not null default false,
  check ((channel_id is null) <> (convo_id is null))
);
create index on messages (channel_id, created_at desc);
create index on messages (convo_id, created_at desc);
create index on messages (author_id, created_at desc);
create table reactions (id uuid primary key default gen_random_uuid(), message_id uuid not null references messages on delete cascade, user_id uuid not null references profiles on delete cascade, emoji text not null, unique (message_id, user_id, emoji));
create table poll_votes (id uuid primary key default gen_random_uuid(), message_id uuid not null references messages on delete cascade, user_id uuid not null references profiles on delete cascade, option int not null, unique (message_id, user_id));
create table friendships (id uuid primary key default gen_random_uuid(), requester_id uuid not null references profiles on delete cascade, addressee_id uuid not null references profiles on delete cascade, status text not null default 'pending', created_at timestamptz not null default now(), unique (requester_id, addressee_id));
create table blocks (id uuid primary key default gen_random_uuid(), blocker_id uuid not null references profiles on delete cascade, blocked_id uuid not null references profiles on delete cascade, unique (blocker_id, blocked_id));
create table reports (
  id uuid primary key default gen_random_uuid(), reporter_id text not null, target_type text not null, target_id uuid not null,
  reason text not null, details text not null default '', severity text not null default 'normal', status text not null default 'open',
  auto boolean not null default false, created_at timestamptz not null default now(), resolved_by uuid
);
create table watch_rooms (
  id text primary key, video_id text, title text not null default '', playing boolean not null default false,
  position double precision not null default 0, updated_at timestamptz not null default now(),
  queue jsonb not null default '[]', skip_votes jsonb not null default '[]', updated_by uuid
);
create table read_marks (id uuid primary key default gen_random_uuid(), user_id uuid not null references profiles on delete cascade, target_id text not null, last_read_at timestamptz not null default now(), unique (user_id, target_id));
create table audit_log (id uuid primary key default gen_random_uuid(), actor_id uuid not null, action text not null, target text not null, note text not null default '', created_at timestamptz not null default now());

-- Helpers (security definer so policies don't recurse)
create or replace function is_admin() returns boolean language sql stable security definer set search_path = public as
  $$ select coalesce((select is_admin from profiles where id = auth.uid()), false) $$;
create or replace function is_member(s uuid) returns boolean language sql stable security definer set search_path = public as
  $$ select exists (select 1 from members where server_id = s and user_id = auth.uid()) $$;
create or replace function in_convo(c uuid) returns boolean language sql stable security definer set search_path = public as
  $$ select exists (select 1 from convo_members where convo_id = c and user_id = auth.uid()) $$;
create or replace function can_see_message(m uuid) returns boolean language sql stable security definer set search_path = public as
  $$ select exists (select 1 from messages x left join channels c on c.id = x.channel_id
       where x.id = m and ((c.id is not null and is_member(c.server_id)) or (x.convo_id is not null and in_convo(x.convo_id)))) $$;

alter table profiles enable row level security;      create policy r on profiles for select to authenticated using (true);
alter table servers enable row level security;       create policy r on servers for select to authenticated using (visibility <> 'private' or is_member(id) or is_admin());
alter table members enable row level security;       create policy r on members for select to authenticated using (is_member(server_id) or exists (select 1 from servers s where s.id = server_id and s.visibility <> 'private') or is_admin());
alter table channels enable row level security;      create policy r on channels for select to authenticated using (is_member(server_id) or is_admin());
alter table invites enable row level security;       create policy r on invites for select to authenticated using (is_member(server_id));
alter table convos enable row level security;        create policy r on convos for select to authenticated using (in_convo(id));
alter table convo_members enable row level security; create policy r on convo_members for select to authenticated using (in_convo(convo_id));
alter table messages enable row level security;      create policy r on messages for select to authenticated using (can_see_message(id) or is_admin());
alter table reactions enable row level security;     create policy r on reactions for select to authenticated using (can_see_message(message_id));
alter table poll_votes enable row level security;    create policy r on poll_votes for select to authenticated using (can_see_message(message_id));
alter table friendships enable row level security;   create policy r on friendships for select to authenticated using (auth.uid() in (requester_id, addressee_id));
alter table blocks enable row level security;        create policy r on blocks for select to authenticated using (blocker_id = auth.uid());
alter table reports enable row level security;       create policy r on reports for select to authenticated using (is_admin() or reporter_id = auth.uid()::text);
alter table watch_rooms enable row level security;   create policy r on watch_rooms for select to authenticated using (
  id = 'solo:' || auth.uid()::text
  or exists (select 1 from channels c where c.id::text = watch_rooms.id and is_member(c.server_id))
  or exists (select 1 from convo_members m where m.convo_id::text = watch_rooms.id and m.user_id = auth.uid()));
alter table read_marks enable row level security;    create policy r on read_marks for select to authenticated using (user_id = auth.uid());
alter table audit_log enable row level security;     create policy r on audit_log for select to authenticated using (is_admin());

-- Sensitive profile columns stay server-side (the app reads "me" through /api/action).
revoke select on profiles from authenticated, anon;
grant select (id, username, display_name, bio, pronouns, avatar_color, banner_color, avatar_url, avatar_status,
  status, custom_status, dm_privacy, playing, created_at) on profiles to authenticated;

-- Realtime: full rows on update/delete so clients can patch their cache.
do $$ declare t text; begin
  foreach t in array array['servers','members','channels','convos','convo_members','messages','reactions','poll_votes','friendships','blocks','reports','watch_rooms','read_marks'] loop
    execute format('alter table %I replica identity full', t);
    execute format('alter publication supabase_realtime add table %I', t);
  end loop;
end $$;

-- Private bucket for chat images. Nothing is ever public: approved images are served through /api/image.
insert into storage.buckets (id, name, public) values ('chat-images', 'chat-images', false) on conflict do nothing;

-- Make yourself admin after signing up:
-- update profiles set is_admin = true where username = 'your_username';

-- AI study-help chats. Kept 14 days, capped per user; old rows are purged on every write (no cron needed).
create table ai_chats (
  id uuid primary key, user_id uuid not null references profiles on delete cascade,
  title text not null default 'New chat', messages jsonb not null default '[]', updated_at timestamptz not null default now()
);
create index on ai_chats (user_id, updated_at desc);
alter table ai_chats enable row level security;
create policy r on ai_chats for select to authenticated using (user_id = auth.uid());
