import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { readFileSync } from "node:fs";

const db = new PGlite();
const [alice,bob,claire,staff,other] = Array.from({length:5}, () => crypto.randomUUID());
const sql = (path: string) => readFileSync("supabase/" + path, "utf8");
const release = sql("migrations/202612260001_release.sql");
const query = async <T = unknown>(sql: string, ...args: unknown[]) =>
  (await db.query<{v:T}>(sql, args)).rows[0]?.v;
const rpc = async (name: string, ...args: unknown[]) => query<{ok:boolean;id:string;warning?:string;duplicate?:boolean;error?:string}>(
  "select hallway_" + name + "_v1(" + args.map((_, i) => "$" + (i+1)).join(",") + ") v", ...args);
const op = (user: string, method: string, data: object) => rpc("community",user,method,data);
const chat = (actor: string, data: object) => rpc("message",actor,"message.send",data);
const signup = (actor: string, name: string) => query("select hallway_signup_v1($1,$2,$2,2005) v",actor,name);
const selectAs = async (uid: string, q: string, ...args: unknown[]) => {
  await db.exec("set role authenticated");
  try {
    await query("select set_config('request.jwt.claim.sub',$1,false) v",uid);
    return await query(q,...args);
  } finally { await db.exec("set role service_role"); }
};
const count = async (table:string) => Number(await query("select count(*) v from " + table));
beforeAll(async () => {
  await db.exec(`
    create role authenticated;
    create role anon;
    create role service_role bypassrls;
    create schema auth; create schema realtime; create schema storage;
    create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    create table realtime.messages(extension text);
    create function realtime.topic() returns text language sql as $$select 'db'::text$$;
    create table storage.buckets(id text primary key,name text,public boolean);
    grant usage on schema auth,realtime,storage to authenticated,service_role;
    grant select on storage.buckets to service_role;
    create publication supabase_realtime;
    alter default privileges in schema public grant all on tables to anon,authenticated,service_role;
    create table tq_unrelated(id integer);
  `);
  await db.exec(sql("legacy/schema.sql").replace("create extension if not exists pgcrypto;",""));
  for(const path of ["legacy/002_security.sql","legacy/003_settings.sql","legacy/004_blocked_messages.sql","sql/realtime_private.sql","sql/hardening_20261222.sql"]) await db.exec(sql(path));
  for(const id of [alice,bob,claire,staff,other]) await query("insert into auth.users values ($1)",id);
  await query("insert into profiles(id,username,display_name,is_admin,birth_year) values($1,'staff','Staff',true,2000)",staff);
  await query("insert into ai_chats(id,user_id,updated_at) values(gen_random_uuid(),$1,now()-interval '20 days')",staff);
  await db.exec(release);
  await db.exec(release);
  await db.exec("set role service_role");
}, 30000);

