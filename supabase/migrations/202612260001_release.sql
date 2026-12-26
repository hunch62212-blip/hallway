-- Hallway release 1. Additive upgrade of the deployed legacy schema. No v2 or Auth changes.
-- Fail as a unit if the live limiter, a grant or an existing unique key is incompatible.
begin;
set local lock_timeout = '4s';
set local statement_timeout = '30s';
set local search_path = public, pg_catalog;

create table if not exists public.hallway_release (
  version integer primary key, installed_at timestamptz not null default now(),
  previous_grants jsonb not null, previous_policies jsonb not null
);
alter table public.hallway_release enable row level security;
revoke all on public.hallway_release from public, anon, authenticated;
grant select on public.hallway_release to service_role;

insert into hallway_release(version,previous_grants,previous_policies)
select 1,
  coalesce((select jsonb_agg(to_jsonb(g)) from information_schema.table_privileges g
    where table_schema='public' and table_name in ('profiles','servers','members','channels','invites','convos','convo_members','messages','reactions','poll_votes','friendships','blocks','reports','watch_rooms','read_marks','audit_log','ai_chats','app_settings','blocked_messages','rate_limits')), '[]'),
  coalesce((select jsonb_agg(to_jsonb(p)) from pg_policies p where schemaname='public'
    and tablename in ('messages','ai_chats','audit_log')), '[]')
on conflict do nothing;

-- RLS on ordinary reads includes staff. Case access is a separate audited server operation.
alter policy r on messages using (
  (convo_id is not null and public.in_convo(convo_id)) or
  exists (select 1 from channels c where c.id=messages.channel_id and public.is_member(c.server_id))
);
alter policy r on ai_chats using (user_id=(select auth.uid()) and updated_at > now() - interval '14 days');

-- Mask legacy audit notes that contained student content. Leave the original records intact.
revoke select on audit_log from authenticated;
grant select(id,actor_id,action,target,created_at) on audit_log to authenticated;

alter table messages add column if not exists client_id uuid;
create unique index if not exists hallway_message_request on messages(author_id,client_id) where client_id is not null;
create unique index if not exists hallway_message_photo on messages(image_url) where image_url is not null;
create index if not exists hallway_channel_page on messages(channel_id,created_at desc,id desc) where channel_id is not null;
create index if not exists hallway_dm_page on messages(convo_id,created_at desc,id desc) where convo_id is not null;
create index if not exists hallway_pending on messages(created_at,id) where image_status='pending' and not deleted;
create index if not exists hallway_open_cases on reports(target_id,reason) where status='open';
create index if not exists hallway_members_user on members(user_id,server_id);
create index if not exists hallway_convos_user on convo_members(user_id,convo_id);
create index if not exists hallway_chats_age on ai_chats(updated_at);
create index if not exists hallway_rate_created on rate_limits(created_at);

alter table convos add column if not exists dm_pair text;
update convos c set dm_pair=m.pair from (
  select convo_id,string_agg(user_id::text,':' order by user_id) pair
  from convo_members group by convo_id having count(*)=2
) m where c.id=m.convo_id and not c.is_group and c.dm_pair is null;
create unique index if not exists hallway_dm_pair on convos(dm_pair) where dm_pair is not null;

create table if not exists hallway_assets (
  path text primary key, owner_id uuid not null, created_at timestamptz not null default now(),
  state text not null default 'upload' check (state in ('upload','pending','approved','held','garbage','removing','failed')),
  hold boolean not null default false, attempts int not null default 0,
  next_at timestamptz not null default now(), lease uuid, message_id uuid
);
create index if not exists hallway_assets_due on hallway_assets(state,next_at);
insert into hallway_assets(path,owner_id,message_id,state,hold)
select image_url,author_id,id,case when image_status='pending' and not deleted then 'pending'
  when image_status='approved' and not deleted then 'approved' else 'held' end,
  coalesce(image_note like 'minor_safety%',false)
from messages where image_url is not null on conflict do nothing;

