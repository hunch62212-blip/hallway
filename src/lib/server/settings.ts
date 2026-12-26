import "server-only";
import { incident } from "./events";
import { DEMO_ALLOWED } from "./http";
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
let pending: Promise<Settings> | null = null;
let generation = 0;

export async function getSettings(): Promise<Settings> {
  if (cache && Date.now() - cache.at < TTL) return cache.v;
  if (DEMO_ALLOWED) return {};
  if (pending) return pending;
  const before = generation;
  pending = (async () => {
    try {
      const { data, error } = await sbAdmin().from("app_settings").select("value").eq("key", "site").maybeSingle();
      if (error) throw new Error("Settings unavailable");
      if (before === generation) cache = { at: Date.now(), v: (data?.value as Settings) ?? {} };
      return cache!.v;
    } catch {
      incident("settings_read");
      if (cache) return cache.v;
      throw new Error("Settings unavailable");
    }
  })().finally(() => { pending = null; });
  return pending;
}
export async function saveSettings(actor: string, patch: Settings): Promise<Settings> {
  const { data, error } = await sbAdmin().rpc("hallway_settings_v1", { p_actor: actor, p_patch: patch });
  if (error || !data) throw new Error("Settings unavailable");
  generation++;
  cache = { at: Date.now(), v: data as Settings };
  return cache.v;
}
