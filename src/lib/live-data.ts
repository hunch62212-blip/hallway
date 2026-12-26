import type { Table, Message } from "./types";

export type Change = { table: Table; row: { id: string }; event: "INSERT" | "UPDATE" | "DELETE" };
export interface PageRequest {
  channel_id?: string; convo_id?: string; server_id?: string; thread?: string; pins?: boolean;
  author?: string; search?: string; before?: Pick<Message,"created_at"|"id">;
}
export interface PageResult { rows: Message[]; more: boolean }

export function mergeRows<T extends { id: string }>(existing: T[], incoming: T[]) {
  const byId = new Map(existing.map(row => [row.id, row]));
  for (const row of incoming) byId.set(row.id, row);
  return [...byId.values()];
}

export const byTime = (a: Message, b: Message) =>
  a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id);

/** Keep the most recently touched pages plus one summary per room. */
export function compactMessages(rows: Message[], max = 960) {
  if (rows.length <= max) return rows;
  const latest = new Map<string,Message>();
  for (const m of rows) {
    const room = m.channel_id ?? m.convo_id!;
    const old = latest.get(room);
    if (!m.deleted && (!old || byTime(old, m) < 0)) latest.set(room, m);
  }
  return mergeRows([...latest.values()], rows.slice(-max));
}

/** The caller owns the overall deadline. Mutating operations are never retried here. */
export async function readWithRetry<T>(read: () => Promise<T>, signal: AbortSignal): Promise<T> {
  try { signal.throwIfAborted(); return await read(); }
  catch (error) {
    if (signal.aborted) throw error;
    await new Promise<void>(resolve => setTimeout(resolve, 300 + Math.random() * 300));
    signal.throwIfAborted();
    return read();
  }
}

export function clearPrivateState(uid?: string | null) {
  localStorage.removeItem("hallway:pending-signup");
  for (const key of Object.keys(sessionStorage)) {
    if (key.startsWith("hallway:draft:") && (!uid || !key.startsWith("hallway:draft:" + uid + ":")))
      sessionStorage.removeItem(key);
  }
}
