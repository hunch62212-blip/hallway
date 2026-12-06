"use client";
import { useState } from "react";
import { useStore } from "@/lib/store";
import { Frame, SideLink } from "@/components/shell";
import { WatchRoomPanel, type SearchKind } from "@/components/watch";
import { cx, useToast } from "@/components/ui";
import { Icon } from "@/components/icons";
import { myServers, channelsOf } from "@/lib/selectors";

const STATIONS = [
  { id: "rFZHOHl-L8A", title: "lofi hip hop radio — beats to relax/study to", by: "Lofi Girl", tint: "#c7a8f0" },
  { id: "4xDzrJKXOOY", title: "synthwave radio — beats to chill/game to", by: "Lofi Girl", tint: "#e26d5c" },
  { id: "5yx6BWlEVcY", title: "Chillhop Radio — jazzy & lofi hip hop beats", by: "Chillhop Music", tint: "#7fb685" },
  { id: "E2vONfzoyRI", title: "jazz lofi radio — beats to chill/study to", by: "Lofi Girl", tint: "#f2a65a" },
];

export default function Listen() {
  const { b, db, me } = useStore();
  const toast = useToast();
  const [tab, setTab] = useState<SearchKind>("music");
  if (!me) return null;
  const room = `solo:${me.id}`;
  const parties = myServers(db, me).flatMap((s) => channelsOf(db, s.id).filter((c) => c.kind === "watch").map((c) => ({ s, c, w: db.watch_rooms.find((r) => r.id === c.id) })));
  return (
    <Frame sidebar={
      <>
        <div className="h-12 px-4 flex items-center border-b border-line font-semibold">Listen & watch</div>
        <div className="flex-1 overflow-y-auto py-3">
          <div className="label px-4 mb-1">Your room</div>
          <SideLink href="/app/listen" active icon={<Icon name="music" size={16} className="text-fg-3" />}>Solo session</SideLink>
          <div className="label px-4 mt-4 mb-1">Watch parties</div>
          {parties.map(({ s, c, w }) => (
            <SideLink key={c.id} href={`/app/s/${s.id}/${c.id}`} icon={<Icon name="tv" size={16} className="text-fg-3 shrink-0" />}
              right={w?.playing ? <span className="w-2 h-2 rounded-full bg-ok animate-pulse" /> : null}>
              <span className="block leading-tight truncate">{s.name}</span><span className="block text-[11.5px] text-fg-3 truncate">{w?.playing ? w.title : `#${c.name}`}</span>
            </SideLink>
          ))}
          {!parties.length && <p className="px-4 text-[12.5px] text-fg-3">Join a server to find watch parties.</p>}
        </div>
      </>
    }>
      <div className="h-12 shrink-0 px-4 flex items-center gap-3 border-b border-line">
        <Icon name={tab === "music" ? "music" : "tv"} size={18} className="text-fg-3" /><h1 className="font-semibold truncate min-w-0">Solo session</h1>
        <div className="flex h-full ml-auto sm:ml-2 shrink-0" role="tablist" aria-label="Videos or music">
          {(["video", "music"] as const).map((k) => (
            <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
              className={cx("px-3 h-full text-[13.5px] border-b-2 -mb-px whitespace-nowrap focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--accent)]", tab === k ? "border-[var(--accent)] text-fg font-medium" : "border-transparent text-fg-3 hover:text-fg")}>
              {k === "video" ? "YouTube videos" : "Music"}
            </button>
          ))}
        </div>
        <span className="text-fg-2 text-[12.5px] ml-auto hidden md:block">Keeps playing while you chat — look bottom-left.</span>
      </div>
      <WatchRoomPanel roomId={room} kind={tab} extra={tab === "music" ? (
        <div className="mt-6 px-4 sm:px-0 pb-6">
          <div className="label mb-2" role="heading" aria-level={2}>Study stations · live 24/7</div>
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-2">
            {STATIONS.map((st) => (
              <button key={st.id} onClick={async () => { const r = await b.act({ type: "watch.update", room_id: room, op: { kind: "load", video_id: st.id, title: st.title } }); if (!r.ok) toast(r.error!, "error"); }}
                aria-label={`Play ${st.title}`} className="text-left p-3 rounded-md border border-line hover:border-line-2 hover:bg-bg-3 flex gap-3 items-center min-h-[56px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--accent)]">
                <span className="w-9 h-9 rounded grid place-items-center shrink-0" style={{ background: st.tint, color: "#1a1712" }}><Icon name="play" size={14} /></span>
                <span className="min-w-0"><span className="block text-[13px] font-medium leading-tight line-clamp-2">{st.title}</span><span className="block text-[11.5px] text-fg-2">{st.by} · live</span></span>
              </button>
            ))}
          </div>
        </div>
      ) : null} />
    </Frame>
  );
}
