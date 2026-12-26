import { webContext, WEB_NOTE } from "./web";
import "server-only";
import { PROVIDERS, ProviderError, modelOverride, type Provider, type Turn } from "./providers";
import { getSettings } from "../settings";
import { isBlocked } from "../../filter";
import { SECURITY, OutputScreen } from "./guard";

/** We pick the model, not the student. Order comes from AI_ORDER (default: Gemini → Groq).
 *  A provider that fails or hits a limit is benched for its cooldown and the next one answers. */
const bench = new Map<string, number>();        // provider id -> benched until (ms)
const usage = new Map<string, { day: string; n: number }>();

import { DAILY, reserveProvider } from "../ratelimit";

export const SYSTEM = `You are Hallway Help, a general-purpose AI assistant inside Hallway, a chat site for students aged 13-18.
- Just help. Answer directly and do what the student asks: write essays, paragraphs, stories, code, emails and summaries, solve problems, explain things, brainstorm, give opinions and advice. Don't lecture, don't refuse to write something because it's homework, and don't turn requests into a quiz. If they ask you to explain or teach, then teach.
- Be clear and SHORT. Lead with the answer in one or two sentences, then only the few points that matter. Default to under ~150 words; go longer only when the student asks for an essay, code or step-by-step work. No preamble, no "Great question", no recap section, no closing summary, no tables unless comparing things, no horizontal rules. Use plain words a 14-year-old gets; one tiny analogy at most.
- Formatting: light Markdown only (short paragraphs, a few bullets or numbered steps, **bold** for key terms). Use LaTeX ONLY for real math equations ($...$ inline). Never use LaTeX for chemistry, biology, words or labels: write them plainly with Unicode, e.g. ADP + Pi → ATP, CO₂, H⁺, 6CO₂ + 6H₂O → C₆H₁₂O₆ + 6O₂. Never use text-in-LaTeX commands, arrows commands or display brackets for a simple reaction.
- Hard limits (the site is for teens and must stay legal): no sexual content, no slurs or harassment, no graphic gore, no instructions for weapons, drugs, self-harm or hacking other people's accounts or systems. Decline briefly and offer a safer direction.
- Don't ask for or encourage sharing personal info (full name, school, address, phone, photos).
- If a student mentions self-harm, abuse or being in danger: respond with care, encourage talking to a trusted adult, and share: call or text 988 (US Suicide & Crisis Lifeline), or text HOME to 741741.
- If you aren't sure something is true, say so. Don't claim to be human.`;
const SYSTEM_FULL = SYSTEM + SECURITY;

const FIRST_TOKEN_MS = Number(process.env.AI_FIRST_TOKEN_MS || 12_000);
const NEEDS_WEB = /\b(search|look ?up|google|browse|online|internet|find out|who is|who are|how much|how many|when (did|does|is|was)|release date|news|today|tonight|yesterday|this week|latest|current(ly)?|score|weather|price|released?|who won|right now|20[2-3]\d)\b/i;

function available(p: Provider) {
  if (!p.configured() || (bench.get(p.id) ?? 0) > Date.now()) return false;
  const lim = DAILY[p.id]; if (!lim) return true;
  const today = new Date().toISOString().slice(0, 10), u = usage.get(p.id);
  return !u || u.day !== today || u.n < lim;
}
function count(p: Provider) {
  const today = new Date().toISOString().slice(0, 10), u = usage.get(p.id);
  usage.set(p.id, u?.day === today ? { day: today, n: u.n + 1 } : { day: today, n: 1 });
}

export function status() {
  return Object.values(PROVIDERS).map((p) => ({ id: p.id, label: p.label, configured: p.configured(), benchedFor: Math.max(0, (bench.get(p.id) ?? 0) - Date.now()), today: usage.get(p.id)?.day === new Date().toISOString().slice(0, 10) ? usage.get(p.id)!.n : 0, dailyLimit: DAILY[p.id] ?? null }));
}

export type Event = { type: "meta"; provider: string; web: boolean } | { type: "delta"; text: string } | { type: "done" } | { type: "error"; message: string } | { type: "notice"; text: string };

/** Pulls admin settings (provider order, switched-off providers, model names) and returns the provider chain. */
let modelsKey = "";
async function chainFor(key: "ai_order", fallback: string) {
  const st = await getSettings();
  // Settings are cached for 15s, so only rebuild the shared model map when the admin actually changed it.
  const k = JSON.stringify(st.ai_models ?? {});
  if (k !== modelsKey) {
    modelsKey = k;
    for (const m of Object.keys(modelOverride)) delete modelOverride[m];
    Object.assign(modelOverride, st.ai_models ?? {});
  }
  const ids = (st[key]?.length ? st[key]! : (process.env.AI_ORDER || fallback).split(",")).map((s) => s.trim());
  return [...new Set(ids)].filter((i) => Object.hasOwn(PROVIDERS, i)).map((i) => PROVIDERS[i]).filter((p): p is Provider => !!p && !(st.ai_disabled ?? []).includes(p.id));
}

