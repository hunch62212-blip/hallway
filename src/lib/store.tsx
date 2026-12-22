"use client";
import { createContext, useContext, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import type { SupabaseClient, RealtimeChannel } from "@supabase/supabase-js";
import { emptyDB, type DB, type Message, type Profile, type Table } from "./types";
import { MemoryRepo } from "./repo";
import { runAction, type Action, type ActionResult } from "./actions";
import { seed, BOT_IDS } from "./seed";
import { validateSignup } from "./signup";

export type Ephemeral =
  /** scope = the channel/convo id (the realtime room); room = scope + thread root, so a thread's typing stays in the thread. */
  | { type: "typing"; scope: string; room: string; user_id: string; at: number }
  | { type: "presence"; user_id: string; at: number };

export interface SignupInput { username: string; display_name: string; birthdate: string; email?: string; password?: string; captchaToken?: string }

/** One interface, two implementations: DemoBackend (in-browser) and LiveBackend (Supabase). */
export interface Backend {
  mode: "demo" | "live";
  db: DB; version: number; meId: string | null; ready: boolean; online: Set<string>;
  subscribe(fn: () => void): () => void;
  act(a: Action): Promise<ActionResult>;
  signUp(s: SignupInput): Promise<string | null>;
  signIn(idOrEmail: string, password?: string, captchaToken?: string, remember?: boolean): Promise<string | null>;
  signOut(): Promise<void>;
  sendEphemeral(e: Ephemeral): void;
  onEphemeral(fn: (e: Ephemeral) => void): () => void;
  /** Subscribe to one room's typing channel while it's open. Returns the unsubscribe. */
  watchRoom(scope: string): () => void;
  uploadImage(dataUrl: string): Promise<string>;
  imageSrc(m: Message, asAdmin?: boolean): string | null;
  authHeaders(): Record<string, string>;
}

abstract class Base {
  db: DB = emptyDB(); version = 0; meId: string | null = null; ready = false; online = new Set<string>();
  protected listeners = new Set<() => void>();
  protected eph = new Set<(e: Ephemeral) => void>();
  protected lastSeen = new Map<string, number>();
  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  protected emit() { this.version++; this.listeners.forEach((f) => f()); }
  onEphemeral(fn: (e: Ephemeral) => void) { this.eph.add(fn); return () => { this.eph.delete(fn); }; }
  /** Typing events are only trusted from members of that room (the payload's user_id is client-supplied). */
  protected inRoom(scope: string, uid: string) {
    const ch = this.db.channels.find((c) => c.id === scope);
    if (ch) return this.db.members.some((m) => m.server_id === ch.server_id && m.user_id === uid);
    return this.db.convo_members.some((m) => m.convo_id === scope && m.user_id === uid);
  }
  protected receive(e: Ephemeral) {
    if (e.type === "typing" && (!e.room.startsWith(e.scope) || !this.inRoom(e.scope, e.user_id))) return;
    if (e.type === "presence") {
      const was = this.online.has(e.user_id);
      this.lastSeen.set(e.user_id, e.at);
      if (!was) { this.online.add(e.user_id); this.emit(); }
    }
    this.eph.forEach((f) => f(e));
  }
  protected sweepPresence(keep: string[] = []) {
    const cutoff = Date.now() - 25_000; let changed = false;
    for (const id of [...this.online]) if (!keep.includes(id) && id !== this.meId && (this.lastSeen.get(id) ?? 0) < cutoff) { this.online.delete(id); changed = true; }
    if (changed) this.emit();
  }
}

/* ───────────────────────────── Demo backend ───────────────────────────── */
const DB_KEY = "hallway:db:v1";
const ME_KEY = "hallway:me";

class DemoBackend extends Base implements Backend {
  mode = "demo" as const;
  private bc: BroadcastChannel | null = null;
  private repo = new MemoryRepo(this.db, () => this.dirty = true);
  private dirty = false;

  async init() {
    const raw = localStorage.getItem(DB_KEY);
    this.db = raw ? { ...emptyDB(), ...JSON.parse(raw) } : await seed();
    if (!raw) this.save();
    this.repo = new MemoryRepo(this.db, () => this.dirty = true);
    this.meId = sessionStorage.getItem(ME_KEY) ?? localStorage.getItem(ME_KEY);
    if (this.meId && !this.db.profiles.some((p) => p.id === this.meId)) this.meId = null;
    if (this.meId) sessionStorage.setItem(ME_KEY, this.meId);
    BOT_IDS.forEach((id) => { if (this.db.profiles.find((p) => p.id === id)?.status !== "invisible") this.online.add(id); });
    this.bc = new BroadcastChannel("hallway");
    this.bc.onmessage = (ev) => {
      if (ev.data === "sync") this.reload();
      else this.receive(ev.data as Ephemeral);
    };
    setInterval(() => { if (this.meId && this.db.profiles.find((p) => p.id === this.meId)?.status !== "invisible") this.sendEphemeral({ type: "presence", user_id: this.meId, at: Date.now() }); this.sweepPresence(BOT_IDS); }, 8000);
    if (this.meId) this.online.add(this.meId);
    this.ready = true; this.emit();
  }
  private reload() {
    const raw = localStorage.getItem(DB_KEY); if (!raw) return;
    this.db = { ...emptyDB(), ...JSON.parse(raw) };
    this.repo = new MemoryRepo(this.db, () => this.dirty = true);
    this.emit();
  }
  private save() {
    try { localStorage.setItem(DB_KEY, JSON.stringify(this.db)); }
    catch { alert("Demo storage is full. Clear demo data in Settings → Privacy."); }
  }
  private commit() { if (!this.dirty) return; this.dirty = false; this.save(); this.bc?.postMessage("sync"); this.emit(); }

  async act(a: Action) {
    this.reload(); // another tab may have written since our last read
    const me = this.db.profiles.find((p) => p.id === this.meId);
    if (!me) return { ok: false, error: "Sign in first." };
    const res = await runAction(this.repo, me, a);
    this.dirty = true; this.commit(); // strikes are written even on failure
    if (res.ok && a.type === "message.send" && a.image_url) void this.moderate(res.id!, a.image_url);
    return res;
  }
  private async moderate(message_id: string, dataUrl: string) {
    try {
      const r = await fetch("/api/moderate-image", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ dataUrl }) });
      const v = await r.json();
      if (v.verdict === "review" || !v.verdict) return; // stays pending for a human admin
      this.reload();
      await this.repo.update("messages", { id: message_id }, { image_status: v.verdict === "allow" ? "approved" : "rejected", image_note: `${v.category}: ${v.reason}`, ...(v.verdict === "allow" ? {} : { image_url: null }) });
      if (v.verdict === "reject") await this.repo.insert("reports", { id: crypto.randomUUID(), reporter_id: "system", target_type: "message", target_id: message_id, reason: `Image rejected by agent: ${v.category}`, details: v.reason, severity: v.category === "minor_safety" ? "critical" : "high", status: "open", auto: true, created_at: new Date().toISOString(), resolved_by: null });
      this.commit();
    } catch { /* offline: stays pending */ }
  }
  /** Passwords are salted + PBKDF2-hashed (210k rounds) before they touch storage; the plain text is never saved. */
  private async hash(pw: string, salt: string) {
    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(pw), "PBKDF2", false, ["deriveBits"]);
    const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: new TextEncoder().encode(salt), iterations: 210_000 }, key, 256);
    return Array.from(new Uint8Array(bits), (b) => b.toString(16).padStart(2, "0")).join("");
  }
  private creds(): Record<string, { salt: string; hash: string }> { try { return JSON.parse(localStorage.getItem("hallway:creds") || "{}"); } catch { return {}; } }
  async signUp(s: SignupInput) {
    const err = validateSignup(s); if (err) return err;
    if ((s.password ?? "").length < 10) return "Use a password with at least 10 characters.";
    this.reload();
    if (this.db.profiles.some((p) => p.username === s.username)) return "That username is taken.";
    // Hash first and save the credentials before the profile exists, so an interrupted signup can't leave an account nobody can log in to.
    const salt = crypto.randomUUID(), hash = await this.hash(s.password!, salt);
    this.reload();
    if (this.db.profiles.some((p) => p.username === s.username)) return "That username is taken.";
    const me: Profile = {
      id: crypto.randomUUID(), username: s.username, display_name: s.display_name.trim() || s.username, bio: "", pronouns: "",
      avatar_color: ["#f5c542", "#f2a65a", "#7fb685", "#6fa8dc", "#e26d5c", "#c7a8f0"][Math.floor(Math.random() * 6)],
      banner_color: "#26241f", avatar_url: null, avatar_status: null, status: "online", custom_status: "", dm_privacy: "friends",
      // Demo only: the first account on this browser gets the admin dashboard so the moderation tools can be tried.
      is_admin: !this.db.profiles.some((p) => !BOT_IDS.includes(p.id)),
      strikes: 0, muted_until: null, banned: false, birth_year: Number(s.birthdate.slice(0, 4)), created_at: new Date().toISOString(), playing: null,
    };
    const c = this.creds(); c[me.username] = { salt, hash };
    localStorage.setItem("hallway:creds", JSON.stringify(c));
    this.db.profiles.push(me);
    const lounge = this.db.servers.find((x) => x.name === "Hallway Lounge");
    this.meId = me.id;
    if (lounge) await runAction(this.repo, me, { type: "server.join", server_id: lounge.id });
    this.db.friendships.push({ id: crypto.randomUUID(), requester_id: "bot-maya", addressee_id: me.id, status: "pending", created_at: new Date().toISOString() });
    this.dirty = true; this.commit();
    return this.start(me.id);
  }
  async signIn(id: string, password = "") {
    this.reload();
    const p = this.db.profiles.find((x) => x.username === id.trim().toLowerCase());
    const c = p && this.creds()[p.username];
    // Same message for "no such user" and "wrong password" so usernames can't be probed.
    const bad = "Wrong username or password.";
    if (!p || !c || BOT_IDS.includes(p.id)) { await this.hash(password, "x"); return bad; }
    if ((await this.hash(password, c.salt)) !== c.hash) return bad;
    return this.start(p.id);
  }
  private start(id: string) {
    const p = this.db.profiles.find((x) => x.id === id)!;
    this.meId = p.id; sessionStorage.setItem(ME_KEY, p.id); localStorage.setItem(ME_KEY, p.id);
    this.online.add(p.id); this.emit(); return null;
  }
  async signOut() { sessionStorage.removeItem(ME_KEY); localStorage.removeItem(ME_KEY); this.meId = null; this.emit(); }
  sendEphemeral(e: Ephemeral) { this.bc?.postMessage(e); }
  watchRoom() { return () => {}; } // demo: one BroadcastChannel per browser, filtered in receive()
  async uploadImage(dataUrl: string) { return dataUrl; }
  imageSrc(m: Message, asAdmin = false) { return m.image_url && (m.image_status === "approved" || asAdmin) ? m.image_url : null; }
  authHeaders(): Record<string, string> { return this.meId ? { "x-demo-user": this.meId } : {}; }
}

