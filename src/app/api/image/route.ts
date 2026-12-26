import { NextResponse } from "next/server";
import { userFrom, profileOf, sbAdmin } from "@/lib/server/supabase";

// Images are never public. Approved ones get a short-lived signed URL, returned as JSON ({ url }) so the client can call
// this with its Authorization header (an <img src> can't send one) and then render the signed URL.
export async function GET(req: Request) {
  const id = new URL(req.url).searchParams.get("id");
  const uid = await userFrom(req);
  if (!uid) return new NextResponse(null, { status: 401 });
  if (!id || !/^[0-9a-fA-F-]{36}$/.test(id)) return new NextResponse(null, { status: 400 });
  const sb = sbAdmin();
  const { data: m } = await sb.from("messages").select("image_url,image_status,channel_id,convo_id").eq("id", id).eq("deleted", false).maybeSingle();
  if (!m?.image_url) return new NextResponse(null, { status: 404 });
  const me = await profileOf(uid);
  if (!me || me.banned) return new NextResponse(null, { status: 403 });
  let allowed = false;
  if (m.image_status === "approved") {
    if (m.channel_id) {
      const { data: ch } = await sb.from("channels").select("server_id").eq("id", m.channel_id).maybeSingle();
      allowed = !!ch && !!(await sb.from("members").select("id").match({ server_id: ch.server_id, user_id: uid }).maybeSingle()).data;
    } else allowed = !!(await sb.from("convo_members").select("id").match({ convo_id: m.convo_id, user_id: uid }).maybeSingle()).data;
  }
  if (!allowed) return new NextResponse(null, { status: 403 });
  const { data } = await sb.storage.from("chat-images").createSignedUrl(m.image_url, 900);
  return data ? NextResponse.json({ url: data.signedUrl }, { headers: { "cache-control": "private, no-store" } }) : new NextResponse(null, { status: 404 });
}
