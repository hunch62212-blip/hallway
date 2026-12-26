"use client";
import { use, useMemo, useState } from "react";
import { useStore } from "@/lib/store";
import { myConvos, presenceOf } from "@/lib/selectors";
import { Frame } from "@/components/shell";
import { HomeSidebar } from "@/components/home-sidebar";
import { ChatView, HeaderTools, ProfileCard } from "@/components/chat";
import { WatchRoomPanel } from "@/components/watch";
import { Avatar, Empty, cx } from "@/components/ui";
import { Icon } from "@/components/icons";
import type { Profile } from "@/lib/types";

export default function DM({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { b, db, me, version } = useStore();
  const [card, setCard] = useState<string | null>(null);
  const [watch, setWatch] = useState(false);
  const c = useMemo(() => me ? myConvos(db, me).find((x) => x.convo.id === id) : undefined, [db, me, id, version]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!me || !c) return <Frame sidebar={<HomeSidebar />}><Empty title="Hmm." body="This conversation doesn't exist or you're not in it." /></Frame>;
  const other = c.others[0];
  if (!other) return <Frame sidebar={<HomeSidebar />}><Empty title="Participant unavailable" body={b.loadError ? "Couldn’t load the participants. Retry the connection." : "There’s nobody else in this conversation right now."} /></Frame>;
  const blocked = !c.convo.is_group && other && db.blocks.some((x) => (x.blocker_id === me.id && x.blocked_id === other.id) || (x.blocker_id === other.id && x.blocked_id === me.id));
  const header = (
    <div className="h-12 shrink-0 px-3 sm:px-4 flex items-center gap-2.5 border-b border-line">
      {c.convo.is_group ? <Icon name="users" size={18} className="text-fg-3" /> : <button onClick={() => setCard(other.id)} aria-label={`View ${other.display_name}`}><Avatar p={other} size={24} status={presenceOf(other, b.online)} ring="var(--bg-2)" /></button>}
      <h1 className="font-semibold truncate min-w-0">{c.name}</h1>
      <div className="ml-auto flex items-center gap-1">
        <button className={cx("btn h-7 px-2 text-[12.5px]", watch ? "btn-primary" : "btn-ghost")} aria-pressed={watch} aria-label="Watch together" onClick={() => setWatch(!watch)}><Icon name="tv" size={14} /><span className="max-sm:hidden">Watch together</span></button>
        <HeaderTools room={{ convo_id: id }} />
      </div>
    </div>
  );
  const intro = (
    <div className="px-4 pt-8 sm:pt-10 pb-4">
      {c.convo.is_group ? <div className="w-16 h-16 rounded-full bg-bg-4 grid place-items-center mb-3"><Icon name="users" size={28} /></div> : <Avatar p={other} size={72} />}
      <h2 className="text-[22px] sm:text-[26px] font-semibold tracking-tight mt-3 break-words">{c.name}</h2>
      <p className="text-fg-3">{c.convo.is_group ? "This is the start of your group chat." : <>This is the start of your conversation with <b className="text-fg-2">@{other.username}</b>.</>}</p>
    </div>
  );
  return (
    <Frame sidebar={<HomeSidebar />}>
      {watch ? (
        <div className="flex-1 min-h-0 flex max-lg:flex-col">
          <div className="flex-1 min-w-0 flex flex-col">{header}<WatchRoomPanel roomId={id} /></div>
          <div className="w-[360px] max-lg:w-full max-lg:h-[45vh] border-l border-line flex flex-col">
            <ChatView room={{ convo_id: id }} header={null} placeholder={`Message ${c.name}`} members={c.others as Profile[]} canMod={false} intro={null} disabled={blocked ? "You can't message this person." : undefined} />
          </div>
        </div>
      ) : (
        <ChatView room={{ convo_id: id }} header={header} placeholder={`Message ${c.convo.is_group ? c.name : "@" + other.display_name}`} members={c.others as Profile[]} canMod={false} intro={intro} disabled={blocked ? "You can't message this person." : undefined} />
      )}
      <ProfileCard id={card} onClose={() => setCard(null)} />
    </Frame>
  );
}
