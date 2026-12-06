import "server-only";
import type { ZodType } from "zod";

export const LIVE = !!process.env.NEXT_PUBLIC_SUPABASE_URL;
/** Demo mode has no server-side auth. It must never run on a public deployment unless you opt in explicitly. */
export const DEMO_ALLOWED = !LIVE && (process.env.NODE_ENV !== "production" || process.env.ALLOW_DEMO_MODE === "1");

export const json = (body: unknown, status = 200, headers?: Record<string, string>) =>
  Response.json(body, { status, headers: { "cache-control": "no-store", ...headers } });

/** Reads a JSON body with a hard size cap and optional schema. Never throws. */
export async function readJson<T>(req: Request, maxBytes: number, schema?: ZodType<T>):
  Promise<{ ok: true; data: T } | { ok: false; res: Response }> {
  if (Number(req.headers.get("content-length") || 0) > maxBytes) return { ok: false, res: json({ ok: false, error: "Request too large." }, 413) };
  let raw: unknown;
  try {
    const text = await req.text();
    if (text.length > maxBytes) return { ok: false, res: json({ ok: false, error: "Request too large." }, 413) };
    raw = JSON.parse(text);
  } catch { return { ok: false, res: json({ ok: false, error: "Bad request." }, 400) }; }
  if (!schema) return { ok: true, data: raw as T };
  const r = schema.safeParse(raw);
  return r.success ? { ok: true, data: r.data } : { ok: false, res: json({ ok: false, error: "Invalid request." }, 400) };
}
