"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { cx, timeLabel, useToast } from "@/components/ui";

type Row = { id: number; user_id: string | null; kind: string; content: string; category: string | null; term: string | null; channel_id: string | null; convo_id: string | null; created_at: string };
type Prof = { id: string; username: string; display_name: string; avatar_color: string; muted_until: string | null; strikes: number };
type Chan = { id: string; name: string; server_id: string };
type Page = { rows: Row[]; total: number; profiles: Record<string, Prof>; channels: Record<string, Chan>; error?: string };

const CATS = ["all", "minors", "slur", "sexual", "profanity", "contact"] as const;
const CAT_COLOR: Record<string, string> = { minors: "var(--danger)", slur: "var(--danger)", sexual: "var(--idle)", profanity: "var(--fg-3)", contact: "var(--info)" };
const KIND: Record<string, string> = { "message.send": "Message", "message.edit": "Edit", "profile.update": "Profile" };

/** Shows the blocked word in context, highlighted. */
function Highlight({ text, term }: { text: string; term: string | null }) {
  if (!term) return <>{text}</>;
  const i = text.toLowerCase().indexOf(term.toLowerCase());
  if (i < 0) return <>{text}</>;
  return <>{text.slice(0, i)}<mark className="bg-[color-mix(in_oklch,var(--danger)_25%,transparent)] text-fg rounded-[3px] px-0.5">{text.slice(i, i + term.length)}</mark>{text.slice(i + term.length)}</>;
}

/** Admin → Blocked: every message the word filter stopped (never posted). */
export function BlockedTab({ headers }: { headers: () => Record<string, string> }) {
  const toast = useToast();
  // Parent passes fresh functions each render; keep them in refs so loading doesn't loop.
  const deps = useRef({ headers, toast }); deps.current = { headers, toast };
  const [cat, setCat] = useState<(typeof CATS)[number]>("all");
  const [user, setUser] = useState(""); const [q, setQ] = useState("");
  const [data, setData] = useState<Page | null>(null);
  const [loading, setLoading] = useState(false);
  const [done, setDone] = useState(false);

  const load = useCallback(async (before?: number) => {
    setLoading(true);
    const p = new URLSearchParams({ category: cat });
    if (user.trim()) p.set("user", user.trim());
    if (q.trim()) p.set("q", q.trim());
    if (before) p.set("before", String(before));
    try {
      const r: Page = await fetch(`/api/admin/blocked?${p}`, { headers: deps.current.headers() }).then((x) => x.json());
      if (r.error) { deps.current.toast(r.error, "error"); return; }
      setDone(r.rows.length < 100);
      setData((d) => before && d ? { ...r, rows: [...d.rows, ...r.rows], profiles: { ...d.profiles, ...r.profiles }, channels: { ...d.channels, ...r.channels } } : r);
    } catch { deps.current.toast("Couldn't load blocked messages.", "error"); }
    finally { setLoading(false); }
  }, [cat, user, q]);

  // Category changes reload at once; typing in the search boxes waits a moment.
  useEffect(() => { const t = setTimeout(() => void load(), user || q ? 350 : 0); return () => clearTimeout(t); }, [load, user, q]);

  return (<>
    <div className="flex items-baseline gap-3 mb-1">
      <h1 className="text-[22px] font-semibold tracking-tight">Blocked messages</h1>
      {data && <span className="font-dots text-[20px] text-accent">{data.total}</span>}
    </div>
    <p className="text-fg-3 text-[13.5px] mb-5">Everything the word filter stopped before it posted: messages, edits, bios and statuses. Only admins can see this. The sender got a 15 second timeout for each blocked word.</p>

    <div className="flex flex-wrap items-center gap-2 mb-4">
      {CATS.map((c) => <button key={c} className="chip capitalize" aria-pressed={cat === c} onClick={() => setCat(c)}>{c}</button>)}
      <div className="flex-1 max-sm:hidden" />
      <input className="input !h-8 !w-full sm:!w-40" placeholder="@username" value={user} onChange={(e) => setUser(e.target.value)} aria-label="Filter by username" />
      <input className="input !h-8 !w-full sm:!w-48" placeholder="Search text" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search blocked text" />
      <button className="btn btn-ghost h-8" onClick={() => load()} aria-label="Refresh">Refresh</button>
    </div>

    {!data && <div className="space-y-2" role="status" aria-label="Loading blocked messages">{[0, 1, 2, 3].map((i) => <div key={i} className="sk h-[68px] rounded-md" />)}</div>}
    {data && !data.rows.length && <p className="text-fg-3 border border-line rounded-md p-6 text-center">Nothing blocked{cat !== "all" || user || q ? " matches these filters" : " yet"}.</p>}

    {data && !!data.rows.length && (
      <div className="border border-line rounded-md divide-y divide-line overflow-hidden">
        {data.rows.map((r) => {
          const p = r.user_id ? data.profiles[r.user_id] : undefined;
          const ch = r.channel_id ? data.channels[r.channel_id] : undefined;
          return (
            <div key={r.id} className="px-4 py-3 bg-bg-2" style={{ borderLeft: `3px solid ${CAT_COLOR[r.category ?? ""] ?? "var(--line-2)"}` }}>
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[12.5px]">
                <span className="w-5 h-5 rounded-full shrink-0" aria-hidden style={{ background: p?.avatar_color ?? "var(--bg-4)" }} />
                <span className="font-semibold text-[13.5px]">{p?.display_name ?? "Deleted user"}</span>
                {p && <span className="text-fg-3">@{p.username}</span>}
                <span className="label !text-[9.5px] px-1.5 py-0.5 rounded border border-line-2" style={{ color: CAT_COLOR[r.category ?? ""] }}>{r.category ?? "other"}</span>
                <span className="text-fg-3">{KIND[r.kind] ?? r.kind}</span>
                {ch && <Link href={`/app/s/${ch.server_id}/${ch.id}`} className="text-fg-3 hover:text-fg underline underline-offset-2">#{ch.name}</Link>}
                {r.convo_id && <Link href={`/app/dm/${r.convo_id}`} className="text-fg-3 hover:text-fg underline underline-offset-2">DM</Link>}
                <span className="ml-auto text-fg-3 font-mono text-[11px]" title={new Date(r.created_at).toLocaleString()}>{timeLabel(r.created_at)}</span>
              </div>
              <p className="mt-1.5 text-[14px] text-fg-2 whitespace-pre-wrap break-words"><Highlight text={r.content} term={r.term} /></p>
              {p && p.strikes > 0 && <p className="mt-1 text-[11.5px] text-fg-3">{p.strikes} blocked word{p.strikes === 1 ? "" : "s"} total</p>}
            </div>
          );
        })}
      </div>
    )}
    {data && !done && !!data.rows.length && (
      <button className={cx("btn btn-ghost w-full mt-3 h-9", loading && "opacity-60")} disabled={loading} onClick={() => load(data.rows.at(-1)!.id)}>{loading ? "Loading…" : "Load more"}</button>
    )}
  </>);
}
