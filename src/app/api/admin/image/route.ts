import { userFrom, profileOf, sbAdmin } from "@/lib/server/supabase";
import { json } from "@/lib/server/http";

/** A short-lived review link is issued only after the case read commits its audit event. */
export async function GET(req: Request) {
  const uid = await userFrom(req);
  const me = uid ? await profileOf(uid) : null;
  if (!me?.is_admin || me.banned) return json({ error: "Admins only." }, 403);
  const params = new URL(req.url).searchParams;
  const id = params.get("id");
  if (!id || !/^[0-9a-fA-F-]{36}$/.test(id)) return json({ error: "Bad id." }, 400);
  const sb = sbAdmin();
  const { data: m, error } = await sb.rpc("hallway_case_v1", {
    p_actor: uid, p_message: id, p_reason: params.get("reason") === "report" ? "report" : "pending",
  });
  if (error) return json({ error: "Couldn’t open this case." }, 503);
  if (!m?.image_url || m.image_status === "rejected") return json({ error: "Not available." }, 404);
  const { data } = await sb.storage.from("chat-images").createSignedUrl(m.image_url, 300);
  return data ? json({ url: data.signedUrl }) : json({ error: "Not available." }, 404);
}
