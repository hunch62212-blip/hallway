import { HISTORY_BYTES } from "@/lib/ask";
import { z } from "zod";
import { userFrom, profileOf, sbAdmin } from "@/lib/server/supabase";
import { incident } from "@/lib/server/events";
import { checkText } from "@/lib/filter";
import { hit, tooMany, LIMITS } from "@/lib/server/ratelimit";
import { json, readJson } from "@/lib/server/http";

const KEEP_DAYS = 14, MAX_CHATS = 30, MAX_MSGS = 60;

const Chat = z.object({
  id: z.guid(),
  title: z.string().max(200),
  messages: z.array(z.object({ role: z.string().max(20), content: z.string().max(20_000), provider: z.string().max(40).optional() })).max(200),
});

async function who(req: Request) {
  const uid = await userFrom(req); if (!uid) return null;
  const p = await profileOf(uid); return p && !p.banned ? uid : null;
}

export async function GET(req: Request) {
  const uid = await who(req); if (!uid) return json([], 401);
  const since = new Date(Date.now() - KEEP_DAYS * 86400_000).toISOString();
  const { data, error } = await sbAdmin().from("ai_chats").select("*").eq("user_id", uid).gte("updated_at", since).order("updated_at", { ascending: false }).limit(MAX_CHATS);
  if (error) { incident("history_failed", error.code); return json({ error: "Couldn’t load chats." }, 503); }
  return json(data ?? []);
}

export async function PUT(req: Request) {
  const uid = await who(req); if (!uid) return json({}, 401);
  const l = await hit(`history:${uid}`, LIMITS.historyPerHour, 3600);
  if (!l.ok) return tooMany(l.retryAfter);
  const body = await readJson(req, HISTORY_BYTES, Chat);
  if (!body.ok) return body.res;
  const c = body.data;
  const messages = c.messages.slice(-MAX_MSGS).map((m) => ({ role: m.role === "assistant" ? "assistant" : "user", content: m.content.slice(0, 8000), provider: m.provider }));
  const title = checkText(c.title).ok ? c.title.slice(0, 60) : "Chat";
  return change(uid, c.id, { title, messages });
}

async function change(uid: string, id: string, chat: object | null) {
  const { data, error } = await sbAdmin().rpc("hallway_history_v1", { p_actor: uid, p_id: id, p_chat: chat });
  if (error) {
    incident("history_failed", error.code);
    return json({ error: chat ? "Couldn’t save this chat." : "Couldn’t delete this chat. Try again." }, 503);
  }
  if (data !== true) return json({ error: "This chat is no longer available." }, 409);
  return json({ ok: true });
}

export async function DELETE(req: Request) {
  const uid = await who(req); if (!uid) return json({}, 401);
  const id = z.guid().safeParse(new URL(req.url).searchParams.get("id"));
  if (!id.success) return json({ error: "Invalid chat ID." }, 400);
  const l = await hit(`history:${uid}`, LIMITS.historyPerHour, 3600);
  if (!l.ok) return tooMany(l.retryAfter);
  return change(uid, id.data, null);
}
