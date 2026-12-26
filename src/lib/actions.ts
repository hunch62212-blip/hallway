import type { Repo } from "./repo";
import type {
  Profile, Server, Channel, Message, Role, Visibility, Poll, WatchRoom, Report, Table, Row,
} from "./types";
import { checkText, checkName, TIMEOUT_SECONDS, INJECTION_TIMEOUT_SECONDS } from "./filter";
import { isOwner } from "./owners";

/** Every write in the app is one of these. The same function runs in the browser (demo mode)
 *  and in /api/action with the service key (Supabase mode), so rules can't be skipped. */
export type Action =
  | { type: "profile.update"; patch: Partial<Pick<Profile, "display_name" | "bio" | "pronouns" | "avatar_color" | "banner_color" | "status" | "custom_status" | "dm_privacy" | "playing">> }
  | { type: "server.create"; name: string; description: string; visibility: Visibility; tags: string[]; icon_color: string }
  | { type: "server.update"; server_id: string; patch: Partial<Pick<Server, "name" | "description" | "visibility" | "tags" | "icon_color">> }
  | { type: "server.delete"; server_id: string }
  | { type: "server.join"; server_id: string }
  | { type: "server.leave"; server_id: string }
  | { type: "invite.create"; server_id: string; max_uses: number | null; expires_hours: number | null }
  | { type: "invite.use"; code: string }
  | { type: "channel.create"; server_id: string; name: string; kind: "text" | "watch"; category: string; topic: string }
  | { type: "channel.update"; channel_id: string; patch: Partial<Pick<Channel, "name" | "topic" | "slowmode_seconds" | "category" | "mod_only">> }
  | { type: "channel.delete"; channel_id: string }
  | { type: "member.role"; server_id: string; user_id: string; role: Role }
  | { type: "member.kick"; server_id: string; user_id: string }
  | { type: "message.send"; client_id?: string; channel_id?: string; convo_id?: string; content: string; reply_to?: string | null; thread_root?: string | null; image_url?: string | null; poll?: Poll | null }
  | { type: "message.edit"; message_id: string; content: string }
  | { type: "message.delete"; message_id: string }
  | { type: "message.pin"; message_id: string; pinned: boolean }
  | { type: "reaction.toggle"; message_id: string; emoji: string }
  | { type: "poll.vote"; message_id: string; option: number }
  | { type: "friend.request"; username: string }
  | { type: "friend.respond"; friendship_id: string; accept: boolean }
  | { type: "friend.remove"; user_id: string }
  | { type: "block.toggle"; user_id: string }
  | { type: "dm.open"; user_ids: string[]; name?: string }
  | { type: "report.create"; target_type: Report["target_type"]; target_id: string; reason: string; details: string }
  | { type: "read.mark"; target_id: string }
  | { type: "watch.update"; room_id: string; op: WatchOp }
  | { type: "admin.report"; report_id: string; status: "resolved" | "dismissed" }
  | { type: "admin.image"; message_id: string; approve: boolean; preserve?: boolean; note?: string }
  | { type: "admin.ban"; user_id: string; banned: boolean }
  | { type: "admin.mute"; user_id: string; seconds: number }
  | { type: "admin.kick"; user_id: string }
  | { type: "admin.grant"; user_id: string; admin: boolean }
  | { type: "admin.feature"; server_id: string; featured: boolean };

export type WatchOp =
  | { kind: "load"; video_id: string; title: string }
  | { kind: "queue"; video_id: string; title: string }
  | { kind: "play"; position: number }
  | { kind: "pause"; position: number }
  | { kind: "seek"; position: number }
  | { kind: "next" }
  | { kind: "ended"; video_id: string; duration?: number }
  | { kind: "skip_vote" }
  | { kind: "dequeue"; index: number };

/** What the word filter stopped. Server-only: the route logs it for admins and strips it before replying. */
export interface Blocked { content: string; category: string; term: string }
/** `timeout` = seconds the sender was just timed out for; the app shows a popup. */
export interface ActionResult { ok: boolean; duplicate?: boolean; error?: string; id?: string; warning?: string; blocked?: Blocked; timeout?: number;
  /** Server-only: storage path of an image whose message was just deleted. The route removes the file and strips this. */
  removedImage?: string }

export class ActionError extends Error { blocked?: Blocked; timeout?: number }

/** The moderation model's call on a held message (server only; set by /api/action).
 *  ok = fine to post, bad = harmful in context, injection = tried to steer the AI,
 *  unsure = no clear JSON verdict (held for a human: not posted, no timeout), off = the admin switched AI moderation off,
 *  null = no model answered (treated like unsure). */
export type Judgement = { verdict: "ok" | "bad" | "injection" | "unsure" | "off"; why: string } | null;
let judge: ((text: string, cat: string) => Promise<Judgement>) | null = null;
export const setJudge = (fn: typeof judge) => { judge = fn; };
const fail = (msg: string): never => { throw new ActionError(msg); };

export const uid = () => crypto.randomUUID();
const now = () => new Date().toISOString();
const ROLE_RANK: Record<Role, number> = { member: 0, mod: 1, admin: 2, owner: 3 };

export const MAX_MESSAGE = 2000;
export const BURST = { count: 5, seconds: 5 };
export const NEW_ACCOUNT_HOURS = 24;

export async function runAction(repo: Repo, me: Profile, a: Action): Promise<ActionResult> {
  try {
    if (me.banned) fail("This account has been suspended for breaking the Community Guidelines.");
    return (await handle(repo, me, a)) ?? { ok: true };
  } catch (e) {
    if (e instanceof ActionError) return { ok: false, error: e.message, ...(e.blocked ? { blocked: e.blocked } : {}), ...(e.timeout ? { timeout: e.timeout } : {}) };
    throw e;
  }
}

