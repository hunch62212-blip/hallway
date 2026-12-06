"use client";
import { Mark } from "./logo";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useStore } from "@/lib/store";
import { myServers, serverUnread, myConvos, convoUnread, friendsOf, presenceOf, channelsOf } from "@/lib/selectors";
import type { Server, Visibility } from "@/lib/types";
import { Avatar, Modal, cx, initials, useToast, Menu, MenuItem } from "./ui";
import { Icon, type IconName } from "./icons";
import { Field } from "./field";
import games from "@/data/games.json";

export function ServerIcon({ s, size = 44, active }: { s: Pick<Server, "name" | "icon_color">; size?: number; active?: boolean }) {
  return (
    <div className={cx("grid place-items-center font-semibold text-[#1a1712] shadow-[inset_0_1px_0_oklch(1_0_0/.3),inset_0_-1px_0_oklch(0_0_0/.15)] transition-[border-radius] duration-150", active ? "rounded-[12px]" : "rounded-[16px] group-hover:rounded-[12px]")}
      style={{ width: size, height: size, background: s.icon_color, fontSize: size * 0.32 }}>{initials(s.name)}</div>
  );
}

function RailButton({ href, label, active, badge, dot, children, onClick }: { href?: string; label: string; active?: boolean; badge?: number; dot?: boolean; children: ReactNode; onClick?: () => void }) {
  const inner = (
    <>
      <span className={cx("absolute -left-3 w-1 rounded-r bg-accent transition-all", active ? "h-8" : dot ? "h-2" : "h-0 group-hover:h-4")} />
      {children}
      {!!badge && <span className="absolute -bottom-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-danger text-white text-[10.5px] font-semibold grid place-items-center ring-[3px] ring-bg">{badge > 99 ? "99+" : badge}</span>}
    </>
  );
  const cls = "group relative grid place-items-center";
  return (
    <div className="relative flex justify-center" title={label}>
      {href ? <Link href={href} aria-label={badge ? `${label}, ${badge} new` : label} aria-current={active ? "page" : undefined} className={cls}>{inner}</Link> : <button type="button" aria-label={label} onClick={onClick} className={cls}>{inner}</button>}
    </div>
  );
}
function RailGlyph({ icon, active, accent }: { icon: IconName; active?: boolean; accent?: boolean }) {
  return (
    <div className={cx("w-11 h-11 grid place-items-center transition-all duration-150",
      active ? "rounded-[12px] bg-accent text-accent-ink" : cx("rounded-[16px] group-hover:rounded-[12px] bg-bg-2 group-hover:bg-bg-3", accent ? "text-accent" : "text-fg-2"))}>
      <Icon name={icon} size={19} />
    </div>
  );
}

export function Rail() {
  const { db, me } = useStore();
  const path = usePathname();
  const [create, setCreate] = useState(false);
  if (!me) return null;
  const servers = myServers(db, me);
  const dmUnread = myConvos(db, me).reduce((n, c) => n + convoUnread(db, me, c.convo.id).count, 0) + friendsOf(db, me).incoming.length;
  return (
    <nav className="w-[68px] shrink-0 bg-bg flex flex-col items-center py-3 gap-2 overflow-y-auto overflow-x-hidden" aria-label="Servers">
      <RailButton href="/app" label="Home" active={path === "/app" || path.startsWith("/app/dm")} badge={dmUnread}>
        <div className={cx("w-11 h-11 grid place-items-center transition-all", path === "/app" || path.startsWith("/app/dm") ? "rounded-[12px] bg-accent" : "rounded-[16px] bg-bg-2 group-hover:rounded-[12px]")}>
          <Mark size={26} color={path === "/app" || path.startsWith("/app/dm") ? "var(--accent-ink)" : "var(--accent)"} />
        </div>
      </RailButton>
      <div className="w-8 h-px bg-line-2 my-0.5" />
      {servers.map((s) => {
        const u = serverUnread(db, me, s.id);
        const active = path.startsWith(`/app/s/${s.id}`);
        return <RailButton key={s.id} href={`/app/s/${s.id}`} label={s.name} active={active} dot={u.count > 0} badge={u.mention ? u.count : 0}><ServerIcon s={s} active={active} /></RailButton>;
      })}
      <RailButton label="Create a server" onClick={() => setCreate(true)}><RailGlyph icon="plus" accent /></RailButton>
      <RailButton href="/app/discover" label="Discover servers" active={path.startsWith("/app/discover")}><RailGlyph icon="compass" active={path.startsWith("/app/discover")} accent /></RailButton>
      <div className="w-8 h-px bg-line-2 my-0.5" />
      <RailButton href="/app/games" label="Games" active={path.startsWith("/app/games")}><RailGlyph icon="pad" active={path.startsWith("/app/games")} /></RailButton>
      <RailButton href="/app/listen" label="Listen & watch" active={path.startsWith("/app/listen")}><RailGlyph icon="music" active={path.startsWith("/app/listen")} /></RailButton>
      <RailButton href="/app/ask" label="Ask Hallway (AI)" active={path.startsWith("/app/ask")}><RailGlyph icon="ask" active={path.startsWith("/app/ask")} accent /></RailButton>
      {me.is_admin && <RailButton href="/app/admin" label="Moderation" active={path.startsWith("/app/admin")} badge={db.reports.filter((r) => r.status === "open").length + db.messages.filter((m) => m.image_status === "pending").length}><RailGlyph icon="shield" active={path.startsWith("/app/admin")} /></RailButton>}
      <CreateServer open={create} onClose={() => setCreate(false)} />
    </nav>
  );
}

