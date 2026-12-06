import Link from "next/link";
export default function Legal({ children }: { children: React.ReactNode }) {
  return (
    <main className="min-h-screen">
      <a href="#content" className="sr-only focus:not-sr-only focus:absolute focus:left-3 focus:top-3 focus:z-50 focus:bg-accent focus:text-[#1a1712] focus:px-3 focus:py-1.5 focus:rounded">Skip to content</a>
      <header className="max-w-[760px] mx-auto px-6 min-h-16 py-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <Link href="/" className="flex items-center gap-2.5 font-semibold tracking-tight"><svg width="20" height="20" viewBox="0 0 64 64" aria-hidden><path d="M18 12v40M46 12v40M18 32h28" stroke="var(--accent)" strokeWidth="8" /></svg>Hallway</Link>
        <nav aria-label="Legal" className="flex gap-4 text-[13px] text-fg-2 [&_a]:py-2 [&_a:hover]:text-fg"><Link href="/terms">Terms</Link><Link href="/privacy">Privacy</Link><Link href="/security">Security</Link><Link href="/guidelines">Guidelines</Link><Link href="/safety">Safety</Link></nav>
      </header>
      <article id="content" className="[&_a]:underline [&_a:hover]:text-fg max-w-[760px] mx-auto px-6 pb-24 pt-6 [&_h1]:font-display [&_h1]:text-[36px] sm:[&_h1]:text-[48px] [&_h1]:leading-none [&_h1]:mb-2 [&_h2]:text-[18px] [&_h2]:font-semibold [&_h2]:mt-9 [&_h2]:mb-2 [&_p]:text-fg-2 [&_p]:leading-relaxed [&_p]:mb-3 [&_li]:text-fg-2 [&_li]:leading-relaxed [&_ul]:list-disc [&_ul]:pl-5 [&_ul]:mb-3 [&_ul]:space-y-1">{children}</article>
    </main>
  );
}
