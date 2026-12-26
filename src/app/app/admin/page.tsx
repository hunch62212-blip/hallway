"use client";
import { useEffect, useState } from "react";
import { useStore } from "@/lib/store";
import { byId } from "@/lib/selectors";
import { Frame } from "@/components/shell";
import { Avatar, Empty, cx, timeLabel, useToast } from "@/components/ui";
import { Icon } from "@/components/icons";
import { CaseImage, Operations, useQueue, useStaffCounts } from "@/components/staff";
import { BlockedTab } from "@/components/admin-blocked";
import type { Report } from "@/lib/types";
import { isOwner } from "@/lib/owners";

type Cfg = { moderation: { timeout: number; injection: number; gemini: boolean; groq: boolean }; settings: { ai_order?: string[]; ai_disabled?: string[]; ai_models?: Record<string, string>; mod_enabled?: boolean }; defaults: Record<string, string>; providers: { id: string; label: string; configured: boolean; benchedFor: number; today: number; dailyLimit: number }[]; known: string[] };
const DURATIONS: [string, number][] = [["15 seconds", 15], ["1 minute", 60], ["10 minutes", 600], ["1 hour", 3600], ["1 day", 86400], ["1 week", 604800]];

type Tab = "reports" | "blocked" | "images" | "users" | "servers" | "ai" | "audit" | "operations";
const SEV: Record<Report["severity"], string> = { critical: "var(--danger)", high: "var(--idle)", normal: "var(--fg-3)" };

