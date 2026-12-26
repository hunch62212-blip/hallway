import { z } from "zod";
import { profileOf, sbAdmin, userFrom } from "@/lib/server/supabase";
import { json } from "@/lib/server/http";
import { hit, tooMany } from "@/lib/server/ratelimit";

const PAGE = 200;
const Query = z.object({ table: z.enum(["messages","members"]), after: z.guid().optional() });

/** The user id always comes from the verified session. Page independently of the browser's room cache. */
export async function GET(req: Request) {
  const actor = await userFrom(req);
  if (!actor) return json({},401);
  const profile = await profileOf(actor);
  if (!profile || profile.banned) return json({},403);
  const parsed = Query.safeParse(Object.fromEntries(new URL(req.url).searchParams));
  if (!parsed.success) return json({error:"Invalid export request."},400);
  const limit = await hit("export:" + actor, 120, 60);
  if (!limit.ok) return tooMany(limit.retryAfter);
  const { table, after } = parsed.data;
  let query = sbAdmin().from(table).select("*").eq(table === "messages" ? "author_id" : "user_id", actor)
    .order("id").limit(PAGE + 1);
  if (after) query = query.gt("id", after);
  const { data, error } = await query;
  if (error || !data) return json({error:"Export unavailable."},503);
  return json({ rows:data.slice(0,PAGE), next:data.length > PAGE ? data[PAGE-1].id : null });
}