afterAll(async () => { await db.close(); });
describe("isolated Postgres release", () => {
  test("checks the database contract, scoped grants and shared buckets",async()=>{
    expect(await query("select hallway_ready_v1() v")).toBe(true);
    expect(await query("select has_table_privilege('authenticated','tq_unrelated','insert') v")).toBe(true);
    expect(await query("select rl_hit('test',1,60) v")).toBe(true);
    expect(await query("select rl_hit('test',1,60) v")).toBe(false);
    expect(await query("select has_function_privilege('authenticated','hallway_history_v1(uuid,uuid,jsonb)','execute') v")).toBe(false);
    expect(await selectAs(staff,"select count(*) v from ai_chats")).toBe(0);
    expect(await count("hallway_history_holds")).toBe(1);
  });

  test("signup distinguishes conflicts and joins only a public featured lounge",async()=>{
    await query("insert into servers(name,visibility,owner_id,icon_color,featured) values ('private','private',$1,'blue',true),('lounge','public',$1,'red',true)",staff);
    expect(await signup(alice,"alice")).toBe("OK");
    expect(await signup(alice,"renamed")).toBe("PROFILE_EXISTS");
    expect(await signup(bob,"alice")).toBe("USERNAME_TAKEN");
    expect(await signup(bob,"bobby")).toBe("OK");
    expect(await signup(claire,"claire")).toBe("OK");
    expect(await query("select visibility v from members join servers on servers.id=server_id where user_id=$1",alice)).toBe("public");
    await db.exec("update profiles set dm_privacy='everyone'");
  });

  test("deduplicates DM opens and enforces blocks and membership even for staff",async()=>{
    const a=await op(alice,"dm.open",{user_ids:[bob]});
    const b=await op(bob,"dm.open",{user_ids:[alice]});
    expect(a?.ok && b?.ok).toBe(true);
    expect(a?.id).toBe(b?.id);
    expect(await count("convo_members")).toBe(2);
    await query("insert into blocks(blocker_id,blocked_id) values($1,$2)",bob,alice);
    expect((await op(alice,"dm.open",{user_ids:[bob]}))?.ok).toBe(false);
    expect(await query("select hallway_dm_allowed_v1($1,$2) v",alice,a?.id)).toBe(false);
    await db.exec("delete from blocks");
  });

  test("rolls back the entire message on a report failure, deduplicates retries and applies the same flags to edits",async()=>{
    const convo_id=await query<string>("select id v from convos");
    const id=crypto.randomUUID();
    const message={convo_id,id,content:"Synthetic message"};
    const request={message,client_id:crypto.randomUUID(),flags:[{reason:"notice",severity:"critical"}],support:true};
    await expect(chat(alice,{...request,flags:[{severity:"critical"}]})).rejects.toThrow();
    expect(await count("messages")).toBe(0);
    expect(await chat(alice,request)).toMatchObject({ok:true,id,warning:"selfharm"});
    expect(await chat(alice,request)).toMatchObject({ok:true,id,duplicate:true});
    expect(await rpc("message",alice,"message.edit",{...request,id,content:"Updated"})).toMatchObject({ok:true,warning:"selfharm"});
    expect(await count("reports")).toBe(1);
    expect(await selectAs(staff,"select count(*) v from messages")).toBe(0);
    expect(await selectAs(staff,"select count(*) v from hallway_page_v1(p_convo=>$1)",convo_id)).toBe(0);
    expect(await selectAs(bob,"select count(*) v from hallway_latest_v1()")).toBe(1);
    expect(await selectAs(bob,"select count(*) v from hallway_page_v1(p_convo=>$1,p_search=>'upd')",convo_id)).toBe(1);
    expect(await selectAs(bob,"select hallway_details_v1(array[$1::uuid]) v",id)).toMatchObject({counts:{},parents:[]});
    expect(await rpc("case",claire,id,"report")).toBeNull();
    expect(await rpc("case",staff,id,"report")).toMatchObject({content:"Updated"});
    await rpc("manage",staff,"admin.report",await query("select id v from reports"),{status:"resolved"});
    expect(await rpc("case",staff,id,"report")).toBeNull();
    expect(await rpc("manage",alice,"message.delete",id,{})).toMatchObject({ok:true});
    expect((await rpc("message",alice,"message.edit",{...request,id,content:"Late"}))?.ok).toBe(false);
    expect(await query("select content v from messages where id=$1",id)).toBe("");
    expect(await count("reports")).toBe(1);
    expect(await count("audit_log where note like '%Updated%'")).toBe(0);
  });

  test("joins and consumes the last invite exactly once, enforces slowmode and cascades watch rooms",async()=>{
    const created=await op(alice,"server.create",{name:"Club",visibility:"private",description:"",icon_color:"blue",tags:[]});
    const [server,channel]=created!.id.split("/");
    expect(await count("channels")).toBe(4);
    await query("insert into invites(code,server_id,created_by,max_uses) values('code',$1,$2,1)",server,alice);
    for(const actor of [bob,bob,claire]) expect((await op(actor,"invite.use",{code:"code"}))?.ok).toBe(actor===bob);
    expect(await query("select uses v from invites")).toBe(1);
    await rpc("manage",alice,"channel.update",channel,{slowmode_seconds:60,topic:"Example topic"});
    const send=()=>chat(bob,{message:{id:crypto.randomUUID(),channel_id:channel,content:"Hello"},flags:[]});
    expect((await send())?.ok).toBe(true);
    expect((await send())?.ok).toBe(false);
    await query("insert into watch_rooms(id) select id::text from channels where server_id=$1",server);
    expect((await rpc("manage",alice,"server.delete",server,{}))?.ok).toBe(true);
    for(const t of ["watch_rooms","invites","channels"]) expect(await count(t)).toBe(0);
    expect(await count("audit_log where note like '%Example topic%'")).toBe(0);
  });

  test("only the winning reviewer can change a photo, and preservation survives deletion",async()=>{
    const convo_id=await query<string>("select id v from convos");
    for(const preserve of [false,true]){
      const image_url="pending/"+bob+"/"+crypto.randomUUID()+".jpg";
      const id=crypto.randomUUID();
      await query("insert into hallway_assets(path,owner_id) values ($1,$2)",image_url,bob);
      const message={id,convo_id,image_url,content:""};
      expect((await chat(bob,{message,flags:[]}))?.ok).toBe(true);
      expect((await chat(bob,{message:{...message,id:crypto.randomUUID()},flags:[]}))?.ok).toBe(false);
      const lease=await query("select lease v from hallway_claim_v1('review',$1)",id);
      expect(lease).toBeTruthy();
      expect(await query("select lease v from hallway_claim_v1('review',$1)",id)).toBeUndefined();
      const data={path:image_url,message_id:id};
      expect((await rpc("image",staff,{...data,approve:!preserve,preserve}))?.ok).toBe(true);
      expect((await rpc("image",null,{...data,lease,approve:preserve}))?.ok).toBe(false);
      expect(await query("select image_status v from messages where id=$1",id)).toBe(preserve?"rejected":"approved");
      await rpc("manage",bob,"message.delete",id,{});
      const claim=await query("select path v from hallway_claim_v1('remove',$1)",id);
      expect(claim).toBe(preserve?undefined:image_url);
    }
  });

  test("protects history ownership, honors tombstones and sweeps expired eligible data once",async()=>{
    const id=crypto.randomUUID(), expired=crypto.randomUUID(), pending=crypto.randomUUID();
    const save=(who:string,k:string,payload:object|null={messages:[],title:"Synthetic"})=>query("select hallway_history_v1($1,$2,$3) v",who,k,payload);
    expect(await save(alice,id)).toBe(true);
    expect(await save(bob,id)).toBe(false);
    expect(await save(alice,id,null)).toBe(true);
    expect(await save(alice,id)).toBe(false);
    expect(await save(alice,pending,null)).toBe(true);
    expect(await save(alice,pending)).toBe(false);
    await query("insert into ai_chats(id,user_id,updated_at) values($1,$2,now()-interval '15 days')",expired,bob);
    expect(await save(bob,expired)).toBe(false);
    expect(await query("select hallway_maintenance_v1() v")).toBeTruthy();
    expect(await query("select hallway_maintenance_v1() v")).toBeNull();
    expect(await query("select deleted_count v from hallway_jobs")).toBe(1);
    expect(await count("ai_chats")).toBe(1);
    expect(await save(bob,expired)).toBe(false);
    expect(await count("hallway_history_holds")).toBe(1);
  });

  test("merges independent settings, deduplicates Help flags, increments strikes and preserves longer timeouts",async()=>{
    await rpc("settings",staff,{mod_enabled:false,ai_models:{gemini:"one"}});
    expect(await rpc("settings",staff,{ai_models:{groq:"two"}})).toEqual({mod_enabled:false,ai_models:{gemini:"one",groq:"two"}});
    await expect(rpc("settings",bob,{mod_enabled:true})).rejects.toThrow();
    for(let i=0;i<2;i++) {
      await rpc("ask_flag",bob);
      await rpc("strike",bob,i?"2031-01-01":"2032-01-01",null);
    }
    expect(await count("reports where target_type='user'")).toBe(1);
    expect(await query("select strikes v from profiles where id=$1",bob)).toBe(2);
    expect(await query("select extract(year from muted_until)::int v from profiles where id=$1",bob)).toBe(2032);
    expect(await signup(other,"danny")).toBe("OK");
  });
});

