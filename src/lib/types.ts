// Row shapes mirror the Postgres tables in supabase/schema.sql (snake_case on purpose).
export type ID = string;
export type DmPrivacy = "everyone" | "friends" | "nobody";
export type Visibility = "public" | "private" | "friends";
export type Role = "owner" | "admin" | "mod" | "member";
export type ImageStatus = "pending" | "approved" | "rejected";

export interface Profile {
  id: ID; username: string; display_name: string; bio: string; pronouns: string;
  avatar_color: string; banner_color: string; avatar_url: string | null; avatar_status: ImageStatus | null;
  status: "online" | "idle" | "dnd" | "invisible"; custom_status: string;
  dm_privacy: DmPrivacy; is_admin: boolean; strikes: number; muted_until: string | null; banned: boolean;
  birth_year: number; created_at: string; playing: string | null;
}
export interface Server {
  id: ID; name: string; description: string; icon_color: string; owner_id: ID;
  visibility: Visibility; tags: string[]; featured: boolean; created_at: string;
}
export interface Member { id: ID; server_id: ID; user_id: ID; role: Role; joined_at: string; nickname: string | null; }
export interface Channel {
  id: ID; server_id: ID; name: string; kind: "text" | "watch"; category: string;
  position: number; topic: string; slowmode_seconds: number; mod_only: boolean;
}
export interface Invite { id: ID; code: string; server_id: ID; created_by: ID; expires_at: string | null; max_uses: number | null; uses: number; }
export interface Convo { id: ID; is_group: boolean; name: string | null; created_by: ID; created_at: string; }
export interface ConvoMember { id: ID; convo_id: ID; user_id: ID; }
export interface Poll { question: string; options: string[]; }
export interface Message {
  client_id?: ID | null;
  id: ID; channel_id: ID | null; convo_id: ID | null; author_id: ID; content: string;
  reply_to: ID | null; thread_root: ID | null; created_at: string; edited_at: string | null;
  deleted: boolean; pinned: boolean; image_url: string | null; image_status: ImageStatus | null;
  image_note: string | null; poll: Poll | null; system: boolean;
}
export interface Reaction { id: ID; message_id: ID; user_id: ID; emoji: string; }
export interface PollVote { id: ID; message_id: ID; user_id: ID; option: number; }
export interface Friendship { id: ID; requester_id: ID; addressee_id: ID; status: "pending" | "accepted"; created_at: string; }
export interface Block { id: ID; blocker_id: ID; blocked_id: ID; }
export interface Report {
  id: ID; reporter_id: ID; target_type: "message" | "user" | "server"; target_id: ID;
  reason: string; details: string; severity: "normal" | "high" | "critical";
  status: "open" | "resolved" | "dismissed"; auto: boolean; created_at: string; resolved_by: ID | null;
}
export interface QueueItem { video_id: string; title: string; added_by: ID; }
export interface WatchRoom {
  id: ID; video_id: string | null; title: string; playing: boolean; position: number;
  updated_at: string; queue: QueueItem[]; skip_votes: ID[]; updated_by: ID | null;
}
export interface ReadMark { id: ID; user_id: ID; target_id: ID; last_read_at: string; }
export interface Audit { id: ID; actor_id: ID; action: string; target: string; note: string; created_at: string; }

export interface DB {
  profiles: Profile[]; servers: Server[]; members: Member[]; channels: Channel[]; invites: Invite[];
  convos: Convo[]; convo_members: ConvoMember[]; messages: Message[]; reactions: Reaction[];
  poll_votes: PollVote[]; friendships: Friendship[]; blocks: Block[]; reports: Report[];
  watch_rooms: WatchRoom[]; read_marks: ReadMark[]; audit_log: Audit[];
}
export type Table = keyof DB;
export type Row<T extends Table> = DB[T][number];

export const emptyDB = (): DB => ({
  profiles: [], servers: [], members: [], channels: [], invites: [], convos: [], convo_members: [],
  messages: [], reactions: [], poll_votes: [], friendships: [], blocks: [], reports: [],
  watch_rooms: [], read_marks: [], audit_log: [],
});
