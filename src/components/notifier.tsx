"use client";
import { useEffect, useRef } from "react";
import { useStore } from "@/lib/store";
import { byId, myConvos, convoUnread, myServers, serverUnread, blockedIds } from "@/lib/selectors";

/** Unread count in the tab title + desktop notifications for DMs and @mentions while the tab is hidden. */
export function Notifier() {
  const { db, me, version } = useStore();
  const seen = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!me) return;
    const muted: string[] = JSON.parse(localStorage.getItem("hallway:prefs") || "{}").muted ?? [];
    const dms = myConvos(db, me).reduce((n, c) => n + convoUnread(db, me, c.convo.id).count, 0);
    const mentions = myServers(db, me).filter((s) => !muted.includes(s.id)).reduce((n, s) => { const u = serverUnread(db, me, s.id); return n + (u.mention ? u.count : 0); }, 0);
    const total = dms + mentions;
    document.title = total ? `(${total}) Hallway` : "Hallway";

    const ids = new Set(db.messages.map((m) => m.id));
    if (!seen.current) { seen.current = ids; return; }
    const prefs = JSON.parse(localStorage.getItem("hallway:prefs") || "{}");
    const blocked = blockedIds(db, me);
    const fresh = db.messages.filter((m) => !seen.current!.has(m.id) && m.author_id !== me.id && !m.system && !blocked.has(m.author_id));
    seen.current = ids;
    if (!prefs.notify || !document.hidden || me.status === "dnd" || typeof Notification === "undefined" || Notification.permission !== "granted") return;
    const mine = new Set(db.convo_members.filter((c) => c.user_id === me.id).map((c) => c.convo_id));
    for (const m of fresh.slice(-3)) {
      const ch = m.channel_id ? db.channels.find((c) => c.id === m.channel_id) : null;
      const isDM = !!m.convo_id && mine.has(m.convo_id);
      const isMention = m.content.includes(`@${me.username}`) && ch && !muted.includes(ch.server_id);
      if (!isDM && !isMention) continue;
      const n = new Notification(`${byId(db, m.author_id)?.display_name ?? "Someone"}${ch ? ` in #${ch.name}` : ""}`, { body: m.content.slice(0, 140) || "Sent an image", tag: m.id, silent: false });
      n.onclick = () => { window.focus(); location.href = ch ? `/app/s/${ch.server_id}/${ch.id}` : `/app/dm/${m.convo_id}`; };
    }
  }, [db, me, version]);
  return null;
}
