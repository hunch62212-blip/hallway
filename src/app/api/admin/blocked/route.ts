import { userFrom, profileOf, sbAdmin } from "@/lib/server/supabase";
import { json } from "@/lib/server/http";

/** Admin-only list of everything the word filter stopped. Newest first, 100 per page (?before=<id> for the next page). */
export async function GET(req: Request) {
  const uid = await userFrom(req);
  const me = uid ? await profileOf(uid) : null;
  if (!me?.is_admin || me.banned) return json({ error: "Admins only." }, 403);

  const u = new URL(req.url);
  const before = Number(u.searchParams.get("before")) || null;
  const category = u.searchParams.get("category");
  const user = u.searchParams.get("user")?.trim().toLowerCase().replace(/^@/, "");
  const q = u.searchParams.get("q")?.trim().slice(0, 100);

  // Usernames are stored lowercased, so an exact eq match avoids ilike wildcards (% and _) entirely.
  let userIds: string[] | null = null;
  if (user) {
    const { data: ps } = await sbAdmin().from("profiles").select("id").eq("username", user).limit(5);
    if (!ps?.length) return json({ rows: [], profiles: {}, channels: {}, total: 0 });
    userIds = ps.map((p) => p.id);
  }
  // Same filters for the page and the total, so "total" matches what the admin is looking at.
  const like = q ? `%${q.replace(/[%_\\]/g, (c) => "\\" + c)}%` : null;
  let query = sbAdmin().from("blocked_messages").select("id,user_id,kind,content,category,term,channel_id,convo_id,created_at").order("id", { ascending: false }).limit(100);
  let total = sbAdmin().from("blocked_messages").select("id", { count: "exact", head: true });
  if (category && category !== "all") { query = query.eq("category", category); total = total.eq("category", category); }
  if (like) { query = query.ilike("content", like); total = total.ilike("content", like); }
  if (userIds) { query = query.in("user_id", userIds); total = total.in("user_id", userIds); }
  if (before) query = query.lt("id", before);
  const [{ data, error }, { count }] = await Promise.all([query, total]);
  if (error) return json({ error: error.message }, 500);

  const ids = [...new Set((data ?? []).map((r) => r.user_id).filter(Boolean))];
  const chans = [...new Set((data ?? []).map((r) => r.channel_id).filter(Boolean))];
  const [{ data: profs }, { data: chs }] = await Promise.all([
    ids.length ? sbAdmin().from("profiles").select("id,username,display_name,avatar_color,muted_until,strikes").in("id", ids) : Promise.resolve({ data: [] }),
    chans.length ? sbAdmin().from("channels").select("id,name,server_id").in("id", chans) : Promise.resolve({ data: [] }),
  ]);
  return json({
    rows: data ?? [], total: count ?? 0,
    profiles: Object.fromEntries((profs ?? []).map((p) => [p.id, p])),
    channels: Object.fromEntries((chs ?? []).map((c) => [c.id, c])),
  });
}
