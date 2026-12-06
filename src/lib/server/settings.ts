import "server-only";
import { sbAdmin } from "./supabase";

/** Admin-editable site settings, stored in one row. Cached briefly so every request doesn't hit Postgres. */
export interface Settings {
  ai_order?: string[];                 // provider ids, first = preferred
  ai_disabled?: string[];              // provider ids switched off
  ai_models?: Record<string, string>;  // provider id -> model name override
  mod_enabled?: boolean;               // LLM chat moderation (default on)
  mod_order?: string[];                // providers used for moderation
}
const TTL = 15_000;
let cache: { at: number; v: Settings } | null = null;

export async function getSettings(): Promise<Settings> {
  if (cache && Date.now() - cache.at < TTL) return cache.v;
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY || !process.env.NEXT_PUBLIC_SUPABASE_URL) return {};
  try {
    const { data } = await sbAdmin().from("app_settings").select("value").eq("key", "site").maybeSingle();
    cache = { at: Date.now(), v: (data?.value as Settings) ?? {} };
  } catch { cache = { at: Date.now(), v: cache?.v ?? {} }; }
  return cache.v;
}
export async function saveSettings(patch: Settings): Promise<Settings> {
  const next = { ...(await getSettings()), ...patch };
  const { error } = await sbAdmin().from("app_settings").upsert({ key: "site", value: next, updated_at: new Date().toISOString() });
  if (error) throw new Error(error.message);
  cache = { at: Date.now(), v: next };
  return next;
}
