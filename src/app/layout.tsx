import type { Metadata, Viewport } from "next";
import { Mona_Sans, Hubot_Sans, Martian_Mono, Doto } from "next/font/google";
import "./globals.css";

// Mona Sans for UI, Hubot Sans (wide) for display, Martian Mono for labels/meta, Doto dot-matrix for big numbers only.
const ui = Mona_Sans({ subsets: ["latin"], axes: ["wdth"], variable: "--font-ui", display: "swap" });
const display = Hubot_Sans({ subsets: ["latin"], axes: ["wdth"], variable: "--font-hubot", display: "swap" });
const mono = Martian_Mono({ subsets: ["latin"], variable: "--font-martian", display: "swap" });
const dots = Doto({ subsets: ["latin"], weight: ["700", "900"], variable: "--font-doto", display: "swap" });

export const metadata: Metadata = {
  title: { default: "Hallway", template: "%s · Hallway" },
  description: "Chat, watch, listen and play with your friends. Built for students, safe by default, fast on a Chromebook.",
  manifest: "/manifest.webmanifest",
  icons: { icon: "/icon.svg" },
};
export const viewport: Viewport = { themeColor: "#111214", width: "device-width", initialScale: 1 };

// Applies saved theme before paint so there's no flash.
const prefs = `try{var p=JSON.parse(localStorage.getItem('hallway:prefs')||'{}');var d=document.documentElement;d.dataset.theme=p.theme||'dark';d.dataset.density=p.compact?'compact':'cozy';d.dataset.motion=p.motion===false?'off':'on';if(p.accent)d.style.setProperty('--accent',p.accent)}catch(e){}`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${ui.variable} ${display.variable} ${mono.variable} ${dots.variable}`} suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: prefs }} /></head>
      <body>{children}</body>
    </html>
  );
}
