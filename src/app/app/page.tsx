"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useStore } from "@/lib/store";
import { friendsOf, presenceOf, byId } from "@/lib/selectors";
import { Frame } from "@/components/shell";
import { HomeSidebar } from "@/components/home-sidebar";
import { ProfileCard } from "@/components/chat";
import { Avatar, cx, useToast } from "@/components/ui";
import { Icon } from "@/components/icons";
import type { Profile } from "@/lib/types";

export default function Home() {
  const { b, db, me } = useStore();
  const toast = useToast(); const router = useRouter();
  const [tab, setTab] = useState<"online" | "all" | "pending" | "blocked" | "add">("online");
  const [username, setUsername] = useState("");
  const [card, setCard] = useState<string | null>(null);
  if (!me) return null;
  const f = friendsOf(db, me);
  const blocked = db.blocks.filter((x) => x.blocker_id === me.id).map((x) => byId(db, x.blocked_id)).filter(Boolean) as Profile[];
  const online = f.accepted.filter((p) => presenceOf(p, b.online) !== "offline");
  const run = async (a: Parameters<typeof b.act>[0], ok?: string) => { const r = await b.act(a); if (!r.ok) toast(r.error!, "error"); else if (ok) toast(ok, "ok"); return r; };
  const dm = async (id: string) => { const r = await run({ type: "dm.open", user_ids: [id] }); if (r.ok) router.push(`/app/dm/${r.id}`); };

  const Person = ({ p, children }: { p: Profile; children: React.ReactNode }) => (
    <div className="group flex items-center gap-3 px-3 h-[60px] border-t border-line hover:bg-bg-3 rounded">
      <button onClick={() => setCard(p.id)} aria-label={`View ${p.display_name}`}><Avatar p={p} size={36} status={presenceOf(p, b.online)} ring="var(--bg-2)" /></button>
      <button onClick={() => setCard(p.id)} className="min-w-0 flex-1 text-left leading-tight">
        <div className="font-semibold">{p.display_name} <span className="font-normal text-fg-3 font-mono text-[12px] opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 max-md:opacity-100 max-sm:hidden">@{p.username}</span></div>
        <div className="text-[12.5px] text-fg-3 truncate">{p.playing ? `Playing ${p.playing}` : p.custom_status || { online: "Online", idle: "Idle", dnd: "Do not disturb", offline: "Offline" }[presenceOf(p, b.online)]}</div>
      </button>
      <div className="flex gap-1.5">{children}</div>
    </div>
  );
  const Round = ({ icon, label, onClick, danger }: { icon: Parameters<typeof Icon>[0]["name"]; label: string; onClick(): void; danger?: boolean }) => (
    <button onClick={onClick} title={label} aria-label={label} className={cx("w-10 h-10 rounded-full bg-bg-1 grid place-items-center", danger ? "text-fg-3 hover:text-danger" : "text-fg-2 hover:text-fg")}><Icon name={icon} size={16} /></button>
  );
  const list = tab === "online" ? online : tab === "all" ? f.accepted : [];
  const activity = f.accepted.filter((p) => p.playing && presenceOf(p, b.online) !== "offline");
  return (
    <Frame sidebar={<HomeSidebar />} aside={
      <aside className="w-[300px] shrink-0 border-l border-line bg-bg-2 p-4 max-xl:hidden overflow-y-auto">
        <h2 className="text-[17px] font-semibold tracking-tight mb-3">Active now</h2>
        {activity.length ? activity.map((p) => (
          <button key={p.id} onClick={() => router.push("/app/games")} className="w-full text-left border border-line rounded-md p-3 mb-2 hover:bg-bg-3">
            <div className="flex items-center gap-2.5"><Avatar p={p} size={30} status="online" ring="var(--bg-2)" /><div className="leading-tight"><div className="font-medium text-[13.5px]">{p.display_name}</div><div className="text-[12px] text-ok">Playing {p.playing}</div></div></div>
          </button>
        )) : <div className="border border-dashed border-line-2 rounded-md p-4 text-center"><p className="font-medium text-[13.5px]">It&apos;s quiet for now…</p><p className="text-fg-3 text-[12.5px] mt-1">When friends start a game, you&apos;ll see it here.</p></div>}
      </aside>
    }>
      <div className="min-h-12 py-2 shrink-0 px-3 sm:px-4 flex flex-wrap items-center gap-1 border-b border-line [&>*]:shrink-0">
        <Icon name="users" size={18} className="text-fg-3 mr-2 max-sm:hidden" /><h1 className="font-semibold mr-3">Friends</h1>
        {(["online", "all", "pending", "blocked"] as const).map((t) => (
          <button key={t} aria-pressed={tab === t} onClick={() => setTab(t)} className={cx("h-8 px-2.5 rounded text-[13.5px] capitalize", tab === t ? "bg-bg-4 text-fg" : "text-fg-2 hover:bg-bg-3")}>
            {t}{t === "pending" && f.incoming.length > 0 && <span className="ml-1.5 inline-grid min-w-[16px] h-4 px-1 rounded-full bg-danger text-white text-[10px] font-semibold place-items-center">{f.incoming.length}</span>}
          </button>
        ))}
        <button aria-pressed={tab === "add"} onClick={() => setTab("add")} className={cx("h-8 px-2.5 rounded text-[13.5px] ml-1", tab === "add" ? "text-accent bg-accent-soft" : "bg-accent text-accent-ink font-medium")}>Add friend</button>
      </div>
      <div className="flex-1 overflow-y-auto px-3 sm:px-5 py-4">
        {tab === "add" ? (
          <div className="max-w-xl">
            <h2 className="font-semibold text-[16px]">Add a friend</h2>
            <p className="text-fg-3 text-[13.5px] mt-1 mb-3">You can add friends by their Hallway username.</p>
            <form className="flex gap-2" onSubmit={async (e) => { e.preventDefault(); const r = await run({ type: "friend.request", username }); if (r.ok) { toast(r.warning === "accepted" ? "You're now friends!" : `Request sent to @${username}`, "ok"); setUsername(""); } }}>
              <input className="input h-11 font-mono" placeholder="username" aria-label="Username" autoCapitalize="none" autoComplete="off" value={username} onChange={(e) => setUsername(e.target.value)} autoFocus />
              <button className="btn btn-primary h-11" disabled={!username.trim()}>Send request</button>
            </form>
            <p className="text-fg-3 text-[12.5px] mt-6">Tip: only add people you actually know. You can always block or report from someone&apos;s profile.</p>
          </div>
        ) : tab === "pending" ? (
          <>
            <div className="label mb-2">Incoming — {f.incoming.length}</div>
            {f.incoming.map(({ id, p }) => <Person key={id} p={p}><Round icon="check" label="Accept" onClick={() => run({ type: "friend.respond", friendship_id: id, accept: true }, "Friend added")} /><Round icon="x" label="Ignore" danger onClick={() => run({ type: "friend.respond", friendship_id: id, accept: false })} /></Person>)}
            <div className="label mb-2 mt-6">Sent — {f.outgoing.length}</div>
            {f.outgoing.map(({ id, p }) => <Person key={id} p={p}><Round icon="x" label="Cancel" danger onClick={() => run({ type: "friend.respond", friendship_id: id, accept: false })} /></Person>)}
          </>
        ) : tab === "blocked" ? (
          <>
            <div className="label mb-2">Blocked — {blocked.length}</div>
            {blocked.map((p) => <Person key={p.id} p={p}><button className="btn btn-ghost h-8" onClick={() => run({ type: "block.toggle", user_id: p.id }, "Unblocked")}>Unblock</button></Person>)}
          </>
        ) : (
          <>
            <div className="label mb-2">{tab === "online" ? "Online" : "All friends"} — {list.length}</div>
            {list.map((p) => <Person key={p.id} p={p}><Round icon="send" label="Message" onClick={() => dm(p.id)} /><Round icon="x" label="Remove friend" danger onClick={() => run({ type: "friend.remove", user_id: p.id })} /></Person>)}
            {!list.length && (
              <div className="py-16 text-center">
                <div className="font-display italic text-[34px] leading-none">{tab === "online" ? "Nobody's around." : "No friends yet."}</div>
                <p className="text-fg-3 text-[13.5px] mt-2 mb-4">{f.incoming.length ? `You have ${f.incoming.length} pending request${f.incoming.length > 1 ? "s" : ""}.` : "Join a server from Discover to meet people."}</p>
                <button className="btn btn-ghost" onClick={() => setTab(f.incoming.length ? "pending" : "add")}>{f.incoming.length ? "See requests" : "Add a friend"}</button>
              </div>
            )}
          </>
        )}
      </div>
      <ProfileCard id={card} onClose={() => setCard(null)} />
    </Frame>
  );
}
