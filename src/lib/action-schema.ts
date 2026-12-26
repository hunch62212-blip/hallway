import { z } from "zod";

/** Runtime schema for /api/action. TypeScript types vanish at runtime, so every field a client
 *  can send is checked here. Patches are strict objects: unknown keys (is_admin, banned, owner_id,
 *  server_id, …) are rejected instead of being written to the database. */

const id = z.guid();
const color = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const text = (max: number) => z.string().max(max);
const role = z.enum(["admin", "mod", "member"]); // "owner" is never assignable
const visibility = z.enum(["public", "private", "friends"]);
const videoId = z.string().regex(/^[\w-]{11}$/);
const position = z.number().finite().min(0).max(86_400);

const watchOp = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("load"), video_id: videoId, title: text(200) }),
  z.strictObject({ kind: z.literal("queue"), video_id: videoId, title: text(200) }),
  z.strictObject({ kind: z.literal("play"), position }),
  z.strictObject({ kind: z.literal("pause"), position }),
  z.strictObject({ kind: z.literal("seek"), position }),
  z.strictObject({ kind: z.literal("next") }),
  z.strictObject({ kind: z.literal("ended"), video_id: videoId, duration: position.optional() }),
  z.strictObject({ kind: z.literal("skip_vote") }),
  z.strictObject({ kind: z.literal("dequeue"), index: z.number().int().min(0).max(100) }),
]);

export type WatchEnded = Extract<z.infer<typeof watchOp>, { kind: "ended" }>;

const poll = z.strictObject({ question: text(140).min(1), options: z.array(text(60).min(1)).min(2).max(6) });

export const ActionSchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("profile.update"),
    patch: z.strictObject({
      display_name: text(64).optional(), bio: text(400).optional(), pronouns: text(40).optional(),
      avatar_color: color.optional(), banner_color: color.optional(),
      status: z.enum(["online", "idle", "dnd", "invisible"]).optional(), custom_status: text(120).optional(),
      dm_privacy: z.enum(["everyone", "friends", "nobody"]).optional(), playing: text(100).nullable().optional(),
    }),
  }),
  z.strictObject({ type: z.literal("server.create"), name: text(80), description: text(400), visibility, tags: z.array(text(24)).max(4), icon_color: color }),
  z.strictObject({
    type: z.literal("server.update"), server_id: id,
    patch: z.strictObject({ name: text(80).optional(), description: text(400).optional(), visibility: visibility.optional(), tags: z.array(text(24)).max(4).optional(), icon_color: color.optional() }),
  }),
  z.strictObject({ type: z.literal("server.delete"), server_id: id }),
  z.strictObject({ type: z.literal("server.join"), server_id: id }),
  z.strictObject({ type: z.literal("server.leave"), server_id: id }),
  z.strictObject({ type: z.literal("invite.create"), server_id: id, max_uses: z.number().int().min(1).max(1000).nullable(), expires_hours: z.number().int().min(1).max(24 * 30).nullable() }),
  z.strictObject({ type: z.literal("invite.use"), code: text(200).min(1) }),
  z.strictObject({ type: z.literal("channel.create"), server_id: id, name: text(60), kind: z.enum(["text", "watch"]), category: text(48), topic: text(240) }),
  z.strictObject({
    type: z.literal("channel.update"), channel_id: id,
    patch: z.strictObject({ name: text(60).optional(), topic: text(240).optional(), slowmode_seconds: z.number().int().min(0).max(21_600).optional(), category: text(48).optional(), mod_only: z.boolean().optional() }),
  }),
  z.strictObject({ type: z.literal("channel.delete"), channel_id: id }),
  z.strictObject({ type: z.literal("member.role"), server_id: id, user_id: id, role }),
  z.strictObject({ type: z.literal("member.kick"), server_id: id, user_id: id }),
  z.strictObject({
    type: z.literal("message.send"), client_id: id.optional(), channel_id: id.optional(), convo_id: id.optional(), content: text(4000),
    reply_to: id.nullable().optional(), thread_root: id.nullable().optional(),
    image_url: z.string().regex(/^pending\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.jpg$/).nullable().optional(), poll: poll.nullable().optional(),
  }),
  z.strictObject({ type: z.literal("message.edit"), message_id: id, content: text(4000) }),
  z.strictObject({ type: z.literal("message.delete"), message_id: id }),
  z.strictObject({ type: z.literal("message.pin"), message_id: id, pinned: z.boolean() }),
  z.strictObject({ type: z.literal("reaction.toggle"), message_id: id, emoji: text(16).min(1) }),
  z.strictObject({ type: z.literal("poll.vote"), message_id: id, option: z.number().int().min(0).max(5) }),
  z.strictObject({ type: z.literal("friend.request"), username: text(40).min(1) }),
  z.strictObject({ type: z.literal("friend.respond"), friendship_id: id, accept: z.boolean() }),
  z.strictObject({ type: z.literal("friend.remove"), user_id: id }),
  z.strictObject({ type: z.literal("block.toggle"), user_id: id }),
  z.strictObject({ type: z.literal("dm.open"), user_ids: z.array(id).min(1).max(10), name: text(64).optional() }),
  z.strictObject({ type: z.literal("report.create"), target_type: z.enum(["message", "user", "server"]), target_id: id, reason: text(200).min(1), details: text(1000) }),
  z.strictObject({ type: z.literal("read.mark"), target_id: text(80).min(1) }),
  z.strictObject({ type: z.literal("watch.update"), room_id: z.union([id, z.string().regex(/^solo:[0-9a-fA-F-]{36}$/)]), op: watchOp }),
  z.strictObject({ type: z.literal("admin.report"), report_id: id, status: z.enum(["resolved", "dismissed"]) }),
  z.strictObject({ type: z.literal("admin.image"), message_id: id, approve: z.boolean(), preserve: z.boolean().optional(), note: text(300).optional() }),
  z.strictObject({ type: z.literal("admin.ban"), user_id: id, banned: z.boolean() }),
  z.strictObject({ type: z.literal("admin.mute"), user_id: id, seconds: z.number().int().min(0).max(60 * 60 * 24 * 30) }),
  z.strictObject({ type: z.literal("admin.kick"), user_id: id }),
  z.strictObject({ type: z.literal("admin.grant"), user_id: id, admin: z.boolean() }),
  z.strictObject({ type: z.literal("admin.feature"), server_id: id, featured: z.boolean() }),
]);

export const MAX_ACTION_BYTES = 16_000;
