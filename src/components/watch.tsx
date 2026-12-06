"use client";
import { useEffect, useState, type ReactNode } from "react";
import { useStore } from "@/lib/store";
import { byId } from "@/lib/selectors";
import type { WatchOp } from "@/lib/actions";
import { PlayerSlot, usePlayer, parseYouTube, livePosition } from "./player";
import { Icon } from "./icons";
import { Avatar, cx, useToast } from "./ui";

const decode = (s: string) => s.replace(/&(amp|quot|#39|lt|gt);/g, (_, e) => ({ amp: "&", quot: "\"", "#39": "'", lt: "<", gt: ">" })[e as "amp"]);
const fmt = (s: number) => { s = Math.max(0, Math.floor(s)); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60; return (h ? `${h}:${String(m).padStart(2, "0")}` : `${m}`) + `:${String(x).padStart(2, "0")}`; };

export async function lookupVideo(input: string, headers: Record<string, string> = {}): Promise<{ id: string; title: string } | { error: string }> {
  const id = parseYouTube(input);
  if (!id) return { error: "Paste a YouTube link (youtube.com/watch?v=… or youtu.be/…)." };
  try { const r = await fetch(`/api/yt?id=${id}`, { headers }); const j = await r.json(); return r.ok ? { id, title: j.title } : { error: j.error }; }
  catch { return { id, title: "YouTube video" }; }
}

export type SearchKind = "video" | "music";
interface Result { id: string; title: string; channel: string; duration?: string; live?: boolean }

/** `kind` fixes the search to videos or music; leave it out to show a Videos / Music switch. `extra` renders under the search box. */
export function WatchRoomPanel({ roomId, kind: fixedKind, extra }: { roomId: string; kind?: SearchKind; extra?: ReactNode }) {
  const { b, db, me } = useStore();
  const { time, duration, fullscreen } = usePlayer();
  const [pickedKind, setKind] = useState<SearchKind>("video");
  const kind = fixedKind ?? pickedKind;
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const room = db.watch_rooms.find((r) => r.id === roomId);
  const [input, setInput] = useState("");
  const [results, setResults] = useState<Result[] | null>(null);
  useEffect(() => { setResults(null); }, [kind]);
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 500); return () => clearInterval(t); }, []);

  const act = async (op: WatchOp) => { const r = await b.act({ type: "watch.update", room_id: roomId, op }); if (!r.ok) toast(r.error!, "error"); };
  async function search(q: string) {
    setBusy(true);
    try {
      const r = await fetch(`/api/yt?kind=${kind}&q=${encodeURIComponent(q)}`, { headers: b.authHeaders() }); const j = await r.json();
      if (!r.ok) return toast(j.error, "error");
      setResults(j.results);
    } catch { toast("Search failed. Check your connection.", "error"); }
    finally { setBusy(false); }
  }
  async function add(mode: "load" | "queue", src = input) {
    if (!parseYouTube(src)) return search(src); // Not a link: treat it as a search.
    const v = await lookupVideo(src, b.authHeaders());
    if ("error" in v) return toast(v.error, "error");
    await act({ kind: mode, video_id: v.id, title: v.title }); setInput("");
  }
  async function pick(r: Result, mode: "load" | "queue") {
    const title = decode(kind === "music" && r.channel ? `${r.title} — ${r.channel.split(" · ")[0]}` : r.title);
    await act({ kind: mode, video_id: r.id, title });
    toast(mode === "load" ? "Playing now" : "Added to queue", "ok");
  }
  const dur = duration(); // 0 for live streams
  const pos = room ? (room.playing ? time() || livePosition(room) : room.position) : 0;
  const listeners = roomId.startsWith("solo:") ? 1 : Math.min(5, db.members.filter((m) => m.server_id === db.channels.find((c) => c.id === roomId)?.server_id).length);
  return (
    <div className="flex-1 min-h-0 overflow-y-auto p-5">
      <div className="max-w-[960px] mx-auto">
        <PlayerSlot room={roomId} />
        <div className="mt-3 flex items-start gap-4">
          <div className="min-w-0 flex-1">
            <div className="label mb-1">{room?.video_id ? (room.playing ? "Now playing" : "Paused") : "Nothing playing"}</div>
            <h2 className="text-[17px] font-semibold leading-snug line-clamp-2">{room?.title || "Paste a YouTube link below to start"}</h2>
            {room?.updated_by && <p className="text-[12px] text-fg-3 mt-0.5">Last change by {byId(db, room.updated_by)?.display_name ?? "someone"}</p>}
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button className="w-10 h-10 rounded-full bg-accent text-accent-ink grid place-items-center disabled:opacity-40" disabled={!room?.video_id} aria-label={room?.playing ? "Pause" : "Play"}
              onClick={() => act(room?.playing ? { kind: "pause", position: time() } : { kind: "play", position: time() || room?.position || 0 })}>
              <Icon name={room?.playing ? "pause" : "play"} size={17} />
            </button>
            <button className="btn btn-ghost h-10 w-10 px-0 justify-center" disabled={!room?.video_id} onClick={fullscreen} aria-label="Fullscreen" title="Fullscreen (or double-click the video)">
              <Icon name="expand" size={15} />
            </button>
            <button className="btn btn-ghost h-10" disabled={!room?.video_id} onClick={() => act({ kind: "skip_vote" })} title="Half the room has to agree">
              <Icon name="skip" size={15} />Skip{room && room.skip_votes.length > 0 && <span className="font-mono text-[12px] text-fg-3">{room.skip_votes.length}/{Math.ceil(listeners / 2)}</span>}
            </button>
          </div>
        </div>
        {room?.video_id && (
          <div className="mt-3 flex items-center gap-3">
            <span className="font-mono text-[11.5px] text-fg-3 w-12 text-right">{dur ? fmt(pos) : ""}</span>
            <input type="range" min={0} max={dur || 1} step={1} value={dur ? Math.min(pos, dur) : 1} className="flex-1 accent-[var(--accent)]" aria-label="Seek"
              onChange={(e) => act({ kind: "seek", position: Number(e.target.value) })} disabled={!dur} />
            <span className="font-mono text-[11.5px] text-fg-3 w-12">{dur ? fmt(dur) : "LIVE"}</span>
          </div>
        )}

        {!fixedKind && (
          <div className="mt-6 inline-flex p-0.5 rounded-md border border-line bg-bg-2" role="tablist" aria-label="Search type">
            {(["video", "music"] as const).map((k) => (
              <button key={k} role="tab" aria-selected={kind === k} onClick={() => setKind(k)}
                className={cx("h-8 px-3 rounded text-[13px] flex items-center gap-1.5", kind === k ? "bg-bg-4 text-fg font-medium" : "text-fg-3 hover:text-fg")}>
                <Icon name={k === "video" ? "tv" : "music"} size={14} />{k === "video" ? "Videos" : "Music"}
              </button>
            ))}
          </div>
        )}
        <form className={cx(fixedKind ? "mt-6" : "mt-2", "flex gap-2")} onSubmit={(e) => { e.preventDefault(); if (input.trim()) void add(room?.video_id ? "queue" : "load"); }}>
          <div className="relative flex-1">
            <input className="input h-10 pl-9" placeholder={kind === "music" ? "Search songs and artists, or paste a link" : "Search YouTube videos, or paste a link"} value={input} onChange={(e) => setInput(e.target.value)} />
            <Icon name={parseYouTube(input) ? "link" : "search"} size={15} className="absolute left-3 top-3 text-fg-3" />
          </div>
          <button className="btn btn-primary h-10" disabled={!input.trim() || busy}>{busy ? "Searching…" : parseYouTube(input) ? (room?.video_id ? "Add to queue" : "Play") : "Search"}</button>
          {room?.video_id && parseYouTube(input) && <button type="button" className="btn btn-ghost h-10" onClick={() => add("load")}>Play now</button>}
        </form>
        {results && (
          <div className="mt-3">
            <div className="flex items-center mb-2"><span className="label">{kind === "music" ? "Songs" : "Videos"} · {results.length}</span>
              <button className="ml-auto text-[12px] text-fg-3 hover:text-fg" onClick={() => setResults(null)}>Clear</button></div>
            {!results.length && <p className="p-3 text-fg-3 text-[13px] border border-line rounded-md">No results.</p>}
            {kind === "video" ? (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                {results.map((r) => (
                  <div key={r.id} className="group/card min-w-0">
                    <button className="relative block w-full aspect-video rounded-md overflow-hidden bg-bg-3" onClick={() => pick(r, "load")} aria-label={`Play ${decode(r.title)}`}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={`https://i.ytimg.com/vi/${r.id}/mqdefault.jpg`} alt="" className="w-full h-full object-cover" loading="lazy" />
                      <span className={cx("absolute bottom-1 right-1 px-1 rounded text-[11px] font-mono", r.live && !r.duration ? "bg-red-600 text-white" : "bg-black/80 text-white")}>{r.duration ?? "LIVE"}</span>
                      <span className="absolute inset-0 grid place-items-center bg-black/40 opacity-0 group-hover/card:opacity-100 transition-opacity"><Icon name="play" size={26} className="text-white" /></span>
                    </button>
                    <div className="mt-1.5 flex gap-1 items-start">
                      <div className="min-w-0 flex-1"><div className="text-[13px] leading-snug line-clamp-2">{decode(r.title)}</div><div className="text-[12px] text-fg-3 truncate">{r.channel}</div></div>
                      {room?.video_id && <button className="p-1 text-fg-3 hover:text-fg shrink-0" title="Add to queue" aria-label="Add to queue" onClick={() => pick(r, "queue")}><Icon name="plus" size={15} /></button>}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <ol className="border border-line rounded-md divide-y divide-line">
                {results.map((r, i) => (
                  <li key={r.id} className="flex items-center gap-3 p-2 pr-3 hover:bg-bg-3 group/row">
                    <span className="font-mono text-[11.5px] text-fg-3 w-5 text-right">{i + 1}</span>
                    <button className="relative w-11 h-11 rounded overflow-hidden shrink-0 bg-bg-3" onClick={() => pick(r, "load")} aria-label={`Play ${decode(r.title)}`}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={`https://i.ytimg.com/vi/${r.id}/default.jpg`} alt="" className="w-full h-full object-cover scale-[1.35]" loading="lazy" />
                      <span className="absolute inset-0 grid place-items-center bg-black/50 opacity-0 group-hover/row:opacity-100"><Icon name="play" size={16} className="text-white" /></span>
                    </button>
                    <div className="min-w-0 flex-1"><div className="text-[13.5px] truncate">{decode(r.title)}</div><div className="text-[12px] text-fg-3 truncate">{r.channel}</div></div>
                    {r.duration && <span className="font-mono text-[11.5px] text-fg-3">{r.duration}</span>}
                    <button className="btn btn-ghost h-8 px-2 text-[12px]" onClick={() => pick(r, room?.video_id ? "queue" : "load")}>{room?.video_id ? "Queue" : "Play"}</button>
                  </li>
                ))}
              </ol>
            )}
          </div>
        )}
        {extra}

        <div className="mt-6">
          <div className="label mb-2">Up next · {room?.queue.length ?? 0}</div>
          {room?.queue.length ? (
            <ol className="border border-line rounded-md divide-y divide-line">
              {room.queue.map((q, i) => (
                <li key={`${q.video_id}${i}`} className="flex items-center gap-3 p-2 pr-3">
                  <span className="font-mono text-[11.5px] text-fg-3 w-5 text-right">{i + 1}</span>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={`https://i.ytimg.com/vi/${q.video_id}/mqdefault.jpg`} alt="" className="w-20 aspect-video object-cover rounded" loading="lazy" />
                  <div className="min-w-0 flex-1"><div className="text-[13.5px] truncate">{q.title}</div>
                    <div className="text-[12px] text-fg-3 flex items-center gap-1.5"><Avatar p={byId(db, q.added_by)} size={14} />{byId(db, q.added_by)?.display_name}</div></div>
                  {(q.added_by === me?.id) && <button className="text-fg-3 hover:text-fg p-1" aria-label="Remove from queue" onClick={() => act({ kind: "dequeue", index: i })}><Icon name="x" size={14} /></button>}
                </li>
              ))}
            </ol>
          ) : <p className={cx("text-fg-3 text-[13px] border border-dashed border-line-2 rounded-md p-4")}>Queue is empty. Add something everyone will like.</p>}
        </div>
        <p className="text-[12px] text-fg-3 mt-6">Videos play through YouTube&apos;s official player and follow YouTube&apos;s and your school&apos;s rules. If YouTube is blocked on your network, it&apos;s blocked here too.</p>
      </div>
    </div>
  );
}
