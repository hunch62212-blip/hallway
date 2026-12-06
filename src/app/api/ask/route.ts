import { after } from "next/server";
import { route, status } from "@/lib/server/ai/router";
import { DEFAULT_MODELS } from "@/lib/server/ai/providers";
import { getSettings } from "@/lib/server/settings";
import { checkText } from "@/lib/filter";
import { userFrom, profileOf, sbAdmin } from "@/lib/server/supabase";
import { cleanTurns, enter, clientIp } from "@/lib/server/ai/guard";
import { hit, hitAll, LIMITS } from "@/lib/server/ratelimit";
import { LIVE, DEMO_ALLOWED } from "@/lib/server/http";

const MAX_BODY = 60_000;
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
  const once = await hit(`selfharm-flag:${uid}`, 1, 6 * 3600);
  if (!once.ok) return;
  const { error } = await sbAdmin().from("reports").insert({
    reporter_id: "system", target_type: "user", target_id: uid, reason: "Possible self-harm — check in with this student",
    details: "Flagged automatically from Hallway Help (AI chat). Message content is not copied here.", severity: "critical", status: "open", auto: true,
  });
  if (error) console.error(`[ask] self-harm escalation failed: ${error.code}`);
}

/** Every model a student can pick: configured providers the admin hasn't switched off, with the model name each one runs. */
export async function GET() {
  const st = await getSettings().catch(() => ({} as Awaited<ReturnType<typeof getSettings>>));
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
  if (Number(req.headers.get("content-length") || 0) > MAX_BODY) return fail("That message is too long.", 413);

  let raw: { messages?: unknown; pin?: unknown };
  try { const t = await req.text(); if (t.length > MAX_BODY) return fail("That message is too long.", 413); raw = JSON.parse(t); }
  catch { return fail("Bad request.", 400); }

  const cleaned = cleanTurns(raw?.messages);
  // A regex hit alone is just a refusal: the patterns can misfire on normal questions, so they never add a strike or
  // a timeout. The model still answers everything else under the SECURITY rules, and chat messages that try to steer
  // the AI are judged by the moderation model (lib/actions.ts), which is where timeouts come from.
  if (!cleaned.ok) return fail(cleaned.error, cleaned.status);
  const turns = cleaned.turns;

  const check = checkText(turns.at(-1)!.content, { allowContact: true });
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
  ]);
  if (!lim.ok) { gate.release(); return fail("You've asked a lot of questions. Take a breather and try again soon.", 429, lim.retryAfter); }

  // Staff flag runs after the response starts, so it never delays the answer.
  if (check.selfHarm) after(() => escalateSelfHarm(uid));

  const enc = new TextEncoder();
  const signal = AbortSignal.any([req.signal, AbortSignal.timeout(STREAM_MAX_MS)]);
  const body = new ReadableStream({
    async start(ctl) {
      const send = (e: object) => { try { ctl.enqueue(enc.encode(`data: ${JSON.stringify(e)}\n\n`)); } catch {} };
      if (check.selfHarm) send({ type: "notice", text: "**If you're struggling, you're not alone.** Call or text **988** or text **HOME** to **741741** — free, 24/7. Talking to a trusted adult can help too.\n\n" });
      try { for await (const e of route(turns, signal, typeof raw.pin === "string" ? raw.pin.slice(0, 40) : undefined)) send(e); }
      catch (e) { send({ type: "error", message: "Something broke. Try again." }); console.error(`[ask] stream failed: ${(e as Error).message}`); }
      finally { gate.release(); try { ctl.close(); } catch {} }
    },
    cancel() { gate.release(); },
  });
  return new Response(body, { headers: { "content-type": "text/event-stream", "cache-control": "no-cache, no-transform", "x-content-type-options": "nosniff" } });
}
