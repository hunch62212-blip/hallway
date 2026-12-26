"use client";
import Link from "next/link";
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useStore } from "@/lib/store";
import type { WatchEnded } from "@/lib/action-schema";
import type { WatchRoom } from "@/lib/types";
import { Icon } from "./icons";
import { cx, useToast } from "./ui";

/* Minimal YouTube IFrame API typing */
interface YTPlayer { loadVideoById(o: { videoId: string; startSeconds?: number }): void; playVideo(): void; pauseVideo(): void; seekTo(s: number, a: boolean): void; getCurrentTime(): number; getDuration(): number; getVideoData(): { video_id: string; isLive?: boolean }; getPlayerState(): number; setVolume(v: number): void; getVolume(): number; mute(): void; unMute(): void; isMuted(): boolean; destroy(): void; }
declare global { interface Window { YT?: { Player: new (el: HTMLElement, o: object) => YTPlayer }; onYouTubeIframeAPIReady?: () => void } }

let ytReady: Promise<void> | null = null;
function loadYT() {
  ytReady ??= new Promise((res) => {
    if (window.YT?.Player) return res();
    window.onYouTubeIframeAPIReady = () => res();
    const s = document.createElement("script"); s.src = "https://www.youtube.com/iframe_api"; s.async = true; document.head.appendChild(s);
  });
  return ytReady;
}

/** Live streams report a huge (or zero) duration; never seek those, or YouTube shows "recording not available". */
export function isLiveStream(p: { getDuration(): number; getVideoData(): { isLive?: boolean } } | null | undefined) {
  if (!p) return false;
  const d = p.getDuration?.() ?? 0;
  return !!p.getVideoData?.()?.isLive || d > 86400;
}

/** Realtime rows come back as "2026-12-05 04:59:59.8+00", which Safari can't parse; make it ISO first. */
const parseTs = (t: string) => { const ms = Date.parse(t.replace(" ", "T").replace(/([+-]\d\d)$/, "$1:00")); return Number.isFinite(ms) ? ms : Date.now(); };
export const livePosition = (r: Pick<WatchRoom, "playing" | "position" | "updated_at">) =>
  r.playing ? r.position + Math.max(0, Date.now() - parseTs(r.updated_at)) / 1000 : r.position;

export function parseYouTube(input: string): string | null {
  const s = input.trim();
  if (/^[\w-]{11}$/.test(s)) return s;
  try {
    const u = new URL(s);
    if (u.hostname.endsWith("youtu.be")) return u.pathname.slice(1, 12) || null;
    if (u.hostname.includes("youtube.com")) return u.searchParams.get("v") ?? u.pathname.match(/\/(?:embed|shorts|live)\/([\w-]{11})/)?.[1] ?? null;
  } catch {}
  return null;
}

interface Ctx { room: string | null; join(room: string | null): void; setAnchor(el: HTMLElement | null): void; time(): number; duration(): number; fullscreen(): void; }
const PlayerCtx = createContext<Ctx>({ room: null, join() {}, setAnchor() {}, time: () => 0, duration: () => 0, fullscreen() {} });
export const usePlayer = () => useContext(PlayerCtx);

export function PlayerProvider({ children }: { children: ReactNode }) {
  const [room, setRoom] = useState<string | null>(null);
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const yt = useRef<YTPlayer | null>(null);
  const time = useCallback(() => yt.current?.getCurrentTime?.() ?? 0, []);
  const duration = useCallback(() => (isLiveStream(yt.current) ? 0 : yt.current?.getDuration?.() ?? 0), []);
  const fsRef = useRef<() => void>(() => {});
  const fullscreen = useCallback(() => fsRef.current(), []);
  return (
    <PlayerCtx.Provider value={{ room, join: setRoom, setAnchor, time, duration, fullscreen }}>
      {children}
      {room && <RoomPlayer key={room} room={room} anchor={anchor} yt={yt} fsRef={fsRef} onClose={() => setRoom(null)} />}
    </PlayerCtx.Provider>
  );
}

function roomLink(db: ReturnType<typeof useStore>["db"], id: string) {
  if (id.startsWith("solo:")) return "/app/listen";
  const ch = db.channels.find((c) => c.id === id);
  return ch ? `/app/s/${ch.server_id}/${ch.id}` : `/app/dm/${id}`;
}

