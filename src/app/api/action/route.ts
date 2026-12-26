import { after } from "next/server";
import { runAction, setJudge, type Action, type ActionResult } from "@/lib/actions";
import { judgeMessage } from "@/lib/server/ai/judge";

setJudge(judgeMessage);
import { ActionSchema, MAX_ACTION_BYTES } from "@/lib/action-schema";
import { SupabaseRepo, userFrom, profileOf, sbAdmin } from "@/lib/server/supabase";
import { reviewPhoto, removePhoto } from "@/lib/server/maintenance";
import { incident } from "@/lib/server/events";
export const maxDuration = 120;
import { hitAll, tooMany, LIMITS } from "@/lib/server/ratelimit";
import { json, readJson } from "@/lib/server/http";

export async function POST(req: Request) {
  try { return await handleAction(req); }
  catch {
    const id = incident("action_failed");
    return json({ ok: false, id, error: "Couldn’t complete the action. Try again." }, 503);
  }
}

async function handleAction(req: Request) {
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
  let res: ActionResult = await runAction(repo, me, action);
  if (res.ok && action.type === "message.send" && action.image_url && res.id && !res.duplicate) {
    const id = res.id;
    after(async () => { await reviewPhoto(id); });
  }
  if (res.ok && (action.type === "message.delete" || (action.type === "admin.image" && !action.approve))) {
    after(async () => { await removePhoto(action.message_id); });
  }

  // Anything the word filter stopped is kept for admins (Admin → Blocked). Never sent back to the client.
  if (res.blocked) {
    const { blocked, ...rest } = res;
    const where = "channel_id" in action || "convo_id" in action ? action as { channel_id?: string; convo_id?: string } : {};
    const { error } = await sbAdmin().from("blocked_messages").insert({ user_id: uid, kind: action.type, content: blocked.content, category: blocked.category, term: blocked.term, channel_id: where.channel_id ?? null, convo_id: where.convo_id ?? null });
    if (error) incident("blocked_log", error.code);
    res = rest;
  }
  return json(res, res.ok ? 200 : 400);
}