create table if not exists hallway_history_holds (
  chat_id uuid primary key references ai_chats(id) on delete cascade
);
-- Existing expired chats are inaccessible and frozen pending an explicit disposition.
insert into hallway_history_holds
select id from ai_chats where updated_at <= (select installed_at from hallway_release where version=1) - interval '14 days'
on conflict do nothing;
create table if not exists hallway_deleted_chats (
  user_id uuid references profiles(id) on delete cascade, chat_id uuid, deleted_at timestamptz not null default now(),
  primary key (user_id,chat_id)
);
create table if not exists hallway_jobs (
  name text primary key, finished_at timestamptz, deleted_count int not null default 0,
  oldest_remaining timestamptz, lease_until timestamptz, lease uuid
);
create table if not exists hallway_incidents (
  id uuid primary key, event text not null, release text, host text, created_at timestamptz not null default now()
);
create index if not exists hallway_incident_age on hallway_incidents(created_at);
do $$ declare t text; begin
  foreach t in array array['hallway_assets','hallway_history_holds','hallway_deleted_chats','hallway_jobs','hallway_incidents'] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('revoke all on public.%I from public,anon,authenticated',t);
    execute format('grant select,insert,update,delete on public.%I to service_role',t);
  end loop;
end $$;

-- Same transaction as the profile. Only a featured public lounge is eligible.
create or replace function public.hallway_signup_v1(p_actor uuid,p_username text,p_name text,p_year int)
returns text language plpgsql set search_path=pg_catalog,public as $$
begin
  insert into profiles(id,username,display_name,birth_year) values(p_actor,p_username,p_name,p_year)
    on conflict do nothing;
  if not found then
    if exists(select 1 from profiles where id=p_actor) then return 'PROFILE_EXISTS'; end if;
    return 'USERNAME_TAKEN';
  end if;
  insert into members(server_id,user_id)
    select id,p_actor from servers where featured and visibility='public' order by created_at,id limit 1;
  return 'OK';
end $$;

create or replace function public.hallway_dm_allowed_v1(p_actor uuid,p_convo uuid)
returns boolean language sql stable set search_path=pg_catalog,public as $$
  select exists(select from convo_members where convo_id=p_convo and user_id=p_actor)
    and exists(select from convo_members where convo_id=p_convo and user_id<>p_actor)
    and not exists(select from convo_members cm join blocks b on
      (b.blocker_id=p_actor and b.blocked_id=cm.user_id) or (b.blocked_id=p_actor and b.blocker_id=cm.user_id)
      where cm.convo_id=p_convo)
$$;

create or replace function public.hallway_community_v1(p_actor uuid,p_op text,p_data jsonb)
returns jsonb language plpgsql set search_path=pg_catalog,public as $$
declare
  ids uuid[]; pair text; dest uuid; general uuid; inv invites%rowtype; s servers%rowtype;
begin
  perform 1 from profiles where id=p_actor and not banned for no key update;
  if not found then return '{"ok":false,"error":"Account unavailable."}'; end if;
  if p_op='dm.open' then
    select array_agg(distinct x::uuid) into ids from jsonb_array_elements_text(p_data->'user_ids') x where x::uuid<>p_actor;
    if coalesce(cardinality(ids),0) not between 1 and 9 then return '{"ok":false,"error":"Pick up to nine other people."}'; end if;
    if exists (
      select from unnest(ids) u left join profiles p on p.id=u
      where p.id is null or p.banned or p.dm_privacy='nobody'
        or exists(select from blocks where (blocker_id=p_actor and blocked_id=u) or (blocked_id=p_actor and blocker_id=u))
        or ((p.dm_privacy='friends' or cardinality(ids)>1) and not exists (
          select from friendships where status='accepted' and
          ((requester_id=p_actor and addressee_id=u) or (requester_id=u and addressee_id=p_actor))))
    ) then return '{"ok":false,"error":"Check friendship and message permissions for these recipients."}'; end if;
    if cardinality(ids)=1 then pair:=least(ids[1],p_actor)::text||':'||greatest(ids[1],p_actor)::text; end if;
    insert into convos(created_by,is_group,name,dm_pair)
      values (p_actor,cardinality(ids)>1,p_data->>'name',pair)
      on conflict(dm_pair) where dm_pair is not null do nothing returning id into dest;
    if dest is null then select id into strict dest from convos where dm_pair=pair; end if;
    insert into convo_members(convo_id,user_id) select dest,u from unnest(ids||p_actor) u on conflict do nothing;
  elsif p_op='server.create' then
    if (select count(*) from members where user_id=p_actor and role='owner')>=10 then
      return '{"ok":false,"error":"You can own up to 10 servers."}';
    end if;
    s:=jsonb_populate_record(null::servers,p_data);
    insert into servers(name,description,icon_color,owner_id,visibility,tags)
      values(s.name,s.description,s.icon_color,p_actor,s.visibility,s.tags) returning id into dest;
    insert into members(server_id,user_id,role) values(dest,p_actor,'owner');
    general:=gen_random_uuid();
    insert into channels(id,server_id,name,kind,category,position,topic,mod_only) values
      (gen_random_uuid(),dest,'announcements','text','Info',0,'Server news. Only mods can post.',true),
      (general,dest,'general','text','Hangout',1,'Say hi.',false),
      (gen_random_uuid(),dest,'homework-help','text','Hangout',2,'Stuck? Ask here.',false),
      (gen_random_uuid(),dest,'watch-party','watch','Media',3,'Watch and listen together.',false);
    return jsonb_build_object('ok',true,'id',dest::text||'/'||general::text);
  elsif p_op in ('invite.use','server.join') then
    if p_op='invite.use' then
      select * into inv from invites where code=p_data->>'code' for update;
      if not found then return '{"ok":false,"error":"That invite is invalid."}'; end if;
      dest:=inv.server_id;
    else
      select * into s from servers where id=(p_data->>'server_id')::uuid for share;
      if not found or s.visibility='private' or (s.visibility='friends' and not exists (
        select from friendships where status='accepted' and ((requester_id=p_actor and addressee_id=s.owner_id)
          or (requester_id=s.owner_id and addressee_id=p_actor)))) then
        return '{"ok":false,"error":"You need an invitation to join this server."}';
      end if;
      dest:=s.id;
    end if;
    if exists(select from members where server_id=dest and user_id=p_actor) then
      return jsonb_build_object('ok',true,'id',dest);
    end if;
    if p_op='invite.use' then
      update invites set uses=uses+1 where id=inv.id and (expires_at is null or expires_at>clock_timestamp())
        and (max_uses is null or uses<max_uses);
      if not found then return '{"ok":false,"error":"This invitation has expired or been used up."}'; end if;
    end if;
    insert into members(server_id,user_id) values(dest,p_actor);
    return jsonb_build_object('ok',true,'id',dest,'joined',true);
  else raise exception 'Unknown community operation'; end if;
  return jsonb_build_object('ok',true,'id',dest);