const fmt = (s: number) => { s = Math.max(0, Math.floor(s)); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60; return (h ? `${h}:${String(m).padStart(2, "0")}` : `${m}`) + `:${String(x).padStart(2, "0")}`; };
type FsDoc = Document & { webkitFullscreenElement?: Element | null; webkitExitFullscreen?: () => void };
type FsEl = HTMLElement & { webkitRequestFullscreen?: () => void };
const fsElement = () => document.fullscreenElement ?? (document as FsDoc).webkitFullscreenElement ?? null;

function RoomPlayer({ room: roomId, anchor, yt, fsRef, onClose }: { room: string; anchor: HTMLElement | null; yt: React.MutableRefObject<YTPlayer | null>; fsRef: React.MutableRefObject<() => void>; onClose: () => void }) {
  const { b, db, me } = useStore();
  const toast = useToast();
  const host = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  const room = db.watch_rooms.find((r) => r.id === roomId);
  const syncRef = useRef<() => void>(() => {});
  const endedFor = useRef<string | null>(null);

  const reportEnd = useCallback(async (current: WatchRoom, duration?: number) => {
    if (!current.video_id) return;
    const key = current.video_id + ":" + current.updated_at;
    if (endedFor.current === key) return;
    endedFor.current = key;
    const op: WatchEnded = { kind: "ended", video_id: current.video_id,
      duration: duration && Number.isFinite(duration) && duration > 0 && duration <= 86400 ? duration : undefined };
    const result = await b.act({ type: "watch.update", room_id: roomId, op });
    if (!result.ok) toast(result.error ?? "Couldn’t advance the queue. Use Next to retry.", "error");
  }, [b, roomId, toast]);

  // Create the player once.
  useEffect(() => {
    let dead = false;
    loadYT().then(() => {
      if (dead || !host.current) return;
      yt.current = new window.YT!.Player(host.current, {
        host: "https://www.youtube-nocookie.com", width: "100%", height: "100%",
        playerVars: { controls: 0, disablekb: 1, modestbranding: 1, rel: 0, playsinline: 1, iv_load_policy: 3, fs: 0, origin: window.location.origin },
        events: {
          onReady: () => { setReady(true); setVol({ v: yt.current?.getVolume() ?? 100, muted: !!yt.current?.isMuted() }); },
          onStateChange: (e: { data: number }) => {
            if (e.data === 1) syncRef.current();
            if (e.data === 0) { const r = b.db.watch_rooms.find((x) => x.id === roomId); if (r?.video_id) void reportEnd(r, yt.current?.getDuration?.()); }
          },
          onError: () => toast("That video can't be played here (embedding disabled or blocked).", "error"),
        },
      });
    });
    return () => {
      dead = true;
      // Closing your own player pauses your solo room where you left it, so it doesn't "keep playing" while closed.
      const r = b.db.watch_rooms.find((x) => x.id === roomId), at = yt.current?.getCurrentTime?.();
      if (roomId.startsWith("solo:") && r?.playing && at != null) void b.act({ type: "watch.update", room_id: roomId, op: { kind: "pause", position: at } });
      yt.current?.destroy(); yt.current = null;
    };
  }, [roomId, b, yt, toast, reportEnd]);

  // Keep the local player in sync with shared room state.
  const pauseT = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (pauseT.current) clearTimeout(pauseT.current); }, []);
  useEffect(() => {
    const p = yt.current; if (!ready || !p || !room) return;
    const sync = () => {
      if (!room.video_id) { p.pauseVideo(); return; }
      const target = livePosition(room);
      // Load without a start time: if it's a live stream, a start time would seek into a recording that doesn't exist.
      // Normal videos get seeked to the room's position as soon as they start playing (onStateChange -> sync).
      if (p.getVideoData()?.video_id !== room.video_id) {
        p.loadVideoById({ videoId: room.video_id });
        if (pauseT.current) clearTimeout(pauseT.current);
        if (!room.playing) pauseT.current = setTimeout(() => { pauseT.current = null; if (yt.current === p) p.pauseVideo(); }, 400);
        return;
      }
      const d = p.getDuration();
      if (d > 0 && !isLiveStream(p) && room.playing && target >= d - 1) {
        // The room's clock ran past the end (the player was closed while "playing", or the tab slept).
        // Seeking to the last second is what made videos play for a blink and then skip. Solo: carry on from
        // where you were. Shared: the video really is over, so move the room on once.
        if (roomId.startsWith("solo:")) { const at = Math.min(room.position, Math.max(0, d - 5)); p.seekTo(at, true); void b.act({ type: "watch.update", room_id: roomId, op: { kind: "play", position: at } }); }
        else void reportEnd(room, d);
        return;
      }
      if (d > 0 && !isLiveStream(p) && Math.abs(p.getCurrentTime() - target) > 2.5) p.seekTo(target, true);
      const st = p.getPlayerState();
      if (room.playing && st !== 1 && st !== 3) p.playVideo();
      if (!room.playing && st === 1) p.pauseVideo();
    };
    syncRef.current = sync;
    sync();
    const t = setInterval(sync, 4000);
    return () => clearInterval(t);
  }, [ready, room, yt, roomId, b, reportEnd]);

  // Follow the anchor (full view) or dock as a mini player.
  const [rect, setRect] = useState<DOMRect | null>(null);
  const [clip, setClip] = useState<DOMRect | null>(null);
  useLayoutEffect(() => {
    if (!anchor) { setRect(null); return; }
    // Track position too (not just size): the slot moves when its panel scrolls or the layout above it changes.
    let raf = 0;
    // Only set state when a box actually moved, so the 1s poll doesn't re-render the player for nothing.
    const same = (a: DOMRect | null, b: DOMRect | null) => a === b || (!!a && !!b && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height);
    const upd = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => {
      const r = anchor.getBoundingClientRect(), c = scrollParent(anchor)?.getBoundingClientRect() ?? null;
      setRect((old) => same(old, r) ? old : r); setClip((old) => same(old, c) ? old : c);
    }); };
    upd();
    const ro = new ResizeObserver(upd); ro.observe(anchor); ro.observe(document.body);
    window.addEventListener("resize", upd); window.addEventListener("scroll", upd, true);
    const t = setInterval(upd, 1000); // catches layout shifts nothing else reports
    return () => { cancelAnimationFrame(raf); clearInterval(t); ro.disconnect(); window.removeEventListener("resize", upd); window.removeEventListener("scroll", upd, true); };
  }, [anchor]);

  // Fullscreen our own wrapper (not YouTube's iframe), so our controls stay on top and room sync keeps working.
  const [fs, setFs] = useState(false);
  useEffect(() => {
    const on = () => setFs(!!box.current && fsElement() === box.current);
    document.addEventListener("fullscreenchange", on); document.addEventListener("webkitfullscreenchange", on);
    return () => { document.removeEventListener("fullscreenchange", on); document.removeEventListener("webkitfullscreenchange", on); };
  }, []);
  const toggleFs = useCallback(() => {
    const el = box.current as FsEl | null; if (!el) return;
    if (fsElement()) { void (document.exitFullscreen?.() ?? (document as FsDoc).webkitExitFullscreen?.()); return; }
    try { const p = el.requestFullscreen?.({ navigationUI: "hide" }) ?? el.webkitRequestFullscreen?.(); if (p instanceof Promise) p.catch(() => toast("Your browser blocked fullscreen.", "error")); }
    catch { toast("Your browser blocked fullscreen.", "error"); }
  }, [toast]);
  useEffect(() => { fsRef.current = toggleFs; return () => { fsRef.current = () => {}; }; }, [fsRef, toggleFs]);

  // Local volume (not shared with the room).
  const [vol, setVol] = useState({ v: 100, muted: false });
  const setVolume = (v: number) => { const p = yt.current; if (!p) return; p.setVolume(v); if (v > 0 && p.isMuted()) p.unMute(); setVol({ v, muted: v === 0 }); };
  const toggleMute = () => { const p = yt.current; if (!p) return; if (p.isMuted() || vol.muted) { p.unMute(); setVol((s) => ({ ...s, muted: false })); } else { p.mute(); setVol((s) => ({ ...s, muted: true })); } };

  // Controls auto-hide after a moment of no mouse movement.
  const [awake, setAwake] = useState(true);
  const idle = useRef<ReturnType<typeof setTimeout> | null>(null);
  const poke = () => { setAwake(true); if (idle.current) clearTimeout(idle.current); idle.current = setTimeout(() => setAwake(false), 2500); };
  useEffect(() => () => { if (idle.current) clearTimeout(idle.current); }, []);

  const mini = !rect && !fs;
  const [, tick] = useState(0);
  useEffect(() => { if (mini) return; const t = setInterval(() => tick((n) => n + 1), 500); return () => clearInterval(t); }, [mini]);

  // Keyboard shortcuts while fullscreen: space/k = play/pause, f = exit, m = mute, arrows = seek 10s.
  useEffect(() => {
    if (!fs) return;
    const key = (e: KeyboardEvent) => {
      const p = yt.current; if (!p || !room?.video_id) return;
      const k = e.key.toLowerCase();
      if (k === " " || k === "k") { e.preventDefault(); void act(room.playing ? { kind: "pause", position: p.getCurrentTime() } : { kind: "play", position: p.getCurrentTime() }); }
      else if (k === "f") toggleFs();
      else if (k === "m") toggleMute();
      else if ((k === "arrowright" || k === "arrowleft") && !isLiveStream(p)) void act({ kind: "seek", position: Math.max(0, p.getCurrentTime() + (k === "arrowright" ? 10 : -10)) });
      poke();
    };
    window.addEventListener("keydown", key); return () => window.removeEventListener("keydown", key);
  });

  const style: React.CSSProperties = fs
    ? { inset: 0, width: "100%", height: "100%" }
    : mini
    ? { left: "clamp(12px, calc((100vw - 639px) * 100), 76px)", bottom: 64, width: "min(224px, calc(100vw - 24px))", aspectRatio: "16 / 9" }
    : { left: rect!.left, top: rect!.top, width: rect!.width, height: rect!.height,
        // Hide the parts scrolled out of the panel, so the player never covers the header or the search box.
        clipPath: clip ? `inset(${Math.max(0, clip.top - rect!.top)}px 0 ${Math.max(0, rect!.bottom - clip.bottom)}px 0)` : undefined };
  const live = isLiveStream(yt.current);
  const pos = yt.current?.getCurrentTime?.() ?? 0;
  const dur = live ? 0 : yt.current?.getDuration?.() ?? 0;
  const act = (op: Parameters<typeof b.act>[0] extends infer A ? A extends { type: "watch.update"; op: infer O } ? O : never : never) =>
    b.act({ type: "watch.update", room_id: roomId, op }).then((r) => { if (!r.ok) toast(r.error!, "error"); });

  return (
    <div ref={box} className={mini ? "fixed z-30 rounded-md overflow-hidden border border-line-2 bg-black group shadow-[0_10px_30px_rgb(0_0_0/.45)]" : cx("fixed bg-black group overflow-hidden", fs ? "z-50" : "z-20 rounded-md", fs && !awake && "cursor-none")} style={style}>
      <div className="absolute inset-0 pointer-events-none"><div ref={host} /></div>
      {room?.video_id && !ready && <div className="absolute inset-0 grid place-items-center text-fg-2 text-[13px] bg-bg-1" role="status">Loading player…</div>}
      {!room?.video_id && <div className="absolute inset-0 grid place-items-center text-fg-2 text-[13px] bg-bg-1" role="status">Nothing playing</div>}
      {mini && me && (
        <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/10 to-transparent opacity-0 group-hover:opacity-100 focus-within:opacity-100 [@media(hover:none)]:opacity-100 transition-opacity flex flex-col justify-end p-2 text-white">
          <Link href={roomLink(db, roomId)} className="text-[12px] font-medium leading-tight line-clamp-2 hover:underline">{room?.title || "Watch party"}</Link>
          <div className="flex items-center gap-1 mt-1.5">
            <button className="p-2 rounded hover:bg-white/15 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white" aria-label={room?.playing ? "Pause" : "Play"} onClick={() => act(room?.playing ? { kind: "pause", position: yt.current?.getCurrentTime() ?? 0 } : { kind: "play", position: yt.current?.getCurrentTime() ?? 0 })}>
              <Icon name={room?.playing ? "pause" : "play"} size={14} />
            </button>
            <button className="p-2 rounded hover:bg-white/15 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white" aria-label="Vote to skip" onClick={() => act({ kind: "skip_vote" })}><Icon name="skip" size={14} /></button>
            <button className="p-2 rounded hover:bg-white/15 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white ml-auto" aria-label="Fullscreen" onClick={toggleFs}><Icon name="expand" size={14} /></button>
            <button className="p-2 rounded hover:bg-white/15 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white" aria-label="Leave" onClick={onClose}><Icon name="x" size={14} /></button>
          </div>
        </div>
      )}
      {!mini && room?.video_id && (
        <div className={cx("absolute inset-0 flex flex-col justify-end text-white transition-opacity", fs ? (awake ? "opacity-100" : "opacity-0") : "opacity-0 group-hover:opacity-100 focus-within:opacity-100 [@media(hover:none)]:opacity-100")}
          onMouseMove={poke} onMouseLeave={() => setAwake(false)}>
          <div className="flex-1" onDoubleClick={toggleFs} />
          {fs && <div className="absolute top-0 inset-x-0 p-4 bg-gradient-to-b from-black/70 to-transparent text-[15px] font-medium truncate pointer-events-none">{room.title}</div>}
          <div className={cx("bg-gradient-to-t from-black/85 to-transparent pt-8 pb-2", fs ? "px-5 pb-4" : "px-3")}>
            <input type="range" min={0} max={dur || 1} step={1} value={live ? 1 : Math.min(pos, dur || 1)} disabled={!dur || !me} aria-label="Seek"
              className="w-full accent-[var(--accent)] h-1 cursor-pointer disabled:cursor-default disabled:opacity-50" onChange={(e) => act({ kind: "seek", position: Number(e.target.value) })} />
            <div className="flex items-center gap-1 mt-1">
              <button className="p-2.5 rounded hover:bg-white/15 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white disabled:opacity-40" aria-label={room.playing ? "Pause" : "Play"} disabled={!me}
                onClick={() => act(room.playing ? { kind: "pause", position: yt.current?.getCurrentTime() ?? 0 } : { kind: "play", position: yt.current?.getCurrentTime() ?? 0 })}>
                <Icon name={room.playing ? "pause" : "play"} size={fs ? 20 : 16} />
              </button>
              <button className="p-2.5 rounded hover:bg-white/15 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white disabled:opacity-40" aria-label="Vote to skip" disabled={!me} onClick={() => act({ kind: "skip_vote" })}><Icon name="skip" size={fs ? 20 : 16} /></button>
              <button className="p-2.5 rounded hover:bg-white/15 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white" aria-label={vol.muted ? "Unmute" : "Mute"} onClick={toggleMute}><Icon name={vol.muted || vol.v === 0 ? "mute" : "volume"} size={fs ? 20 : 16} /></button>
              <input type="range" min={0} max={100} value={vol.muted ? 0 : vol.v} onChange={(e) => setVolume(Number(e.target.value))} aria-label="Volume" className="hidden sm:block w-20 accent-white h-1" />
              {live ? <span className="ml-2 px-1.5 rounded bg-red-600 text-[11px] font-semibold tracking-wide">LIVE</span> : <span className="font-mono text-[12px] text-white/90 ml-2 whitespace-nowrap">{fmt(pos)} / {dur ? fmt(dur) : "–"}</span>}
              <button className="p-2.5 rounded hover:bg-white/15 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white ml-auto" aria-label={fs ? "Exit fullscreen" : "Fullscreen"} title={fs ? "Exit fullscreen (f)" : "Fullscreen (double-click)"} onClick={toggleFs}>
                <Icon name={fs ? "shrink" : "expand"} size={fs ? 20 : 16} />
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function scrollParent(el: HTMLElement | null): HTMLElement | null {
  for (let n = el?.parentElement; n; n = n.parentElement) { const o = getComputedStyle(n).overflowY; if (o === "auto" || o === "scroll") return n; }
  return null;
}

/** Placeholder the full-size player snaps onto. */
export function PlayerSlot({ room }: { room: string }) {
  const { join, setAnchor } = usePlayer();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { join(room); setAnchor(ref.current); return () => setAnchor(null); }, [room, join, setAnchor]);
  return <div ref={ref} className="w-full aspect-video bg-black rounded-md" />;
}
