import { z } from "zod";
import { profileOf, sbAdmin, userFrom } from "@/lib/server/supabase";
import { incident } from "@/lib/server/events";
import { json } from "@/lib/server/http";
import { hit, tooMany } from "@/lib/server/ratelimit";

const SIZE = 25;
const Query = z.object({
  tab: z.enum(["counts","reports","images","users","audit","operations"]),
  page: z.coerce.number().int().min(0).max(10_000).default(0),
  q: z.string().trim().max(32).default(""),
});
function failed() {
  incident("admin_read");
  return json({ error: "Couldn’t load this view. Try again." }, 503);
}

export async function GET(req: Request) {
  const uid = await userFrom(req);
  if (!uid) return json({},401);
  const me = await profileOf(uid).catch(() => undefined);
  if (me === undefined) return failed();
  if (!me?.is_admin || me.banned) return json({ error:"Admins only." },403);
  const limit = await hit("staff-view:" + uid, 90, 60);
  if (!limit.ok) return tooMany(limit.retryAfter);
  const parsed = Query.safeParse(Object.fromEntries(new URL(req.url).searchParams));
  if (!parsed.success) return json({ error:"Invalid page." },400);
  const { tab,page,q } = parsed.data;
  const start = page * SIZE, end = start + SIZE - 1;
  const sb = sbAdmin();
  if (tab === "counts" || tab === "operations") {
    const [reports,images] = await Promise.all([
      sb.from("reports").select("id",{count:"exact",head:true}).eq("status","open"),
      sb.from("messages").select("id",{count:"exact",head:true}).eq("image_status","pending").eq("deleted",false),
    ]);
    if (reports.error || images.error) return failed();
    const counts = { reports:reports.count, images:images.count };
    if (tab === "counts") return json(counts);
    const [jobs,alerts,stalled,critical] = await Promise.all([
      sb.from("hallway_jobs").select("finished_at,deleted_count,oldest_remaining").eq("name","retention").maybeSingle(),
      sb.from("hallway_incidents").select("id,event,release,host,created_at").order("created_at",{ascending:false}).limit(50),
      sb.from("hallway_assets").select("state",{count:"exact",head:true}).eq("state","removing").gte("attempts",5),
      sb.from("reports").select("id",{count:"exact",head:true}).match({status:"open",severity:"critical"})
        .lt("created_at",new Date(Date.now()-15*60_000).toISOString()),
    ]);
    if (jobs.error || alerts.error || stalled.error || critical.error) return failed();
    return json({ counts, job:jobs.data, alerts:alerts.data, stalled:stalled.count, critical:critical.count });
  }
  if (tab === "users") {
    let query = sb.from("profiles").select("id,username,display_name,avatar_color,avatar_url,avatar_status,is_admin,banned,strikes,muted_until",{count:"exact"});
    if (q) query = query.ilike("username","%" + q.replace(/[%_\\]/g,c => "\\" + c) + "%");
    const { data,error,count } = await query.order("username").range(start,end);
    return error ? failed() : json({ users:data, total:count });
  }
  if (tab === "audit") {
    const { data,error,count } = await sb.from("audit_log").select("id,actor_id,action,target,note,created_at",{count:"exact"})
      .order("created_at",{ascending:false}).order("id").range(start,end);
    if (error) return failed();
    // Omit legacy free-form notes, including removed message snippets.
    const { data:release, error:bad } = await sb.from("hallway_release").select("installed_at").eq("version",1).single();
    if (bad || !release) return failed();
    return json({ audit:data.map(row => ({...row,note:Date.parse(row.created_at) < Date.parse(release.installed_at) ? "" : row.note})),total:count });
  }
  if (tab === "images") {
    const { data,error,count } = await sb.from("messages").select("id,author_id,created_at,image_status",{count:"exact"})
      .match({image_status:"pending",deleted:false}).order("created_at").order("id").range(start,end);
    if (error) return failed();
    const jobs = data.length ? await sb.from("hallway_assets").select("message_id,attempts,next_at")
      .eq("state","pending").in("message_id",data.map(r => r.id)) : {data:[],error:null};
    if (jobs.error) return failed();
    const attempts = new Map(jobs.data?.map(a => [a.message_id,a.attempts]));
    return json({ images:data.map(m => ({ ...m, attempts: attempts.get(m.id) ?? 3 })),total:count });
  }
  const { data,error,count } = await sb.from("reports").select("*",{count:"exact"}).eq("status","open")
    .order("severity").order("created_at").order("id").range(start,end);
  if (error) return failed();
  const ids = data.filter(r => r.target_type === "message").map(r => r.target_id);
  const cases = ids.length ? await sb.rpc("hallway_cases_v1",{p_actor:uid,p_messages:ids}) : {data:[],error:null};
  if (cases.error) return failed();
  const messages = (cases.data ?? []).filter(Boolean).map((row: {id:string;author_id:string;content:string;image_status:string}) =>
    ({id:row.id,author_id:row.author_id,content:row.content,image_status:row.image_status}));
  return json({ reports:data, messages, total:count });
}