/* ───────────────────────────── Live backend (Supabase) ───────────────────────────── */
const PROFILE_COLS = "id,username,display_name,bio,pronouns,avatar_color,banner_color,avatar_url,avatar_status,status,custom_status,dm_privacy,playing,created_at";
const RELOAD_ON = new Set(["members", "convo_members", "friendships"]);
const REMEMBER_KEY = "hallway:remember", ALIVE_COOKIE = "hw_alive", REMEMBER_DAYS = 90;
/** Private (RLS-checked) realtime channels. Needs supabase/sql/realtime_private.sql; set to "0" on a project without it. */
const PRIVATE_RT = process.env.NEXT_PUBLIC_REALTIME_PRIVATE !== "0";
const IMG_TTL_MS = 12 * 60_000; // server signs for 15 min; refresh a bit before that

class LiveBackend extends Base implements Backend {
  mode = "live" as const;
  private sb!: SupabaseClient;
  private presence_ch: RealtimeChannel | null = null;
  private presenceReady = false;
  private tracked = false;
  private rooms = new Map<string, { ch: RealtimeChannel | null; refs: number; drop?: ReturnType<typeof setTimeout> }>();
  private imgs = new Map<string, { url: string | null; until: number }>();
  private imgLoading = new Set<string>();
  private token = "";
  private reloadTimer: ReturnType<typeof setTimeout> | null = null;