const COLORS = ["#f5c542", "#f2a65a", "#e26d5c", "#7fb685", "#6fa8dc", "#c7a8f0", "#d9d3c4"];
export const TAGS = ["general", "study", "gaming", "music", "art", "sports", "memes", "science", "coding", "anime", "books", "minecraft"];

export function CreateServer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { b } = useStore();
  const router = useRouter(); const toast = useToast();
  const [f, setF] = useState({ name: "", description: "", visibility: "public" as Visibility, tags: [] as string[], icon_color: COLORS[0] });
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  async function create() {
    setBusy(true);
    const r = await b.act({ type: "server.create", ...f });
    setBusy(false);
    if (!r.ok) return toast(r.error!, "error");
    onClose(); router.push(`/app/s/${r.id}`);
  }
  async function joinCode() {
    const r = await b.act({ type: "invite.use", code });
    if (!r.ok) return toast(r.error!, "error");
    onClose(); router.push(`/app/s/${r.id}`);
  }
  return (
    <Modal open={open} onClose={onClose} title="Start a server" width={480}
      footer={<><button className="btn btn-ghost" onClick={onClose}>Cancel</button><button className="btn btn-primary" disabled={!f.name.trim() || busy} onClick={create}>Create server</button></>}>
      <div className="space-y-4">
        <div className="flex gap-4 items-center">
          <ServerIcon s={{ name: f.name || "?", icon_color: f.icon_color }} size={56} active />
          <div className="flex gap-1.5 flex-wrap">{COLORS.map((c) => <button key={c} aria-label={`Color ${c}`} onClick={() => setF({ ...f, icon_color: c })} aria-pressed={f.icon_color === c} className="w-8 h-8 rounded-full" style={{ background: c, outline: f.icon_color === c ? "2px solid var(--fg)" : undefined, outlineOffset: 2 }} />)}</div>
        </div>
        <Field label="Name"><input className="input" autoFocus maxLength={40} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Chem 2nd period" /></Field>
        <Field label="Description" hint="optional"><input className="input" maxLength={200} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} placeholder="What's it for?" /></Field>
        <div>
          <span className="text-[13px] font-medium text-fg-2 block mb-1.5">Who can join</span>
          <div className="grid grid-cols-3 gap-2">
            {([["public", "globe", "Anyone", "Listed in Discover"], ["friends", "users", "Friends", "Your friends only"], ["private", "lock", "Invite only", "Needs a link"]] as const).map(([v, icon, t, d]) => (
              <button key={v} type="button" aria-pressed={f.visibility === v} onClick={() => setF({ ...f, visibility: v })} className={cx("text-left p-2.5 rounded-md border", f.visibility === v ? "border-accent bg-accent-soft" : "border-line-2 hover:bg-bg-3")}>
                <Icon name={icon} size={15} /><div className="font-medium text-[13px] mt-1.5">{t}</div><div className="text-[11.5px] text-fg-3">{d}</div>
              </button>
            ))}
          </div>
        </div>
        {f.visibility === "public" && (
          <div><span className="text-[13px] font-medium text-fg-2 block mb-1.5">Tags <span className="text-fg-3 font-normal">(up to 4, helps people find you)</span></span>
            <div className="flex flex-wrap gap-1.5">{TAGS.map((t) => <button key={t} className="chip" aria-pressed={f.tags.includes(t)} onClick={() => setF({ ...f, tags: f.tags.includes(t) ? f.tags.filter((x) => x !== t) : [...f.tags, t].slice(0, 4) })}>{t}</button>)}</div>
          </div>
        )}
        <div className="pt-3 border-t border-line">
          <span className="text-[13px] font-medium text-fg-2 block mb-1.5">Have an invite instead?</span>
          <div className="flex gap-2"><input className="input font-mono" placeholder="invite code or link" aria-label="Invite code or link" value={code} onChange={(e) => setCode(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && code.trim()) void joinCode(); }} /><button className="btn btn-ghost" disabled={!code.trim()} onClick={joinCode}>Join</button></div>
        </div>
      </div>
    </Modal>
  );
}

