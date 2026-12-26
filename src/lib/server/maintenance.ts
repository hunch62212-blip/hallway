import "server-only";
import { sbAdmin } from "./supabase";
import { incident } from "./events";
import { moderateImage } from "./moderate";

type Claim = { path: string; message_id: string | null; lease: string; attempts: number };

async function claim(kind: "review" | "remove", message?: string): Promise<Claim | null> {
  const { data, error } = await sbAdmin().rpc("hallway_claim_v1", { p_kind: kind, p_message: message ?? null });
  if (error) throw new Error("Claim failed");
  return data?.[0] ?? null;
}

/** A crashed worker leaves its lease in Postgres. The next attempts are due after 2 and 4 minutes.
 * Pending rows are visible to moderators throughout, including after the final attempt. */
export async function reviewPhoto(message?: string) {
  try {
    const job = await claim("review", message);
    if (!job) return false;
    const sb = sbAdmin();
    const { data: file, error: download } = await sb.storage.from("chat-images").download(job.path);
    if (download || !file) throw new Error("Download failed");
    const verdict = await moderateImage(Buffer.from(await file.arrayBuffer()).toString("base64"));
    if (verdict.verdict === "review") {
      if (verdict.source === "agent") {
        const { error } = await sb.from("hallway_assets").update({ attempts: 3, lease: null })
          .match({ path: job.path, state: "pending", lease: job.lease });
        if (error) throw new Error("Could not release review");
      } else if (job.attempts >= 3) incident("review_backlog");
      return true;
    }
    const { data, error } = await sb.rpc("hallway_image_v1", {
      p_actor: null, p_data: {
        ...job, approve: verdict.verdict === "allow", preserve: verdict.category === "minor_safety",
        note: verdict.category + " " + verdict.reason.slice(0, 240),
      },
    });
    if (error) throw new Error("Review commit failed");
    if (data?.ok && verdict.verdict === "reject" && verdict.category !== "minor_safety")
      await removePhoto(job.message_id ?? undefined);
    return true;
  } catch { incident("attachment_review"); return false; }
}

export async function removePhoto(message?: string) {
  try {
    const job = await claim("remove", message);
    if (!job) return false;
    const sb = sbAdmin();
    if (!/^pending\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.jpg$/.test(job.path)) throw new Error("Unknown path format");
    const { error } = await sb.storage.from("chat-images").remove([job.path]);
    if (error) throw new Error("Storage cleanup failed");
    const result = await sb.from("hallway_assets").delete().match({ path: job.path, lease: job.lease, state: "removing", hold: false });
    if (result.error) throw new Error("Cleanup commit failed");
    return true;
  } catch { incident("storage_failed"); return false; }
}

/** Same sweep for the home host and the fallback. Postgres elects one worker even across releases. */
export async function maintain() {
  try {
    const sb = sbAdmin();
    const { data: acquired, error } = await sb.rpc("hallway_maintenance_v1");
    if (error) throw new Error("Retention failed");
    if (!acquired) return true;
    const deadline = Date.now() + 45_000;
    const drain = async (work: () => Promise<boolean>, limit: number) => {
      for (let i = 0; i < limit && Date.now() < deadline; i++) if (!(await work())) break;
    };
    await Promise.all([drain(reviewPhoto, 3), drain(removePhoto, 12)]);
    const since = new Date(Date.now() - 15 * 60_000).toISOString();
    const results = await Promise.all([
      sb.from("reports").select("id").eq("status","open").eq("severity","critical").lt("created_at",since).limit(1),
      sb.from("hallway_assets").select("state").in("state",["pending","removing"]).lt("created_at",since).limit(1),
    ]);
    if (results.some(r => r.error)) throw new Error("Backlog read failed");
    if (results.some(r => r.data?.length)) incident("review_backlog");
    return true;
  } catch { incident("maintenance_failed"); return false; }
}