  async init() {
    const { createBrowserClient } = await import("@supabase/ssr");
    this.sb = createBrowserClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!);
    // Check the stored login before listening, so a disallowed session never boots the app.
    let session = (await this.sb.auth.getSession()).data.session;
    if (session && !(await this.sessionAllowed(session.user.id))) { await this.sb.auth.signOut({ scope: "local" }); session = null; }
    this.token = session?.access_token ?? ""; this.meId = session?.user.id ?? null;
    this.sb.auth.onAuthStateChange((_e, session) => {
      const id = session?.user.id ?? null;
      this.token = session?.access_token ?? "";
      if (id !== this.meId) { this.meId = id; void this.boot(); }
    });
    await this.boot();
  }
  private async boot() {
    this.db = emptyDB();
    if (this.meId) {
      await this.finishPendingSignup();
      await this.loadAll();
      await this.listen();
    } else if (this.presence_ch) { // signed out: leave presence and every room
      this.presence_ch = null; this.presenceReady = false; this.tracked = false; this.online = new Set();
      this.rooms.forEach((r) => { r.ch = null; });
      await this.sb.removeAllChannels();
    }
    this.ready = true; this.emit();
  }
  private async api(path: string, body?: unknown) {
    const r = await fetch(path, { method: body ? "POST" : "GET", headers: { "content-type": "application/json", authorization: `Bearer ${this.token}` }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, json: await r.json().catch(() => ({})) };
  }
  private async loadAll() {
    const tables: Table[] = ["servers", "members", "channels", "invites", "convos", "convo_members", "reactions", "poll_votes", "friendships", "blocks", "reports", "watch_rooms", "read_marks", "audit_log"];
    const [profiles, messages, ...rest] = await Promise.all([
      this.sb.from("profiles").select(PROFILE_COLS),
      this.sb.from("messages").select("*").order("created_at", { ascending: false }).limit(1500),
      ...tables.map((t) => this.sb.from(t).select("*")),
    ]);
    const db = emptyDB();
    db.profiles = (profiles.data ?? []) as Profile[];
    db.messages = ((messages.data ?? []) as Message[]).reverse();
    tables.forEach((t, i) => { (db[t] as unknown[]) = rest[i].data ?? []; });
    const me = await this.api("/api/me");
    if (me.status === 200) db.profiles = [...db.profiles.filter((p) => p.id !== this.meId), me.json as Profile];
    this.db = db; this.emit();
  }
  private scheduleReload() {
    if (this.reloadTimer) clearTimeout(this.reloadTimer);
    this.reloadTimer = setTimeout(() => void this.loadAll(), 400 + Math.random() * 900); // jitter: 30 clients shouldn't refetch in the same instant
  }
  private async listen() {
    await this.sb.removeAllChannels(); // wait: channel(topic) would hand back a channel that's still closing
    this.sb.channel("db", { config: { private: PRIVATE_RT } }).on("postgres_changes", { event: "*", schema: "public" }, (p) => {
      const t = p.table as Table;
      if (!(t in this.db)) return;
      const rows = this.db[t] as { id: string }[];
      const row = (p.eventType === "DELETE" ? p.old : p.new) as { id: string };
      const i = rows.findIndex((r) => r.id === row.id);
      if (p.eventType === "DELETE") { if (i >= 0) rows.splice(i, 1); }
      else if (i >= 0) rows[i] = row; else rows.push(row);
      if (RELOAD_ON.has(t)) this.scheduleReload();
      this.emit();
    }).subscribe();
    // Presence only (who's online). Typing lives on per-room channels, see watchRoom().
    this.presenceReady = false; this.tracked = false;
    const ch = this.presence_ch = this.sb.channel("presence", { config: { presence: { key: this.meId! }, private: PRIVATE_RT } });
    ch.on("presence", { event: "sync" }, () => { this.online = new Set(Object.keys(ch.presenceState())); this.emit(); })
      .subscribe((s) => { if (s === "SUBSCRIBED") { this.presenceReady = true; this.syncPresence(); } });
    const open = [...this.rooms.entries()]; this.rooms.clear();
    for (const [scope, r] of open) { if (r.drop) clearTimeout(r.drop); if (r.refs > 0) this.rooms.set(scope, { ch: this.roomChannel(scope), refs: r.refs }); }
  }
  protected emit() { super.emit(); this.syncPresence(); }
  /** Invisible users aren't tracked at all, so they never show up in anyone's presence state. */
  private syncPresence() {
    const ch = this.presence_ch; if (!ch || !this.presenceReady) return;
    const want = !!this.meId && this.db.profiles.find((p) => p.id === this.meId)?.status !== "invisible";
    if (want === this.tracked) return;
    this.tracked = want;
    void (want ? ch.track({ at: Date.now() }) : ch.untrack());
  }
  private roomChannel(scope: string) {
    const ch = this.sb.channel(`room:${scope}`, { config: { private: PRIVATE_RT } });
    ch.on("broadcast", { event: "typing" }, ({ payload }) => this.receive(payload as Ephemeral)).subscribe();
    return ch;
  }
  watchRoom(scope: string) {
    const r = this.rooms.get(scope);
    if (r) { r.refs++; if (r.drop) { clearTimeout(r.drop); r.drop = undefined; } }
    else this.rooms.set(scope, { ch: this.presence_ch ? this.roomChannel(scope) : null, refs: 1 }); // not signed in yet: listen() opens it
    let done = false;
    return () => {
      const cur = this.rooms.get(scope); if (!cur || done) return;
      done = true;
      // Leave the channel a few seconds later, so quick room switches (or a re-render) reuse it instead of racing its teardown.
      if (--cur.refs <= 0) cur.drop = setTimeout(() => { if (this.rooms.get(scope) === cur && cur.refs <= 0) { this.rooms.delete(scope); if (cur.ch) void this.sb.removeChannel(cur.ch); } }, 5000);
    };
  }
  async act(a: Action): Promise<ActionResult> {
    // Text messages show up instantly (dimmed) and are swapped for the real row when the server answers.
    const temp = a.type === "message.send" && !a.image_url && this.meId ? this.addPending(a) : null;
    let r: { status: number; json: ActionResult };
    try { r = await this.api("/api/action", a); }
    catch { if (temp) this.dropPending(temp); return { ok: false, error: "Can't reach Hallway. Check your connection." }; }
    if (temp) {
      const i = this.db.messages.findIndex((m) => m.id === temp);
      if (r.json.ok && r.json.id && i >= 0) {
        if (this.db.messages.some((m) => m.id === r.json.id)) this.db.messages.splice(i, 1); // realtime got here first
        else this.db.messages[i] = { ...this.db.messages[i], id: r.json.id };
        this.emit();
      } else this.dropPending(temp);
    }
    if (r.status >= 500) return { ok: false, error: "Something went wrong. Try again." };
    if (r.json.timeout) announceTimeout(r.json.timeout, r.json.error ?? "");
    if (["server.join", "invite.use", "server.create", "dm.open", "server.leave", "member.kick", "block.toggle"].includes(a.type)) await this.loadAll();
    else if (a.type.startsWith("message.") || a.type.startsWith("reaction.") || a.type.startsWith("poll.")) {
      if (!r.json.ok) void this.refreshMe(); // a blocked word sets a timeout; show it without slowing the reply
    } else await this.refreshMe();
    return r.json;
  }
  private async refreshMe() {
    const me = await this.api("/api/me");
    if (me.status === 200) { this.db.profiles = [...this.db.profiles.filter((p) => p.id !== this.meId), me.json as Profile]; this.emit(); }
  }
  private addPending(a: Extract<Action, { type: "message.send" }>) {
    const id = `pending:${crypto.randomUUID()}`;
    this.db.messages.push({
      id, channel_id: a.channel_id ?? null, convo_id: a.convo_id ?? null, author_id: this.meId!, content: a.content.trim(),
      reply_to: a.reply_to ?? null, thread_root: a.thread_root ?? null, created_at: new Date().toISOString(), edited_at: null,
      deleted: false, pinned: false, image_url: null, image_status: null, image_note: null, poll: a.poll ?? null, system: false,
    });
    this.emit();
    return id;
  }
  private dropPending(id: string) { this.db.messages = this.db.messages.filter((m) => m.id !== id); this.emit(); }
  private async finishPendingSignup() {
    const pending = localStorage.getItem("hallway:pending-signup");
    if (!pending) return;
    const r = await this.api("/api/profile", JSON.parse(pending));
    if (r.status === 200 || r.status === 409) localStorage.removeItem("hallway:pending-signup");
  }
  async signUp(s: SignupInput) {
    const err = validateSignup(s); if (err) return err;
    if (!s.email || !s.password) return "Email and password are required.";
    if (s.password.length < 10) return "Use at least 10 characters for your password.";
    const { username, display_name, birthdate } = s;
    localStorage.setItem("hallway:pending-signup", JSON.stringify({ username, display_name, birthdate }));
    const { data, error } = await this.sb.auth.signUp({ email: s.email, password: s.password, options: s.captchaToken ? { captchaToken: s.captchaToken } : undefined });
    if (error) return error.message;
    if (!data.session) return "CHECK_EMAIL";
    this.markSession(data.session.user.id, false);
    return null;
  }
  async signIn(email: string, password?: string, captchaToken?: string, remember = false) {
    const { data, error } = await this.sb.auth.signInWithPassword({ email, password: password ?? "", options: captchaToken ? { captchaToken } : undefined });
    if (error) return error.message;
    this.markSession(data.user.id, remember);
    return null;
  }
  async signOut() { this.markSession(null, false); await this.sb.auth.signOut(); }

  /* "Remember me": a remembered login lasts 90 days on this browser, tied to that one account.
   * Without it, the login ends when the browser closes (a session cookie marks the live browser session).
   * Either way the session is re-checked with Supabase on load, so a revoked, deleted or swapped account never gets in. */
  private markSession(uid: string | null, remember: boolean) {
    const secure = location.protocol === "https:" ? "; Secure" : "";
    if (!uid) { localStorage.removeItem(REMEMBER_KEY); document.cookie = `${ALIVE_COOKIE}=; Max-Age=0; Path=/; SameSite=Lax${secure}`; return; }
    if (remember) localStorage.setItem(REMEMBER_KEY, JSON.stringify({ uid, until: Date.now() + REMEMBER_DAYS * 86_400_000 }));
    else localStorage.removeItem(REMEMBER_KEY);
    document.cookie = `${ALIVE_COOKIE}=${uid}; Path=/; SameSite=Lax${secure}`; // no Max-Age: dies with the browser
  }
  private async sessionAllowed(uid: string) {
    let rem: { uid?: string; until?: number } = {};
    try { rem = JSON.parse(localStorage.getItem(REMEMBER_KEY) ?? "{}"); } catch { /* corrupt: treat as not remembered */ }
    const remembered = rem.uid === uid && (rem.until ?? 0) > Date.now();
    const alive = document.cookie.split("; ").some((c) => c === `${ALIVE_COOKIE}=${uid}`);
    if (!remembered && !alive) { localStorage.removeItem(REMEMBER_KEY); return false; }
    const { data, error } = await this.sb.auth.getUser(); // server check: token is real and belongs to this exact user
    if (error || data.user?.id !== uid) { localStorage.removeItem(REMEMBER_KEY); return false; }
    document.cookie = `${ALIVE_COOKIE}=${uid}; Path=/; SameSite=Lax${location.protocol === "https:" ? "; Secure" : ""}`;
    return true;
  }
  sendEphemeral(e: Ephemeral) {
    if (e.type === "typing") void this.rooms.get(e.scope)?.ch?.send({ type: "broadcast", event: "typing", payload: e });
  }
  async uploadImage(dataUrl: string) {
    const r = await this.api("/api/upload", { dataUrl });
    if (r.status !== 200) throw new Error(r.json.error ?? "Upload failed");
    return r.json.path as string;
  }
  /** Images are private: ask the server (with our token) for a short-lived signed URL, cache it, re-render when it arrives. */
  imageSrc(m: Message, asAdmin = false) {
    if (!m.image_url || m.id.startsWith("pending:") || (m.image_status !== "approved" && !asAdmin)) return null;
    const key = `${asAdmin ? "a" : "u"}:${m.id}`, hit = this.imgs.get(key);
    if (!hit || hit.until < Date.now()) void this.fetchImage(key, m.id, asAdmin);
    return hit?.url ?? null;
  }
  private async fetchImage(key: string, id: string, asAdmin: boolean) {
    if (this.imgLoading.has(key)) return;
    this.imgLoading.add(key);
    try {
      const r = await this.api(`${asAdmin ? "/api/admin/image" : "/api/image"}?id=${encodeURIComponent(id)}`);
      const url = r.status === 200 && typeof r.json.url === "string" ? r.json.url as string : null;
      // On failure keep any older URL and retry in a minute rather than hammering the route on every render.
      this.imgs.set(key, { url: url ?? this.imgs.get(key)?.url ?? null, until: Date.now() + (url ? IMG_TTL_MS : 60_000) });
    } catch { this.imgs.set(key, { url: this.imgs.get(key)?.url ?? null, until: Date.now() + 60_000 }); }
    finally { this.imgLoading.delete(key); this.emit(); }
  }
  authHeaders(): Record<string, string> { return { authorization: `Bearer ${this.token}` }; }
}

/* ───────────────────────────── React bindings ───────────────────────────── */
export const LIVE = !!process.env.NEXT_PUBLIC_SUPABASE_URL;
let singleton: (DemoBackend | LiveBackend) | null = null;
function backend() {
  if (!singleton) { singleton = LIVE ? new LiveBackend() : new DemoBackend(); void singleton.init(); }
  return singleton;
}

const Ctx = createContext<Backend | null>(null);
/** Tells the timeout popup (components/timeout-popup.tsx) that the server just timed this user out. */
export function announceTimeout(seconds: number, reason: string) {
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("hallway:timeout", { detail: { seconds, reason } }));
}

export function StoreProvider({ children }: { children: ReactNode }) {
  const [b, setB] = useState<Backend | null>(null);
  useEffect(() => setB(backend()), []);
  if (!b) return null;
  return <Ctx.Provider value={b}>{children}</Ctx.Provider>;
}
/** Re-renders on every store change. Returns the backend plus a version number for memo deps. */
export function useStore() {
  const b = useContext(Ctx)!;
  const version = useSyncExternalStore(b.subscribe, () => b.version, () => 0);
  const me = b.db.profiles.find((p) => p.id === b.meId) ?? null;
  return { b, db: b.db, me, version };
}
