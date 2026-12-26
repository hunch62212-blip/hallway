import "server-only";
import { reserveProvider } from "../ratelimit";

/** Gemini client used ONLY for moderation (flagged messages + images). It has its own key, GEMINI_MOD_API_KEY,
 *  so moderation never eats the chatbot's quota and the chatbot never touches this key. */
export const modConfigured = () => !!process.env.GEMINI_MOD_API_KEY;

export type ModPart = { text: string } | { inlineData: { mimeType: string; data: string } };

/** One non-streaming call that returns parsed JSON, or null on any failure. `blocked` is true when Gemini itself
 *  refused to look at the input (a strong "bad" signal for moderation). */
export async function modJson(system: string, parts: ModPart[], schema: object, timeoutMs: number): Promise<{ json: unknown | null; blocked: boolean }> {
  if (!modConfigured() || !(await reserveProvider("moderation"))) return { json: null, blocked: false };
  const model = process.env.GEMINI_MOD_MODEL || "gemini-3.5-flash-lite";
  try {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: "POST", signal: AbortSignal.timeout(timeoutMs),
      headers: { "content-type": "application/json", "x-goog-api-key": process.env.GEMINI_MOD_API_KEY! },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: "user", parts }],
        generationConfig: { temperature: 0, maxOutputTokens: 300, responseMimeType: "application/json", responseSchema: schema },
        // We are classifying harmful content, so don't let Gemini's own filters swallow it silently.
        safetySettings: ["HARM_CATEGORY_HARASSMENT", "HARM_CATEGORY_HATE_SPEECH", "HARM_CATEGORY_SEXUALLY_EXPLICIT", "HARM_CATEGORY_DANGEROUS_CONTENT"].map((category) => ({ category, threshold: "BLOCK_NONE" })),
      }),
    });
    if (!res.ok) { console.warn(`mod gemini ${res.status}`); return { json: null, blocked: false }; }
    const j = await res.json();
    const fr = j.candidates?.[0]?.finishReason;
    if (j.promptFeedback?.blockReason || fr === "SAFETY" || fr === "PROHIBITED_CONTENT") return { json: null, blocked: true };
    const text = (j.candidates?.[0]?.content?.parts ?? []).map((p: { text?: string }) => p.text ?? "").join("");
    return { json: text ? JSON.parse(text) : null, blocked: false };
  } catch {
    console.warn("Moderation provider unavailable");
    return { json: null, blocked: false };
  }
}
