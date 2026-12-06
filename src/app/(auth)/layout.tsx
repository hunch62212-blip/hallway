"use client";
import { Logo } from "@/components/logo";
import Link from "next/link";
import { StoreProvider } from "@/lib/store";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <StoreProvider>
      <main className="min-h-screen grid lg:grid-cols-[1fr_520px]">
        <aside className="hidden lg:flex flex-col justify-between p-10 border-r border-line bg-bg-1">
          <Link href="/" aria-label="Hallway home" className="flex items-center gap-2.5 font-semibold tracking-tight">
            <Logo size={24} />
          </Link>
          <blockquote className="font-display text-[44px] leading-[1.02] max-w-[520px]">
            “Finally a place where the group chat, the playlist and the game are in <span className="italic text-accent">one tab.</span>”
            <footer className="font-sans text-[13px] text-fg-3 mt-5 not-italic">— a junior, probably</footer>
          </blockquote>
          <p className="text-fg-3 text-[12.5px]">Hallway is for ages 13 and up. Read the <Link className="underline" href="/guidelines">Community Guidelines</Link>.</p>
        </aside>
        <section className="flex flex-col items-center justify-center gap-8 p-6">
          <Link href="/" aria-label="Hallway home" className="lg:hidden self-start sm:self-center"><Logo size={24} /></Link>
          {children}
        </section>
      </main>
    </StoreProvider>
  );
}
