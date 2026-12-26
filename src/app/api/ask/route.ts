import { incident } from "@/lib/server/events";
import { ASK_BYTES } from "@/lib/ask";
import { route, status } from "@/lib/server/ai/router";
import { DEFAULT_MODELS } from "@/lib/server/ai/providers";
import { getSettings } from "@/lib/server/settings";
import { checkText } from "@/lib/filter";
import { userFrom, profileOf, sbAdmin } from "@/lib/server/supabase";
import { cleanTurns, enter, clientIp } from "@/lib/server/ai/guard";
import { hitAll, LIMITS } from "@/lib/server/ratelimit";
import { LIVE, DEMO_ALLOWED, readJson } from "@/lib/server/http";

export const maxDuration = 120;
const STREAM_MAX_MS = Number(process.env.AI_STREAM_MAX_MS || 90_000); // hard cap on one answer

/** One profile read covers both the ban check and the timeout check. */
async function who(req: Request): Promise<{ id: string; mutedUntil: string | null } | null> {
  if (!LIVE) { const id = DEMO_ALLOWED ? req.headers.get("x-demo-user") : null; return id ? { id, mutedUntil: null } : null; } // demo mode has no server auth: dev only
  const id = await userFrom(req); if (!id) return null;
  const p = await profileOf(id); return p && !p.banned ? { id, mutedUntil: p.muted_until ?? null } : null;
}

const fail = (error: string, status: number, retryAfter?: number, timeout?: number) =>
  Response.json({ error, ...(timeout ? { timeout } : {}) }, { status, headers: { "cache-control": "no-store", ...(retryAfter ? { "retry-after": String(retryAfter) } : {}) } });

/** Self-harm in the AI chat: flag for staff (no chat content is copied into the report), at most once per user per 6h. */
async function escalateSelfHarm(uid: string) {
  if (!LIVE) return;
  const { error } = await sbAdmin().rpc("hallway_ask_flag_v1", { p_actor: uid });
  if (error) throw new Error("Could not save report");
}

/** Every model a student can pick: configured providers the admin hasn't switched off, with the model name each one runs. */
export async function GET() {
  const st = await getSettings().catch(() => null);
  if (!st) return fail("Settings temporarily unavailable.", 503);
  const off = st.ai_disabled ?? [], names = st.ai_models ?? {};
  return Response.json({ providers: status().filter((p) => p.configured && !off.includes(p.id)).map(({ id, label, benchedFor }) => ({ id, label, model: names[id] || DEFAULT_MODELS[id] || "", up: benchedFor === 0 })) }, { headers: { "cache-control": "no-store" } });
}

export async function POST(req: Request) {
  if (process.env.AI_KILL_SWITCH === "1") return fail("Hallway Help is turned off right now.", 503);
  const me = await who(req);
  if (!me) return fail("Sign in first.", 401);
  const uid = me.id;
  const left = me.mutedUntil ? Math.ceil((Date.parse(me.mutedUntil) - Date.now()) / 1000) : 0;
  if (left > 0) return fail(`You're timed out for ${left} more second${left === 1 ? "" : "s"}.`, 429, left);
  const parsed = await readJson<{ messages?: unknown; pin?: unknown }>(req, ASK_BYTES);
  if (!parsed.ok) return parsed.res;
  const raw = parsed.data;
  const cleaned = cleanTurns(raw?.messages);
  // A regex hit alone is just a refusal: the patterns can misfire on normal questions, so they never add a strike or
  // a timeout. The model still answers everything else under the SECURITY rules, and chat messages that try to steer
  // the AI are judged by the moderation model (lib/actions.ts), which is where timeouts come from.
  if (!cleaned.ok) return fail(cleaned.error, cleaned.status);
  const turns = cleaned.turns;

  const check = checkText(turns.at(-1)!.content, { allowContact: true });
  if (check.selfHarm) {
    try { await escalateSelfHarm(uid); }
    catch {
      incident("safety_report");
      return fail("We couldn’t alert staff. Please reach out to a trusted adult now.", 503);
    }
  }
  if (!check.ok) return fail(check.reason ?? "That message isn't allowed.", 400);

  // Per-instance checks (burst gap, one stream per user, concurrency, injection lockout)…
  const ip = clientIp(req);
  const gate = enter(uid, ip);
  if (!gate.ok) return fail(gate.error, gate.status, gate.retryAfter);
  // …then shared limits that hold across every instance, including a hard site-wide daily ceiling.
  const lim = await hitAll([
    [`ai:user:h:${uid}`, LIMITS.aiUserPerHour, 3600],
    [`ai:user:d:${uid}`, LIMITS.aiUserPerDay, 86400],
    [`ai:ip:h:${ip}`, LIMITS.aiIpPerHour, 3600],
    ["ai:global:m", LIMITS.aiGlobalPerMin, 60],
    ["ai:global:d", LIMITS.aiGlobalPerDay, 86400],
  ], true);
  if (!lim.ok && lim.unavailable) { gate.release(); return fail("Help is temporarily unavailable. Try again soon.", 503, lim.retryAfter); }
  if (!lim.ok) { gate.release(); return fail("You've asked a lot of questions. Take a breather and try again soon.", 429, lim.retryAfter); }

  const enc = new TextEncoder();
  const stop = new AbortController();
  const signal = AbortSignal.any([req.signal, stop.signal, AbortSignal.timeout(STREAM_MAX_MS)]);
  signal.addEventListener("abort", gate.release, { once: true });
  const body = new ReadableStream({
    async start(ctl) {
      const send = (e: object) => { try { ctl.enqueue(enc.encode(`data: ${JSON.stringify(e)}\n\n`)); } catch {} };
      if (check.selfHarm) send({ type: "notice", text: "**If you're struggling, you're not alone.** Call or text **988** or text **HOME** to **741741** — free, 24/7. Talking to a trusted adult can help too.\n\n" });
      try { for await (const e of route(turns, signal, typeof raw.pin === "string" ? raw.pin.slice(0, 40) : undefined)) send(e); }
      catch { if (!signal.aborted) { incident("ai_failed"); send({ type: "error", message: "Something broke. Try again." }); } }
      finally { signal.removeEventListener("abort", gate.release); gate.release(); try { ctl.close(); } catch {} }
    },
    cancel() { stop.abort(); gate.release(); },
  });
  return new Response(body, { headers: { "content-type": "text/event-stream", "cache-control": "no-cache, no-transform", "x-content-type-options": "nosniff" } });
}
