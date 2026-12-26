import "server-only";
import { after } from "next/server";
import { sbAdmin } from "./supabase";

// Log only allowlisted operational fields. Never attach a request, token or user text.
export type Incident = "quota_unavailable" | "action_failed" | "profile_read" | "profile_setup" |
  "settings_read" | "attachment_review" | "review_backlog" | "maintenance_failed" | "readiness" | "home_down" |
  "safety_report" | "client_error" | "history_failed" | "blocked_log" | "ai_failed" | "storage_failed" | "admin_read";

/** What the phone alert says, and how many times in ten minutes on one server before it is sent. A single slow database
 *  reply is normal, so the connection ones need repeats. A full outage is reported by scripts/monitor.sh. */
const PAGE: Partial<Record<Incident, [times: number, text: string]>> = {
  safety_report: [1, "a safety report could not be saved"],
  review_backlog: [1, "a critical report or a photo has waited over 15 minutes for a moderator"],
  home_down: [1, "the Dell's cleanup job has stopped, Vercel is covering"],
  maintenance_failed: [2, "the cleanup and photo review job keeps failing"],
  quota_unavailable: [3, "the shared limiter is unreachable, so requests are being refused"],
  profile_read: [3, "profiles can't be read, so people can't get in"],
};
const REPEATS = 5, WINDOW_MS = 10 * 60_000, QUIET_MS = 2 * 3600_000;
/** 8 to 10am Central the owner is asleep: the alert is delivered silently, and scripts/monitor.sh texts it from Nyx. */
export const quietHour = (at = new Date()) => ["08", "09"].includes(at.toLocaleString("en-US", { timeZone: "America/Chicago", hour: "2-digit", hourCycle: "h23" }));
const seen = new Map<Incident, { at: number; n: number; saved: number; paged: number }>();

async function record(event: Incident, id: string, page: string | null, save: boolean) {
  const host = process.env.HOME_NODE ? "dell" : "vercel";
  await Promise.allSettled([
    save && process.env.SUPABASE_SERVICE_ROLE_KEY
      ? sbAdmin().from("hallway_incidents").insert({ id, event, host, release: process.env.HALLWAY_BUILD ?? null }) : null,
    page && process.env.ALERT_URL
      ? fetch(process.env.ALERT_URL, { method: "POST", headers: { title: "Hallway problem", priority: quietHour() ? "min" : "high", tags: "warning" },
          body: `${page}. Host: ${host}. Reference: ${id.slice(0, 8)}`, signal: AbortSignal.timeout(5000) }) : null,
  ]);
}

export function incident(event: Incident, code?: string) {
  const error = code && /^[A-Z0-9_]{1,20}$/.test(code) ? code : undefined;
  const id = crypto.randomUUID(), now = Date.now();
  console.error(JSON.stringify({ event, error, id, build: process.env.HALLWAY_BUILD, host: process.env.HOME_NODE ? "dell" : "vercel" }));
  const s = seen.get(event) ?? { at: now, n: 0, saved: 0, paged: 0 };
  if (now - s.at > WINDOW_MS) { s.at = now; s.n = 0; }
  s.n++;
  const save = now - s.saved > 60_000;
  const [times, text] = PAGE[event] ?? [REPEATS, `repeated errors (${event.replaceAll("_", " ")})`];
  const page = s.n >= times && now - s.paged > QUIET_MS ? text : null;
  if (save) s.saved = now;
  if (page) s.paged = now;
  seen.set(event, s);
  if (save || page) {
    const work = () => record(event, id, page, save);
    // Keeps a serverless instance alive until the record is written. Outside a request there is nothing to extend.
    try { after(work); } catch { void work(); }
  }
  return id;
}
