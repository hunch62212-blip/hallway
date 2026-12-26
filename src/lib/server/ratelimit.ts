import "server-only";
import { sbAdmin } from "./supabase";

import { incident } from "./events";
import { DEMO_ALLOWED } from "./http";

/** Shared fixed-window limiter. Billable requests stop if Postgres cannot confirm a reservation. */
export type Limit = { ok: true } | { ok: false; retryAfter: number; unavailable?: boolean };

const mem = new Map<string, { w: number; n: number; expires: number }>();
let lastAlert = 0;
const unavailable: Limit = { ok: false, retryAfter: 30, unavailable: true };

function memHit(key: string, limit: number, windowSec: number): Limit {
  const now = Date.now(), w = Math.floor(now / (windowSec * 1000));
  if (mem.size >= 10_000) {
    for (const [k, v] of mem) if (v.expires <= now) mem.delete(k);
    if (mem.size >= 10_000 && !mem.has(key)) return unavailable;
  }
  const cur = mem.get(key);
  const n = cur && cur.w === w ? cur.n + 1 : 1;
  mem.set(key, { w, n, expires: (w + 1) * windowSec * 1000 });
  return n <= limit ? { ok: true } : { ok: false, retryAfter: Math.max(1, Math.ceil(((w + 1) * windowSec * 1000 - now) / 1000)) };
}

export async function hit(key: string, limit: number, windowSec: number, strict = false): Promise<Limit> {
  if (DEMO_ALLOWED) return memHit(key, limit, windowSec);
  try {
    const { data, error } = await sbAdmin().rpc("rl_hit", { p_key: key, p_limit: limit, p_window_s: windowSec });
    if (error) throw new Error(error.message);
    if (typeof data !== "boolean") throw new Error("unexpected rl_hit result");
    if (data) return { ok: true };
    const ms = windowSec * 1000;
    return { ok: false, retryAfter: Math.max(1, Math.ceil((ms - (Date.now() % ms)) / 1000)) };
  } catch {
    if (Date.now() - lastAlert > 60_000) { lastAlert = Date.now(); incident("quota_unavailable"); }
    return strict || process.env.NODE_ENV === "production" ? unavailable : memHit(key, limit, windowSec);
  }
}

/** Checks several limits in order; returns the first that is exceeded. */
export async function hitAll(rules: [key: string, limit: number, windowSec: number][], strict = false): Promise<Limit> {
  for (const [k, l, w] of rules) { const r = await hit(k, l, w, strict); if (!r.ok) return r; }
  return { ok: true };
}

export const tooMany = (retryAfter: number, error = "Too many requests. Try again soon.") =>
  Response.json({ ok: false, error }, { status: 429, headers: { "retry-after": String(retryAfter) } });

const num = (k: string, d: number) => {
  const n = Number(process.env[k] || d);
  return Number.isSafeInteger(n) && n >= 0 && n <= 2_147_483_647 ? n : d;
};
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

export const DAILY: Record<string, number> = {
  gemini: num("GEMINI_DAILY_LIMIT", 240),
  groq: num("GROQ_DAILY_LIMIT", LIMITS.aiGlobalPerDay),
  moderation: num("GEMINI_MOD_DAILY_LIMIT", LIMITS.aiGlobalPerDay),
};

/** Reserve again for each provider fallback. The dedicated moderation key has its own budget.
 * Groq uses one key across both flows. Keep the same shared key for both. */
export async function reserveProvider(id: string) {
  if (!Object.hasOwn(DAILY, id)) return false;
  const reserved = await hitAll([
    ["provider:d:" + id, DAILY[id], 86400],
    ["provider:all:d", num("AI_PROVIDER_ATTEMPTS_PER_DAY", LIMITS.aiGlobalPerDay), 86400],
  ], true);
  return reserved.ok;
}
