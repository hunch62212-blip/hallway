import { moderateImage } from "@/lib/server/moderate";
import { DEMO_ALLOWED, json, readJson } from "@/lib/server/http";
import { hit, tooMany } from "@/lib/server/ratelimit";
import { clientIp } from "@/lib/server/ai/guard";

// Demo mode only (images live in the browser). Supabase mode moderates server-side in /api/action.
// Disabled on live/production deployments: it calls a paid API and demo mode has no server-side auth.
export async function POST(req: Request) {
  if (!DEMO_ALLOWED) return json({ error: "Not found." }, 404);
  const l = await hit(`modimg:${clientIp(req)}`, 20, 3600);
  if (!l.ok) return tooMany(l.retryAfter);
  const body = await readJson<{ dataUrl?: string }>(req, 2_100_000);
  if (!body.ok) return body.res;
  const m = body.data.dataUrl?.match(/^data:(image\/(?:jpeg|png|webp));base64,(.+)$/);
  if (!m) return json({ error: "bad image" }, 400);
  if (m[2].length > 1_500_000) return json({ error: "too large" }, 413);
  return json(await moderateImage(m[2], m[1] as "image/jpeg"));
}