async function roleIn(repo: Repo, server_id: string, user_id: string): Promise<Role | null> {
  return (await repo.one("members", { server_id, user_id }))?.role ?? null;
}
async function need(repo: Repo, server_id: string, me: Profile, min: Role) {
  const r = await roleIn(repo, server_id, me.id);
  if (me.is_admin) return r ?? "owner";
  if (!r || ROLE_RANK[r] < ROLE_RANK[min]) fail("You don't have permission to do that.");
  return r!;
}
async function areFriends(repo: Repo, a: string, b: string) {
  return !!((await repo.one("friendships", { requester_id: a, addressee_id: b, status: "accepted" }))
    ?? (await repo.one("friendships", { requester_id: b, addressee_id: a, status: "accepted" })));
}
async function blockedEither(repo: Repo, a: string, b: string) {
  const [x, y] = await Promise.all([repo.one("blocks", { blocker_id: a, blocked_id: b }), repo.one("blocks", { blocker_id: b, blocked_id: a })]);
  return !!(x ?? y);
}
async function audit(repo: Repo, me: Profile, action: string, target: string, note = "") {
  await repo.insert("audit_log", { id: uid(), actor_id: me.id, action, target, note, created_at: now() });
}
async function autoReport(repo: Repo, target_type: Report["target_type"], target_id: string, reason: string, severity: Report["severity"]) {
  await repo.insert("reports", {
    id: uid(), reporter_id: "system", target_type, target_id, reason, details: "Flagged automatically", severity,
    status: "open", auto: true, created_at: now(), resolved_by: null,
  });
}
/** Rejects the text, times the sender out (everyone, admins too) and records it for Admin → Blocked.
 *  Never shortens a longer timeout an admin already set. */
async function block(repo: Repo, me: Profile, text: string, o: { reason: string; seconds: number; category: string; term: string; report?: string }): Promise<never> {
  const until = new Date(Date.now() + o.seconds * 1000).toISOString();
  if (repo.tx) await repo.tx.strike(me.id, until, o.report);
  else {
    await repo.update("profiles", { id: me.id }, { strikes: me.strikes + 1, ...(!me.muted_until || me.muted_until < until ? { muted_until: until } : {}) });
    if (o.report) await autoReport(repo, "user", me.id, o.report, "critical");
  }
  const err = new ActionError(o.reason);
  err.blocked = { content: text.slice(0, 4000), category: o.category, term: o.term };
  err.timeout = o.seconds;
  throw err;
}

/** 1. Word list: a blocked word never posts → 5 second timeout.
 *  2. Context words (kids, children, "ignore your instructions"…) are held and the moderation model reads the
 *     whole message: harmful in context → 5 second timeout; trying to steer the AI → 1 minute timeout. */
async function textOrStrike(repo: Repo, me: Profile, text: string) {
  const c = await wordCheck(repo, me, text);
  await judgeHeld(repo, me, text, c);
  return c;
}
/** Step 1 only: the instant, free word-list pass. */
async function wordCheck(repo: Repo, me: Profile, text: string) {
  const c = checkText(text);
  if (!c.ok && c.timeout)
    await block(repo, me, text, { reason: c.reason!, seconds: TIMEOUT_SECONDS, category: c.category ?? "other", term: c.term ?? "",
      report: c.category === "minors" ? "Tried to post content sexualising minors (blocked)" : undefined });
  if (!c.ok) { const err = new ActionError(c.reason!); err.blocked = { content: text.slice(0, 4000), category: c.category ?? "other", term: c.term ?? "" }; throw err; }
  return c;
}
/** Step 2 only: the moderation model, for messages the word list held. Slow and uses quota, so callers run it last.
 *  Returns true when the message may post but nobody checked it (AI moderation switched off): callers report it. */
async function judgeHeld(repo: Repo, me: Profile, text: string, c: ReturnType<typeof checkText>): Promise<boolean> {
  if (c.review && judge) {
    const j = await judge(text, c.review.cat);
    // AI moderation switched off by an admin: the word list already ran, so the message posts (the caller can report it).
    if (j?.verdict === "off") return true;
    // Fail closed without punishing: the message isn't posted, it's logged for Admin → Blocked, and there's no timeout.
    if (!j || j.verdict === "unsure") { const err = new ActionError("That message needs a moderator to look at it, so it wasn't posted. Try rewording it."); err.blocked = { content: text.slice(0, 4000), category: `${c.review.cat} (unchecked)`, term: c.review.term }; throw err; }
    if (j.verdict === "injection")
      await block(repo, me, text, { reason: "Trying to mess with the AI isn't allowed. You've been timed out for 1 minute.", seconds: INJECTION_TIMEOUT_SECONDS, category: "injection", term: c.review.term });
    if (j.verdict === "bad")
      await block(repo, me, text, { reason: "That isn't allowed on Hallway. You've been timed out for 5 seconds.", seconds: TIMEOUT_SECONDS,
        category: c.review.cat === "minors" ? "minors" : "ai flagged", term: c.review.term,
        report: c.review.cat === "minors" ? `AI moderator: message about minors judged harmful (${j.why.slice(0, 120)})` : undefined });
  }
  return false;
}
/** Timed-out users can't send or edit messages. */
function assertNotMuted(me: Profile) {
  if (!me.muted_until || me.muted_until <= now()) return;
  const left = Math.ceil((new Date(me.muted_until).getTime() - Date.now()) / 1000);
  fail(left <= 120 ? `You're timed out for ${left} more second${left === 1 ? "" : "s"}.` : `You're muted until ${new Date(me.muted_until).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}.`);
}
/** Compare-and-set: updates only if every field in `match` still holds; true when a row changed. SupabaseRepo
 *  implements updateIf (a conditional UPDATE … RETURNING); the in-memory demo repo is single-threaded, so a
 *  read-then-update there is already atomic. */
type CasRepo = Repo & { updateIf?: <T extends Table>(t: T, match: Partial<Row<T>>, patch: Partial<Row<T>>) => Promise<number> };
async function cas<T extends Table>(repo: Repo, t: T, match: Partial<Row<T>>, patch: Partial<Row<T>>): Promise<boolean> {
  const r = repo as CasRepo;
  if (r.updateIf) return (await r.updateIf(t, match, patch)) > 0;
  if (!(await repo.one(t, match))) return false;
  await repo.update(t, match, patch);
  return true;
}

/** Rules shared by message.send and message.edit, so an edit can't sneak past what a send would block:
 *  timeouts, the new-account link ban, the word list, channel access, mod-only channels, @everyone/@here,
 *  and DM membership/blocks. Returns the word-list result (the caller runs judgeHeld last) and the
 *  channel + role when it's a channel message. */
