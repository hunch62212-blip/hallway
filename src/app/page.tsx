import { Logo } from "@/components/logo";
import Link from "next/link";
import games from "@/data/games.json";

// Editorial landing: left-aligned, one real product preview, real numbers, no feature-card grid.
export default function Landing() {
  const shelf = (games as { id: string; title: string; thumb: string }[]).slice(0, 8);
  return (
    <main id="main" className="min-h-screen bg-bg text-fg overflow-x-hidden">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-3 focus:top-3 focus:z-50 focus:bg-accent focus:text-[#1a1712] focus:px-3 focus:py-1.5 focus:rounded">Skip to content</a>
      <div className="dot-grid [mask-image:linear-gradient(to_bottom,black,transparent_70%)] absolute inset-x-0 top-0 h-[720px] pointer-events-none" aria-hidden />
      <header className="relative max-w-[1180px] mx-auto px-6 h-16 flex items-center justify-between">
        <Link href="/" aria-label="Hallway home" className="flex items-center gap-2.5 font-semibold tracking-tight text-[15px]">
          <Logo size={24} />
        </Link>
        <nav aria-label="Main" className="flex items-center gap-1 text-[13.5px]">
          <Link href="/guidelines" className="px-3 h-8 hidden sm:flex items-center text-fg-2 hover:text-fg rounded focus-visible:outline-2 focus-visible:outline-accent">Guidelines</Link>
          <Link href="/safety" className="px-3 h-8 hidden sm:flex items-center text-fg-2 hover:text-fg rounded focus-visible:outline-2 focus-visible:outline-accent">Safety</Link>
          <Link href="/login" className="px-3 h-8 flex items-center text-fg-2 hover:text-fg rounded focus-visible:outline-2 focus-visible:outline-accent">Log in</Link>
          <Link href="/join" className="btn btn-primary ml-1">Get a hall pass</Link>
        </nav>
      </header>

      <section className="relative max-w-[1180px] mx-auto px-6 pt-14 pb-20 grid lg:grid-cols-[1fr_540px] gap-12 items-center">
        <div>
          <p className="label mb-5 flex items-center gap-2"><span className="w-1.5 h-1.5 rounded-full bg-ok shadow-[0_0_0_3px_color-mix(in_oklch,var(--ok)_25%,transparent)]" />For students 13+ · Free · No ads in chat</p>
          <h1 className="font-display text-[52px] sm:text-[72px] leading-[0.9]">
            The hallway,<br /><span className="text-accent">between classes.</span>
          </h1>
          <p className="mt-6 text-[17px] text-fg-2 max-w-[460px] leading-relaxed">
            Group chats and servers with your friends, a listening room that stays in sync, and {games.length} hand-checked games that
            run smooth on a school Chromebook. One tab.
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-3">
            <Link href="/join" className="btn btn-primary h-10 px-5 text-[14.5px]">Create your account</Link>
            <Link href="/login" className="btn btn-ghost h-10 px-4">I have one</Link>
          </div>
          <dl className="mt-12 sm:mt-16 grid grid-cols-3 gap-x-4 sm:gap-x-6 max-w-[520px] border-t border-line">
            {[[String(games.length), "games, tested for low-end laptops"], ["0", "features behind a paywall"], ["24/7", "image review before anyone sees it"]].map(([n, t]) => (
              <div key={t} className="pt-5">
                <dt className="font-dots text-[28px] sm:text-[34px] leading-none text-fg">{n}</dt>
                <dd className="text-fg-3 text-[13px] leading-snug mt-2">{t}</dd>
              </div>
            ))}
          </dl>
        </div>

        {/* Product preview built from real UI pieces, not a stock mockup */}
        <div className="relative panel overflow-hidden text-[14.5px] sm:rotate-[-1deg] lg:translate-x-2 shadow-[0_30px_80px_-30px_rgba(0,0,0,0.8)]" aria-hidden>
          <div className="absolute -top-0 right-4 z-10 font-dots text-[10px] sm:text-[11px] tracking-widest uppercase bg-accent text-[#1a1712] px-2.5 py-1 rounded-b-md">Hall pass · Period 4</div>
          <div className="flex h-[400px] sm:h-[440px]">
            <div className="w-12 sm:w-14 shrink-0 border-r border-line flex flex-col items-center gap-2 py-3">
              {["#f5c542", "#7fb685", "#c7a8f0", "#6fa8dc", "#e26d5c"].map((c, i) => (
                <div key={c} className="w-9 h-9 rounded-[10px] grid place-items-center text-[12px] font-semibold text-[#1a1712]" style={{ background: c, outline: i === 0 ? "2px solid var(--fg)" : undefined, outlineOffset: 2 }}>{["HL", "AB", "LC", "BB", "SK"][i]}</div>
              ))}
            </div>
            <div className="w-40 border-r border-line p-3 hidden sm:block">
              <div className="font-semibold mb-3">Hallway Lounge</div>
              <div className="label mb-1.5">Hangout</div>
              {["general", "homework-help"].map((c, i) => <div key={c} className={`px-2 h-7 flex items-center rounded ${i === 0 ? "bg-bg-3 text-fg" : "text-fg-3"}`}># {c}</div>)}
              <div className="label mt-3 mb-1.5">Media</div>
              <div className="px-2 h-7 flex items-center text-fg-3">▸ watch-party</div>
            </div>
            <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
              <div className="h-11 border-b border-line px-4 flex items-center font-medium"># general <span className="text-fg-3 font-normal ml-3 truncate">Say hi.</span></div>
              <div className="flex-1 p-3 sm:p-4 space-y-3.5 overflow-hidden">
                {[["Jordan", "#7fb685", "who else has a chem test tomorrow"], ["Priya", "#e26d5c", "me. i've accepted my fate"], ["Maya", "#f2a65a", "study hall in 10? i'll put lo-fi on in #watch-party"]].map(([n, c, t]) => (
                  <div key={n} className="flex gap-2.5">
                    <div className="w-8 h-8 rounded-full shrink-0" style={{ background: c }} />
                    <div><div className="font-medium">{n} <span className="text-fg-3 font-normal text-[12px] ml-1">Today 3:42 PM</span></div><div className="text-fg leading-snug">{t}</div></div>
                  </div>
                ))}
                <div className="ml-10 border border-line rounded p-2.5 max-w-[260px]">
                  <div className="font-medium mb-1.5">Friday game night?</div>
                  {[["Trap Castle", 62], ["Kiwi Run", 23], ["something new", 15]].map(([o, w]) => (
                    <div key={o} className="relative h-6 rounded bg-bg-3 mb-1 overflow-hidden"><div className="absolute inset-y-0 left-0 bg-accent-soft" style={{ width: `${w}%` }} /><span className="relative px-2 leading-6 text-fg-2">{o}</span></div>
                  ))}
                </div>
              </div>
              <div className="px-4 pb-1 text-[12px] text-fg-3 flex items-center gap-1.5"><span className="inline-flex gap-0.5"><i className="w-1 h-1 rounded-full bg-accent animate-pulse" /><i className="w-1 h-1 rounded-full bg-accent animate-pulse [animation-delay:150ms]" /><i className="w-1 h-1 rounded-full bg-accent animate-pulse [animation-delay:300ms]" /></span>Sam is typing</div>
              <div className="mx-3 mb-3 h-10 rounded border border-line-2 px-3 flex items-center text-fg-3">Message #general</div>
            </div>
          </div>
        </div>
      </section>

      <section className="border-t border-line">
        <div className="max-w-[1180px] mx-auto px-6 py-16 grid md:grid-cols-[280px_1fr] gap-10">
          <div>
            <p className="label mb-3">Locker 01 — Games</p>
            <h2 className="font-display text-[34px] leading-[0.95]">Games that don&apos;t<br />melt a Chromebook.</h2>
            <p className="text-fg-2 mt-4 text-[14.5px] leading-relaxed">We started from the 1,000 most-played web games, removed anything not school-appropriate, and kept the {games.length} lightest: 2D, small downloads, no heavy 3D engines.</p>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {shelf.map((g) => (
              <div key={g.id} className="group">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={g.thumb} alt="" loading="lazy" className="aspect-[4/3] w-full object-cover rounded border border-line" />
                <div className="text-[13px] mt-1.5 text-fg-2 truncate">{g.title}</div>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="border-t border-line">
        <div className="max-w-[1180px] mx-auto px-6 py-16 grid md:grid-cols-3 gap-x-10 gap-y-8">
          {[
            ["Locker 02 — Chat", "Servers, channels, DMs and group chats. Public servers show up in Discover; private ones need an invite; friends-only ones need you to be friends with the owner. Threads, replies, polls, pins, reactions, search."],
            ["Locker 03 — Listen & watch", "Every server gets a watch-party channel. Paste a YouTube link and everyone stays on the same second. Shared queue, vote to skip, and a mini player that follows you around the app."],
            ["Locker 04 — Safety", "Slurs and explicit words are blocked before they send. Images are held until our review agent or a moderator clears them. DMs are friends-only by default. Every message has a report button."],
          ].map(([h, t]) => (
            <div key={h}><p className="label mb-2.5">{h}</p><p className="text-fg-2 text-[14.5px] leading-relaxed">{t}</p></div>
          ))}
        </div>
      </section>

      <footer className="border-t border-line">
        <div className="max-w-[1180px] mx-auto px-6 py-8 flex flex-wrap gap-x-6 gap-y-2 text-[13px] text-fg-3">
          <span>© {new Date().getFullYear()} Hallway</span>
          <Link href="/terms" className="hover:text-fg py-1">Terms</Link>
          <Link href="/privacy" className="hover:text-fg py-1">Privacy</Link>
          <Link href="/security" className="hover:text-fg py-1">Security</Link>
          <Link href="/guidelines" className="hover:text-fg py-1">Community Guidelines</Link>
          <Link href="/safety" className="hover:text-fg py-1">Safety &amp; reporting</Link>
          <span className="sm:ml-auto basis-full sm:basis-auto">Hallway follows your school&apos;s rules. If something is blocked on your network, it stays blocked.</span>
        </div>
      </footer>
    </main>
  );
}
