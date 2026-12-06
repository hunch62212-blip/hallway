-- Every message (or bio/status/edit) the word filter stopped, so admins can review them. Server-only: no client access.
create table if not exists public.blocked_messages (
  id bigint generated always as identity primary key,
  user_id uuid references public.profiles(id) on delete cascade,
  kind text not null,               -- message.send | message.edit | profile.update | ...
  content text not null,
  category text,                    -- slur | sexual | minors | profanity | contact
  term text,
  channel_id text,
  convo_id text,
  created_at timestamptz not null default now()
);
create index if not exists blocked_messages_created_idx on public.blocked_messages (created_at desc);
create index if not exists blocked_messages_user_idx on public.blocked_messages (user_id, created_at desc);
alter table public.blocked_messages enable row level security;
revoke all on public.blocked_messages from anon, authenticated;
