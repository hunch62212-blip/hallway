import "server-only";

export type Turn = { role: "user" | "assistant"; content: string };
export interface StreamOpts { web: boolean; signal: AbortSignal }
/** Admin-set model names (from app_settings) that win over env vars and defaults. */
export const modelOverride: Record<string, string> = {};
export class ProviderError extends Error {
  constructor(msg: string, public cooldownMs: number) { super(msg); }
}
export interface Provider {
  id: string; label: string; web: boolean;
  configured(): boolean;
  stream(system: string, turns: Turn[], o: StreamOpts): AsyncGenerator<string>;
}

async function* lines(res: Response) {
  const reader = res.body!.getReader(); const dec = new TextDecoder(); let buf = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      if (buf.length > 1_000_000) throw new Error("Provider response exceeded the limit");
      let i; while ((i = buf.indexOf("\n")) >= 0) { yield buf.slice(0, i).trim(); buf = buf.slice(i + 1); }
    }
    buf += dec.decode();
    if (buf.trim()) yield buf.trim();
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
const untilMidnightPT = () => {
  const now = new Date(); const pt = new Date(now.toLocaleString("en-US", { timeZone: "America/Los_Angeles" }));
  const next = new Date(pt); next.setHours(24, 0, 0, 0); return next.getTime() - pt.getTime();
};
function httpError(name: string, status: number, body: string): ProviderError {
  if (status === 429) return new ProviderError(`${name} rate limited`, /per ?day|daily|PerDay/i.test(body) ? untilMidnightPT() : 65_000);
  if (status === 401 || status === 403) return new ProviderError(`${name} key rejected`, 30 * 60_000);
  return new ProviderError(`${name} error ${status}`, status >= 500 ? 30_000 : 5 * 60_000);
}

/* Google Gemini (REST, streaming). Free tier: limits are per project per day/minute. */
export const gemini: Provider = {
  id: "gemini", label: "Gemini", web: true,
  configured: () => !!process.env.GEMINI_API_KEY,
  async *stream(system, turns, o) {
    const model = modelOverride.gemini || process.env.GEMINI_MODEL || "gemini-3.5-flash";
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent?alt=sse`, {
      method: "POST", signal: o.signal,
      headers: { "content-type": "application/json", "x-goog-api-key": process.env.GEMINI_API_KEY! },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: turns.map((t) => ({ role: t.role === "assistant" ? "model" : "user", parts: [{ text: t.content }] })),
        generationConfig: { maxOutputTokens: 2048, temperature: 0.4 },
        safetySettings: ["HARM_CATEGORY_HARASSMENT", "HARM_CATEGORY_HATE_SPEECH", "HARM_CATEGORY_SEXUALLY_EXPLICIT", "HARM_CATEGORY_DANGEROUS_CONTENT"].map((category) => ({ category, threshold: "BLOCK_LOW_AND_ABOVE" })),
        ...(o.web ? { tools: [{ google_search: {} }] } : {}),
      }),
    });
    if (!res.ok) throw httpError("Gemini", res.status, await res.text());
    for await (const l of lines(res)) {
      if (!l.startsWith("data:")) continue;
      const j = JSON.parse(l.slice(5));
      const c = j.candidates?.[0];
      if (c?.finishReason === "SAFETY") { yield "\n\nI can't help with that one."; return; }
      for (const p of c?.content?.parts ?? []) if (p.text && !p.thought) yield p.text as string;
      if (c?.finishReason) return; // Gemini can hold the connection open after the answer ends
    }
  },
};

/* Any OpenAI-compatible API (used for Groq). One key per provider — no account rotation. */
function openAICompatible(id: string, label: string, env: { key: string; base: string; model: string }, defaults: { base: string; model: string }, webTool?: object): Provider {
  return {
    id, label, web: !!webTool,
    configured: () => !!process.env[env.key],
    async *stream(system, turns, o) {
      const res = await fetch(`${process.env[env.base] || defaults.base}/chat/completions`, {
        method: "POST", signal: o.signal,
        headers: { "content-type": "application/json", authorization: `Bearer ${process.env[env.key]}` },
        body: JSON.stringify({ model: modelOverride[id] || process.env[env.model] || defaults.model, stream: true, max_completion_tokens: 2048, ...(webTool && o.web ? { tools: [webTool], tool_choice: "auto" } : {}), messages: [{ role: "system", content: system }, ...turns] }),
      });
      if (!res.ok) throw httpError(label, res.status, await res.text());
      for await (const l of lines(res)) {
        if (l === "data: [DONE]") return;
        if (!l.startsWith("data:")) continue;
        const t = JSON.parse(l.slice(5)).choices?.[0]?.delta?.content;
        // Drop citation markers like 【3†L8-L10】 that browsing models add.
        if (t) yield (t as string).replace(/【[^】]*】/g, "");
      }
    },
  };
}
export const groq = openAICompatible("groq", "Groq", { key: "GROQ_API_KEY", base: "GROQ_BASE_URL", model: "GROQ_MODEL" }, { base: "https://api.groq.com/openai/v1", model: "openai/gpt-oss-120b" }, { type: "browser_search" });

export const DEFAULT_MODELS: Record<string, string> = {
  gemini: process.env.GEMINI_MODEL || "gemini-3.5-flash", groq: process.env.GROQ_MODEL || "openai/gpt-oss-120b",
};
/** Hallway uses Gemini and Groq only (owner's decision). */
export const PROVIDERS: Record<string, Provider> = { gemini, groq };
