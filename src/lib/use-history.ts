"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useStore } from "./store";
import { byTime, mergeRows, type PageRequest, type PageResult } from "./live-data";
import type { Message } from "./types";

const EMPTY: PageResult = {rows:[], more:false};
const MAX_VISIBLE = 420;

/** Each room, thread and search owns an independent cursor. Drop the newest edge of a deep
 * scroll with a way back, so browsing a long history doesn't keep a whole room in memory. */
export function useHistory(request: PageRequest | null) {
  const { b, me } = useStore();
  const key = request && b.fetchPage && me ? JSON.stringify([me.id,b.reconnects,request]) : "";
  const [page, setPage] = useState({ ...EMPTY, key: "", old: false });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const active = useRef<AbortController | null>(null);
  const load = useCallback(async (older?: PageResult & { old: boolean }) => {
    active.current?.abort();
    if (!key || !b.fetchPage) return;
    const [, , params] = JSON.parse(key) as [string, number, PageRequest];
    const controller = new AbortController();
    active.current = controller;
    setLoading(true); setError(false);
    try {
      const next = await b.fetchPage({ ...params, before: older?.rows.at(-1) }, controller.signal);
      if (controller.signal.aborted) return;
      const combined = mergeRows(older?.rows ?? [], next.rows);
      setPage({ key, rows: combined.slice(-MAX_VISIBLE), more: next.more, old: !!older?.old || combined.length > MAX_VISIBLE });
    } catch { if (!controller.signal.aborted) setError(true); }
    finally { if (controller === active.current) setLoading(false); }
  }, [b,key]);
  useEffect(() => {
    setPage({ ...EMPTY, key: "", old:false }); setError(false); setLoading(false);
    const timer = setTimeout(() => { void load(); }, request?.search !== undefined ? 300 : 0);
    return () => { clearTimeout(timer); active.current?.abort(); };
  }, [load, request?.search]);
  const current = key === page.key && !!key;
  const visible = (rows: Message[]) => {
    if (!key) return rows;
    if (!current) return rows.slice(-60);
    const first = page.rows.at(-1);
    const last = page.rows[0];
    return rows.filter(m => (!first || byTime(m,first) >= 0) && (!page.old || !last || byTime(m,last) <= 0));
  };
  return {
    rows: current ? page.rows : [], more: current && page.more, old: current && page.old,
    loading: !!key && (loading || (!current && !error)), error: !!key && error, visible,
    earlier: () => void load(current && page.more ? page : undefined), newest: () => void load(),
  };
}
