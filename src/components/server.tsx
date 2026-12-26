"use client";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { useStore } from "@/lib/store";
import { channelsOf, groupByCategory, channelUnread, roleOf, presenceOf, byId, isModRole } from "@/lib/selectors";
import type { Server, Role, Profile } from "@/lib/types";
import { Avatar, Menu, MenuItem, Modal, cx, useToast } from "./ui";
import { Icon } from "./icons";
import { SideLink, TAGS } from "./shell";
import { Field } from "./field";
import { ProfileCard, ReportDialog } from "./chat";

export function ServerSidebar({ s, activeChannel }: { s: Server; activeChannel?: string }) {
  const { b, db, me } = useStore();
  const router = useRouter(); const toast = useToast();
  const [settings, setSettings] = useState<null | "overview" | "channels" | "members" | "invites">(null);
  const [invite, setInvite] = useState<string | null>(null);
  const [report, setReport] = useState(false);
  const [muted, setMuted] = useState(() => typeof window !== "undefined" && JSON.parse(localStorage.getItem("hallway:prefs") || "{}").muted?.includes(s.id));
  if (!me) return null;
  const role = roleOf(db, s.id, me.id);
  const admin = me.is_admin || role === "owner" || role === "admin";
  const chans = channelsOf(db, s.id);
  async function makeInvite() {
    const r = await b.act({ type: "invite.create", server_id: s.id, max_uses: null, expires_hours: 24 * 7 });
    if (!r.ok) return toast(r.error!, "error");
    setInvite(`${location.origin}/invite/${r.id}`);
  }
  function toggleMute() {
    const p = JSON.parse(localStorage.getItem("hallway:prefs") || "{}");
    const list: string[] = p.muted ?? [];
    p.muted = muted ? list.filter((x) => x !== s.id) : [...list, s.id];
    localStorage.setItem("hallway:prefs", JSON.stringify(p)); setMuted(!muted);
  }
  return (
    <>
      <Menu align="left" trigger={(o) => (
        <button onClick={o} className="h-12 px-4 flex items-center justify-between border-b border-line hover:bg-bg-2 text-left w-full">
          <span className="font-semibold truncate">{s.name}</span><Icon name="chevron" size={15} className="text-fg-3 shrink-0" />
        </button>
      )}>
        {(close) => (<>
          <MenuItem icon="users" onClick={() => { void makeInvite(); close(); }}>Invite people</MenuItem>
          {admin && <MenuItem icon="gear" onClick={() => { setSettings("overview"); close(); }}>Server settings</MenuItem>}
          {admin && <MenuItem icon="plus" onClick={() => { setSettings("channels"); close(); }}>Create channel</MenuItem>}
          <MenuItem icon={muted ? "bell" : "bellOff"} onClick={() => { toggleMute(); close(); }}>{muted ? "Unmute server" : "Mute notifications"}</MenuItem>
          <div className="h-px bg-line my-1" />
          {role !== "owner" && <MenuItem icon="flag" danger onClick={() => { setReport(true); close(); }}>Report server</MenuItem>}
          {role !== "owner" && <MenuItem icon="logout" danger onClick={async () => { const r = await b.act({ type: "server.leave", server_id: s.id }); close(); if (r.ok) router.push("/app"); else toast(r.error!, "error"); }}>Leave server</MenuItem>}
        </>)}
      </Menu>
      <div className="flex-1 overflow-y-auto py-3">
        {chans.length === 0 && <p className="px-4 text-[13px] text-fg-3">No channels yet.</p>}
        {s.description && <p className="px-4 pb-3 text-[12.5px] text-fg-3 leading-snug">{s.description}</p>}
        {groupByCategory(chans).map(([cat, list]) => (
          <div key={cat} className="mb-3">
            <div className="label px-4 mb-1 flex justify-between items-center">{cat}
              {admin && <button className="hover:text-fg p-1 -m-1" aria-label={`Add channel to ${cat}`} onClick={() => setSettings("channels")}><Icon name="plus" size={13} /></button>}</div>
            {list.map((c) => {
              const u = channelUnread(db, me, c.id);
              return (
                <SideLink key={c.id} href={`/app/s/${s.id}/${c.id}`} active={c.id === activeChannel} muted={!u.count && c.id !== activeChannel}
                  icon={<Icon name={c.kind === "watch" ? "tv" : c.mod_only ? "lock" : "hash"} size={16} className="text-fg-3 shrink-0" />}
                  right={u.mention ? <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-danger text-white text-[10.5px] font-semibold grid place-items-center">{u.count}</span> : u.count && !muted ? <span className="w-1.5 h-1.5 rounded-full bg-fg"><span className="sr-only">unread</span></span> : null}>
                  <span className={cx(u.count && !muted && "font-semibold text-fg")}>{c.name}</span>
                </SideLink>
              );
            })}
          </div>
        ))}
      </div>
      <Modal open={!!invite} onClose={() => setInvite(null)} title={`Invite friends to ${s.name}`}>
        <p className="text-fg-3 text-[13px] mb-2">Link expires in 7 days.</p>
        <div className="flex gap-2"><input readOnly aria-label="Invite link" className="input font-mono text-[12.5px]" value={invite ?? ""} onFocus={(e) => e.target.select()} />
          <button className="btn btn-primary" onClick={() => { void navigator.clipboard.writeText(invite!); toast("Copied", "ok"); }}>Copy</button></div>
      </Modal>
      {settings && <ServerSettings s={s} tab={settings} onTab={setSettings} onClose={() => setSettings(null)} />}
      {report && <ReportDialog target={{ type: "server", id: s.id, label: s.name }} onClose={() => setReport(false)} />}
    </>
  );
}

function ServerSettings({ s, tab, onTab, onClose }: { s: Server; tab: "overview" | "channels" | "members" | "invites"; onTab(t: "overview" | "channels" | "members" | "invites"): void; onClose(): void }) {
  const { b, db, me } = useStore();
  const toast = useToast(); const router = useRouter();
  const [f, setF] = useState({ name: s.name, description: s.description, visibility: s.visibility, tags: s.tags });
  const [nc, setNc] = useState({ name: "", kind: "text" as "text" | "watch", category: "Hangout", topic: "" });
  const [confirm, setConfirm] = useState("");
  useEffect(() => {
    if (tab === "invites") void b.fetchInvites?.(s.id).catch(() => toast("Couldn’t load invitations.", "error"));
  }, [tab, b, s.id, toast]);
  const run = async (a: Parameters<typeof b.act>[0], ok?: string) => { const r = await b.act(a); if (!r.ok) toast(r.error!, "error"); else if (ok) toast(ok, "ok"); return r; };
  const myRole = roleOf(db, s.id, me!.id);
  const members = db.members.filter((m) => m.server_id === s.id);
  return (
    <Modal open onClose={onClose} title="Server settings" width={640}>
      <div className="flex gap-1 border-b border-line mb-4 -mx-5 px-5 overflow-x-auto">
        {(["overview", "channels", "members", "invites"] as const).map((t) => (
          <button key={t} aria-current={tab === t ? "page" : undefined} onClick={() => onTab(t)} className={cx("h-10 px-3 text-[13.5px] capitalize border-b-2 -mb-px", tab === t ? "border-accent text-fg" : "border-transparent text-fg-3 hover:text-fg")}>{t}</button>
        ))}
      </div>
      {tab === "overview" && (
        <div className="space-y-4">
          <Field label="Name"><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} maxLength={40} /></Field>
          <Field label="Description"><textarea className="input" rows={2} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} maxLength={200} /></Field>
          <Field label="Who can join">
            <select className="input" value={f.visibility} onChange={(e) => setF({ ...f, visibility: e.target.value as Server["visibility"] })}>
              <option value="public">Anyone — listed in Discover</option><option value="friends">Friends of the owner</option><option value="private">Invite only</option>
            </select>
          </Field>
          <div className="flex flex-wrap gap-1.5">{TAGS.map((t) => <button key={t} className="chip" aria-pressed={f.tags.includes(t)} onClick={() => setF({ ...f, tags: f.tags.includes(t) ? f.tags.filter((x) => x !== t) : [...f.tags, t].slice(0, 4) })}>{t}</button>)}</div>
          <button className="btn btn-primary" onClick={() => run({ type: "server.update", server_id: s.id, patch: f }, "Saved")}>Save changes</button>
          {myRole === "owner" && (
            <div className="mt-6 pt-4 border-t border-line">
              <div className="label text-danger mb-2">Danger zone</div>
              <p className="text-[13px] text-fg-3 mb-2">Deleting removes every channel and message. Type the server name to confirm.</p>
              <div className="flex gap-2"><input aria-label="Type server name to confirm" className="input" value={confirm} onChange={(e) => setConfirm(e.target.value)} placeholder={s.name} />
                <button className="btn btn-danger" disabled={confirm !== s.name} onClick={async () => { const r = await run({ type: "server.delete", server_id: s.id }); if (r.ok) { onClose(); router.push("/app"); } }}>Delete</button></div>
            </div>
          )}
        </div>
      )}
      {tab === "channels" && (
        <div>
          <div className="grid grid-cols-2 sm:grid-cols-[1fr_120px_130px_auto] gap-2 items-end mb-4">
            <Field label="New channel"><input className="input" placeholder="channel-name" value={nc.name} onChange={(e) => setNc({ ...nc, name: e.target.value })} /></Field>
            <Field label="Type"><select className="input" value={nc.kind} onChange={(e) => setNc({ ...nc, kind: e.target.value as "text" | "watch" })}><option value="text">Text</option><option value="watch">Watch party</option></select></Field>
            <Field label="Category"><input className="input" value={nc.category} onChange={(e) => setNc({ ...nc, category: e.target.value })} /></Field>
            <button className="btn btn-primary" disabled={!nc.name} onClick={async () => { const r = await run({ type: "channel.create", server_id: s.id, ...nc }, "Channel created"); if (r.ok) setNc({ ...nc, name: "" }); }}>Add</button>
          </div>
          <div className="border border-line rounded-md divide-y divide-line">
            {channelsOf(db, s.id).map((c) => (
              <div key={c.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 min-h-11">
                <Icon name={c.kind === "watch" ? "tv" : "hash"} size={15} className="text-fg-3" />
                <span className="flex-1 truncate">{c.name}<span className="text-fg-3 text-[12px] ml-2">{c.category}</span></span>
                <select className="input h-7 w-28 text-[12px]" value={c.slowmode_seconds} title="Slowmode" aria-label={`Slowmode for ${c.name}`} onChange={(e) => run({ type: "channel.update", channel_id: c.id, patch: { slowmode_seconds: Number(e.target.value) } })}>
                  {[0, 5, 10, 30, 60, 300].map((n) => <option key={n} value={n}>{n ? `Slow ${n}s` : "No slowmode"}</option>)}
                </select>
                <label className="text-[12px] text-fg-3 flex items-center gap-1"><input type="checkbox" checked={c.mod_only} onChange={(e) => run({ type: "channel.update", channel_id: c.id, patch: { mod_only: e.target.checked } })} />mods post</label>
                <button className="text-fg-3 hover:text-danger p-1" aria-label={`Delete ${c.name}`} onClick={() => run({ type: "channel.delete", channel_id: c.id }, "Deleted")}><Icon name="trash" size={15} /></button>
              </div>
            ))}
          </div>
        </div>
      )}
      {tab === "members" && (
        <div className="border border-line rounded-md divide-y divide-line max-h-[50vh] overflow-y-auto">
          {members.map((m) => { const p = byId(db, m.user_id); if (!p) return null; return (
            <div key={m.id} className="flex items-center gap-3 px-3 min-h-12 py-1">
              <Avatar p={p} size={28} /><span className="flex-1 truncate">{p.display_name} <span className="text-fg-3 font-mono text-[12px]">@{p.username}</span></span>
              {m.role === "owner" ? <span className="label">owner</span> : (
                <>
                  <select aria-label={`Role for ${p.display_name}`} className="input h-7 w-28 text-[12px]" value={m.role} onChange={(e) => run({ type: "member.role", server_id: s.id, user_id: p.id, role: e.target.value as Role }, "Role updated")}>
                    {(["member", "mod", "admin"] as const).map((r) => <option key={r} value={r}>{r}</option>)}
                  </select>
                  <button className="btn btn-danger h-7 px-2 text-[12px]" onClick={() => run({ type: "member.kick", server_id: s.id, user_id: p.id }, "Removed")}>Kick</button>
                </>
              )}
            </div>
          ); })}
        </div>
      )}
      {tab === "invites" && (
        <div>
          <button className="btn btn-primary mb-3" onClick={() => run({ type: "invite.create", server_id: s.id, max_uses: 25, expires_hours: 24 }, "Invite created (24h, 25 uses)")}>New 24-hour invite</button>
          <div className="border border-line rounded-md divide-y divide-line">
            {db.invites.filter((i) => i.server_id === s.id).map((i) => (
              <div key={i.id} className="flex flex-wrap items-center gap-x-3 px-3 min-h-10 py-1 text-[13px]"><span className="font-mono flex-1">{i.code}</span>
                <span className="text-fg-3">{i.uses}{i.max_uses ? `/${i.max_uses}` : ""} uses</span>
                <span className="text-fg-3">{i.expires_at ? (i.expires_at < new Date().toISOString() ? "expired" : `until ${new Date(i.expires_at).toLocaleDateString()}`) : "never expires"}</span></div>
            ))}
          </div>
        </div>
      )}
    </Modal>
  );
}

