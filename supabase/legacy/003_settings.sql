-- Site-wide settings the admin dashboard can change (AI order, models, moderation). Service-role only.
create table if not exists app_settings (key text primary key, value jsonb not null, updated_at timestamptz not null default now());
alter table app_settings enable row level security;