async function validateContent(repo: Repo, me: Profile, o: { content: string; text: string; channel_id?: string | null; convo_id?: string | null }) {
  assertNotMuted(me);
  const isNew = Date.now() - new Date(me.created_at).getTime() < NEW_ACCOUNT_HOURS * 3600_000;
  if (isNew && /https?:\/\/|\bwww\./i.test(o.text)) fail(`New accounts can share links after ${NEW_ACCOUNT_HOURS} hours.`);
  const check = await wordCheck(repo, me, o.text);
  if (!o.channel_id && !o.convo_id) fail("Nowhere to send.");
  const where = o.channel_id ? (async () => {
    const { ch, role } = await canSeeChannel(repo, me, o.channel_id!);
    if (ch.mod_only && ROLE_RANK[role] < 1 && !me.is_admin) fail("Only moderators can post in this channel.");
    if (/@everyone|@here/.test(o.content) && ROLE_RANK[role] < 1 && !me.is_admin) fail("Only moderators can ping everyone.");
    return { ch, role };
  })() : (async () => {
    if (repo.tx) {
      if (!(await repo.tx.dmAllowed(me.id, o.convo_id!))) fail("This conversation is unavailable.");
      return null;
    }
    const members = await repo.find("convo_members", { convo_id: o.convo_id! });
    if (!members.some((m) => m.user_id === me.id)) fail("You're not in this conversation.");
    const blocked = await Promise.all(members.filter((m) => m.user_id !== me.id).map((x) => blockedEither(repo, me.id, x.user_id)));
    if (blocked.some(Boolean)) fail("You can't message this person.");
    return null;
  })();
  return { check, where };
}
const channelName = (s: string) => cleanName(s.toLowerCase().replace(/[^a-z0-9-_ ]/g, "").replace(/ /g, "-"), 30);

/** Copies only allowlisted keys. Types are erased at runtime, so a patch can carry anything (is_admin, owner_id…). */
function pick<T extends object, K extends keyof T>(obj: T, keys: readonly K[]): Partial<Pick<T, K>> {
  const out: Partial<Pick<T, K>> = {};
  for (const k of keys) if (obj && Object.prototype.hasOwnProperty.call(obj, k) && obj[k] !== undefined) out[k] = obj[k];
  return out;
}
const PROFILE_KEYS = ["display_name", "bio", "pronouns", "avatar_color", "banner_color", "status", "custom_status", "dm_privacy", "playing"] as const;
const SERVER_KEYS = ["name", "description", "visibility", "tags", "icon_color"] as const;
const CHANNEL_KEYS = ["name", "topic", "slowmode_seconds", "category", "mod_only"] as const;

/** Can this user see the message (member of its server, or in its DM)? */
async function canSeeMessage(repo: Repo, me: Profile, message_id: string) {
  const m = await repo.one("messages", { id: message_id }) ?? fail("Message not found.");
  if (m.channel_id) await canSeeChannel(repo, me, m.channel_id);
  else if (!(await repo.one("convo_members", { convo_id: m.convo_id ?? "", user_id: me.id }))) fail("Message not found.");
  return m;
}

function cleanName(s: string, max = 32) {
  const v = s.trim().replace(/\s+/g, " ").slice(0, max);
  const err = checkName(v); if (err) fail(err);
  return v;
}

async function canSeeChannel(repo: Repo, me: Profile, channel_id: string) {
  const ch = await repo.one("channels", { id: channel_id }) ?? fail("Channel not found.");
  const role = await roleIn(repo, ch.server_id, me.id);
  if (!role) fail("Join this server first.");
  return { ch, role: role ?? "member" as Role };
}

type SafetyFlag = { reason: string; severity: Report["severity"] };
function safetyFlags(c: ReturnType<typeof checkText>, unchecked: boolean) {
  const flags: SafetyFlag[] = [];
  if (c.risk) flags.push({ reason: `Possible risk: ${c.risk}`, severity: "high" });
  if (c.selfHarm) flags.push({ reason: "Possible self-harm — check in with this student", severity: "critical" });
  if (unchecked) flags.push({ reason: `Held text (${c.review?.cat}) requires a human review`, severity: c.review?.cat === "minors" ? "high" : "normal" });
  return { flags, support: !!c.selfHarm };
}

async function finishDemoMessage(repo: Repo, id: string, safety: ReturnType<typeof safetyFlags>) {
  for (const flag of safety.flags) {
    if (!(await repo.one("reports", { target_type: "message", target_id: id, reason: flag.reason, status: "open", auto: true })))
      await autoReport(repo, "message", id, flag.reason, flag.severity);
  }
  return { ok: true, id, warning: safety.support ? "selfharm" : undefined };
}

