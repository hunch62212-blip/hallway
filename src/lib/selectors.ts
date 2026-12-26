import { byTime } from "./live-data";
import type { DB, Profile, Message, Channel, Role } from "./types";

export type Presence = "online" | "idle" | "dnd" | "offline";
export function presenceOf(p: Profile | undefined, online: Set<string>): Presence {
  if (!p || !online.has(p.id) || p.status === "invisible") return "offline";
  return p.status as Presence;
}
export const byId = (db: DB, id: string) => db.profiles.find((p) => p.id === id);

export function myServers(db: DB, me: Profile) {
  const ids = new Set(db.members.filter((m) => m.user_id === me.id).map((m) => m.server_id));
  return db.servers.filter((s) => ids.has(s.id)).sort((a, b) => a.created_at.localeCompare(b.created_at));
}
export function channelsOf(db: DB, server_id: string) {
  return db.channels.filter((c) => c.server_id === server_id).sort((a, b) => a.position - b.position);
}
export function groupByCategory(chs: Channel[]) {
  const m = new Map<string, Channel[]>();
  chs.forEach((c) => m.set(c.category, [...(m.get(c.category) ?? []), c]));
  return [...m.entries()];
}
export function roleOf(db: DB, server_id: string, user_id: string): Role | null {
  return db.members.find((m) => m.server_id === server_id && m.user_id === user_id)?.role ?? null;
}
export const isModRole = (r: Role | null) => r === "mod" || r === "admin" || r === "owner";

export function blockedIds(db: DB, me: Profile) {
  return new Set(db.blocks.filter((b) => b.blocker_id === me.id).map((b) => b.blocked_id));
}
export function roomMessages(db: DB, me: Profile, room: { channel_id?: string; convo_id?: string }, threadRoot: string | null = null) {
  const blocked = blockedIds(db, me);
  return db.messages
    .filter((m) => (room.channel_id ? m.channel_id === room.channel_id : m.convo_id === room.convo_id)
      && (threadRoot ? m.thread_root === threadRoot || m.id === threadRoot : !m.thread_root)
      && !blocked.has(m.author_id))
    .sort(byTime);
}
export function lastRead(db: DB, me: Profile, target: string) {
  return db.read_marks.find((r) => r.user_id === me.id && r.target_id === target)?.last_read_at ?? "";
}
function unreadIn(db: DB, me: Profile, pred: (m: Message) => boolean, target: string) {
  const lr = lastRead(db, me, target);
  const blocked = blockedIds(db, me); // same rule as roomMessages: blocked authors never count
  let count = 0, mention = false;
  for (const m of db.messages) {
    if (!pred(m) || m.author_id === me.id || m.created_at <= lr || m.deleted || blocked.has(m.author_id)) continue;
    count++;
    if (m.content.includes(`@${me.username}`) || /@everyone|@here/.test(m.content)) mention = true;
  }
  return { count, mention };
}
export const channelUnread = (db: DB, me: Profile, id: string) => unreadIn(db, me, (m) => m.channel_id === id, id);
export const convoUnread = (db: DB, me: Profile, id: string) => unreadIn(db, me, (m) => m.convo_id === id, id);
export function serverUnread(db: DB, me: Profile, server_id: string) {
  let count = 0, mention = false;
  for (const c of channelsOf(db, server_id)) { const u = channelUnread(db, me, c.id); count += u.count; mention ||= u.mention; }
  return { count, mention };
}

export function myConvos(db: DB, me: Profile) {
  const mine = new Set<string>();
  const profiles = new Map(db.profiles.map(p => [p.id,p]));
  const participants = new Map<string, Profile[]>();
  const newest = new Map<string, Message>();
  const blocked = blockedIds(db,me);
  for (const member of db.convo_members) {
    if (member.user_id === me.id) { mine.add(member.convo_id); continue; }
    const profile = profiles.get(member.user_id);
    if (profile) {
      const others = participants.get(member.convo_id) ?? [];
      others.push(profile); participants.set(member.convo_id,others);
    }
  }
  for (const m of db.messages) {
    if (!m.convo_id || m.deleted || blocked.has(m.author_id)) continue;
    const previous = newest.get(m.convo_id);
    if (!previous || byTime(m,previous)>0) newest.set(m.convo_id,m);
  }
  return db.convos.filter(c => mine.has(c.id)).map(c => {
    const others = participants.get(c.id) ?? [], last = newest.get(c.id) ?? null;
    return { convo: c, others, last, name: c.name || others.map(o => o.display_name).join(", ") || "Participant unavailable" };
  }).sort((a, b) => (b.last?.created_at ?? b.convo.created_at).localeCompare(a.last?.created_at ?? a.convo.created_at));
}

export function friendsOf(db: DB, me: Profile) {
  const accepted: Profile[] = [], incoming: { id: string; p: Profile }[] = [], outgoing: { id: string; p: Profile }[] = [];
  for (const f of db.friendships) {
    const other = f.requester_id === me.id ? f.addressee_id : f.addressee_id === me.id ? f.requester_id : null;
    if (!other) continue;
    const p = byId(db, other); if (!p) continue;
    if (f.status === "accepted") accepted.push(p);
    else if (f.addressee_id === me.id) incoming.push({ id: f.id, p });
    else outgoing.push({ id: f.id, p });
  }
  return { accepted, incoming, outgoing };
}
export const isFriend = (db: DB, me: Profile, id: string) => friendsOf(db, me).accepted.some((p) => p.id === id);