end $$;

-- Each retry of a send returns its original id. The unique index is the final guard.
-- Model calls happen before entering this transaction. The author row serializes short writes.
create or replace function public.hallway_message_v1(p_actor uuid,p_op text,p_data jsonb)
returns jsonb language plpgsql set search_path=pg_catalog,public as $$
declare
  m messages%rowtype; author profiles%rowtype; ch channels%rowtype; member_role text; previous uuid;
  flag jsonb; sent_at timestamptz; request_id uuid:=(p_data->>'client_id')::uuid; support boolean;
begin
  select * into author from profiles where id=p_actor and not banned for no key update;
  if not found then return '{"ok":false,"error":"Account unavailable."}'; end if;
  if p_op='message.send' then
    m:=jsonb_populate_record(null::messages,p_data->'message');
    select id into previous from messages where author_id=p_actor and client_id=request_id;
    if found then return jsonb_build_object('ok',true,'id',previous,'duplicate',true); end if;
  elsif p_op='message.edit' then
    select * into m from messages where id=(p_data->>'id')::uuid and author_id=p_actor and not deleted and not system for update;
    if not found then return '{"ok":false,"error":"This message is no longer editable."}'; end if;
    m.content:=p_data->>'content';
  else raise exception 'Unknown message operation'; end if;

  sent_at:=clock_timestamp();
  if author.muted_until>sent_at then return '{"ok":false,"error":"You are muted."}'; end if;
  if m.channel_id is not null then
    select * into ch from channels where id=m.channel_id for share;
    select role into member_role from members where server_id=ch.server_id and user_id=p_actor for share;
    if member_role is null or (member_role='member' and not author.is_admin
        and (ch.mod_only or m.content ~ '@(everyone|here)')) then
      return '{"ok":false,"error":"You cannot post here."}';
    end if;
    if p_op='message.send' and ch.slowmode_seconds>0 and member_role='member' and exists (
      select from messages where author_id=p_actor and channel_id=ch.id and
        created_at>=sent_at-make_interval(secs=>ch.slowmode_seconds)) then
      return '{"ok":false,"error":"Slowmode is on. Wait before sending again."}';
    end if;
  elsif not hallway_dm_allowed_v1(p_actor,m.convo_id) then
    return '{"ok":false,"error":"This conversation is unavailable."}';
  end if;

  if p_op='message.edit' then
    update messages set content=m.content,edited_at=sent_at where id=m.id and author_id=p_actor and not deleted;
    if not found then return '{"ok":false,"error":"That message was deleted."}'; end if;
  else
    if (select count(*) from messages where author_id=p_actor and created_at>=sent_at-interval '5 seconds')>=5 then
      return '{"ok":false,"error":"Slow down a little. Try again in a few seconds."}';
    end if;
    if m.image_url is not null then
      update hallway_assets set state='pending',message_id=m.id,next_at=sent_at,attempts=0
        where path=m.image_url and owner_id=p_actor and state='upload' and not hold and message_id is null;
      if not found then return '{"ok":false,"error":"This upload expired or was already used. Upload it again."}'; end if;
    end if;
    insert into messages(id,author_id,channel_id,convo_id,content,reply_to,thread_root,created_at,image_url,image_status,poll,client_id)
      values(m.id,p_actor,m.channel_id,m.convo_id,m.content,m.reply_to,m.thread_root,sent_at,m.image_url,
        case when m.image_url is not null then 'pending' end,m.poll,request_id);
  end if;
  for flag in select * from jsonb_array_elements(p_data->'flags') loop
    insert into reports(reporter_id,target_type,target_id,reason,details,severity,auto)
      select 'system','message',m.id,flag->>'reason','Flagged automatically',flag->>'severity',true
      where not exists(select from reports where target_id=m.id and target_type='message' and auto
        and status='open' and reason=flag->>'reason' and severity=flag->>'severity');
  end loop;
  support:=coalesce((p_data->>'support')::boolean,false);
  return jsonb_strip_nulls(jsonb_build_object('ok',true,'id',m.id,'warning',case when support then 'selfharm' end));