export function MemberList({ serverId }: { serverId: string }) {
  const { b, db } = useStore();
  const [card, setCard] = useState<string | null>(null);
  const ms = db.members.filter((m) => m.server_id === serverId).map((m) => ({ m, p: byId(db, m.user_id) })).filter((x): x is { m: typeof x.m; p: Profile } => !!x.p);
  const online = ms.filter((x) => presenceOf(x.p, b.online) !== "offline");
  const offline = ms.filter((x) => presenceOf(x.p, b.online) === "offline");
  const staff = online.filter((x) => isModRole(x.m.role));
  const rest = online.filter((x) => !isModRole(x.m.role));
  const Group = ({ title, list, dim }: { title: string; list: typeof ms; dim?: boolean }) => list.length ? (
    <div className="mb-4">
      <div className="label px-2 mb-1">{title} — {list.length}</div>
      {list.sort((a, b2) => a.p.display_name.localeCompare(b2.p.display_name)).map(({ p }) => (
        <button key={p.id} onClick={() => setCard(p.id)} className={cx("w-full flex items-center gap-2.5 px-2 h-11 rounded hover:bg-bg-3 text-left", dim && "opacity-45 hover:opacity-100")}>
          <Avatar p={p} size={32} status={presenceOf(p, b.online)} ring="var(--bg-1)" />
          <div className="min-w-0 leading-tight"><div className="text-[14px] truncate">{p.display_name}</div>
            {(p.playing || p.custom_status) && <div className="text-[11.5px] text-fg-3 truncate">{p.playing ? `Playing ${p.playing}` : p.custom_status}</div>}</div>
        </button>
      ))}
    </div>
  ) : null;
  return (
    <aside className="w-[232px] shrink-0 bg-bg overflow-y-auto p-2 pt-4 max-xl:hidden">
      <Group title="Staff" list={staff} /><Group title="Online" list={rest} /><Group title="Offline" list={offline} dim />
      <ProfileCard id={card} onClose={() => setCard(null)} serverId={serverId} />
    </aside>
  );
}
