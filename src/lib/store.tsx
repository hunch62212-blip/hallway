"use client";
import { createContext, useContext, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import type { SupabaseClient, RealtimeChannel } from "@supabase/supabase-js";
import { emptyDB, type DB, type Message, type Profile, type Table } from "./types";
import { MemoryRepo } from "./repo";
import { runAction, type Action, type ActionResult } from "./actions";
import { seed, BOT_IDS } from "./seed";
import { clearPrivateState, mergeRows, compactMessages, type Change, type PageRequest, type PageResult, readWithRetry } from "./live-data";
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
  loadError?: string | null;
  reconnects?: number;
  threadCounts?: Record<string, number>;
  fetchPage?(request: PageRequest, signal: AbortSignal): Promise<PageResult>;
  fetchInvites?(server: string): Promise<void>;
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
  loadError: string | null = null;
  signalFailure() { this.ready = true; this.emit(); }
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
const DIRECTORY: Table[] = ["profiles", "servers", "members", "channels", "convos", "convo_members", "friendships", "blocks", "watch_rooms", "read_marks", "messages"];
const GROUPS: Table[] = ["servers", "channels", "members", "watch_rooms", "messages"];
const DIRECT: Table[] = ["convos", "convo_members", "watch_rooms", "messages"];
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
  private reloadTables = new Set<Table>();
  private generation = 0;
  private signingUp = false;
  private lifetime = new AbortController();
  private buffers = new Set<Change[]>();
  private refresh: Promise<void> | null = null;
  private connected = false;
  private reconnectPending = false;
  reconnects = 0;
  threadCounts: Record<string, number> = {};

  async init() {
    const { createBrowserClient } = await import("@supabase/ssr");
    this.sb = createBrowserClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!);
    let session = (await this.sb.auth.getSession()).data.session;
    if (session && !(await this.sessionAllowed(session.user.id))) { await this.sb.auth.signOut({ scope: "local" }); session = null; }
    this.token = session?.access_token ?? ""; this.meId = session?.user.id ?? null;
    this.sb.auth.onAuthStateChange((_event, next) => {
      const id = next?.user.id ?? null;
      this.token = next?.access_token ?? "";
      if (id === this.meId) return;
      this.meId = id;
      this.reset();
      // Supabase holds the auth lock while invoking this callback.
      if (!this.signingUp) setTimeout(() => { if (id === this.meId) void this.boot(); }, 0);
    });
    await this.boot();
  }

  private reset() {
    ++this.generation;
    this.lifetime.abort(); this.lifetime = new AbortController();
    clearPrivateState(this.meId);
    if (this.reloadTimer) clearTimeout(this.reloadTimer);
    this.reloadTimer = null; this.reloadTables.clear(); this.refresh = null;
    this.buffers.clear(); this.imgs.clear(); this.imgLoading.clear(); this.threadCounts = {};
    this.presence_ch = null; this.presenceReady = false; this.tracked = false;
    this.online = new Set(); this.connected = false; this.reconnectPending = false;
    for (const room of this.rooms.values()) if (room.drop) clearTimeout(room.drop);
    this.rooms.clear(); this.loadError = null;
    this.db = emptyDB(); this.ready = false; this.emit();
  }

  private async boot() {
    this.reset();
    const epoch = this.generation;
    try {
      await this.sb.removeAllChannels();
      if (epoch !== this.generation || !this.meId) return;
      const deadline = AbortSignal.any([this.lifetime.signal, AbortSignal.timeout(20_000)]);
      const me = await readWithRetry(async () => {
        const r = await this.api("/api/me", undefined, deadline);
        if (r.status !== 200 && r.status !== 404) throw new Error("Profile unavailable");
        return r.status === 200 ? r.json as Profile : null;
      }, deadline);
      if (epoch !== this.generation || !me) return;
      if (me.id !== this.meId) throw new Error("Account changed");
      this.db.profiles = [me];
      if (me.banned) return;
      // Subscribe first. A late first subscription triggers another reconciliation.
      const subscribed = this.listen(epoch);
      await Promise.race([subscribed, new Promise(resolve => setTimeout(resolve, 2500))]);
      if (epoch !== this.generation) return;
      if (!this.connected) this.reconnectPending = true;
      await this.snapshot(DIRECTORY, deadline);
    } catch {
      if (epoch === this.generation) this.loadError = "Couldn’t load your rooms. Check your connection and retry.";
    } finally {
      if (epoch === this.generation) { this.ready = true; this.emit(); }
    }
  }

  private async api(path: string, body?: unknown, signal?: AbortSignal) {
    const r = await fetch(path, {
      method: body ? "POST" : "GET", headers: { "content-type": "application/json", ...this.authHeaders() },
      body: body ? JSON.stringify(body) : undefined, cache: "no-store",
      signal: AbortSignal.any([this.lifetime.signal, signal ?? AbortSignal.timeout(body ? 45_000 : 12_000)]),
    });
    return { status: r.status, json: await r.json().catch(() => ({})) };
  }

  private async snapshot(tables: Table[], signal: AbortSignal) {
    const epoch = this.generation;
    const changes: Change[] = [];
    this.buffers.add(changes);
    try {
      const loaded = await Promise.all(tables.map(async table => {
        const data = await readWithRetry(async () => {
          const result = table === "messages"
            ? await this.sb.rpc("hallway_latest_v1").abortSignal(signal)
            : await this.sb.from(table).select(table === "profiles" ? PROFILE_COLS : "*").abortSignal(signal);
          if (result.error || !Array.isArray(result.data)) throw new Error("Read failed");
          return result.data;
        }, signal);
        return {table, data};
      }));
      signal.throwIfAborted();
      if (epoch !== this.generation) return;
      const db = { ...this.db };
      const me = db.profiles.find(p => p.id === this.meId);
      for (const { table, data } of loaded) {
        if (table === "messages") {
          // Permission changes invalidate all cached room contents, including signed links.
          db.messages = data as Message[]; db.reactions = []; db.poll_votes = [];
          this.imgs.clear(); this.threadCounts = {}; this.reconnects++;
        } else (db[table] as unknown[]) = data;
      }
      if (me && tables.includes("profiles")) db.profiles = mergeRows(db.profiles, [me]);
      this.db = db;
      for (const change of changes) if (tables.includes(change.table)) this.applyChange(change, true);
      this.loadError = null;
      this.emit();
    } finally { this.buffers.delete(changes); }
  }

  private scheduleReload(tables: Table[]) {
    tables.forEach(t => this.reloadTables.add(t));
    if (this.reloadTimer) return;
    this.reloadTimer = setTimeout(() => { void this.flushReload(); }, 350 + Math.random() * 350);
  }

  private async flushReload(tables: Table[] = []) {
    tables.forEach(t => this.reloadTables.add(t));
    if (this.reloadTimer) clearTimeout(this.reloadTimer);
    this.reloadTimer = null;
    if (this.refresh) return this.refresh;
    const epoch = this.generation;
    this.refresh = (async () => {
      while (this.reloadTables.size && epoch === this.generation) {
        const requested = [...this.reloadTables]; this.reloadTables.clear();
        try {
          await this.snapshot(requested, AbortSignal.any([this.lifetime.signal, AbortSignal.timeout(15_000)]));
        } catch {
          if (epoch === this.generation) { this.loadError = "Couldn’t refresh your rooms. Showing the last successful update."; this.emit(); }
          return;
        }
      }
    })().finally(() => { if (epoch === this.generation) this.refresh = null; });
    return this.refresh;
  }

  private trim() {
    this.db.messages = compactMessages(this.db.messages);
    const ids = new Set(this.db.messages.map(m => m.id));
    this.db.reactions = this.db.reactions.filter(r => ids.has(r.message_id));
    this.db.poll_votes = this.db.poll_votes.filter(r => ids.has(r.message_id));
    for (const id of Object.keys(this.threadCounts)) if (!ids.has(id)) delete this.threadCounts[id];
  }

  async fetchPage(request: PageRequest, signal: AbortSignal): Promise<PageResult> {
    const deadline = AbortSignal.any([signal, this.lifetime.signal, AbortSignal.timeout(15_000)]);
    const changes: Change[] = [];
    this.buffers.add(changes);
    try {
      const page = await readWithRetry(async () => {
        const { data, error } = await this.sb.rpc("hallway_page_v1", {
          p_channel: request.channel_id ?? null, p_convo: request.convo_id ?? null, p_server: request.server_id ?? null,
          p_thread: request.thread ?? null, p_before: request.before?.created_at ?? null, p_before_id: request.before?.id ?? null,
          p_search: request.search ?? null, p_pins: !!request.pins, p_author: request.author ?? null,
        }).abortSignal(deadline);
        if (error || !Array.isArray(data)) throw new Error("Page failed");
        return data as Message[];
      }, deadline);
      deadline.throwIfAborted();
      const result = { rows: page.slice(0, 60), more: page.length > 60 };
      if (!page.length || request.search !== undefined || request.pins) return result;
      const ids = result.rows.map(m => m.id);
      const details = await readWithRetry(async () => {
        const { data, error } = await this.sb.rpc("hallway_details_v1", { p_ids: ids }).abortSignal(deadline);
        if (error || !data) throw new Error("Message details failed");
        return data as { reactions: DB["reactions"]; poll_votes: DB["poll_votes"]; counts: Record<string, number>; parents: Message[] };
      }, deadline);
      deadline.throwIfAborted();
      const db = this.db;
      db.messages = mergeRows(db.messages.filter(m => !ids.includes(m.id)), [...details.parents, ...result.rows]);
      db.reactions = mergeRows(db.reactions.filter(r => !ids.includes(r.message_id)), details.reactions);
      db.poll_votes = mergeRows(db.poll_votes.filter(r => !ids.includes(r.message_id)), details.poll_votes);
      for (const id of ids) this.threadCounts[id] = Number(details.counts[id] ?? 0);
      for (const change of changes) if (["messages","reactions","poll_votes"].includes(change.table)) this.applyChange(change, true);
      this.trim(); this.emit();
      return result;
    } finally { this.buffers.delete(changes); }
  }

  async fetchInvites(server: string) {
    const epoch = this.generation;
    const { data, error } = await this.sb.from("invites").select("*").eq("server_id", server)
      .abortSignal(AbortSignal.any([this.lifetime.signal, AbortSignal.timeout(12_000)]));
    if (epoch !== this.generation) return;
    if (error) throw new Error("Couldn’t load invites.");
    this.db.invites = data; this.emit();
  }

  private applyChange(change: Change, replay = false) {
    const { table, row, event } = change;
    const rows = this.db[table] as { id: string }[];
    const i = rows.findIndex(r => r.id === row.id);
    const previous = rows[i];
    if ((table === "reactions" || table === "poll_votes") && event !== "DELETE"
        && !this.db.messages.some(m => m.id === (row as DB["reactions"][number]).message_id)) return;
    if (event === "DELETE") { if (i >= 0) rows.splice(i, 1); }
    else if (i >= 0) rows[i] = row;
    else rows.push(row);
    if (table === "messages") {
      const m = row as Message;
      const old = previous as Message | undefined;
      if (m.deleted || event === "DELETE" || m.image_status !== "approved") this.imgs.delete("u:" + m.id);
      if (m.image_status !== "pending") this.imgs.delete("a:" + m.id);
      const root = m.thread_root ?? old?.thread_root;
      if (!replay && root && root in this.threadCounts) {
        const diff = Number(!m.deleted && event !== "DELETE") - Number(!!old && !old.deleted);
        this.threadCounts[root] = Math.max(0, this.threadCounts[root] + diff);
      }
      if (this.db.messages.length > 1200) this.trim();
    }
    if (replay) return;
    if (table === "members" || table === "convo_members") {
      const user = ((event === "DELETE" ? previous : row) as { user_id?: string } | undefined)?.user_id;
      if (user === this.meId) this.scheduleReload(table === "members" ? GROUPS : DIRECT);
      else if (event === "INSERT" && user && !this.db.profiles.some(p => p.id === user)) this.scheduleReload(["profiles"]);
    }
    if (table === "friendships" && event === "INSERT") this.scheduleReload(["profiles"]);
    this.emit();
  }

  private listen(epoch: number) {
    const subscribed = new Promise<void>(resolve => {
      this.sb.channel("db", { config: { private: PRIVATE_RT } }).on("postgres_changes", { event: "*", schema: "public" }, p => {
        if (epoch !== this.generation || !Object.hasOwn(this.db, p.table) || ["audit_log","reports","profiles"].includes(p.table)) return;
        const row = (p.eventType === "DELETE" ? p.old : p.new) as { id: string };
        const change = { table: p.table as Table, row, event: p.eventType };
        for (const buffer of this.buffers) buffer.push(change);
        this.applyChange(change);
      }).subscribe(status => {
        if (epoch !== this.generation) return;
        if (status === "SUBSCRIBED") {
          const reconcile = this.ready || this.connected || this.reconnectPending;
          this.connected = true; this.reconnectPending = false;
          resolve();
          if (reconcile) { this.scheduleReload(DIRECTORY); void this.refreshMe(); }
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
          this.reconnectPending = true;
        }
      });
    });
    const ch = this.presence_ch = this.sb.channel("presence", { config: { presence: { key: this.meId! }, private: PRIVATE_RT } });
    ch.on("presence", { event: "sync" }, () => {
      if (epoch === this.generation) { this.online = new Set(Object.keys(ch.presenceState())); this.emit(); }
    }).subscribe(s => {
      if (epoch !== this.generation) return;
      this.presenceReady = s === "SUBSCRIBED";
      this.tracked = false;
      if (this.presenceReady) this.syncPresence();
    });
    return subscribed;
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
    const epoch = this.generation;
    if (a.type === "message.send" && !a.client_id) a = { ...a, client_id: crypto.randomUUID() };
    // Text messages show up instantly (dimmed) and are swapped for the real row when the server answers.
    const temp = a.type === "message.send" && !a.image_url && this.meId ? this.addPending(a) : null;
    let r: { status: number; json: ActionResult };
    try { r = await this.api("/api/action", a); }
    catch { if (temp) this.dropPending(temp); return { ok: false, error: "Can't reach Hallway. Check your connection." }; }
    if (epoch !== this.generation) return { ok: false, error: "Account changed." };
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
    if (!r.json.ok) { if (r.json.blocked || r.json.timeout) void this.refreshMe(); return r.json; }
    if (["server.join", "invite.use", "server.create", "server.leave", "server.delete"].includes(a.type)) await this.flushReload(GROUPS);
    else if (a.type === "dm.open") await this.flushReload(DIRECT);
    else if (a.type === "block.toggle") await this.flushReload(["blocks","friendships"]);
    else if (a.type === "profile.update" || a.type === "admin.mute") await this.refreshMe();
    else if (a.type === "invite.create") await this.fetchInvites(a.server_id).catch(() => {});
    return r.json;
  }
  private async refreshMe() {
    const epoch = this.generation;
    try {
      const me = await this.api("/api/me");
      if (epoch !== this.generation) return;
      if (me.status !== 200) throw new Error();
      this.db.profiles = mergeRows(this.db.profiles, [me.json as Profile]); this.emit();
    } catch {
      if (epoch === this.generation) { this.loadError = "Couldn’t refresh your profile."; this.emit(); }
    }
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
  async signUp(s: SignupInput) {
    const err = validateSignup(s); if (err) return err;
    if (!this.meId) {
      if (!s.email || !s.password) return "Email and password are required.";
      if (s.password.length < 10) return "Use at least 10 characters for your password.";
      this.signingUp = true;
      try {
        const { data, error } = await this.sb.auth.signUp({
          email: s.email, password: s.password, options: s.captchaToken ? { captchaToken: s.captchaToken } : undefined,
        });
        if (error) return error.message;
        if (!data.session) return "CHECK_EMAIL";
        if (this.meId && this.meId !== data.session.user.id) return "Your account changed. Please sign in again.";
        this.meId = data.session.user.id; this.token = data.session.access_token;
        this.markSession(this.meId, false);
      } catch { return "Couldn’t create a login. Try again."; }
      finally { this.signingUp = false; }
    }
    const owner = this.meId;
    const { username, display_name, birthdate } = s;
    let failure: string | null = null;
    try {
      const r = await this.api("/api/profile", { username, display_name, birthdate });
      if (r.status !== 200 && r.json.code !== "PROFILE_EXISTS") failure = r.json.error ?? "Couldn’t finish setup. Try again.";
    } catch { failure = "Couldn’t finish setup. Check your connection and try again."; }
    if (this.meId !== owner) return "Your account changed. Please sign in again.";
    await this.boot();
    return failure ?? this.loadError;
  }
  async signIn(email: string, password?: string, captchaToken?: string, remember = false) {
    const { data, error } = await this.sb.auth.signInWithPassword({ email, password: password ?? "", options: captchaToken ? { captchaToken } : undefined });
    if (error) return error.message;
    this.markSession(data.user.id, remember);
    return null;
  }
  async signOut() {
    this.markSession(null, false);
    this.meId = null; this.token = ""; this.reset();
    await this.sb.auth.signOut({ scope: "local" });
    await this.boot();
  }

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
    if (m.deleted || !m.image_url || m.id.startsWith("pending:") || (m.image_status !== "approved" && !asAdmin)) return null;
    const key = `${asAdmin ? "a" : "u"}:${m.id}`, hit = this.imgs.get(key);
    if (!hit || hit.until < Date.now()) void this.fetchImage(key, m.id, asAdmin);
    return hit && hit.until >= Date.now() ? hit.url : null;
  }
  private async fetchImage(key: string, id: string, asAdmin: boolean) {
    if (this.imgLoading.has(key)) return;
    const epoch = this.generation;
    this.imgLoading.add(key);
    try {
      const r = await this.api(`${asAdmin ? "/api/admin/image" : "/api/image"}?id=${encodeURIComponent(id)}`);
      const url = r.status === 200 && typeof r.json.url === "string" ? r.json.url as string : null;
      if (epoch !== this.generation) return;
      if (this.imgs.size >= 160) this.imgs.delete(this.imgs.keys().next().value!);
      this.imgs.set(key, { url, until: Date.now() + (url ? (asAdmin ? 240_000 : IMG_TTL_MS) : 60_000) });
    } catch {
      if (epoch === this.generation) this.imgs.set(key, { url: null, until: Date.now() + 60_000 });
    } finally {
      if (epoch === this.generation) { this.imgLoading.delete(key); this.emit(); }
    }
  }
  authHeaders(): Record<string, string> { return { authorization: `Bearer ${this.token}` }; }
}

