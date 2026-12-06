"use client";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import { useStore } from "@/lib/store";
import { myConvos, convoUnread, presenceOf, friendsOf } from "@/lib/selectors";
import { Avatar, Modal, cx, useToast } from "./ui";
import { Icon } from "./icons";
import { SideLink } from "./shell";

export function HomeSidebar() {
  const { b, db, me } = useStore();
  const path = usePathname(); const router = useRouter(); const toast = useToast();
  const [group, setGroup] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  if (!me) return null;
  const convos = myConvos(db, me);
  const incoming = friendsOf(db, me).incoming.length;
  return (
    <>
      <div className="h-12 px-3 flex items-center border-b border-line">
        <button type="button" aria-label="Find or start a chat" onClick={() => window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ctrlKey: true }))} className="w-full h-8 rounded bg-bg text-fg-3 text-[13px] px-2 text-left flex items-center justify-between">
          Find or start a chat <span className="kbd max-md:hidden">Ctrl K</span>
        </button>
      </div>
      <div className="flex-1 overflow-y-auto py-2">
        <SideLink href="/app" active={path === "/app"} icon={<Icon name="users" size={17} />} right={incoming ? <span aria-label={`${incoming} pending requests`} className="min-w-[18px] h-[18px] px-1 rounded-full bg-danger text-white text-[10.5px] font-semibold grid place-items-center">{incoming}</span> : null}>Friends</SideLink>
        <SideLink href="/app/discover" active={path === "/app/discover"} icon={<Icon name="compass" size={17} />}>Discover</SideLink>
        <div className="label px-4 mt-4 mb-1 flex justify-between items-center">Direct messages
          <button type="button" className="hover:text-fg p-1.5 -m-1.5 rounded" aria-label="New group DM" title="New group DM" onClick={() => { setPicked([]); setGroup(true); }}><Icon name="plus" size={13} /></button></div>
        {convos.map(({ convo, others, name }) => {
          const u = convoUnread(db, me, convo.id);
          const other = others[0];
          return (
            <SideLink key={convo.id} href={`/app/dm/${convo.id}`} active={path === `/app/dm/${convo.id}`}
              icon={convo.is_group ? <div className="w-8 h-8 rounded-full bg-bg-4 grid place-items-center shrink-0"><Icon name="users" size={15} /></div> : <Avatar p={other} size={32} status={presenceOf(other, b.online)} ring="var(--bg-1)" />}
              right={u.count ? <span aria-label={`${u.count} unread`} className="min-w-[18px] h-[18px] px-1 rounded-full bg-danger text-white text-[10.5px] font-semibold grid place-items-center">{u.count}</span> : null}>
              <span className={cx("block leading-tight", u.count && "font-semibold text-fg")}>{name}</span>
              {convo.is_group && <span className="block text-[11.5px] text-fg-3">{others.length + 1} members</span>}
            </SideLink>
          );
        })}
        {!convos.length && <p className="px-4 mt-2 text-[12.5px] text-fg-3 leading-snug">No conversations yet. Message a friend from their profile.</p>}
      </div>
      <Modal open={group} onClose={() => setGroup(false)} title="New group chat"
        footer={<><span className="text-fg-3 text-[12.5px] mr-auto self-center">{picked.length}/9 picked</span><button className="btn btn-primary" disabled={!picked.length} onClick={async () => {
          const r = await b.act({ type: "dm.open", user_ids: picked }); if (!r.ok) return toast(r.error!, "error");
          setGroup(false); router.push(`/app/dm/${r.id}`);
        }}>Create</button></>}>
        <p className="text-fg-3 text-[13px] mb-3">Only friends can be added to group chats.</p>
        <div className="max-h-72 overflow-y-auto space-y-0.5">
          {friendsOf(db, me).accepted.map((p) => (
            <label key={p.id} className="flex items-center gap-3 px-2 h-11 rounded hover:bg-bg-3 cursor-pointer">
              <input type="checkbox" className="accent-[var(--accent)]" checked={picked.includes(p.id)} onChange={(e) => setPicked(e.target.checked ? [...picked, p.id].slice(0, 9) : picked.filter((x) => x !== p.id))} />
              <Avatar p={p} size={26} />{p.display_name}
            </label>
          ))}
          {!friendsOf(db, me).accepted.length && <p className="text-fg-3 text-[13px]">Add some friends first.</p>}
        </div>
      </Modal>
    </>
  );
}