export default function Admin() {
  const { b, db, me } = useStore();
  const toast = useToast();
  const [tab, setTab] = useState<Tab>("reports");
  const [q, setQ] = useState("");
  const counts: Partial<Record<Tab,number>> = useStaffCounts();
  const queue = useQueue(tab,q);
  const [cfgError, setCfgError] = useState(false);
  const [cfg, setCfg] = useState<Cfg | null>(null);
  const [dur, setDur] = useState<Record<string, number>>({});
  const hdr = () => ({ "content-type": "application/json", ...((b as { authHeaders?: () => Record<string, string> }).authHeaders?.() ?? {}) });
  useEffect(() => {
    if (tab !== "ai" || !me?.is_admin) return;
    const controller = new AbortController();
    setCfgError(false);
    fetch("/api/admin/ai",{headers:b.authHeaders(),signal:AbortSignal.any([controller.signal,AbortSignal.timeout(12_000)])})
      .then(r => { if (!r.ok) throw new Error(); return r.json(); })
      .then(d => { if (!controller.signal.aborted) setCfg(d); })
      .catch(() => { if (!controller.signal.aborted) setCfgError(true); });
    return () => controller.abort();
  }, [tab,b,me?.is_admin]);
  const saveCfg = async (patch: Partial<Cfg["settings"]>, ok = "Saved") => {
    const r = await fetch("/api/admin/ai", { method: "POST", headers: hdr(), body: JSON.stringify(patch), signal: AbortSignal.timeout(15_000) }).then((x) => x.json()).catch(() => ({}));
    if (r.settings) { setCfg((c) => c && { ...c, settings: r.settings }); toast(ok, "ok"); } else toast(r.error ?? "Couldn't save.", "error");
  };
  if (!me?.is_admin) return <Frame sidebar={null}><Empty title="Staff only." body="You need admin access to see this page." /></Frame>;
  const run = async (a: Parameters<typeof b.act>[0], ok?: string) => { const r = await b.act(a); if (!r.ok) toast(r.error!, "error"); else if (ok) toast(ok, "ok"); queue.refresh(); };
  const open = queue.enabled ? queue.data?.reports ?? [] : db.reports.filter(r => r.status === "open");
  const pending = queue.enabled ? queue.data?.images ?? [] : db.messages.filter(m => m.image_status === "pending" && !m.deleted);
  const users = queue.enabled ? queue.data?.users ?? [] : db.profiles.filter(p => !q || p.username.includes(q.toLowerCase()));
  const audit = queue.enabled ? queue.data?.audit ?? [] : [...db.audit_log].reverse();
  const target = (r: Report) => {
    if (r.target_type === "message") { const m = (queue.enabled ? queue.data?.messages ?? [] : db.messages).find((x) => x.id === r.target_id); return { who: m ? byId(db, m.author_id) : undefined, text: m ? (m.deleted ? "(deleted)" : m.content || (m.poll ? `Poll: ${m.poll.question}` : "(image)")) : "(message gone)", msg: m }; }
    if (r.target_type === "user") { const p = byId(db, r.target_id); return { who: p, text: `@${p?.username}`, msg: undefined }; }
    return { who: undefined, text: `Server: ${db.servers.find((s) => s.id === r.target_id)?.name ?? "(gone)"}`, msg: undefined };
  };
  return (
    <Frame sidebar={
      <>
        <div className="h-12 px-4 flex items-center gap-2 border-b border-line font-semibold"><Icon name="shield" size={16} className="text-accent" />Moderation</div>
        <div className="py-3">
          {(["reports", "blocked", "images", "users", "servers", "ai", "audit", "operations"] as const).map((t) => (
            <button key={t} onClick={() => { queue.reset(); setTab(t); }} aria-current={tab === t ? "page" : undefined} className={cx("w-[calc(100%-16px)] mx-2 h-9 px-2 rounded text-left text-[14px] flex justify-between items-center", tab === t ? "bg-bg-3 text-fg" : "text-fg-2 hover:bg-bg-2")}>
              {{ reports: "Reports", blocked: "Blocked messages", images: "Image queue", users: "Users", servers: "Servers", ai: "AI routing", audit: "Audit log", operations: "Operations" }[t]}
              {!!counts[t] && <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-danger text-white text-[10.5px] font-semibold grid place-items-center">{counts[t]}</span>}
            </button>
          ))}
          <a href="/safety" target="_blank" rel="noopener noreferrer" className="block mx-4 mt-4 text-[12.5px] text-fg-3 underline">Safety runbook →</a>
        </div>
      </>
    }>
      <div className="flex-1 overflow-y-auto"><div className="max-w-[900px] px-4 sm:px-8 py-6 sm:py-8">
        {queue.nav}
        {tab === "operations" && queue.data && <Operations data={queue.data} />}
        {tab === "reports" && (<>
          <h1 className="text-[22px] font-semibold tracking-tight mb-1">Reports</h1>
          <p className="text-fg-3 text-[13.5px] mb-5">Critical reports (possible child safety or self-harm) come first. Child-exploitation material must be preserved and reported to NCMEC — see the runbook.</p>
          {open.map((r) => { const t = target(r); return (
            <div key={r.id} className="border border-line rounded-md p-4 mb-2" style={{ borderLeft: `3px solid ${SEV[r.severity]}` }}>
              <div className="flex items-center gap-2 text-[12px]">
                <span className="label" style={{ color: SEV[r.severity] }}>{r.severity}</span>
                <span className="text-fg-3">{r.auto ? "auto-flagged" : `by @${byId(db, r.reporter_id)?.username ?? "?"}`} · {timeLabel(r.created_at)} · {r.target_type}</span>
              </div>
              <div className="font-medium mt-1">{r.reason}</div>
              {r.details && r.details !== "Flagged automatically" && <p className="text-fg-2 text-[13px]">{r.details}</p>}
              <div className="mt-2 p-2.5 rounded bg-bg-1 border border-line flex gap-2.5 items-start">
                {t.who && <Avatar p={t.who} size={24} />}
                <div className="min-w-0"><div className="text-[12.5px] text-fg-3">{t.who?.display_name} {t.who && <>· @{t.who.username}</>}</div><div className="text-[13.5px] break-words">{t.text}</div></div>
              </div>
              {t.msg?.image_status && t.msg.image_status !== "rejected" && <CaseImage message={t.msg} report />}
              <div className="flex flex-wrap gap-2 mt-3">
                {t.msg && !t.msg.deleted && <button className="btn btn-ghost h-8" onClick={() => run({ type: "message.delete", message_id: t.msg!.id }, "Message removed")}>Remove message</button>}
                {t.who && <button className="btn btn-ghost h-8" onClick={() => run({ type: "admin.mute", user_id: t.who!.id, seconds: 86400 }, "Timed out 24h")}>Mute 24h</button>}
                {t.who && <button className="btn btn-danger h-8" onClick={() => run({ type: "admin.ban", user_id: t.who!.id, banned: true }, "Banned")}>Ban</button>}
                <span className="flex-1" />
                <button className="btn btn-ghost h-8" onClick={() => run({ type: "admin.report", report_id: r.id, status: "dismissed" })}>Dismiss</button>
                <button className="btn btn-primary h-8" onClick={() => run({ type: "admin.report", report_id: r.id, status: "resolved" }, "Resolved")}>Resolve</button>
              </div>
            </div>
          ); })}
          {queue.loaded && !open.length && <p className="text-fg-3 py-10 text-center">Inbox zero. Nice.</p>}
        </>)}
        {tab === "blocked" && <BlockedTab headers={hdr} />}
        {tab === "images" && (<>
          <h1 className="text-[22px] font-semibold tracking-tight mb-1">Image queue</h1>
          <p className="text-fg-3 text-[13.5px] mb-5">Nobody else sees these until approved. The review agent clears obvious cases; anything it&apos;s unsure about lands here.</p>
          <div className="grid sm:grid-cols-2 gap-3">
            {pending.map((m) => (
              <div key={m.id} className="border border-line rounded-md overflow-hidden">
                <CaseImage message={m} />
                <div className="p-3">
                  <div className="text-[12.5px] text-fg-3">@{byId(db, m.author_id)?.username} · {timeLabel(m.created_at)}</div>
                  {"attempts" in m && <p className="text-[12.5px] mt-1">{Number(m.attempts) >= 3 ? "Manual review required" : `Automated review · ${m.attempts} of 3 attempts`}</p>}
                  <div className="flex flex-wrap gap-2 mt-2.5"><button className="btn btn-primary h-8" onClick={() => run({ type: "admin.image", message_id: m.id, approve: true }, "Approved")}>Approve</button>
                    <button className="btn btn-danger h-8" onClick={() => run({ type: "admin.image", message_id: m.id, approve: false, note: "Rejected by moderator" }, "Rejected")}>Reject</button>
                    <button className="btn btn-ghost h-8" onClick={() => run({ type: "admin.image", message_id: m.id, approve: false, preserve: true }, "Rejected and preserved for review")}>Reject and preserve</button></div>
                </div>
              </div>
            ))}
          </div>
          {queue.loaded && !pending.length && <p className="text-fg-3 py-10 text-center">No images waiting.</p>}
        </>)}
        {tab === "users" && (<>
          <h1 className="text-[22px] font-semibold tracking-tight mb-4">Users</h1>
          <input className="input mb-3" aria-label="Search username" placeholder="Search username" value={q} maxLength={32} onChange={(e) => { queue.reset(); setQ(e.target.value); }} />
          <div className="border border-line rounded-md divide-y divide-line">
            {users.map((p) => {
              const self = p.id === me.id, owner = isOwner(p.id), timed = !!p.muted_until && p.muted_until > new Date().toISOString();
              return (
              <div key={p.id} className="flex flex-wrap items-center gap-2 px-3 py-2">
                <Avatar p={p} size={26} />
                <span className="flex-1 min-w-[140px] truncate">{p.display_name} <span className="text-fg-3 font-mono text-[12px]">@{p.username}</span>
                  {p.is_admin && <span className="label ml-2 text-accent">admin</span>}{p.banned && <span className="label ml-2 text-danger">banned</span>}{timed && <span className="label ml-2 text-idle">timed out</span>}</span>
                <span className="text-[12px] text-fg-3 w-16">{p.strikes} strikes</span>
                {!self && !owner && (<>
                  <select aria-label={`Timeout length for @${p.username}`} className="input !h-7 !w-auto !py-0 text-[12.5px]" value={dur[p.id] ?? 60} onChange={(e) => setDur({ ...dur, [p.id]: Number(e.target.value) })}>{DURATIONS.map(([l, v]) => <option key={v} value={v}>{l}</option>)}</select>
                  <button className="btn btn-ghost h-7" onClick={() => run({ type: "admin.mute", user_id: p.id, seconds: dur[p.id] ?? 60 }, "Timed out")}>Timeout</button>
                  {timed && <button className="btn btn-ghost h-7" onClick={() => run({ type: "admin.mute", user_id: p.id, seconds: 0 }, "Timeout cleared")}>Clear</button>}
                  <button className="btn btn-ghost h-7" onClick={() => run({ type: "admin.kick", user_id: p.id }, "Removed from servers they don’t own")}>Kick</button>
                  {p.banned ? <button className="btn btn-ghost h-7" onClick={() => run({ type: "admin.ban", user_id: p.id, banned: false }, "Unbanned")}>Unban</button>
                    : <button className="btn btn-danger h-7" onClick={() => run({ type: "admin.ban", user_id: p.id, banned: true }, "Banned")}>Ban</button>}
                  {isOwner(me.id) && <button className="btn btn-ghost h-7" onClick={() => run({ type: "admin.grant", user_id: p.id, admin: !p.is_admin }, p.is_admin ? "Admin removed" : "Made admin")}>{p.is_admin ? "Remove admin" : "Make admin"}</button>}
                </>)}
              </div>); })}
          </div>
        </>)}
        {tab === "servers" && (<>
          <h1 className="text-[22px] font-semibold tracking-tight mb-4">Servers</h1>
          <div className="border border-line rounded-md divide-y divide-line">
            {db.servers.map((s) => (
              <div key={s.id} className="flex items-center gap-3 px-3 h-12">
                <span className="w-3 h-3 rounded-full" style={{ background: s.icon_color }} /><span className="flex-1 truncate">{s.name}<span className="text-fg-3 text-[12px] ml-2">{s.visibility} · {db.members.filter((m) => m.server_id === s.id).length} members</span></span>
                <button className={cx("btn h-7", s.featured ? "btn-primary" : "btn-ghost")} onClick={() => run({ type: "admin.feature", server_id: s.id, featured: !s.featured })}>{s.featured ? "Featured" : "Feature"}</button>
              </div>
            ))}
          </div>
        </>)}
        {tab === "ai" && (<>
          <h1 className="text-[22px] font-semibold tracking-tight mb-1">AI &amp; moderation</h1>
          <p className="text-fg-3 text-[13.5px] mb-5">Pick which models answer Hallway Help, and in what order. Changes apply within seconds.</p>
          {cfgError && <p role="alert" className="text-danger">Couldn’t refresh settings. Reopen this tab to retry.</p>}
          {!cfg && !cfgError && <p className="text-fg-3" role="status">Loading…</p>}
          {cfg && (() => {
            const order = [...(cfg.settings.ai_order?.length ? cfg.settings.ai_order : cfg.known.filter((k) => cfg.providers.find((p) => p.id === k)?.configured)), ...cfg.known].filter((k, i, a) => a.indexOf(k) === i);
            const off = cfg.settings.ai_disabled ?? [], models = cfg.settings.ai_models ?? {};
            const move = (i: number, d: number) => { const o = [...order]; [o[i], o[i + d]] = [o[i + d], o[i]]; void saveCfg({ ai_order: o }); };
            return (<>
              <div className="border border-line rounded-md p-4 mb-5">
                <div className="font-medium">Chat moderation</div>
                <p className="text-fg-3 text-[13px]">The word filter runs first. Blocked words trigger a {cfg.moderation.timeout}-second timeout. Confirmed attempts to manipulate moderation trigger a {cfg.moderation.injection}-second timeout.</p>
                <p className="text-fg-3 text-[13px] mt-2">{cfg.settings.mod_enabled === false ?
                  "AI moderation is off. Held text posts with a staff report. Images wait for a moderator." :
                  `Held text is checked by ${[cfg.moderation.gemini && "Gemini",cfg.moderation.groq && "Groq"].filter(Boolean).join(" then ") || "no configured provider"}. Without a decision, held text stays unpublished. Images wait for ${cfg.moderation.gemini ? "Gemini or a moderator" : "a moderator"}.`}</p>
                <button className="btn btn-ghost mt-2" onClick={() => void saveCfg({mod_enabled:cfg.settings.mod_enabled === false})}>{cfg.settings.mod_enabled === false ? "Enable" : "Disable"} AI moderation</button>
              </div>
              <ol className="border border-line rounded-md divide-y divide-line">
                {order.map((id, i) => { const p = cfg.providers.find((x) => x.id === id); const up = !!p?.configured && p.benchedFor === 0 && !off.includes(id); return (
                  <li key={id} className="flex flex-wrap items-center gap-3 px-3 py-2">
                    <span className="font-mono text-fg-3 w-5">{i + 1}</span>
                    <span className="w-28">{p?.label ?? id}</span>
                    <span className={cx("text-[12.5px] flex items-center gap-1.5 w-32", up ? "text-ok" : "text-fg-3")}><span className={cx("w-2 h-2 rounded-full", up ? "bg-ok" : "bg-fg-3")} />{!p?.configured ? "no key" : off.includes(id) ? "switched off" : p.benchedFor ? "cooling down" : "ready"}</span>
                    {p && <span className="text-xs text-fg-3">{p.today} attempts on this instance · {p.dailyLimit} daily across hosts</span>}
                    <input className="input !h-8 flex-1 min-w-[160px] font-mono text-[12.5px]" placeholder={cfg.defaults[id]} defaultValue={models[id] ?? ""} onBlur={(e) => { if (e.target.value.trim() !== (models[id] ?? "")) void saveCfg({ ai_models: { [id]: e.target.value.trim() } }, "Model saved"); }} aria-label={`${id} model`} />
                    <button className="btn btn-ghost h-8" disabled={i === 0} onClick={() => move(i, -1)} aria-label={`Move ${p?.label ?? id} up`}>↑</button>
                    <button className="btn btn-ghost h-8" disabled={i === order.length - 1} onClick={() => move(i, 1)} aria-label={`Move ${p?.label ?? id} down`}>↓</button>
                    <button className={cx("btn h-8", off.includes(id) ? "btn-ghost" : "btn-primary")} onClick={() => saveCfg({ ai_disabled: off.includes(id) ? off.filter((x) => x !== id) : [...off, id] })}>{off.includes(id) ? "Enable" : "Enabled"}</button>
                  </li>); })}
              </ol>
              <p className="text-fg-3 text-[12.5px] mt-3">Leave a model box empty to use the default shown in grey. Gemini moderation has a separate key. The text fallback shares the Groq budget.</p>
            </>);
          })()}
        </>)}
        {tab === "audit" && (<>
          <h1 className="text-[22px] font-semibold tracking-tight mb-4">Audit log</h1>
          <div className="border border-line rounded-md divide-y divide-line text-[13px]">
            {audit.map((a) => (
              <div key={a.id} className="px-3 py-2 flex flex-wrap gap-x-3 gap-y-0.5"><span className="text-fg-3 w-36 shrink-0">{timeLabel(a.created_at)}</span><span className="font-mono text-[12px] w-36 shrink-0">{a.action}</span><span className="text-fg-2 truncate">{byId(db, a.actor_id)?.username ?? "System"} · {a.target} {a.note}</span></div>
            ))}
            {queue.loaded && !audit.length && <p className="p-4 text-fg-3">Nothing yet.</p>}
          </div>
        </>)}
      </div></div>
    </Frame>
  );
}
