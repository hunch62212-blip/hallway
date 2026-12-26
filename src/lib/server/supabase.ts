import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { incident } from "./events";
import type { Repo, Transactions } from "../repo";
import type { Table, Row, Profile } from "../types";

let admin: SupabaseClient | null = null;
export function sbAdmin() {
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY || !process.env.NEXT_PUBLIC_SUPABASE_URL) throw new Error("Supabase is not configured");
  admin ??= createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: (input, init) => {
      const timeout = AbortSignal.timeout(12_000);
      return fetch(input, { ...init, cache: "no-store", signal: init?.signal ? AbortSignal.any([timeout, init.signal]) : timeout });
    } },
  });
  return admin;
}

export async function userFrom(req: Request): Promise<string | null> {
  const token = req.headers.get("authorization")?.replace(/^Bearer /, "");
  if (!token) return null;
  // getClaims verifies the JWT locally against the cached JWKS (asymmetric keys), so no auth-server round trip per request.
  const { data, error } = await sbAdmin().auth.getClaims(token);
  if (error || !data?.claims?.sub) return null;
  return data.claims.sub;
}
export async function profileOf(id: string): Promise<Profile | null> {
  const { data, error } = await sbAdmin().from("profiles").select("*").eq("id", id).maybeSingle();
  if (error) { incident("profile_read", error.code); throw new Error("Profile service unavailable"); }
  return data as Profile | null;
}

/** Repo over Postgres with the service role. Used only by /api/action. */
export class SupabaseRepo implements Repo {
  private sb = sbAdmin();
  private ok<T>(r: { data: T; error: { message: string } | null }) { if (r.error) throw new Error(r.error.message); return r.data; }
  private async rpc<T>(name: string, params: Record<string, unknown>): Promise<T> {
    const { data, error } = await this.sb.rpc(name, params);
    if (error) throw new Error("Database operation failed");
    return data as T;
  }
  readonly tx: Transactions = {
    community: (p_actor, p_op, p_data) => this.rpc("hallway_community_v1", { p_actor, p_op, p_data }),
    dmAllowed: (p_actor, p_convo) => this.rpc("hallway_dm_allowed_v1", { p_actor, p_convo }),
    message: (p_actor, p_op, p_data) => this.rpc("hallway_message_v1", { p_actor, p_op, p_data }),
    manage: (p_actor, p_op, p_target, p_patch = {}) => this.rpc("hallway_manage_v1", { p_actor, p_op, p_target, p_patch }),
    image: (p_actor, p_data) => this.rpc("hallway_image_v1", { p_actor, p_data }),
    strike: (p_actor, p_until, report) => this.rpc("hallway_strike_v1", { p_actor, p_until, p_report: report ?? null }),
    vote: async (user_id, message_id, option) => {
      this.ok(await this.sb.from("poll_votes").upsert({ user_id, message_id, option }, { onConflict: "message_id,user_id" }));
    },
    mark: async (user_id, target_id) => {
      this.ok(await this.sb.from("read_marks").upsert({ user_id, target_id, last_read_at: new Date().toISOString() }, { onConflict: "user_id,target_id" }));
    },
  };
  async find<T extends Table>(t: T, m: Partial<Row<T>>) { return this.ok(await this.sb.from(t).select("*").match(m)) as Row<T>[]; }
  async one<T extends Table>(t: T, m: Partial<Row<T>>) { return (this.ok(await this.sb.from(t).select("*").match(m).limit(1)) as Row<T>[])[0] ?? null; }
  async insert<T extends Table>(t: T, row: Row<T>) { return this.ok(await this.sb.from(t).insert(row).select().single()) as Row<T>; }
  async update<T extends Table>(t: T, m: Partial<Row<T>>, patch: Partial<Row<T>>) { this.ok(await this.sb.from(t).update(patch as never).match(m)); }
  /** Conditional update (compare-and-set): only rows still matching `m` change. Returns how many did. Postgres
   *  re-checks the WHERE after taking the row lock, so of two racing writers only one can win. */
  async updateIf<T extends Table>(t: T, m: Partial<Row<T>>, patch: Partial<Row<T>>) {
    return (this.ok(await this.sb.from(t).update(patch as never).match(m).select("id")) as unknown[] ?? []).length;
  }
  async remove<T extends Table>(t: T, m: Partial<Row<T>>) { this.ok(await this.sb.from(t).delete().match(m)); }
  async since<T extends Table>(t: T, m: Partial<Row<T>>, f: keyof Row<T>, s: string) {
    return this.ok(await this.sb.from(t).select("*").match(m).gte(String(f), s)) as Row<T>[];
  }
}
