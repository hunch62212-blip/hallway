"use client";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { useStore } from "@/lib/store";
import { presenceOf, byId, isFriend } from "@/lib/selectors";
import { Frame, ServerIcon, TAGS } from "@/components/shell";
import { HomeSidebar } from "@/components/home-sidebar";
import { cx, useToast } from "@/components/ui";
import { Icon } from "@/components/icons";
import type { Server } from "@/lib/types";

export default function Discover() {
  const { b, db, me } = useStore();
  const router = useRouter(); const toast = useToast();
  const [q, setQ] = useState(""); const [tag, setTag] = useState<string | null>(null);
  const [sort, setSort] = useState<"active" | "members" | "new">("active");
  const stats = useMemo(() => {
    const m: Record<string, { members: number; online: number; recent: number }> = {};
    const weekAgo = new Date(Date.now() - 7 * 86400_000).toISOString();
    for (const s of db.servers) {
      const mem = db.members.filter((x) => x.server_id === s.id);
      const chans = new Set(db.channels.filter((c) => c.server_id === s.id).map((c) => c.id));
      m[s.id] = { members: mem.length, online: mem.filter((x) => presenceOf(byId(db, x.user_id), b.online) !== "offline").length, recent: db.messages.filter((x) => x.channel_id && chans.has(x.channel_id) && x.created_at > weekAgo).length };
    }
    return m;
  }, [db, b.online]);
  if (!me) return null;
  const visible = db.servers.filter((s) => s.visibility === "public" || (s.visibility === "friends" && isFriend(db, me, s.owner_id)));
  const t = q.toLowerCase().trim();
  const list = visible
    .filter((s) => (!tag || s.tags.includes(tag)) && (!t || s.name.toLowerCase().includes(t) || s.description.toLowerCase().includes(t) || s.tags.some((x) => x.includes(t))))
    .sort((a, c) => sort === "new" ? c.created_at.localeCompare(a.created_at) : sort === "members" ? stats[c.id].members - stats[a.id].members : stats[c.id].recent + stats[c.id].online * 5 - (stats[a.id].recent + stats[a.id].online * 5));
  const featured = visible.filter((s) => s.featured);
  const joined = (s: Server) => db.members.some((m) => m.server_id === s.id && m.user_id === me.id);
  async function join(s: Server) {
    if (joined(s)) return router.push(`/app/s/${s.id}`);
    const r = await b.act({ type: "server.join", server_id: s.id });
    if (!r.ok) return toast(r.error!, "error");
    toast(`Joined ${s.name}`, "ok"); router.push(`/app/s/${s.id}`);
  }
  return (
    <Frame sidebar={<HomeSidebar />}>
      <div className="flex-1 overflow-y-auto">
        <div className="max-w-[1040px] mx-auto px-4 sm:px-6 py-6 sm:py-8">
          <p className="label mb-2">Discover</p>
          <h1 className="font-display text-[34px] sm:text-[48px] leading-none">Find your people.</h1>
          <div className="mt-6 flex gap-2 flex-wrap items-center">
            <div className="relative flex-1 min-w-[200px]"><input className="input h-10 pl-9" type="search" aria-label="Search servers" placeholder="Search servers — e.g. chemistry, minecraft, drawing" value={q} onChange={(e) => setQ(e.target.value)} /><Icon name="search" size={15} className="absolute left-3 top-3 text-fg-3 pointer-events-none" /></div>
            <select className="input h-10 w-full sm:w-40" value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} aria-label="Sort"><option value="active">Most active</option><option value="members">Most members</option><option value="new">Newest</option></select>
          </div>
          <div className="mt-3 flex flex-wrap gap-1.5">
            <button className="chip" aria-pressed={!tag} onClick={() => setTag(null)}>All</button>
            {TAGS.map((x) => <button key={x} className="chip" aria-pressed={tag === x} onClick={() => setTag(tag === x ? null : x)}>{x}</button>)}
          </div>

          {!t && !tag && featured.length > 0 && (
            <div className="mt-8 grid md:grid-cols-2 gap-3">
              {featured.map((s) => (
                <div key={s.id} className="relative overflow-hidden rounded-md border border-line-2 p-4 sm:p-5 flex gap-3 sm:gap-4" style={{ background: `linear-gradient(135deg, color-mix(in srgb, ${s.icon_color} 16%, var(--bg-1)), var(--bg-1) 70%)` }}>
                  <ServerIcon s={s} size={56} active />
                  <div className="min-w-0 flex-1">
                    <span className="label text-accent">Featured</span>
                    <h3 className="text-[18px] font-semibold tracking-tight">{s.name}</h3>
                    <p className="text-fg-2 text-[13.5px] mt-1 line-clamp-2">{s.description}</p>
                    <div className="flex items-center flex-wrap gap-x-4 gap-y-2 mt-3 text-[12.5px] text-fg-3">
                      <span className="flex items-center gap-1.5"><span className="w-2 h-2 rounded-full bg-ok" />{stats[s.id].online} online</span>
                      <span>{stats[s.id].members} members</span>
                      <button className="btn btn-primary h-9 ml-auto" onClick={() => join(s)}>{joined(s) ? "Open" : "Join"}</button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="mt-8 border-t border-line">
            {list.map((s) => (
              <div key={s.id} className="flex items-center gap-3 sm:gap-4 py-4 border-b border-line">
                <ServerIcon s={s} size={48} active />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2"><h3 className="font-semibold truncate">{s.name}</h3>
                    {s.visibility === "friends" && <span className="label border border-line-2 rounded px-1">friends</span>}</div>
                  <p className="text-fg-2 text-[13.5px] truncate">{s.description || "No description yet."}</p>
                  <p className="sm:hidden text-[12px] text-fg-3 mt-0.5">{stats[s.id].online} online · {stats[s.id].members} members</p>
                  <div className="flex flex-wrap gap-x-2 gap-y-0.5 mt-1.5">{s.tags.map((x) => <span key={x} className="text-[11.5px] text-fg-3 font-mono">#{x}</span>)}</div>
                </div>
                <div className="text-right text-[12.5px] text-fg-3 shrink-0 w-28 hidden sm:block">
                  <div className="flex items-center gap-1.5 justify-end"><span className="w-2 h-2 rounded-full bg-ok" />{stats[s.id].online} online</div>
                  <div>{stats[s.id].members} members</div>
                </div>
                <button className={cx("btn h-9 w-20 justify-center shrink-0", joined(s) ? "btn-ghost" : "btn-primary")} onClick={() => join(s)}>{joined(s) ? "Open" : "Join"}</button>
              </div>
            ))}
            {!list.length && <p className="py-12 text-center text-fg-3">No servers match. <button className="underline hover:text-fg" onClick={() => { setQ(""); setTag(null); }}>Clear filters</button></p>}
          </div>
        </div>
      </div>
    </Frame>
  );
}