end $$;

create or replace function public.hallway_strike_v1(p_actor uuid,p_until timestamptz,p_report text)
returns void language plpgsql set search_path=pg_catalog,public as $$
begin
  update profiles set strikes=strikes+1,muted_until=greatest(muted_until,p_until) where id=p_actor;
  if p_report is not null then
    insert into reports(reporter_id,target_type,target_id,reason,severity,auto)
      values ('system','user',p_actor,p_report,'critical',true);
  end if;
end $$;

-- Soft deletion and FK cascades both enqueue cleanup. A hold outlives a deleted message and its notes.
create or replace function public.hallway_retire_asset_v1()
returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
begin
  if old.image_url is not null and (tg_op='DELETE' or new.deleted or new.image_url is distinct from old.image_url) then
    update hallway_assets set state=case when hold then 'held' else 'garbage' end, lease=null,
      attempts=0,next_at=now() where path=old.image_url and state not in ('removing','garbage');
  end if;
  return null;
end $$;
drop trigger if exists hallway_retire_asset on messages;
create trigger hallway_retire_asset after delete or update of deleted,image_url on messages
  for each row execute function public.hallway_retire_asset_v1();

-- A lease can be reclaimed after a worker dies. Claims are never made for protected files.
create or replace function public.hallway_claim_v1(p_kind text,p_message uuid default null)
returns table(path text,message_id uuid,lease uuid,attempts integer)
language plpgsql set search_path=pg_catalog,public as $$
begin
  if p_kind not in ('review','remove') then raise exception 'Unknown job'; end if;
  return query with candidate as (
    select a.path from hallway_assets a where not a.hold and a.next_at<=now()
      and (p_message is null or a.message_id=p_message)
      and ((p_kind='review' and a.state='pending' and a.attempts<3 and exists
        (select from messages m where m.id=a.message_id and m.image_url=a.path and not m.deleted and m.image_status='pending'))
      or (p_kind='remove' and (a.state in ('garbage','removing') or
        (a.state='upload' and a.created_at<now()-interval '1 hour')) and a.attempts<5 and not exists
        (select from messages m where m.image_url=a.path and not m.deleted and m.image_status in ('approved','pending'))))
    order by a.next_at,a.path limit 1 for update of a skip locked
  )
  update hallway_assets a set lease=gen_random_uuid(),attempts=a.attempts+1,
    state=case when p_kind='remove' then 'removing' else a.state end,
    next_at=now()+make_interval(mins=>2*(1<<least(a.attempts,4)))
    from candidate c where c.path=a.path returning a.path,a.message_id,a.lease,a.attempts;
end $$;

create or replace function public.hallway_image_v1(p_actor uuid,p_data jsonb)
returns jsonb language plpgsql set search_path=pg_catalog,public as $$
declare
  m messages%rowtype; a hallway_assets%rowtype; approve boolean:=(p_data->>'approve')::boolean;
  preserve boolean:=coalesce((p_data->>'preserve')::boolean,false);
  conflict constant jsonb:='{"ok":false,"error":"This image has already been reviewed or removed."}';