export function UserBar() {
  const { b, me, db } = useStore();
  const router = useRouter(); const toast = useToast();
  if (!me) return null;
  const status = presenceOf(me, new Set([me.id]));
  const set = async (s: typeof me.status) => { const r = await b.act({ type: "profile.update", patch: { status: s } }); if (!r.ok) toast(r.error!, "error"); };
  const muted = me.muted_until && me.muted_until > new Date().toISOString();
  return (
    <div className="h-[52px] shrink-0 mx-2 mb-2 mt-1 panel px-1.5 flex items-center gap-1">
      <Menu align="left" trigger={(o) => (
        <button onClick={o} aria-haspopup="menu" aria-label="Account and status menu" className="flex items-center gap-2 px-1.5 py-1 rounded hover:bg-bg-3 min-w-0 flex-1 text-left">
          <Avatar p={me} size={32} status={status} ring="var(--bg-2)" />
          <div className="min-w-0 leading-tight">
            <div className="text-[13px] font-semibold truncate">{me.display_name}</div>
            <div className="text-[11.5px] text-fg-3 truncate">{muted ? "Muted" : me.playing ? `Playing ${me.playing}` : me.custom_status || `@${me.username}`}</div>
          </div>
        </button>
      )}>
        {(close) => (<>
          {(["online", "idle", "dnd", "invisible"] as const).map((s) => (
            <MenuItem key={s} onClick={() => { void set(s); close(); }}>
              <span className="w-2.5 h-2.5 rounded-full" style={{ background: { online: "var(--ok)", idle: "var(--idle)", dnd: "var(--danger)", invisible: "var(--fg-3)" }[s] }} />
              {{ online: "Online", idle: "Idle", dnd: "Do not disturb", invisible: "Invisible" }[s]}{me.status === s && <Icon name="check" size={14} className="ml-auto" />}
            </MenuItem>
          ))}
          <div className="h-px bg-line my-1" />
          <MenuItem icon="logout" onClick={async () => { await b.signOut(); router.replace("/login"); }}>Log out</MenuItem>
        </>)}
      </Menu>
      <Link href="/app/settings" className="p-2.5 rounded text-fg-3 hover:text-fg hover:bg-bg-3" aria-label="Settings" title="Settings"><Icon name="gear" size={17} /></Link>
      <span className="sr-only">{db.profiles.length}</span>
    </div>
  );
}

/** Sidebar + main column. Every app page renders inside one. */
export function Frame({ sidebar, children, aside }: { sidebar: ReactNode; children: ReactNode; aside?: ReactNode }) {
  const path = usePathname();
  const [drawer, setDrawer] = useState(false);
  const handle = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => { setDrawer(false); }, [path]);
  useEffect(() => {
    if (!drawer) return;
    panel.current?.focus();
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") { setDrawer(false); handle.current?.focus(); } };
    window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k);
  }, [drawer]);
  return (
    <>
      <div className="w-[240px] shrink-0 bg-bg flex flex-col max-md:hidden">
        <div className="flex-1 min-h-0 flex flex-col">{sidebar}</div>
        <UserBar />
      </div>
      {sidebar && (
        <button ref={handle} type="button" onClick={() => setDrawer(true)} aria-label="Open menu" aria-expanded={drawer}
          className="md:hidden fixed left-[68px] top-1/2 -translate-y-1/2 z-30 w-5 h-14 rounded-r-md bg-bg-3 border border-l-0 border-line-2 text-fg-2 grid place-items-center">
          <span aria-hidden className="text-[16px] leading-none">›</span>
        </button>
      )}
      {sidebar && drawer && (
        <div className="md:hidden fixed inset-0 z-40 flex" onMouseDown={(e) => e.target === e.currentTarget && setDrawer(false)}>
          <div className="w-[68px] shrink-0 bg-black/60" onMouseDown={() => setDrawer(false)} />
          <div ref={panel} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Menu" onClick={(e) => { if ((e.target as HTMLElement).closest("a")) setDrawer(false); }} className="pop w-[min(260px,calc(100vw-68px))] bg-bg flex flex-col border-r border-line outline-none">
            <div className="flex-1 min-h-0 flex flex-col">{sidebar}</div>
            <UserBar />
          </div>
          <div className="flex-1 bg-black/60" onMouseDown={() => setDrawer(false)} />
        </div>
      )}
      {/* On mobile the drawer handle sits in its own 20px gutter so it never covers page content. */}
      <main className={cx("route-in flex-1 min-w-0 flex flex-col bg-bg-2 my-1.5 mr-1.5 rounded-[12px] border border-line overflow-hidden shadow-[var(--shadow)]", sidebar ? "max-md:ml-5" : "max-md:ml-0")}>{children}</main>
      {aside}
    </>
  );
}