/* ───────────────────────────── React bindings ───────────────────────────── */
export const LIVE = !!process.env.NEXT_PUBLIC_SUPABASE_URL;
let singleton: (DemoBackend | LiveBackend) | null = null;
function backend() {
  if (!singleton) {
    if (!LIVE && (process.env.NODE_ENV === "production" || process.env.NEXT_PUBLIC_ALLOW_DEMO_MODE !== "1"))
      throw new Error("Configure Hallway or explicitly enable local demo mode.");
    const instance = singleton = LIVE ? new LiveBackend() : new DemoBackend();
    const fail = () => { if (!instance.ready) { instance.loadError = "Couldn’t start Hallway. Check your connection and retry."; instance.signalFailure(); } };
    const timer = setTimeout(fail, 30_000);
    void instance.init().catch(fail).finally(() => clearTimeout(timer));
  }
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
  return <Ctx.Provider value={b}><LoadStatus>{children}</LoadStatus></Ctx.Provider>;
}

function LoadStatus({ children }: { children: ReactNode }) {
  const { b, me } = useStore();
  const retry = b.loadError && <div role="alert" className="flex items-center justify-center gap-4 bg-bg-2 text-fg p-4">
    <span>{b.loadError}</span><button className="btn btn-primary" onClick={() => location.reload()}>Retry</button>
  </div>;
  if (retry && (!me || !b.ready || !b.db.servers.length)) return <main className="grid place-items-center min-h-screen">{retry}</main>;
  // `children` keeps its position, so a banner coming or going never remounts the open room or player.
  return <>{retry && <div className="fixed inset-x-0 top-0 z-[80]">{retry}</div>}{children}</>;
}
/** Re-renders on every store change. Returns the backend plus a version number for memo deps. */
export function useStore() {
  const b = useContext(Ctx)!;
  const version = useSyncExternalStore(b.subscribe, () => b.version, () => 0);
  const me = b.db.profiles.find((p) => p.id === b.meId) ?? null;
  return { b, db: b.db, me, version };
}