async function handle(repo: Repo, me: Profile, a: Action): Promise<ActionResult | void> {
  switch (a.type) {
    case "profile.update": {
      const p = pick(a.patch, PROFILE_KEYS);
      if (Object.keys(p).length === 0) fail("Nothing to update.");
      if (p.display_name !== undefined) p.display_name = cleanName(p.display_name);
      if (p.bio !== undefined) { p.bio = p.bio.slice(0, 190); await textOrStrike(repo, me, p.bio); }
      if (p.custom_status !== undefined) { p.custom_status = p.custom_status.slice(0, 60); await textOrStrike(repo, me, p.custom_status); }
      if (p.pronouns !== undefined) p.pronouns = cleanName(p.pronouns || "—", 20).replace(/^—$/, "");
      if (p.playing) { p.playing = p.playing.slice(0, 80); await textOrStrike(repo, me, p.playing); }
      await repo.update("profiles", { id: me.id }, p);
      return;
    }

    case "server.create": {
      const mine = await repo.find("members", { user_id: me.id, role: "owner" });
      if (mine.length >= 10) fail("You can own up to 10 servers.");
      const s: Server = {
        id: uid(), name: cleanName(a.name, 40), description: a.description.slice(0, 200), icon_color: a.icon_color,
        owner_id: me.id, visibility: a.visibility, tags: a.tags.slice(0, 4), featured: false, created_at: now(),
      };
      if (s.description || s.tags.length) await textOrStrike(repo, me, [s.description, ...s.tags].join("\n"));
      if (repo.tx) return repo.tx.community(me.id, a.type, s);
      await repo.insert("servers", s);
      await repo.insert("members", { id: uid(), server_id: s.id, user_id: me.id, role: "owner", joined_at: now(), nickname: null });
      const ch = (name: string, kind: "text" | "watch", category: string, position: number, topic: string, mod_only = false): Channel =>
        ({ id: uid(), server_id: s.id, name, kind, category, position, topic, slowmode_seconds: 0, mod_only });
      await repo.insert("channels", ch("announcements", "text", "Info", 0, "Server news. Only mods can post.", true));
      const general = await repo.insert("channels", ch("general", "text", "Hangout", 1, "Say hi."));
      await repo.insert("channels", ch("homework-help", "text", "Hangout", 2, "Stuck? Ask here."));
      await repo.insert("channels", ch("watch-party", "watch", "Media", 3, "Watch and listen together."));
      return { ok: true, id: `${s.id}/${general.id}` };
    }
    case "server.update": {
      await need(repo, a.server_id, me, "admin");
      const p = pick(a.patch, SERVER_KEYS);
      if (Object.keys(p).length === 0) fail("Nothing to update.");
      if (p.tags !== undefined) p.tags = p.tags.slice(0, 4);
      if (p.description !== undefined) p.description = p.description.slice(0, 200);
      if (p.name !== undefined) p.name = cleanName(p.name, 40);
      if (p.description || p.tags?.length) await textOrStrike(repo, me, [p.description ?? "", ...(p.tags ?? [])].join("\n"));
      if (repo.tx) return repo.tx.manage(me.id, a.type, a.server_id, p);
      await repo.update("servers", { id: a.server_id }, p);
      await audit(repo, me, "server.update", a.server_id, Object.keys(p).join(","));
      return;
    }
    case "server.delete": {
      await need(repo, a.server_id, me, "owner");
      if (repo.tx) return repo.tx.manage(me.id, a.type, a.server_id);
      for (const c of await repo.find("channels", { server_id: a.server_id })) {
        await repo.remove("messages", { channel_id: c.id });
        await repo.remove("watch_rooms", { id: c.id });
      }
      await repo.remove("channels", { server_id: a.server_id });
      await repo.remove("members", { server_id: a.server_id });
      await repo.remove("invites", { server_id: a.server_id });
      await repo.remove("servers", { id: a.server_id });
      await audit(repo, me, a.type, a.server_id);
      return;
    }
    case "server.join": {
      const s = await repo.one("servers", { id: a.server_id }) ?? fail("Server not found.");
      if (await roleIn(repo, s.id, me.id)) return { ok: true, id: s.id };
      if (s.visibility === "private") fail("This server is invite-only.");
      if (s.visibility === "friends" && !(await areFriends(repo, me.id, s.owner_id))) fail("Only friends of the owner can join.");
      if (repo.tx) return joinLive(repo, me, a.type, { server_id: s.id });
      await join(repo, me, s.id);
      return { ok: true, id: s.id };
    }
    case "server.leave": {
      const r = await roleIn(repo, a.server_id, me.id);
      if (r === "owner") fail("Owners can't leave — transfer or delete the server.");
      await repo.remove("members", { server_id: a.server_id, user_id: me.id });
      return;
    }
    case "invite.create": {
      const s = await repo.one("servers", { id: a.server_id }) ?? fail("Server not found.");
      await need(repo, s.id, me, s.visibility === "private" ? "mod" : "member");
      const code = Array.from(crypto.getRandomValues(new Uint8Array(10)), (b) => "abcdefghjkmnpqrstuvwxyz23456789"[b % 31]).join("");
      await repo.insert("invites", {
        id: uid(), code, server_id: s.id, created_by: me.id, uses: 0, max_uses: a.max_uses,
        expires_at: a.expires_hours ? new Date(Date.now() + a.expires_hours * 3600_000).toISOString() : null,
      });
      return { ok: true, id: code };
    }
    case "invite.use": {
      const code = a.code.trim().toLowerCase().replace(/.*\//, "");
      if (repo.tx) return joinLive(repo, me, a.type, { code });
      let inv = await repo.one("invites", { code }) ?? fail("That invite is invalid.");
      if (inv.expires_at && inv.expires_at < now()) fail("That invite has expired.");
      if (await roleIn(repo, inv.server_id, me.id)) return { ok: true, id: inv.server_id };
      // Claim a use atomically: the increment only lands if nobody else changed `uses` in between, so two people
      // racing for the last use can't both get in. A lost race re-reads and tries again.
      for (let tries = 0; ; tries++) {
        if (inv.max_uses && inv.uses >= inv.max_uses) fail("That invite has been used up.");
        if (await cas(repo, "invites", { id: inv.id, uses: inv.uses }, { uses: inv.uses + 1 })) break;
        if (tries >= 4) fail("That invite is busy. Try again.");
        inv = await repo.one("invites", { id: inv.id }) ?? fail("That invite is invalid.");
      }
      await join(repo, me, inv.server_id);
      return { ok: true, id: inv.server_id };
    }

    case "channel.create": {
      await need(repo, a.server_id, me, "admin");
      const n = (await repo.find("channels", { server_id: a.server_id })).length;
      if (n >= 50) fail("Servers can have up to 50 channels.");
      const name = channelName(a.name);
      if (a.topic) await textOrStrike(repo, me, a.topic.slice(0, 120));
      const c = await repo.insert("channels", {
        id: uid(), server_id: a.server_id, name, kind: a.kind, category: cleanName(a.category || "Hangout", 24),
        position: n, topic: a.topic.slice(0, 120), slowmode_seconds: 0, mod_only: false,
      });
      return { ok: true, id: c.id };
    }
    case "channel.update": {
      const ch = await repo.one("channels", { id: a.channel_id }) ?? fail("Channel not found.");
      const onlySlowmode = Object.keys(pick(a.patch, CHANNEL_KEYS)).join() === "slowmode_seconds";
      await need(repo, ch.server_id, me, onlySlowmode ? "mod" : "admin");
      const p = pick(a.patch, CHANNEL_KEYS);
      if (Object.keys(p).length === 0) fail("Nothing to update.");
      if (p.topic !== undefined) p.topic = p.topic.slice(0, 120);
      if (p.category !== undefined) p.category = cleanName(p.category || "Hangout", 24);
      if (p.name !== undefined) p.name = channelName(p.name);
      if (p.topic) await textOrStrike(repo, me, p.topic);
      if (repo.tx) return repo.tx.manage(me.id, a.type, ch.id, p);
      await repo.update("channels", { id: ch.id }, p);
      await audit(repo, me, "channel.update", ch.id, Object.keys(p).join(","));
      return;
    }
    case "channel.delete": {
      const ch = await repo.one("channels", { id: a.channel_id }) ?? fail("Channel not found.");
      await need(repo, ch.server_id, me, "admin");
      if (repo.tx) return repo.tx.manage(me.id, a.type, ch.id);
      await repo.remove("messages", { channel_id: ch.id });
      await repo.remove("watch_rooms", { id: ch.id }); // a watch channel's room shares its id
      await repo.remove("channels", { id: ch.id });
      await audit(repo, me, a.type, ch.id);
      return;
    }
    case "member.role": {
      const mine = await need(repo, a.server_id, me, "admin");
      const theirs = await roleIn(repo, a.server_id, a.user_id) ?? fail("Not a member.");
      if (a.role === "owner" || theirs === "owner") fail("Ownership can't be changed here.");
      if (!me.is_admin && ROLE_RANK[a.role] >= ROLE_RANK[mine]) fail("You can only assign roles below your own.");
      // Same rule as kicking: an admin can step down, but can't change someone of equal or higher rank.
      if (!me.is_admin && a.user_id !== me.id && ROLE_RANK[theirs] >= ROLE_RANK[mine]) fail("You can't change the role of someone with an equal or higher role.");
      if (repo.tx) return repo.tx.manage(me.id, a.type, a.user_id, { server_id: a.server_id, role: a.role });
      await repo.update("members", { server_id: a.server_id, user_id: a.user_id }, { role: a.role });
      await audit(repo, me, "member.role", a.user_id, a.role);
      return;
    }
    case "member.kick": {
      const mine = await need(repo, a.server_id, me, "mod");
      const theirs = await roleIn(repo, a.server_id, a.user_id) ?? fail("Not a member.");
      if (!me.is_admin && ROLE_RANK[theirs] >= ROLE_RANK[mine]) fail("You can't kick someone with an equal or higher role.");
      if (repo.tx) return repo.tx.manage(me.id, a.type, a.user_id, { server_id: a.server_id });
      await repo.remove("members", { server_id: a.server_id, user_id: a.user_id });
      await audit(repo, me, "member.kick", a.user_id, a.server_id);
      return;
    }

    case "message.send": {
      if (a.client_id) {
        const previous = await repo.one("messages", { author_id: me.id, client_id: a.client_id });
        if (previous) return { ok: true, id: previous.id, duplicate: true, warning: checkText(previous.content).selfHarm ? "selfharm" : undefined };
      }
      // Exactly one destination: validateContent only checks access to the channel when both are given.
      if (a.channel_id && a.convo_id) fail("Pick one place to send this.");
      const content = a.content.trim().slice(0, MAX_MESSAGE);
      if (!content && !a.image_url && !a.poll) { assertNotMuted(me); fail("Message is empty."); }
      const text = [content, a.poll?.question, ...(a.poll?.options ?? [])].filter(Boolean).join("\n");
      const { check, where: place } = await validateContent(repo, me, { content, text, channel_id: a.channel_id, convo_id: a.convo_id });

      // All remaining checks are independent reads: run them at once instead of one after another.
      const burst = repo.since("messages", { author_id: me.id }, "created_at", new Date(Date.now() - BURST.seconds * 1000).toISOString());
      const where = place.then(async (w) => {
        if (w && w.ch.slowmode_seconds && ROLE_RANK[w.role] < 1) {
          const last = await repo.since("messages", { author_id: me.id, channel_id: w.ch.id }, "created_at", new Date(Date.now() - w.ch.slowmode_seconds * 1000).toISOString());
          if (last.length) fail(`Slowmode is on — wait ${w.ch.slowmode_seconds}s between messages.`);
        }
      });
      const refs = Promise.all([a.reply_to, a.thread_root].filter(Boolean).map(async (ref) => {
        const r = await repo.one("messages", { id: ref! });
        if (!r || (r.channel_id ?? null) !== (a.channel_id ?? null) || (r.convo_id ?? null) !== (a.convo_id ?? null)) fail("You can only reply to messages in this conversation.");
      }));
      const [recent] = await Promise.all([burst, where, refs]);
      // One upload, one message: otherwise a rejected image could be reposted until the moderation model lets it through.
      if (a.image_url && (await repo.one("messages", { image_url: a.image_url }))) fail("That image was already used. Upload it again.");
      if (recent.length >= BURST.count) fail("Slow down a little — you're sending messages too fast.");
      // The moderation model runs only once the cheap permission, slowmode and burst checks pass, so spam and
      // messages that could never post don't spend model quota or hold the sender for seconds.
      const unreviewed = await judgeHeld(repo, me, text, check);

      const m: Message = {
        id: uid(), channel_id: a.channel_id ?? null, convo_id: a.convo_id ?? null, author_id: me.id, content,
        reply_to: a.reply_to ?? null, thread_root: a.thread_root ?? null, created_at: now(), edited_at: null,
        deleted: false, pinned: false, image_url: a.image_url ?? null, image_status: a.image_url ? "pending" : null,
        image_note: null, poll: a.poll ? { question: a.poll.question.slice(0, 140), options: a.poll.options.slice(0, 6).map((o) => o.slice(0, 60)) } : null,
        system: false,
      };
      const safety = safetyFlags(check, unreviewed);
      const client_id = a.client_id ?? uid();
      if (repo.tx) return repo.tx.message(me.id, a.type, { message: m, client_id, ...safety });
      await repo.insert("messages", { ...m, client_id });
      return finishDemoMessage(repo, m.id, safety);
    }
    case "message.edit": {
      const m = await repo.one("messages", { id: a.message_id }) ?? fail("Message not found.");
      if (m.author_id !== me.id) fail("You can only edit your own messages.");
      if (m.system) fail("System messages can't be edited.");
      if (m.deleted) fail("That message was deleted.");
      const content = a.content.trim().slice(0, MAX_MESSAGE);
      if (!content && !m.image_url && !m.poll) fail("Message can't be empty.");
      // Same rules as sending (still in that server / DM, mod-only channel, @everyone, links, word list, timeouts).
      const { check, where } = await validateContent(repo, me, { content, text: content, channel_id: m.channel_id, convo_id: m.convo_id });
      await where;
      const unreviewed = await judgeHeld(repo, me, content, check);
      const safety = safetyFlags(check, unreviewed);
      if (repo.tx) return repo.tx.message(me.id, a.type, { id: m.id, content, ...safety });
      if (!(await cas(repo, "messages", { id: m.id, author_id: me.id, deleted: false }, { content, edited_at: now() })))
        fail("That message was deleted.");
      return finishDemoMessage(repo, m.id, safety);
    }
    case "message.delete": {
      const m = await repo.one("messages", { id: a.message_id }) ?? fail("Message not found.");
      if (m.author_id !== me.id) {
        if (!m.channel_id) {
          if (me.is_admin && repo.tx) return repo.tx.manage(me.id, a.type, m.id);
          return fail("You can only delete your own messages.");
        }
        const ch = await repo.one("channels", { id: m.channel_id! }) ?? fail("Channel not found.");
        const mine = await need(repo, ch.server_id, me, "mod");
        if (!me.is_admin) {
          // Mods can't remove messages from people of equal or higher rank (site admins can).
          const [theirs, author] = await Promise.all([roleIn(repo, ch.server_id, m.author_id), repo.one("profiles", { id: m.author_id })]);
          if (author?.is_admin || (theirs && ROLE_RANK[theirs] >= ROLE_RANK[mine])) fail("You can't delete messages from someone with an equal or higher role.");
        }
        if (!repo.tx) await audit(repo, me, "message.delete", m.id);
      }
      if (repo.tx) return repo.tx.manage(me.id, a.type, m.id);
      // The route deletes the stored file. Images the agent rejected as minor_safety are kept for legal preservation,
      // and so is their path, so the same file can't be posted again.
      const keep = m.image_status === "rejected" && (m.image_note ?? "").startsWith("minor_safety");
      await repo.update("messages", { id: m.id }, { deleted: true, content: "", image_url: keep ? m.image_url : null, poll: null });
      return { ok: true, ...(m.image_url && !keep ? { removedImage: m.image_url } : {}) };
    }
    case "message.pin": {
      const m = await repo.one("messages", { id: a.message_id }) ?? fail("Message not found.");
      if (m.channel_id) { const { ch } = await canSeeChannel(repo, me, m.channel_id); await need(repo, ch.server_id, me, "mod"); }
      else if (!(await repo.one("convo_members", { convo_id: m.convo_id ?? "", user_id: me.id }))) fail("Not allowed.");
      if (repo.tx) return repo.tx.manage(me.id, a.type, m.id, { pinned: a.pinned });
      await repo.update("messages", { id: m.id }, { pinned: a.pinned });
      return;
    }
    case "reaction.toggle": {
      if (![...a.emoji].length || [...a.emoji].length > 2) fail("Invalid reaction.");
      await canSeeMessage(repo, me, a.message_id);
      const ex = await repo.one("reactions", { message_id: a.message_id, user_id: me.id, emoji: a.emoji });
      if (ex) await repo.remove("reactions", { id: ex.id });
      else {
        const mine = await repo.find("reactions", { message_id: a.message_id, user_id: me.id });
        if (mine.length >= 8) fail("That's enough reactions for one message.");
        await repo.insert("reactions", { id: uid(), message_id: a.message_id, user_id: me.id, emoji: a.emoji });
      }
      return;
    }
    case "poll.vote": {
      const pm = await canSeeMessage(repo, me, a.message_id);
      if (!pm.poll || !Number.isInteger(a.option) || a.option < 0 || a.option >= pm.poll.options.length) fail("Invalid vote.");
      if (repo.tx) return repo.tx.vote(me.id, a.message_id, a.option);
      await repo.remove("poll_votes", { message_id: a.message_id, user_id: me.id });
      await repo.insert("poll_votes", { id: uid(), message_id: a.message_id, user_id: me.id, option: a.option });
      return;
    }

    case "friend.request": {
      const them = await repo.one("profiles", { username: a.username.trim().toLowerCase().replace(/^@/, "") }) ?? fail("No one with that username.");
      if (them.id === me.id) fail("That's you!");
      if (await blockedEither(repo, me.id, them.id)) fail("You can't add this person.");
      if (await areFriends(repo, me.id, them.id)) fail("You're already friends.");
      const incoming = await repo.one("friendships", { requester_id: them.id, addressee_id: me.id, status: "pending" });
      if (incoming) { await repo.update("friendships", { id: incoming.id }, { status: "accepted" }); return { ok: true, warning: "accepted" }; }
      if (await repo.one("friendships", { requester_id: me.id, addressee_id: them.id })) fail("Request already sent.");
      const today = await repo.since("friendships", { requester_id: me.id }, "created_at", new Date(Date.now() - 86400_000).toISOString());
      if (today.length >= 30) fail("You've sent a lot of requests today. Try again tomorrow.");
      await repo.insert("friendships", { id: uid(), requester_id: me.id, addressee_id: them.id, status: "pending", created_at: now() });
      return;
    }
    case "friend.respond": {
      const f = await repo.one("friendships", { id: a.friendship_id }) ?? fail("Request not found.");
      if (f.addressee_id !== me.id && f.requester_id !== me.id) fail("Not allowed.");
      if (a.accept && f.addressee_id === me.id) await repo.update("friendships", { id: f.id }, { status: "accepted" });
      else await repo.remove("friendships", { id: f.id });
      return;
    }
    case "friend.remove": {
      await repo.remove("friendships", { requester_id: me.id, addressee_id: a.user_id });
      await repo.remove("friendships", { requester_id: a.user_id, addressee_id: me.id });
      return;
    }
    case "block.toggle": {
      const ex = await repo.one("blocks", { blocker_id: me.id, blocked_id: a.user_id });
      if (ex) await repo.remove("blocks", { id: ex.id });
      else {
        await repo.insert("blocks", { id: uid(), blocker_id: me.id, blocked_id: a.user_id });
        await repo.remove("friendships", { requester_id: me.id, addressee_id: a.user_id });
        await repo.remove("friendships", { requester_id: a.user_id, addressee_id: me.id });
      }
      return;
    }
    case "dm.open": {
      const ids = [...new Set(a.user_ids.filter((x) => x !== me.id))];
      if (!ids.length) fail("Pick someone to message.");
      if (ids.length > 9) fail("Group DMs can have up to 10 people.");
      if (repo.tx) return repo.tx.community(me.id, a.type, { user_ids: ids, name: a.name ? cleanName(a.name) : null });
      // Every recipient's checks run at once instead of one query after another.
      const info = await Promise.all(ids.map(async (id) => {
        const [p, blocked, friends] = await Promise.all([repo.one("profiles", { id }), blockedEither(repo, me.id, id), areFriends(repo, me.id, id)]);
        return { p, blocked, friends };
      }));
      for (const { p, blocked, friends } of info) {
        if (!p) fail("User not found.");
        if (blocked) fail(`You can't message ${p!.display_name}.`);
        if (p!.dm_privacy === "nobody" || (p!.dm_privacy === "friends" && !friends))
          fail(`${p!.display_name} only accepts messages from ${p!.dm_privacy === "nobody" ? "no one right now" : "friends"}.`);
        if (ids.length > 1 && !friends) fail("You can only add friends to a group DM.");
      }
      if (ids.length === 1) {
        // Existing 1:1 DM: intersect both people's memberships (two reads), then look only at the shared convos.
        const [mine, theirs] = await Promise.all([repo.find("convo_members", { user_id: me.id }), repo.find("convo_members", { user_id: ids[0] })]);
        const theirSet = new Set(theirs.map((x) => x.convo_id));
        const shared = await Promise.all(mine.filter((x) => theirSet.has(x.convo_id)).map((x) => repo.one("convos", { id: x.convo_id })));
        const dm = shared.find((c) => c && !c.is_group);
        if (dm) return { ok: true, id: dm.id };
      }
      const c = await repo.insert("convos", { id: uid(), is_group: ids.length > 1, name: a.name ? cleanName(a.name) : null, created_by: me.id, created_at: now() });
      for (const id of [me.id, ...ids]) await repo.insert("convo_members", { id: uid(), convo_id: c.id, user_id: id });
      return { ok: true, id: c.id };
    }

    case "report.create": {
      if (a.target_type === "message") await canSeeMessage(repo, me, a.target_id);
      if (a.target_type === "user" && !(await repo.one("profiles", { id: a.target_id }))) fail("User not found.");
      if (a.target_type === "server") {
        const s = await repo.one("servers", { id: a.target_id });
        if (!s || (s.visibility === "private" && !(await roleIn(repo, s.id, me.id)))) fail("Server not found.");
      }
      const recent = await repo.since("reports", { reporter_id: me.id }, "created_at", new Date(Date.now() - 3600_000).toISOString());
      if (recent.length >= 20) fail("You've sent a lot of reports. A moderator will get to them soon.");
      const critical = /child|minor|underage|groom|exploit|self-harm/i.test(a.reason);
      await repo.insert("reports", {
        id: uid(), reporter_id: me.id, target_type: a.target_type, target_id: a.target_id, reason: a.reason.slice(0, 200),
        details: a.details.slice(0, 500), severity: critical ? "critical" : "normal", status: "open", auto: false,
        created_at: now(), resolved_by: null,
      });
      return;
    }
    case "read.mark": {
      if (repo.tx) return repo.tx.mark(me.id, a.target_id);
      const ex = await repo.one("read_marks", { user_id: me.id, target_id: a.target_id });
      if (ex) await repo.update("read_marks", { id: ex.id }, { last_read_at: now() });
      else await repo.insert("read_marks", { id: uid(), user_id: me.id, target_id: a.target_id, last_read_at: now() });
      return;
    }
    case "watch.update": return watch(repo, me, a.room_id, a.op);

    case "admin.report": case "admin.image": case "admin.ban": case "admin.mute": case "admin.kick": case "admin.grant": case "admin.feature": {
      if (!me.is_admin) fail("Admins only.");
      if ("user_id" in a && a.user_id === me.id && a.type !== "admin.mute") fail("You can't do that to yourself.");
      if ("user_id" in a) {
        const t = await repo.one("profiles", { id: a.user_id }) ?? fail("User not found.");
        if (isOwner(t.id) && a.user_id !== me.id) fail("That account is an owner and can't be touched.");
        if (t.is_admin && a.type !== "admin.grant" && a.user_id !== me.id && !isOwner(me.id)) fail("Only an owner can act on another admin.");
      }
      if (a.type === "admin.grant" && !isOwner(me.id)) fail("Only an owner can grant or remove admin.");
      if (repo.tx) {
        switch (a.type) {
          case "admin.image": {
            const m = await repo.one("messages", { id: a.message_id, deleted: false, image_status: "pending" });
            if (!m?.image_url) return fail("This image has already been reviewed or removed.");
            return repo.tx.image(me.id, { ...a, path: m.image_url });
          }
          case "admin.report": return repo.tx.manage(me.id, a.type, a.report_id, { status: a.status });
          case "admin.ban": return repo.tx.manage(me.id, a.type, a.user_id, { banned: a.banned });
          case "admin.mute": return repo.tx.manage(me.id, a.type, a.user_id, { muted_until: a.seconds ? new Date(Date.now() + a.seconds * 1000).toISOString() : null });
          case "admin.kick": return repo.tx.manage(me.id, a.type, a.user_id);
          case "admin.grant": return repo.tx.manage(me.id, a.type, a.user_id, { admin: a.admin });
          case "admin.feature": return repo.tx.manage(me.id, a.type, a.server_id, { featured: a.featured });
        }
      }
      if (a.type === "admin.report") await repo.update("reports", { id: a.report_id }, { status: a.status, resolved_by: me.id });
      if (a.type === "admin.image") {
        if (!(await cas(repo, "messages", { id: a.message_id, deleted: false, image_status: "pending" },
          { image_status: a.approve && !a.preserve ? "approved" : "rejected", image_note: a.preserve ? "minor_safety" : null })))
          fail("This image has already been reviewed or removed.");
      }
      if (a.type === "admin.ban") await repo.update("profiles", { id: a.user_id }, { banned: a.banned });
      if (a.type === "admin.mute") await repo.update("profiles", { id: a.user_id }, { muted_until: a.seconds ? new Date(Date.now() + a.seconds * 1000).toISOString() : null });
      if (a.type === "admin.kick") for (const m of await repo.find("members", { user_id: a.user_id })) await repo.remove("members", { server_id: m.server_id, user_id: a.user_id });
      if (a.type === "admin.grant") {
        if (!isOwner(me.id)) fail("Only an owner can grant or remove admin.");
        await repo.update("profiles", { id: a.user_id }, { is_admin: a.admin });
      }
      if (a.type === "admin.feature") await repo.update("servers", { id: a.server_id }, { featured: a.featured });
      await audit(repo, me, a.type, "report_id" in a ? a.report_id : "message_id" in a ? a.message_id : "user_id" in a ? a.user_id : a.server_id, a.type === "admin.mute" ? `${a.seconds}s` : "");
      return;
    }
  }
}

async function join(repo: Repo, me: Profile, server_id: string) {
  await repo.insert("members", { id: uid(), server_id, user_id: me.id, role: "member", joined_at: now(), nickname: null });
  await welcome(repo, me, server_id);
}

async function joinLive(repo: Repo, me: Profile, operation: string, data: object) {
  const result = await repo.tx!.community(me.id, operation, data);
  if (result.ok && result.joined && result.id) {
    // A failed optional greeting cannot undo the committed join.
    await welcome(repo, me, result.id).catch(() => {});
  }
  return result;
}

async function welcome(repo: Repo, me: Profile, server_id: string) {
  const first = (await repo.find("channels", { server_id })).filter((c) => c.kind === "text" && !c.mod_only).sort((x, y) => x.position - y.position)[0];
  if (!first) return;
  // Leave-and-rejoin spam: only one "joined the server" line per person per day.
  const recent = await repo.since("messages", { channel_id: first.id, author_id: me.id, system: true }, "created_at", new Date(Date.now() - 86400_000).toISOString());
  if (!recent.length) await repo.insert("messages", {
    id: uid(), channel_id: first.id, convo_id: null, author_id: me.id, content: "joined the server", reply_to: null, thread_root: null,
    created_at: now(), edited_at: null, deleted: false, pinned: false, image_url: null, image_status: null, image_note: null, poll: null, system: true,
  });
}

/** How far into a video (live position) it must be before a non-moderator's "ended" report can advance the
 *  queue. Every viewer's player reports the real end, so this only stops a client from
 *  skipping a video the moment it starts. */
const ENDED_MIN_SECONDS = 20;

async function watch(repo: Repo, me: Profile, room_id: string, op: WatchOp): Promise<ActionResult | void> {
  // room_id is a watch channel id, a DM convo id, or "solo:<user id>"
  // Solo rooms and DMs are small and private: everyone in them controls the player. In a server watch channel,
  // mods and the current controller (see updated_by below) drive playback; other members can queue, play/pause
  // near the live position, vote to skip and remove their own queue items.
  let mod = true;
  let channel: Channel | null = null;
  if (room_id.startsWith("solo:")) { if (room_id !== `solo:${me.id}`) fail("Not your room."); }
  else if ((channel = await repo.one("channels", { id: room_id }))) {
    const { role } = await canSeeChannel(repo, me, room_id);
    mod = me.is_admin || ROLE_RANK[role] >= ROLE_RANK.mod;
  }
  else if (!(await repo.one("convo_members", { convo_id: room_id, user_id: me.id }))) fail("Not allowed.");

  const validId = (v: string) => /^[\w-]{11}$/.test(v) || fail("That doesn't look like a YouTube video.");
  if ("video_id" in op) validId(op.video_id);
  if ("title" in op) await textOrStrike(repo, me, op.title);
  const listeners = op.kind !== "skip_vote" || room_id.startsWith("solo:") ? 1
    : channel ? Math.min(5, (await repo.find("members", { server_id: channel.server_id })).length)
    : (await repo.find("convo_members", { convo_id: room_id })).length;

  // Compare-and-set on updated_at: two people queueing (or voting) at the same moment can't overwrite each
  // other's change. A lost race re-reads the room and applies the op again.
  for (let tries = 0; tries < 5; tries++) {
    let room = await repo.one("watch_rooms", { id: room_id }) as WatchRoom | null;
    if (!room) {
      try { room = await repo.insert("watch_rooms", { id: room_id, video_id: null, title: "", playing: false, position: 0, updated_at: now(), queue: [], skip_votes: [], updated_by: null }) as WatchRoom; }
      catch { continue; } // someone else created it first
    }
    // Clients show position + (now - updated_at) while playing, so every write that bumps updated_at also carries
    // the live position forward; otherwise queueing or voting would jump everyone back.
    const nowMs = Date.now(), since = Date.parse(room.updated_at) || nowMs;
    const live = room.playing ? room.position + Math.max(0, nowMs - since) / 1000 : room.position;
    // updated_by doubles as "who is driving the player": whoever started the current video (loaded it, queued it
    // into an empty room, or added the queue item that just came up) or a moderator. Other members' changes
    // don't take control away from them.
    const controller = mod || room.updated_by === me.id;
    const p: Partial<WatchRoom> = { updated_at: new Date(Math.max(nowMs, since + 1)).toISOString(), updated_by: controller ? me.id : room.updated_by, position: live };
    // Members who aren't driving can play/pause but not jump around: a position far from the live one is ignored.
    const at = (pos: number) => controller || Math.abs(pos - live) <= 5 ? pos : live;
    const advance = () => {
      const [nx, ...rest] = room!.queue;
      Object.assign(p, nx ? { video_id: nx.video_id, title: nx.title, playing: true, position: 0, queue: rest, skip_votes: [], updated_by: nx.added_by }
        : { playing: false, position: 0, skip_votes: [] });
    };
    switch (op.kind) {
      case "load":
        if (!mod && room.video_id) fail("Only moderators can switch the video. Add it to the queue instead.");
        Object.assign(p, { video_id: op.video_id, title: op.title, playing: true, position: 0, skip_votes: [], updated_by: me.id });
        break;
      case "queue":
        if (room.queue.length >= 50) fail("Queue is full.");
        if (!room.video_id) Object.assign(p, { video_id: op.video_id, title: op.title, playing: true, position: 0, updated_by: me.id });
        else p.queue = [...room.queue, { video_id: op.video_id, title: op.title, added_by: me.id }];
        break;
      case "play": Object.assign(p, { playing: true, position: at(op.position) }); break;
      case "pause": Object.assign(p, { playing: false, position: at(op.position) }); break;
      case "seek":
        // Moderators, or whoever is currently driving the player (the last person to change it).
        if (!controller) fail("Only moderators or whoever is controlling the player can seek.");
        p.position = op.position;
        break;
      case "dequeue": {
        const item = room.queue[op.index] ?? fail("That item is no longer in the queue.");
        if (!mod && item.added_by !== me.id) fail("You can only remove videos you added.");
        p.queue = room.queue.filter((_, i) => i !== op.index);
        break;
      }
      case "skip_vote": {
        const votes = [...new Set([...room.skip_votes, me.id])];
        if (votes.length < Math.ceil(listeners / 2)) p.skip_votes = votes; else advance();
        break;
      }
      case "ended": {
        if (room.video_id !== op.video_id) return; // someone already advanced
        // Short videos report their length so they can still advance on their own; the threshold never drops below 5s.
        const need = typeof op.duration === "number" && op.duration > 0 ? Math.min(ENDED_MIN_SECONDS, Math.max(5, op.duration - 2)) : ENDED_MIN_SECONDS;
        if (!mod && !(room.playing && live >= need)) return; // too early to be a real end: ignore quietly
        advance();
        break;
      }
      case "next":
        // Moderators, or whoever started the current video (e.g. the person who added it to the queue).
        if (!controller) fail("Only moderators or whoever started this video can skip straight away. Vote to skip instead.");
        advance();
        break;
    }
    if (await cas(repo, "watch_rooms", { id: room_id, updated_at: room.updated_at }, p)) return;
  }
  fail("The watch party is busy. Try again.");
}
