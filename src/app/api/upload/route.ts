import { userFrom, profileOf, sbAdmin } from "@/lib/server/supabase";
import { hit, tooMany, LIMITS } from "@/lib/server/ratelimit";
import { json, readJson } from "@/lib/server/http";

const MAX = 1_200_000; // bytes after client-side resize

export async function POST(req: Request) {
  const uid = await userFrom(req);
  const me = uid ? await profileOf(uid) : null;
  if (!uid || !me || me.banned) return json({ error: "Not allowed." }, 401);
  if (me.muted_until && me.muted_until > new Date().toISOString()) return json({ error: "You're muted." }, 403);
  const l = await hit(`upload:${uid}`, LIMITS.uploadPerHour, 3600);
  if (!l.ok) return tooMany(l.retryAfter, "You've shared a lot of images. Try again later.");
  const body = await readJson<{ dataUrl?: unknown }>(req, Math.ceil(MAX * 1.4) + 1000);
  if (!body.ok) return body.res;
  const m = typeof body.data.dataUrl === "string" ? body.data.dataUrl.match(/^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/) : null;
  if (!m) return json({ error: "Only images can be shared." }, 400);
  const bytes = Buffer.from(m[1], "base64");
  if (bytes.length > MAX) return json({ error: "Image too large." }, 413);
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) return json({ error: "Not a JPEG." }, 400);
  const path = `pending/${uid}/${crypto.randomUUID()}.jpg`;
  const { error } = await sbAdmin().storage.from("chat-images").upload(path, bytes, { contentType: "image/jpeg" });
  if (error) { console.error(`[upload] storage error: ${error.message}`); return json({ error: "Upload failed. Try again." }, 500); }
  return json({ path });
}