begin
  if p_actor is not null and not exists (select from profiles where id=p_actor and is_admin and not banned) then
    return '{"ok":false,"error":"Admins only."}';
  end if;
  select * into m from messages where id=(p_data->>'message_id')::uuid and not deleted and image_status='pending'
    and image_url=p_data->>'path' for update;
  if not found then return conflict; end if;
  select * into a from hallway_assets where path=m.image_url and message_id=m.id and state='pending' and not hold for update;
  if not found or (p_actor is null and (a.lease is null or a.lease is distinct from (p_data->>'lease')::uuid)) then
    return conflict;
  end if;
  if preserve then approve:=false; end if;
  update messages set image_status=case when approve then 'approved' else 'rejected' end,
    image_note=case when preserve then 'minor_safety' when approve then null else 'rejected' end
    where id=m.id and image_status='pending' and not deleted and image_url=a.path;
  if not found then return conflict; end if;
  update hallway_assets set state=case when preserve then 'held' when approve then 'approved' else 'garbage' end,
    hold=preserve,lease=null,attempts=0,next_at=now() where path=a.path;
  if not approve and (p_actor is null or preserve) then
    insert into reports(reporter_id,target_type,target_id,reason,details,severity,auto)
      values ('system','message',m.id,case when preserve then 'Image preservation review' else 'Image rejected by moderator' end,
        left(coalesce(p_data->>'note',''),300),case when preserve then 'critical' else 'high' end,true);
  end if;
  insert into audit_log(actor_id,action,target,note)
    values (coalesce(p_actor,'00000000-0000-0000-0000-000000000000'::uuid),
      case when p_actor is null then 'agent.image' else 'admin.image' end,m.id::text,
      case when preserve then 'preserved' when approve then 'approved' else 'rejected' end);
  return '{"ok":true}';
end $$;


-- Called only with the server's validated and authorized patch. Write its audit in the same transaction.
create or replace function public.hallway_manage_v1(p_actor uuid,p_op text,p_target uuid,p_patch jsonb)
returns jsonb language plpgsql set search_path=pg_catalog,public as $$
declare
  staff boolean; fields text; s servers%rowtype; c channels%rowtype; affected int; srv uuid;
begin
  select is_admin into staff from profiles where id=p_actor and not banned for share;
  if not found or (p_op like 'admin.%' and not staff) then return '{"ok":false,"error":"Not allowed."}'; end if;
  select coalesce(string_agg(k,',' order by k),'') into fields from jsonb_object_keys(p_patch) k;
  if p_op='server.update' then
    select * into s from servers where id=p_target for update;
    s:=jsonb_populate_record(s,p_patch);
    update servers set name=s.name,description=s.description,visibility=s.visibility,tags=s.tags,icon_color=s.icon_color where id=p_target;
  elsif p_op='server.delete' then
    perform 1 from servers where id=p_target for update;
    delete from watch_rooms where id in (select id::text from channels where server_id=p_target);
    delete from servers where id=p_target;
  elsif p_op='channel.update' then
    select * into c from channels where id=p_target for update;
    c:=jsonb_populate_record(c,p_patch);
    update channels set name=c.name,topic=c.topic,slowmode_seconds=c.slowmode_seconds,category=c.category,mod_only=c.mod_only where id=p_target;
  elsif p_op='channel.delete' then
    delete from watch_rooms where id=p_target::text;
    delete from channels where id=p_target;
  elsif p_op='message.delete' then
    if not exists(select from messages m where m.id=p_target and (
        m.author_id=p_actor or exists (select from channels room join members mb on mb.server_id=room.server_id
          where room.id=m.channel_id and mb.user_id=p_actor and (staff or mb.role in ('owner','admin','mod')))
        or (staff and exists (select from reports where target_type='message' and target_id=m.id and status='open'))
      )) then return '{"ok":false,"error":"An open report or channel permission is required."}'; end if;
    update messages set deleted=true,content='',poll=null,image_url=null where id=p_target and not deleted;
  elsif p_op='message.pin' then
    update messages set pinned=(p_patch->>'pinned')::boolean where id=p_target and not deleted;
  elsif p_op in ('member.kick','member.role') then
    srv:=(p_patch->>'server_id')::uuid;
    if p_op='member.kick' then
      delete from members where user_id=p_target and server_id=srv and role<>'owner';
    else
      update members set role=p_patch->>'role' where user_id=p_target and server_id=srv and role<>'owner';
    end if;
    fields:=srv::text||' '||coalesce(p_patch->>'role','');
  elsif p_op='admin.report' then
    update reports set status=p_patch->>'status',resolved_by=p_actor where id=p_target and status='open';
  elsif p_op='admin.ban' then
    update profiles set banned=(p_patch->>'banned')::boolean where id=p_target;
  elsif p_op='admin.mute' then
    update profiles set muted_until=(p_patch->>'muted_until')::timestamptz where id=p_target;
  elsif p_op='admin.kick' then
    delete from members where user_id=p_target and role<>'owner';
  elsif p_op='admin.grant' then
    update profiles set is_admin=(p_patch->>'admin')::boolean where id=p_target;
  elsif p_op='admin.feature' then
    update servers set featured=(p_patch->>'featured')::boolean where id=p_target;
  else raise exception 'Unknown management operation'; end if;
  get diagnostics affected=row_count;
  if affected=0 then return '{"ok":false,"error":"Nothing changed. Refresh and try again."}'; end if;
  insert into audit_log(actor_id,action,target,note) values(p_actor,p_op,p_target::text,fields);
  return '{"ok":true}';
