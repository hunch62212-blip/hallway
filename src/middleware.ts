import { NextResponse, type NextRequest } from "next/server";

/** Home-first hosting. The same build runs on the owner's Dell and on Vercel.
 *  - On Vercel (HOME_ORIGIN set): if the Dell is up and on the same build, pass the request to it; otherwise Vercel answers.
 *  - On the Dell (HOME_NODE set): only accept requests that carry the key Vercel adds, so nobody can skip the front
 *    door and fake the visitor IP used for rate limits.
 *  Static files (/_next/static) never come through here: Vercel's CDN always serves them. */
export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"] };

const KEY = "x-hallway-key", UP_MS = 8_000, DOWN_MS = 15_000, TIMEOUT_MS = 1_500;
let state = { up: false, until: 0 };
let probe: Promise<boolean> | null = null;

async function homeUp(origin: string, key: string): Promise<boolean> {
  if (Date.now() < state.until) return state.up;
  probe ??= (async () => {
    let up = false;
    try {
      const r = await fetch(`${origin}/api/health`, { headers: { [KEY]: key }, cache: "no-store", signal: AbortSignal.timeout(TIMEOUT_MS) });
      up = r.ok && ((await r.json()) as { build?: string }).build === process.env.HALLWAY_BUILD;
    } catch {}
    state = { up, until: Date.now() + (up ? UP_MS : DOWN_MS) };
    return up;
  })().finally(() => { probe = null; });
  return probe;
}

export async function middleware(req: NextRequest) {
  const key = process.env.HOME_SECRET;
  if (process.env.HOME_NODE) {
    return key && req.headers.get(KEY) === key ? NextResponse.next() : new NextResponse("Not found", { status: 404 });
  }
  if (req.nextUrl.pathname.startsWith("/api/internal/")) return NextResponse.next(); // Vercel's own cron: it is the backup for the Dell's job
  const origin = process.env.HOME_ORIGIN;
  if (!origin || !key || !(await homeUp(origin, key))) return NextResponse.next();
  const headers = new Headers(req.headers);
  headers.set(KEY, key);
  headers.set("x-hallway-ip", (req.headers.get("x-vercel-forwarded-for") ?? req.headers.get("x-real-ip") ?? "unknown").split(",")[0].trim());
  const res = NextResponse.rewrite(new URL(req.nextUrl.pathname + req.nextUrl.search, origin), { request: { headers } });
  res.headers.set("x-hallway-host", "dell");
  return res;
}
