"use client";
import Link from "next/link";
import { use, useEffect, useRef, useState } from "react";
import { useStore } from "@/lib/store";
import { Frame } from "@/components/shell";
import { Empty, cx } from "@/components/ui";
import { Icon } from "@/components/icons";
import { GAMES, favorites, toggleFavorite, markPlayed } from "@/lib/games";

export default function GamePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { b } = useStore();
  const g = GAMES.find((x) => x.id === id);
  const [playing, setPlaying] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [fav, setFav] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { setFav(favorites().includes(id)); setPlaying(false); setLoaded(false); }, [id]);
  // Show "Playing X" to friends while the game is open; clear it on leave.
  useEffect(() => {
    if (!playing || !g) return;
    markPlayed(g.id);
    void b.act({ type: "profile.update", patch: { playing: g.title } });
    return () => { void b.act({ type: "profile.update", patch: { playing: null } }); };
  }, [playing, g, b]);
  if (!g) return <Frame sidebar={null}><Empty title="Game over." body="That game isn't in the catalog." action={<Link className="btn btn-ghost" href="/app/games">All games</Link>} /></Frame>;
  const more = GAMES.filter((x) => x.category === g.category && x.id !== g.id).slice(0, 8);
  const ratio = g.width / g.height;
  return (
    <Frame sidebar={
      <>
        <Link href="/app/games" className="h-12 px-4 flex items-center gap-2 border-b border-line font-semibold hover:bg-bg-2"><Icon name="back" size={16} />All games</Link>
        <div className="flex-1 overflow-y-auto p-3">
          <div className="label px-1 mb-2">More {g.category}</div>
          {more.map((x) => (
            <Link key={x.id} href={`/app/games/${x.id}`} className="flex items-center gap-2.5 p-1.5 rounded hover:bg-bg-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--accent)]">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={x.thumb} alt="" loading="lazy" className="w-14 aspect-[4/3] object-cover rounded" />
              <span className="text-[13px] leading-tight line-clamp-2">{x.title}</span>
            </Link>
          ))}
        </div>
      </>
    }>
      <div className="min-h-12 shrink-0 px-4 py-1.5 flex items-center gap-x-3 gap-y-1 flex-wrap border-b border-line">
        <Icon name="pad" size={18} className="text-fg-3" /><h1 className="font-semibold truncate min-w-0 max-w-full">{g.title}</h1>
        <span className="label border border-line-2 rounded px-1.5 py-0.5">{g.category}</span>
        <span className="label border border-ok/50 text-ok rounded px-1.5 py-0.5 hidden sm:flex items-center gap-1" title={g.chromebook_reasons.join(" · ")}><Icon name="laptop" size={11} />chromebook ok</span>
        <div className="ml-auto flex gap-1">
          <button aria-pressed={fav} className={cx("btn btn-ghost h-8", fav && "text-accent border-accent")} onClick={() => { toggleFavorite(g.id); setFav(!fav); }}><Icon name="star" size={14} fill={fav ? "currentColor" : "none"} />{fav ? "Favorited" : "Favorite"}</button>
          <button className="btn btn-ghost h-8 disabled:opacity-50" title={playing ? undefined : "Press Play first"} disabled={!playing} onClick={() => { try { void box.current?.requestFullscreen?.()?.catch(() => {}); } catch {} }}><Icon name="full" size={14} />Fullscreen</button>
        </div>
      </div>
      <div className="flex-1 overflow-y-auto p-3 sm:p-5">
        <div ref={box} className="relative mx-auto bg-black rounded-md overflow-hidden border border-line" style={{ aspectRatio: String(ratio), maxHeight: "calc(100dvh - 220px)", maxWidth: `calc((100dvh - 220px) * ${ratio})` }}>
          {playing ? (
            <>
            {!loaded && <div className="absolute inset-0 grid place-items-center text-fg-2 text-[13px]" role="status">Loading {g.title}…</div>}
            <iframe onLoad={() => setLoaded(true)} src={g.url} title={g.title} className="w-full h-full" allow="fullscreen; autoplay; gamepad" sandbox="allow-scripts allow-same-origin allow-pointer-lock allow-orientation-lock" referrerPolicy="no-referrer" />
            </>
          ) : (
            <button onClick={() => setPlaying(true)} className="relative w-full h-full group grid place-items-center focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--accent)]">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={g.thumb} alt="" className="absolute inset-0 w-full h-full object-cover opacity-50 group-hover:opacity-60" />
              <span className="sr-only">Play {g.title}</span>
              <span aria-hidden className="relative inline-flex items-center gap-2 btn btn-primary h-12 px-6 text-[15px]"><Icon name="play" size={16} />Play</span>
            </button>
          )}
        </div>
        <div className="max-w-3xl mx-auto mt-5 pb-6 grid sm:grid-cols-[1fr_200px] gap-6">
          <div>
            <div className="label mb-1">About</div>
            <p className="text-fg-2 text-[14px] leading-relaxed">{g.description}</p>
            {g.instructions && <><div className="label mt-4 mb-1">How to play</div><p className="text-fg-2 text-[14px] leading-relaxed">{g.instructions}</p></>}
          </div>
          <div className="text-[13px] space-y-2">
            <div><span className="label block">Rank</span><span className="font-mono">#{g.rank} of 1,000</span></div>
            <div><span className="label block">Why it runs well</span><span className="text-fg-2">{g.chromebook_reasons.filter((r) => !/3D|Unity|heavy|high/.test(r)).join(", ") || "lightweight"}</span></div>
            <div className="flex flex-wrap gap-1 pt-1">{g.tags.map((t) => <span key={t} className="chip !h-6 !text-[11.5px]">{t}</span>)}</div>
          </div>
        </div>
      </div>
    </Frame>
  );
}