end $$;

create or replace function public.hallway_settings_v1(p_actor uuid,p_patch jsonb)
returns jsonb language plpgsql set search_path=pg_catalog,public as $$
declare merged jsonb;
begin
  if not exists(select from profiles where id=p_actor and is_admin and not banned) then raise exception 'Forbidden'; end if;
  insert into app_settings(key,value) values ('site','{}') on conflict do nothing;
  update app_settings set value=(value||p_patch) || case when p_patch?'ai_models' then
    jsonb_build_object('ai_models',jsonb_strip_nulls(coalesce(value->'ai_models','{}')||(p_patch->'ai_models')))
    else '{}'::jsonb end,updated_at=clock_timestamp() where key='site' returning value into merged;
  insert into audit_log(actor_id,action,target,note)
    values(p_actor,'admin.settings','site',coalesce((select string_agg(k,',' order by k) from jsonb_object_keys(p_patch) k),''));
  return merged;
end $$;

-- Staff see a case only while open. Never grant a general read of a private conversation.
create or replace function public.hallway_case_v1(p_actor uuid,p_message uuid,p_reason text)
returns jsonb language plpgsql set search_path=pg_catalog,public as $$
declare m messages%rowtype;
begin
  if not exists(select from profiles where id=p_actor and is_admin and not banned) then return null; end if;
  select * into m from messages where id=p_message and not deleted and (
    (p_reason='pending' and image_status='pending' and image_url is not null)
    or (p_reason='report' and exists (select from reports where target_type='message' and target_id=p_message and status='open'))
  ) for share;
  if not found then return null; end if;
  insert into audit_log(actor_id,action,target,note) values(p_actor,'admin.case',p_message::text,p_reason);
  return jsonb_build_object('id',m.id,'author_id',m.author_id,'content',m.content,'created_at',m.created_at,
    'image_status',m.image_status,'image_url',m.image_url);
end $$;

create or replace function public.hallway_cases_v1(p_actor uuid,p_messages uuid[])
returns setof jsonb language sql set search_path=pg_catalog,public as $$
  select hallway_case_v1(p_actor,id,'report') from (select distinct unnest(p_messages[1:40]) id) requested
$$;

create or replace function public.hallway_ask_flag_v1(p_actor uuid)
returns void language plpgsql set search_path=pg_catalog,public as $$
declare label constant text:='Possible self-harm — check in with this student';
begin
  perform 1 from profiles where id=p_actor for no key update;
  insert into reports(reporter_id,target_type,target_id,reason,details,severity,auto)
    select 'system','user',p_actor,label,'Hallway Help safety flag. No chat text is included.','critical',true
    where not exists(select from reports where auto and target_type='user' and target_id=p_actor and reason=label
      and status='open' and created_at>now()-interval '6 hours');
end $$;

