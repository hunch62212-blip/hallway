import { z } from "zod";
import { userFrom, profileOf, sbAdmin } from "@/lib/server/supabase";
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
  const { data } = await sbAdmin().from("ai_chats").select("*").eq("user_id", uid).gte("updated_at", since).order("updated_at", { ascending: false }).limit(MAX_CHATS);
  return json(data ?? []);
}

export async function PUT(req: Request) {
  const uid = await who(req); if (!uid) return json({}, 401);
  const l = await hit(`history:${uid}`, LIMITS.historyPerHour, 3600);
  if (!l.ok) return tooMany(l.retryAfter);
  const body = await readJson(req, 600_000, Chat);
  if (!body.ok) return body.res;
  const c = body.data;
  const messages = c.messages.slice(-MAX_MSGS).map((m) => ({ role: m.role === "assistant" ? "assistant" : "user", content: m.content.slice(0, 8000), provider: m.provider }));
  const title = checkText(c.title).ok ? c.title.slice(0, 60) : "Chat";
  const sb = sbAdmin();
  const now = new Date().toISOString();
  // Chat ids come from the client, so never upsert blindly: a chat id that belongs to someone else must not be overwritten.
  const { data: existing } = await sb.from("ai_chats").select("user_id").eq("id", c.id).maybeSingle();
  if (existing && existing.user_id !== uid) return json({ error: "Not found." }, 404);
  const { error } = existing
    ? await sb.from("ai_chats").update({ title, messages, updated_at: now }).match({ id: c.id, user_id: uid })
    : await sb.from("ai_chats").insert({ id: c.id, user_id: uid, title, messages, updated_at: now });
  if (error) { console.error(`[history] save failed: ${error.code}`); return json({ error: "Couldn't save." }, 500); }
  // Housekeeping, scoped to this user: expire their old chats and keep them under the cap.
  // (Other users' expired chats are hidden by GET's date filter and cleaned up when they next save.)
  await sb.from("ai_chats").delete().eq("user_id", uid).lt("updated_at", new Date(Date.now() - KEEP_DAYS * 86400_000).toISOString());
  const { data } = await sb.from("ai_chats").select("id").eq("user_id", uid).order("updated_at", { ascending: false }).range(MAX_CHATS, MAX_CHATS + 50);
  if (data?.length) await sb.from("ai_chats").delete().in("id", data.map((d) => d.id));
  return json({ ok: true });
}

export async function DELETE(req: Request) {
  const uid = await who(req); if (!uid) return json({}, 401);
  const id = new URL(req.url).searchParams.get("id");
  if (id && z.guid().safeParse(id).success) await sbAdmin().from("ai_chats").delete().match({ id, user_id: uid });
  return json({ ok: true });
}
