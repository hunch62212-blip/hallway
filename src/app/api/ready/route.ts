import { sbAdmin } from "@/lib/server/supabase";
import { incident } from "@/lib/server/events";
import { json } from "@/lib/server/http";

export const dynamic = "force-dynamic";
const TTL = 10_000;
let last: { at: number; ok: boolean } | null = null;
let pending: Promise<boolean> | null = null;

/** Can this host actually serve people? Checks settings and the database contract (functions, grants, policies).
 *  /api/health stays a cheap liveness check, so a database outage never makes the two hosts swap back and forth. */
async function check() {
  if (last && Date.now() - last.at < TTL) return last.ok;
  pending ??= (async () => {
    let ok = false;
    // One slow reply is not an outage, so try twice before calling it one.
    for (let i = 0; i < 2 && !ok; i++) try {
      const { data, error } = await sbAdmin().rpc("hallway_ready_v1").abortSignal(AbortSignal.timeout(5000));
      ok = !error && data === true;
    } catch { /* missing settings or a timeout */ }
    if (!ok) incident("readiness");
    last = { at: Date.now(), ok };
    return ok;
  })().finally(() => { pending = null; });
  return pending;
}

export async function GET() {
  const ok = await check();
  return json({ ok, build: process.env.HALLWAY_BUILD, home: !!process.env.HOME_NODE }, ok ? 200 : 503);
}