export function SideLink({ href, active, icon, children, right, muted }: { href: string; active?: boolean; icon?: ReactNode; children: ReactNode; right?: ReactNode; muted?: boolean }) {
  return (
    <Link href={href} aria-current={active ? "page" : undefined} className={cx("group flex items-center gap-2 min-h-8 px-2 mx-2 rounded text-[14px]", active ? "bg-bg-3 text-fg shadow-[inset_0_1px_0_var(--hi)]" : muted ? "text-fg-3 hover:bg-bg-1 hover:text-fg-2" : "text-fg-2 hover:bg-bg-1 hover:text-fg")}>
      {icon}<span className="truncate flex-1">{children}</span>{right}
    </Link>
  );
}

/** Ctrl/Cmd+K: jump anywhere. */
export function QuickSwitcher() {
  const { db, me } = useStore();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState(""); const [i, setI] = useState(0);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setOpen((o) => !o); setQ(""); setI(0); } };
    window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k);
  }, []);
  const items = useMemo(() => {
    if (!me) return [];
    const all: { label: string; sub: string; href: string }[] = [
      ...myServers(db, me).flatMap((s) => channelsOf(db, s.id).map((c) => ({ label: `${c.kind === "watch" ? "▸" : "#"} ${c.name}`, sub: s.name, href: `/app/s/${s.id}/${c.id}` }))),
      ...myConvos(db, me).map((c) => ({ label: `@ ${c.name}`, sub: "Direct message", href: `/app/dm/${c.convo.id}` })),
      ...(games as { id: string; title: string }[]).map((g) => ({ label: g.title, sub: "Game", href: `/app/games/${g.id}` })),
      { label: "Discover servers", sub: "Page", href: "/app/discover" }, { label: "Settings", sub: "Page", href: "/app/settings" },
    ];
    const t = q.toLowerCase().trim();
    return (t ? all.filter((x) => x.label.toLowerCase().includes(t) || x.sub.toLowerCase().includes(t)) : all.slice(0, 40)).slice(0, 12);
  }, [db, me, q]);
  useEffect(() => { if (open) document.getElementById(`qs-${i}`)?.scrollIntoView({ block: "nearest" }); }, [open, i]);
  if (!open) return null;
  const go = (href: string) => { setOpen(false); router.push(href); };
  return (
    <Modal open onClose={() => setOpen(false)} width={520}>
      <div className="pt-5">
        <input autoFocus role="combobox" aria-expanded="true" aria-controls="qs-list" aria-activedescendant={items[i] ? `qs-${i}` : undefined} aria-label="Jump to" className="input h-11 text-[15px]" placeholder="Where to? Channels, DMs, games…" value={q}
          onChange={(e) => { setQ(e.target.value); setI(0); }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") { e.preventDefault(); setI((x) => Math.min(x + 1, items.length - 1)); }
            if (e.key === "ArrowUp") { e.preventDefault(); setI((x) => Math.max(x - 1, 0)); }
            if (e.key === "Enter" && items[i]) go(items[i].href);
          }} />
        <div id="qs-list" role="listbox" aria-label="Results" className="mt-2 max-h-[340px] overflow-y-auto">
          {items.map((x, n) => (
            <button key={x.href} id={`qs-${n}`} role="option" aria-selected={n === i} tabIndex={-1} onMouseEnter={() => setI(n)} onClick={() => go(x.href)} className={cx("w-full flex items-center justify-between px-3 h-9 rounded text-left", n === i ? "bg-bg-3" : "")}>
              <span className="truncate">{x.label}</span><span className="text-fg-3 text-[12px] ml-3 shrink-0">{x.sub}</span>
            </button>
          ))}
          {!items.length && <p className="text-fg-3 text-[13px] px-3 py-4" role="status">Nothing matches.</p>}
        </div>
        <p className="text-fg-3 text-[11.5px] mt-3 flex gap-3 max-sm:hidden"><span><span className="kbd">↑</span> <span className="kbd">↓</span> move</span><span><span className="kbd">↵</span> open</span><span><span className="kbd">esc</span> close</span></p>
      </div>
    </Modal>
  );
}
