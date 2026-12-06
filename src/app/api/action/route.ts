import { after } from "next/server";
import { runAction, setJudge, type Action, type ActionResult } from "@/lib/actions";
import { judgeMessage } from "@/lib/server/ai/judge";

setJudge(judgeMessage);
import { ActionSchema, MAX_ACTION_BYTES } from "@/lib/action-schema";
import { SupabaseRepo, userFrom, profileOf, sbAdmin } from "@/lib/server/supabase";
import { moderateImage } from "@/lib/server/moderate";
import { hitAll, tooMany, LIMITS } from "@/lib/server/ratelimit";
import { json, readJson } from "@/lib/server/http";

export async function POST(req: Request) {
  const uid = await userFrom(req);
  if (!uid) return json({ ok: false, error: "Sign in first." }, 401);
  // Rate limit, profile and body are independent: fetch them together.
  const [lim, me, body] = await Promise.all([hitAll([[`action:${uid}`, LIMITS.actionPerMin, 60]]), profileOf(uid), readJson(req, MAX_ACTION_BYTES, ActionSchema)]);
  if (!lim.ok) return tooMany(lim.retryAfter, "You're doing that too fast. Wait a moment.");
  if (!me) return json({ ok: false, error: "Finish creating your profile." }, 403);
  if (!body.ok) return body.res;
  const action = body.data as Action;

  if (action.type === "invite.use") {
    const l = await hitAll([[`invite:${uid}`, LIMITS.invitePerHour, 3600]]);
    if (!l.ok) return tooMany(l.retryAfter, "Too many invite attempts. Try again later.");
  }
  if (action.type === "message.send" && action.image_url && !action.image_url.startsWith(`pending/${uid}/`))
    return json({ ok: false, error: "Invalid image." }, 400);

  const repo = new SupabaseRepo();
  let res: ActionResult;
  try { res = await runAction(repo, me, action); }
  catch (e) { console.error(`[action] ${action.type} failed: ${(e as Error).message}`); return json({ ok: false, error: "Something went wrong. Try again." }, 500); }

  if (res.ok && action.type === "message.send" && action.image_url) {
    const path = action.image_url, message_id = res.id!;
    after(async () => {
      const file = await sbAdmin().storage.from("chat-images").download(path);
      if (!file.data) return;
      const v = await moderateImage(Buffer.from(await file.data.arrayBuffer()).toString("base64"));
      if (v.verdict === "review") return; // waits for a human in the admin queue
      await repo.update("messages", { id: message_id }, { image_status: v.verdict === "allow" ? "approved" : "rejected", image_note: `${v.category}: ${v.reason}` });
      if (v.verdict === "reject") {
        await repo.insert("reports", { id: crypto.randomUUID(), reporter_id: "system", target_type: "message", target_id: message_id, reason: `Image rejected by agent: ${v.category}`, details: v.reason, severity: v.category === "minor_safety" ? "critical" : "high", status: "open", auto: true, created_at: new Date().toISOString(), resolved_by: null });
        // minor_safety files are kept (not deleted) for the legally required preservation period — see docs/SAFETY.md
        if (v.category !== "minor_safety") await sbAdmin().storage.from("chat-images").remove([path]);
      }
    });
  }

  // A deleted message's image file goes too (the action already cleared image_url).
  if (res.removedImage) {
    const { removedImage, ...rest } = res;
    if (/^pending\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.jpg$/.test(removedImage))
      after(async () => { const { error } = await sbAdmin().storage.from("chat-images").remove([removedImage]); if (error) console.error(`[action] image remove failed: ${error.message}`); });
    res = rest;
  }

  // Anything the word filter stopped is kept for admins (Admin → Blocked). Never sent back to the client.
  if (res.blocked) {
    const { blocked, ...rest } = res;
    const where = "channel_id" in action || "convo_id" in action ? action as { channel_id?: string; convo_id?: string } : {};
    after(async () => {
      const { error } = await sbAdmin().from("blocked_messages").insert({ user_id: uid, kind: action.type, content: blocked.content, category: blocked.category, term: blocked.term, channel_id: where.channel_id ?? null, convo_id: where.convo_id ?? null });
      if (error) console.error(`[blocked] ${error.message}`);
    });
    res = rest;
  }
  return json(res, res.ok ? 200 : 400);
}
