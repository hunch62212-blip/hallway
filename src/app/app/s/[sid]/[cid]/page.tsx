"use client";
import Link from "next/link";
import { use, useMemo } from "react";
import { useStore } from "@/lib/store";
import { byId, roleOf } from "@/lib/selectors";
import { Frame } from "@/components/shell";
import { ServerSidebar, MemberList } from "@/components/server";
import { ChatView, HeaderTools, useCanMod } from "@/components/chat";
import { WatchRoomPanel } from "@/components/watch";
import { Empty } from "@/components/ui";
import { Icon } from "@/components/icons";
import type { Profile } from "@/lib/types";

export default function ChannelPage({ params }: { params: Promise<{ sid: string; cid: string }> }) {
  const { sid, cid } = use(params);
  const { db, me } = useStore();
  const s = db.servers.find((x) => x.id === sid);
  const ch = db.channels.find((c) => c.id === cid);
  const canMod = useCanMod(sid);
  const members = useMemo(() => db.members.filter((m) => m.server_id === sid).map((m) => byId(db, m.user_id)).filter(Boolean) as Profile[], [db, sid]);
  const isMember = !!me && !!roleOf(db, sid, me.id);
  if (!s || !ch || !isMember) return <Frame sidebar={null}><Empty title="Hmm." body="This channel doesn't exist or you don't have access." action={<Link className="btn btn-ghost" href="/app/discover">Find servers</Link>} /></Frame>;

  const header = (
    <div className="h-12 shrink-0 px-4 flex items-center gap-3 border-b border-line">
      <Icon name={ch.kind === "watch" ? "tv" : "hash"} size={18} className="text-fg-3 shrink-0" />
      <h1 className="font-semibold truncate min-w-0 shrink">{ch.name}</h1>
      {ch.topic && <><span className="w-px h-5 bg-line-2 max-sm:hidden" /><span className="text-fg-3 text-[13px] truncate max-sm:hidden">{ch.topic}</span></>}
      {ch.slowmode_seconds > 0 && <span className="label border border-line-2 rounded px-1.5 py-0.5">slow {ch.slowmode_seconds}s</span>}
      <div className="ml-auto shrink-0"><HeaderTools room={{ channel_id: ch.id }} serverId={sid} /></div>
    </div>
  );
  const disabled = ch.mod_only && !canMod ? "Only moderators can post here." : me!.muted_until && me!.muted_until > new Date().toISOString() ? "You're muted for breaking the guidelines." : undefined;
  const intro = (
    <div className="px-4 pt-10 pb-4">
      <div className="w-14 h-14 rounded-full bg-bg-3 grid place-items-center mb-3"><Icon name={ch.kind === "watch" ? "tv" : "hash"} size={26} /></div>
      <h2 className="text-[22px] sm:text-[26px] font-semibold tracking-tight break-words">Welcome to #{ch.name}</h2>
      <p className="text-fg-3">This is the start of #{ch.name}. {ch.topic}</p>
    </div>
  );
  return (
    <Frame sidebar={<ServerSidebar s={s} activeChannel={cid} />} aside={ch.kind === "text" ? <MemberList serverId={sid} /> : undefined}>
      {ch.kind === "watch" ? (
        <div className="flex-1 min-h-0 flex max-lg:flex-col">
          <div className="flex-1 min-w-0 flex flex-col">{header}<WatchRoomPanel roomId={ch.id} /></div>
          <div className="w-[360px] max-lg:w-full max-lg:h-[45vh] border-l border-line flex flex-col">
            <ChatView room={{ channel_id: ch.id }} header={<div className="h-12 shrink-0 px-4 flex items-center border-b border-line label">Chat</div>} placeholder="Chat while you watch" members={members} canMod={canMod} disabled={disabled} intro={<p className="px-4 py-6 text-fg-3 text-[13px]">Say something about what&apos;s playing.</p>} />
          </div>
        </div>
      ) : (
        <ChatView room={{ channel_id: ch.id }} header={header} placeholder={`Message #${ch.name}`} members={members} canMod={canMod} disabled={disabled} intro={intro} />
      )}
    </Frame>
  );
}
