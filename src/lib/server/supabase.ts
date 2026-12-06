import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Repo } from "../repo";
import type { Table, Row, Profile } from "../types";

let admin: SupabaseClient | null = null;
export function sbAdmin() {
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY || !process.env.NEXT_PUBLIC_SUPABASE_URL) throw new Error("Supabase is not configured");
  admin ??= createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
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
  const { data } = await sbAdmin().from("profiles").select("*").eq("id", id).maybeSingle();
  return data as Profile | null;
}

/** Repo over Postgres with the service role. Used only by /api/action. */
export class SupabaseRepo implements Repo {
  private sb = sbAdmin();
  private ok<T>(r: { data: T; error: { message: string } | null }) { if (r.error) throw new Error(r.error.message); return r.data; }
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
