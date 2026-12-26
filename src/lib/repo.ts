import type { ActionResult } from "./actions";
import type { DB, Table, Row } from "./types";

/** Storage-agnostic table access. LocalRepo (browser demo) and SupabaseRepo (server) both implement it,
 *  so every rule in actions.ts is written exactly once. */
/** Privileged operations are implemented by the live repository only. */
export interface Transactions {
  community(actor: string, operation: string, data: object): Promise<ActionResult & { joined?: boolean }>;
  dmAllowed(actor: string, convo: string): Promise<boolean>;
  message(actor: string, operation: string, data: object): Promise<ActionResult>;
  manage(actor: string, operation: string, target: string, patch?: object): Promise<ActionResult>;
  strike(actor: string, until: string, report?: string): Promise<void>;
  image(actor: string, data: object): Promise<ActionResult>;
  vote(actor: string, message: string, option: number): Promise<void>;
  mark(actor: string, target: string): Promise<void>;
}
export interface Repo {
  readonly tx?: Transactions;
  find<T extends Table>(t: T, match: Partial<Row<T>>): Promise<Row<T>[]>;
  one<T extends Table>(t: T, match: Partial<Row<T>>): Promise<Row<T> | null>;
  insert<T extends Table>(t: T, row: Row<T>): Promise<Row<T>>;
  update<T extends Table>(t: T, match: Partial<Row<T>>, patch: Partial<Row<T>>): Promise<void>;
  remove<T extends Table>(t: T, match: Partial<Row<T>>): Promise<void>;
  /** rows matching `match` whose `field` is >= sinceISO */
  since<T extends Table>(t: T, match: Partial<Row<T>>, field: keyof Row<T>, sinceISO: string): Promise<Row<T>[]>;
}

const matches = (row: object, match: object) =>
  Object.entries(match).every(([k, v]) => (row as Record<string, unknown>)[k] === v);

/** In-memory repo over a DB object; `onChange` lets the local store persist + broadcast. */
export class MemoryRepo implements Repo {
  constructor(public db: DB, private onChange: () => void) {}
  private rows<T extends Table>(t: T) { return this.db[t] as Row<T>[]; }
  async find<T extends Table>(t: T, m: Partial<Row<T>>) { return this.rows(t).filter((r) => matches(r, m)); }
  async one<T extends Table>(t: T, m: Partial<Row<T>>) { return this.rows(t).find((r) => matches(r, m)) ?? null; }
  async insert<T extends Table>(t: T, row: Row<T>) { this.rows(t).push(row); this.onChange(); return row; }
  async update<T extends Table>(t: T, m: Partial<Row<T>>, patch: Partial<Row<T>>) {
    this.rows(t).forEach((r) => { if (matches(r, m)) Object.assign(r, patch); }); this.onChange();
  }
  async remove<T extends Table>(t: T, m: Partial<Row<T>>) {
    (this.db[t] as Row<T>[]) = this.rows(t).filter((r) => !matches(r, m)); this.onChange();
  }
  async since<T extends Table>(t: T, m: Partial<Row<T>>, f: keyof Row<T>, s: string) {
    return this.rows(t).filter((r) => matches(r, m) && String(r[f]) >= s);
  }
}
