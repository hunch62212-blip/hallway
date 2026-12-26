import "server-only";
import type { ZodType } from "zod";

export const LIVE = !!process.env.NEXT_PUBLIC_SUPABASE_URL;
export const DEMO_ALLOWED = !LIVE && process.env.NODE_ENV !== "production" && process.env.ALLOW_DEMO_MODE === "1";

export const json = (body: unknown, status = 200, headers?: Record<string, string>) =>
  Response.json(body, { status, headers: { "cache-control": "no-store", ...headers } });

/** Count bytes before decoding, including when a request has no Content-Length. */
export async function readJson<T>(req: Request, maxBytes: number, schema?: ZodType<T>):
  Promise<{ ok: true; data: T } | { ok: false; res: Response }> {
  const fail = (status: number) => ({ ok: false as const, res: json({ ok: false, error:
    status === 413 ? "Request too large." : "Invalid request." }, status) });
  if (Number(req.headers.get("content-length")) > maxBytes) return fail(413);
  const reader = req.body?.getReader();
  if (!reader) return fail(400);
  let raw: unknown;
  try {
    const decoder = new TextDecoder("utf-8", { fatal: true });
    let bytes = 0, text = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxBytes) { void reader.cancel().catch(() => {}); return fail(413); }
      text += decoder.decode(value, { stream: true });
    }
    raw = JSON.parse(text + decoder.decode());
  } catch { void reader.cancel().catch(() => {}); return fail(400); }
  finally { reader.releaseLock(); }
  if (!schema) return { ok: true, data: raw as T };
  const r = schema.safeParse(raw);
  return r.success ? { ok: true, data: r.data } : fail(400);
}
