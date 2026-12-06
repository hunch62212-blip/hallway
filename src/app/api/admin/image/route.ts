import { userFrom, profileOf, sbAdmin } from "@/lib/server/supabase";
import { json } from "@/lib/server/http";

/** Admin-only: a short-lived signed URL for any chat image (pending ones included), for the image review queue. */
export async function GET(req: Request) {
  const uid = await userFrom(req);
  const me = uid ? await profileOf(uid) : null;
  if (!me?.is_admin || me.banned) return json({ error: "Admins only." }, 403);

  const id = new URL(req.url).searchParams.get("id");
  if (!id || !/^[0-9a-fA-F-]{36}$/.test(id)) return json({ error: "Bad id." }, 400);
  const sb = sbAdmin();
  const { data: m } = await sb.from("messages").select("image_url").eq("id", id).maybeSingle();
  if (!m?.image_url) return json({ error: "Not found." }, 404);
  const { data } = await sb.storage.from("chat-images").createSignedUrl(m.image_url, 300);
  return data ? json({ url: data.signedUrl }) : json({ error: "Not found." }, 404);
}
