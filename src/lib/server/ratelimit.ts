import "server-only";
import { sbAdmin } from "./supabase";

/** Shared fixed-window rate limiter.
 *  Primary store: Postgres (`rl_hit` in supabase/migrations/002_security.sql), so limits hold across every
 *  Vercel instance. If the function is missing or Supabase is unreachable it falls back to a per-instance
 *  in-memory counter and logs once, so the site keeps working but you should fix the store. */

export type Limit = { ok: true } | { ok: false; retryAfter: number };

const mem = new Map<string, { w: number; n: number }>();
let warned = false;

function memHit(key: string, limit: number, windowSec: number): Limit {
  const now = Date.now(), w = Math.floor(now / (windowSec * 1000));
  if (mem.size > 50_000) for (const [k, v] of mem) if (v.w !== w) mem.delete(k);
  const cur = mem.get(key);
  const n = cur && cur.w === w ? cur.n + 1 : 1;
  mem.set(key, { w, n });
  return n <= limit ? { ok: true } : { ok: false, retryAfter: Math.max(1, Math.ceil(((w + 1) * windowSec * 1000 - now) / 1000)) };
}

export async function hit(key: string, limit: number, windowSec: number): Promise<Limit> {
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY || !process.env.NEXT_PUBLIC_SUPABASE_URL) return memHit(key, limit, windowSec);
  try {
    // Matches public.rl_hit(p_key, p_limit, p_window_s) → boolean in supabase/migrations/…_core.sql (fixed windows on epoch).
    const { data, error } = await sbAdmin().rpc("rl_hit", { p_key: key, p_limit: limit, p_window_s: windowSec });
    if (error) throw new Error(error.message);
    if (typeof data !== "boolean") throw new Error("unexpected rl_hit result");
    if (data) return { ok: true };
    const ms = windowSec * 1000;
    return { ok: false, retryAfter: Math.max(1, Math.ceil((ms - (Date.now() % ms)) / 1000)) };
  } catch (e) {
    if (!warned) { warned = true; console.error(`[ratelimit] shared store unavailable, using per-instance memory: ${(e as Error).message}`); }
    return memHit(key, limit, windowSec);
  }
}

/** Checks several limits in order; returns the first that is exceeded. */
export async function hitAll(rules: [key: string, limit: number, windowSec: number][]): Promise<Limit> {
  for (const [k, l, w] of rules) { const r = await hit(k, l, w); if (!r.ok) return r; }
  return { ok: true };
}

export const tooMany = (retryAfter: number, error = "Too many requests. Try again soon.") =>
  Response.json({ ok: false, error }, { status: 429, headers: { "retry-after": String(retryAfter) } });

const num = (k: string, d: number) => Number(process.env[k] || d);
export const LIMITS = {
  actionPerMin: num("RL_ACTION_PER_MIN", 60),
  invitePerHour: num("RL_INVITE_USE_PER_HOUR", 20),
  inviteLookPerHour: num("RL_INVITE_LOOK_PER_HOUR", 300), // per IP; a whole school can share one
  uploadPerHour: num("RL_UPLOAD_PER_HOUR", 30),
  profilePerHour: num("RL_PROFILE_PER_HOUR", 5),
  signupIpPerHour: num("RL_SIGNUP_IP_PER_HOUR", 30), // new profiles per network; a class can sign up together
  signupIpPerDay: num("RL_SIGNUP_IP_PER_DAY", 100),
  historyPerHour: num("RL_HISTORY_PER_HOUR", 200),
  ytPerHour: num("RL_YT_PER_HOUR", 60),
  aiUserPerHour: num("AI_USER_PER_HOUR", 30),
  aiUserPerDay: num("AI_USER_PER_DAY", 120),
  aiIpPerHour: num("AI_IP_PER_HOUR", 200),
  aiGlobalPerMin: num("AI_GLOBAL_PER_MIN", 30),
  aiGlobalPerDay: num("AI_GLOBAL_PER_DAY", 3000), // hard site-wide spend ceiling
};
