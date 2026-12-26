import type { NextConfig } from "next";

import path from "node:path";

const dev = process.env.NODE_ENV !== "production";
const supabase = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const supabaseWs = supabase.replace(/^http/, "ws");

// Strict-as-practical CSP. 'unsafe-inline' for scripts is still needed by Next's inline hydration scripts and the
// theme bootstrap in app/layout.tsx; moving to nonces is tracked in SECURITY_REPORT.md.
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ""} https://www.youtube.com https://s.ytimg.com https://challenges.cloudflare.com`,
  "style-src 'self' 'unsafe-inline'",
  `img-src 'self' data: blob: https://i.ytimg.com https://img.gamemonetize.com ${supabase}`,
  "font-src 'self' data:",
  `connect-src 'self' ${supabase} ${supabaseWs}${dev ? " ws://localhost:*" : ""}`,
  "frame-src https://www.youtube.com https://www.youtube-nocookie.com https://html5.gamemonetize.co https://challenges.cloudflare.com",
  "media-src 'self' blob:",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  ...(dev ? [] : ["upgrade-insecure-requests"]),
].join("; ");

const security = [
  { key: "Content-Security-Policy", value: csp },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
];

const nextConfig: NextConfig = {
  // The project lives in iCloud Drive, which syncs/evicts files inside .next mid-run and breaks the dev server.
  // iCloud skips anything ending in ".nosync".
  distDir: process.env.VERCEL || process.env.HOME_NODE ? ".next" : ".next.nosync", // .nosync keeps iCloud from syncing local builds
  outputFileTracingRoot: path.join(__dirname),
  // Dell and Vercel must run the same commit: src/middleware.ts compares HALLWAY_BUILD before sending anyone to the Dell.
  // Their compiled files still differ slightly, so each has its own Next build id: if hosting switches while someone is
  // browsing, Next sees the new id and does a full page load instead of mixing the two.
  env: { NEXT_PUBLIC_ALLOW_DEMO_MODE: dev && process.env.ALLOW_DEMO_MODE === "1" ? "1" : "0", HALLWAY_BUILD: process.env.HALLWAY_BUILD ?? "dev" },
  ...(process.env.HALLWAY_BUILD ? { generateBuildId: () => process.env.HALLWAY_BUILD! + (process.env.HOME_NODE ? "-dell" : "") } : {}),
  ...(process.env.HOME_NODE ? { output: "standalone" as const } : {}),
  images: { unoptimized: true }, // next/image isn't used; this turns off the public /_next/image resizer
  poweredByHeader: false,
  compress: true,
  productionBrowserSourceMaps: false,
  experimental: { optimizePackageImports: ["react-markdown", "katex"] },
  async headers() {
    return [
      { source: "/:path*", headers: security },
      { source: "/api/:path*", headers: [{ key: "Cache-Control", value: "no-store" }] },
    ];
  },
};

export default nextConfig;
