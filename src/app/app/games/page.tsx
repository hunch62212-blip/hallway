"use client";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { Frame } from "@/components/shell";
import { cx, FadeImg } from "@/components/ui";
import { Icon } from "@/components/icons";
import { GAMES, CATEGORIES, favorites, recents, type Game } from "@/lib/games";

function Card({ g, big }: { g: Game; big?: boolean }) {
  return (
    <Link href={`/app/games/${g.id}`} className="group block rounded-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--accent)]">
      <div className="relative overflow-hidden rounded-md border border-line bg-bg-1 group-hover:border-line-2">
        <FadeImg src={g.thumb} className={cx("w-full object-cover transition-transform duration-200 group-hover:scale-[1.03]", big ? "aspect-[16/9]" : "aspect-[4/3]")} />
        <span className="absolute top-1.5 left-1.5 font-mono text-[10px] px-1.5 py-0.5 rounded bg-black/70 text-white">#{g.rank}</span>
      </div>
      <div className="mt-1.5 flex items-start justify-between gap-2">
        <span className="text-[13px] font-medium leading-tight line-clamp-1 group-hover:text-accent">{g.title}</span>
        <span className="text-[11px] text-fg-2 shrink-0">{g.category}</span>
      </div>
    </Link>
  );
}

export default function Games() {
  const [q, setQ] = useState(""); const [cat, setCat] = useState<string | null>(null);
  const [view, setView] = useState<"all" | "fav" | "recent">("all");
  const [fav, setFav] = useState<string[]>([]); const [rec, setRec] = useState<string[]>([]);
  useEffect(() => { setFav(favorites()); setRec(recents()); }, []);
  const list = useMemo(() => {
    const base = view === "fav" ? fav.map((id) => GAMES.find((g) => g.id === id)!).filter(Boolean) : view === "recent" ? rec.map((id) => GAMES.find((g) => g.id === id)!).filter(Boolean) : GAMES;
    const t = q.toLowerCase().trim();
    return base.filter((g) => (!cat || g.category === cat) && (!t || g.title.toLowerCase().includes(t) || g.tags.some((x) => x.toLowerCase().includes(t))));
  }, [q, cat, view, fav, rec]);
  const top = GAMES.slice(0, 3);
  return (
    <Frame sidebar={
      <>
        <div className="h-12 px-4 flex items-center border-b border-line font-semibold">Games</div>
        <div className="flex-1 overflow-y-auto py-3">
          {([["all", "All games", GAMES.length], ["fav", "Favorites", fav.length], ["recent", "Recently played", rec.length]] as const).map(([v, l, n]) => (
            <button key={v} aria-pressed={view === v} onClick={() => setView(v)} className={cx("w-[calc(100%-16px)] mx-2 h-8 px-2 rounded text-left text-[14px] flex justify-between items-center", view === v ? "bg-bg-3 text-fg" : "text-fg-2 hover:bg-bg-2")}>{l}<span className="font-mono text-[11.5px] text-fg-3">{n}</span></button>
          ))}
          <div className="label px-4 mt-4 mb-1">Categories</div>
          {CATEGORIES.map((c) => (
            <button key={c} aria-pressed={cat === c} onClick={() => setCat(cat === c ? null : c)} className={cx("w-[calc(100%-16px)] mx-2 h-8 px-2 rounded text-left text-[14px] flex justify-between items-center", cat === c ? "bg-bg-3 text-fg" : "text-fg-2 hover:bg-bg-2")}>
              {c}<span className="font-mono text-[11.5px] text-fg-3">{GAMES.filter((g) => g.category === c).length}</span>
            </button>
          ))}
          <div className="mx-4 mt-5 p-3 rounded-md border border-line text-[12px] text-fg-3 leading-snug">
            <div className="flex items-center gap-1.5 text-fg-2 font-medium mb-1"><Icon name="laptop" size={14} />Chromebook-friendly</div>
            Every game here passed our low-end check: 2D or lightweight, small download, no heavy 3D engine. It&apos;s a heuristic, not a lab benchmark.
          </div>
          <p className="px-4 mt-3 text-[11.5px] text-fg-3">#rank = position in the provider&apos;s 1,000 most-played list.</p>
        </div>
      </>
    }>
      <div className="flex-1 overflow-y-auto">
        <div className="px-4 sm:px-6 py-5 sm:py-6 max-w-[1280px]">
          {view === "all" && !cat && !q && (
            <div className="grid md:grid-cols-[1.5fr_1fr] gap-4 mb-8">
              <Link href={`/app/games/${top[0].id}`} className="group relative overflow-hidden rounded-md border border-line-2 block focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--accent)]">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={top[0].thumb} alt={top[0].title} className="w-full h-full max-h-[300px] object-cover" />
                <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/20 to-transparent" />
                <div className="absolute bottom-0 p-4 sm:p-5 text-white">
                  <span className="label !text-white/70">Most played this week</span>
                  <h2 className="font-display text-[28px] sm:text-[40px] leading-none mt-1">{top[0].title}</h2>
                  <span aria-hidden className="btn btn-primary mt-3 inline-flex"><Icon name="play" size={13} />Play</span>
                </div>
              </Link>
              <div className="grid grid-rows-2 gap-4">{top.slice(1).map((g) => <Card key={g.id} g={g} big />)}</div>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 mb-4">
            <h1 className="text-[18px] font-semibold tracking-tight">{view === "fav" ? "Favorites" : view === "recent" ? "Recently played" : cat ?? "All games"}</h1>
            <span className="font-mono text-[12px] text-fg-3">{list.length}</span>
            <div className="relative sm:ml-auto w-full sm:w-72 order-last sm:order-none"><input className="input pl-8" aria-label="Search games" placeholder="Search games" value={q} onChange={(e) => setQ(e.target.value)} /><Icon name="search" size={14} className="absolute left-2.5 top-2.5 text-fg-3 pointer-events-none" /></div>
          </div>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-x-4 gap-y-5">
            {list.map((g) => <Card key={g.id} g={g} />)}
          </div>
          {!list.length && <p className="py-16 text-center text-fg-2" role="status">{view === "fav" ? "Star a game to keep it here." : view === "recent" ? "Games you play show up here." : "No games match."}</p>}
          <p className="text-[12px] text-fg-2 mt-10 max-w-2xl">Games are provided by GameMonetize under their publisher terms and may show short ads before playing. All games were filtered for school-appropriate content. If your school blocks a game site, it stays blocked here.</p>
        </div>
      </div>
    </Frame>
  );
}
