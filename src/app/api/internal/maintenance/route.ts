import { maintain } from "@/lib/server/maintenance";
import { json } from "@/lib/server/http";
import { incident } from "@/lib/server/events";
import { sbAdmin } from "@/lib/server/supabase";

export const maxDuration = 120;
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== "Bearer " + secret) return json({}, 404);
  // The Dell normally does this every 4 minutes. A stale time here means its job has stopped.
  const { data } = await sbAdmin().from("hallway_jobs").select("finished_at").eq("name", "retention").maybeSingle();
  if (data?.finished_at && Date.now() - Date.parse(data.finished_at) > 3600_000) incident("home_down");
  const ok = await maintain();
  return json({ ok }, ok ? 200 : 503);
}