-- A deletion wins over an in-flight save, including a chat whose first save has not arrived yet.
create or replace function public.hallway_history_v1(p_actor uuid,p_id uuid,p_chat jsonb)
returns boolean language plpgsql set search_path=pg_catalog,public as $$
begin
  perform 1 from profiles where id=p_actor and not banned for no key update;
  if not found then return false; end if;
  if p_chat is null then
    insert into hallway_deleted_chats(user_id,chat_id) values(p_actor,p_id) on conflict do nothing;
    delete from ai_chats where id=p_id and user_id=p_actor;
    return true;
  end if;
  if exists(select from hallway_deleted_chats where user_id=p_actor and chat_id=p_id) or
     exists(select from ai_chats where id=p_id and updated_at<=now()-interval '14 days') then return false; end if;
  insert into ai_chats(id,user_id,title,messages,updated_at)
    values(p_id,p_actor,p_chat->>'title',p_chat->'messages',clock_timestamp())
    on conflict(id) do update set title=excluded.title,messages=excluded.messages,updated_at=excluded.updated_at
      where ai_chats.user_id=p_actor and ai_chats.updated_at>now()-interval '14 days';
  if not found then return false; end if;
  with trimmed as (
    delete from ai_chats where user_id=p_actor and id in (
      select id from ai_chats where user_id=p_actor and updated_at>now()-interval '14 days'
      order by updated_at desc,id desc offset 30
    ) returning user_id,id
  ) insert into hallway_deleted_chats(user_id,chat_id) select user_id,id from trimmed on conflict do nothing;
  return true;
end $$;

create or replace function public.hallway_maintenance_v1()
returns uuid language plpgsql set search_path=pg_catalog,public as $$
declare token uuid:=gen_random_uuid(); removed int;
begin
  insert into hallway_jobs(name,lease_until,lease) values('retention',now()+interval '3 minutes',token)
    on conflict(name) do update set lease_until=excluded.lease_until,lease=excluded.lease
      where hallway_jobs.lease_until is null or hallway_jobs.lease_until<now();
  if not found then return null; end if;
  -- Serialize expiry with history saves. A locked row can wait for the next sweep.
  with owners as (
    select p.id from profiles p where exists (
      select from ai_chats c where c.user_id=p.id and c.updated_at<=now()-interval '14 days'
        and not exists(select from hallway_history_holds h where h.chat_id=c.id)
    ) order by p.id limit 100 for no key update skip locked
  ), expired as (
    delete from ai_chats c using owners where c.user_id=owners.id and c.updated_at<=now()-interval '14 days'
      and not exists(select from hallway_history_holds h where h.chat_id=c.id) returning c.user_id,c.id
  ), saved as (
    insert into hallway_deleted_chats(user_id,chat_id) select user_id,id from expired on conflict do nothing
  ) select count(*) into removed from expired;
  delete from hallway_incidents where created_at<now()-interval '14 days';
  update hallway_jobs set finished_at=clock_timestamp(),deleted_count=removed,oldest_remaining=(
    select min(updated_at) from ai_chats c where not exists(select from hallway_history_holds where chat_id=c.id)
  ) where name='retention';
  return token;
end $$;


-- Invoker rights keep ordinary reads subject to the caller's RLS, including admins.
create or replace function public.hallway_latest_v1()
returns setof public.messages language sql stable set search_path=pg_catalog,public as $$
  select m.* from channels c join members mb on mb.server_id=c.server_id and mb.user_id=auth.uid()
  cross join lateral (select * from messages where channel_id=c.id and not deleted order by created_at desc,id desc limit 1) m
  union all
  select m.* from convo_members cm cross join lateral
    (select * from messages where convo_id=cm.convo_id and not deleted order by created_at desc,id desc limit 1) m
    where cm.user_id=auth.uid()
$$;
create or replace function public.hallway_page_v1(
  p_channel uuid default null,p_convo uuid default null,p_server uuid default null,p_thread uuid default null,
  p_before timestamptz default null,p_before_id uuid default null,p_search text default null,p_pins boolean default false,p_author uuid default null)
returns setof public.messages language sql stable set search_path=pg_catalog,public as $$
  select m.* from messages m
  where num_nonnulls(p_channel,p_convo,p_server)=1
    and ((p_channel is not null and m.channel_id=p_channel) or (p_convo is not null and m.convo_id=p_convo)
      or (p_server is not null and exists(select from channels c where c.id=m.channel_id and c.server_id=p_server)))
    and (p_author is null or m.author_id=p_author)
    and (p_before is null or (m.created_at,m.id)<(p_before,p_before_id))
    and case when p_pins then m.pinned and not m.deleted
      when p_search is not null then length(p_search)<=120 and (p_search<>'' or p_author is not null) and not m.deleted
        and strpos(lower(m.content),lower(p_search))>0
      else m.thread_root is not distinct from p_thread end
    order by m.created_at desc,m.id desc limit 61
