import { userFrom, profileOf, sbAdmin } from "@/lib/server/supabase";
import { hit, tooMany, LIMITS } from "@/lib/server/ratelimit";
import { json, readJson } from "@/lib/server/http";

import { cleanJpeg, IMAGE_MAX_BYTES as MAX } from "@/lib/server/image";
import { incident } from "@/lib/server/events";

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
  const jpeg = await cleanJpeg(bytes);
  if (!jpeg) return json({ error: "Use a valid JPEG under 16 megapixels." }, 400);
  const path = `pending/${uid}/${crypto.randomUUID()}.jpg`;
  const sb = sbAdmin();
  const { error: reservation } = await sb.from("hallway_assets").insert({ path, owner_id: uid });
  if (reservation) { incident("storage_failed", reservation.code); return json({ error: "Upload unavailable." }, 503); }
  const { error } = await sb.storage.from("chat-images").upload(path, jpeg, { contentType: "image/jpeg" });
  if (error) { incident("storage_failed"); return json({ error: "Upload failed. Try again." }, 500); }
  return json({ path });
}