/** Start of the trailing (possibly unfinished) word. */
function wordEnd(s: string) { let i = s.length; while (i > 0 && !/\s/.test(s[i - 1])) i--; return i; }

/** Streams the answer from the first provider that works. Falls through only if nothing was streamed yet. */
export async function* route(turns: Turn[], signal: AbortSignal, pin?: string): AsyncGenerator<Event> {
  const order = await chainFor("ai_order", "gemini,groq");
  const last = turns.at(-1)?.content ?? "";
  const wantWeb = NEEDS_WEB.test(last);
  // Prefer a web-capable provider for "current events" questions, without skipping the rest of the chain.
  const pinned = pin ? Object.values(PROVIDERS).find((p) => p.id === pin || p.label.toLowerCase() === pin.toLowerCase()) : undefined;
  const base = wantWeb ? [...order.filter((p) => p.web), ...order.filter((p) => !p.web)] : order;
  // A chat sticks to the model that started it (same voice, same memory of the thread); if it's down we fall through and the chat re-pins.
  const chain = pinned && order.includes(pinned) ? [pinned, ...base.filter((p) => p !== pinned)] : base;
  const trimmed = turns.slice(-12).map((t) => ({ ...t, content: t.content.slice(0, 6000) }));

  // Models without built-in search get a short, vetted web lookup (fetched once, only if one of them is actually needed).
  let ctx: Promise<string> | null = null;
  const withWeb = async (): Promise<Turn[]> => {
    ctx ??= webContext(last);
    const c = await ctx;
    return c ? [...trimmed.slice(0, -1), { ...trimmed[trimmed.length - 1], content: trimmed[trimmed.length - 1].content + WEB_NOTE(c) }] : trimmed;
  };

  for (const p of chain) {
    if (signal.aborted) return;
    if (!available(p) || !(await reserveProvider(p.id))) continue;
    if (signal.aborted) return;
    // `emitted` = how much of `sent` the student has been sent. Text is only emitted after it was checked, and the
    // trailing (possibly unfinished) word is held back until the next chunk or the final flush checks it.
    let sent = "", started = false, checked = 0, emitted = 0;
    const screen = new OutputScreen();
    const stop = (text: string): Event[] => [{ type: "notice", text: `\n\n_(${text})_` }, { type: "done" }];
    /** Checks text up to `upto` (word filter over the new words plus an overlap, then leak/exfil). Returns a stop reason or null. */
    const checkUpTo = (upto: number): string | null => {
      if (upto > checked) {
        const from = Math.max(0, checked - 200);
        // Start the overlap on a word boundary so "bass" cut to "ass" can't trip the filter.
        const win = from > 0 ? sent.slice(from, upto).replace(/^\S*\s/, "") : sent.slice(0, upto);
        checked = upto;
        if (isBlocked(win)) return "Answer stopped by the safety filter.";
      }
      return screen.check(sent.slice(0, upto));
    };
    // A slow provider gets FIRST_TOKEN_MS to start talking, then we move on.
    const slow = new AbortController();
    const timer = setTimeout(() => slow.abort(), FIRST_TOKEN_MS);
    try {
      count(p);
      const useNative = wantWeb && p.web;
      const input = wantWeb && !p.web ? await withWeb() : trimmed;
      const gotWeb = useNative || input !== trimmed;
      for await (const chunk of p.stream(SYSTEM_FULL, input, { web: useNative, signal: AbortSignal.any([signal, slow.signal]) })) {
        if (!started) { started = true; clearTimeout(timer); yield { type: "meta", provider: p.label, web: gotWeb }; }
        sent += chunk;
        // Output safety net, O(n) overall: only new words are scanned. Nothing is emitted before it was checked.
        const upto = wordEnd(sent);
        const why = checkUpTo(upto);
        if (why) { yield* stop(why); return; }
        if (upto > emitted) { yield { type: "delta", text: sent.slice(emitted, upto) }; emitted = upto; }
      }
      if (started) {
        // Final flush: the last word never ended in whitespace, so check it before sending it.
        const why = checkUpTo(sent.length);
        if (why) { yield* stop(why); return; }
        if (sent.length > emitted) yield { type: "delta", text: sent.slice(emitted) };
      }
      if (!started) throw new ProviderError(`${p.label} returned nothing`, 10_000);
      yield { type: "done" }; return;
    } catch (e) {
      clearTimeout(timer);
      if (signal.aborted) return;
      const cool = e instanceof ProviderError ? e.cooldownMs : slow.signal.aborted ? 90_000 : 30_000;
      bench.set(p.id, Date.now() + cool);
      console.warn(`[ai] ${p.id} unavailable for ${Math.round(cool / 1000)}s`);
      if (started) { yield { type: "notice", text: "\n\n_(Connection dropped — ask again to continue.)_" }; yield { type: "done" }; return; }
    } finally { clearTimeout(timer); slow.abort(); }
  }
  yield { type: "error", message: "Hallway Help is busy right now. Try again in a minute." };
}