$$;
create index if not exists hallway_thread on messages(thread_root) where thread_root is not null;
create or replace function public.hallway_details_v1(p_ids uuid[])
returns jsonb language sql stable set search_path=pg_catalog,public as $$
  with wanted as (select unnest(p_ids[1:100]) id)
  select jsonb_build_object(
    'reactions',coalesce((select jsonb_agg(r) from reactions r where r.message_id in (select id from wanted)),'[]'),
    'poll_votes',coalesce((select jsonb_agg(v) from poll_votes v where v.message_id in (select id from wanted)),'[]'),
    'counts',coalesce((select jsonb_object_agg(root,n) from
      (select thread_root root,count(*) n from messages where thread_root in (select id from wanted) and not deleted group by thread_root) t),'{}'),
    'parents',coalesce((select jsonb_agg(m) from messages m where m.id in
      (select reply_to from messages where id in (select id from wanted))),'[]')
  )
$$;

-- Queryable contract for readiness and release gates. No writes and no user data.
create or replace function public.hallway_ready_v1()
returns boolean language sql stable set search_path=pg_catalog,public as $$
  select exists(select from hallway_release where version=1)
    and exists(select from pg_proc where oid='public.rl_hit(text,integer,integer)'::regprocedure
      and proargnames=array['p_key','p_limit','p_window_s'] and prorettype='boolean'::regtype)
    and has_function_privilege('service_role','public.rl_hit(text,integer,integer)','execute')
    and not has_function_privilege('authenticated','public.rl_hit(text,integer,integer)','execute')
    and not has_function_privilege('anon','public.rl_hit(text,integer,integer)','execute')
    and not has_column_privilege('authenticated','public.profiles','birth_year','select')
    and not has_table_privilege('authenticated','public.messages','insert')
    and not has_table_privilege('authenticated','public.hallway_assets','select')
    and (select count(*)=3 from pg_policies where schemaname='public' and tablename in ('messages','profiles','convos')
        and policyname='active_only' and permissive='RESTRICTIVE')
    and exists(select from pg_policies where schemaname='public' and tablename='messages' and policyname='r'
        and qual not like '%is_admin%' and qual like '%in_convo%')
    and exists(select from pg_policies where schemaname='realtime' and tablename='messages' and policyname='hallway: active only')
    and exists(select from storage.buckets where id='chat-images' and not public)
    and not exists(select from pg_proc where pronamespace='public'::regnamespace and proname like 'hallway\_%\_v1'
      and proname not in ('hallway_page_v1','hallway_details_v1','hallway_latest_v1')
      and (has_function_privilege('authenticated',oid,'execute') or has_function_privilege('anon',oid,'execute')))
    and (select count(*)=19 from pg_proc where pronamespace='public'::regnamespace
      and proname in ('hallway_signup_v1','hallway_community_v1','hallway_dm_allowed_v1','hallway_message_v1','hallway_strike_v1',
        'hallway_retire_asset_v1','hallway_claim_v1','hallway_image_v1','hallway_manage_v1','hallway_settings_v1','hallway_case_v1','hallway_cases_v1',
        'hallway_ask_flag_v1','hallway_history_v1','hallway_maintenance_v1','hallway_latest_v1','hallway_page_v1','hallway_details_v1',
        'hallway_ready_v1') and has_function_privilege('service_role',oid,'execute'))
$$;

do $$ declare proc regprocedure; begin
  for proc in select oid::regprocedure from pg_proc where pronamespace='public'::regnamespace
    and proname in ('hallway_signup_v1','hallway_community_v1','hallway_dm_allowed_v1','hallway_message_v1','hallway_strike_v1',
        'hallway_retire_asset_v1','hallway_claim_v1','hallway_image_v1','hallway_manage_v1','hallway_settings_v1','hallway_case_v1','hallway_cases_v1',
        'hallway_ask_flag_v1','hallway_history_v1','hallway_maintenance_v1','hallway_latest_v1','hallway_page_v1','hallway_details_v1',
        'hallway_ready_v1') loop
    execute format('revoke all on function %s from public,anon,authenticated',proc);
    execute format('grant execute on function %s to service_role',proc);
  end loop;
end $$;
grant execute on function hallway_latest_v1(),hallway_details_v1(uuid[]),
  hallway_page_v1(uuid,uuid,uuid,uuid,timestamptz,uuid,text,boolean,uuid) to authenticated;
do $$ begin if not coalesce(hallway_ready_v1(),false) then raise exception 'Hallway database preflight failed'; end if; end $$;
notify pgrst,'reload schema';
commit;

