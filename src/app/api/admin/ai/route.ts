import { z } from "zod";
import { userFrom, profileOf } from "@/lib/server/supabase";
import { getSettings, saveSettings } from "@/lib/server/settings";
import { PROVIDERS, DEFAULT_MODELS } from "@/lib/server/ai/providers";
import { status } from "@/lib/server/ai/router";
import { json, readJson } from "@/lib/server/http";

const ids = z.array(z.string().max(20)).max(10);
const Body = z.strictObject({
  ai_order: ids.optional(), ai_disabled: ids.optional(), mod_order: ids.optional(), mod_enabled: z.boolean().optional(),
  ai_models: z.record(z.string().max(20), z.string().max(80).regex(/^[\w./:@-]*$/)).optional(),
});

async function admin(req: Request) {
  const uid = await userFrom(req); if (!uid) return null;
  const p = await profileOf(uid); return p?.is_admin && !p.banned ? p : null;
}

export async function GET(req: Request) {
  if (!(await admin(req))) return json({ error: "Admins only." }, 403);
  const s = await getSettings();
  return json({ settings: s, defaults: DEFAULT_MODELS, providers: status(), known: Object.keys(PROVIDERS) });
}
export async function POST(req: Request) {
  if (!(await admin(req))) return json({ error: "Admins only." }, 403);
  const b = await readJson(req, 4000, Body);
  if (!b.ok) return b.res;
  const clean = (l?: string[]) => l?.filter((i) => i in PROVIDERS);
  const d = b.data;
  const patch = { ...d, ai_order: clean(d.ai_order), ai_disabled: clean(d.ai_disabled), mod_order: clean(d.mod_order),
    ai_models: d.ai_models ? Object.fromEntries(Object.entries(d.ai_models).filter(([k, v]) => k in PROVIDERS && v)) : undefined };
  const next = await saveSettings(Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)));
  return json({ ok: true, settings: next });
}
