import { describe, it, expect, beforeEach } from "vitest";
import { MemoryRepo } from "@/lib/repo";
import { runAction, type Action } from "@/lib/actions";
import { emptyDB, type DB, type Profile } from "@/lib/types";

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const person = (id: string, extra: Partial<Profile> = {}): Profile => ({
  id, username: `u${id.slice(-4)}`, display_name: "Student", bio: "", pronouns: "", avatar_color: "#f5c542", banner_color: "#2a2825",
  avatar_url: null, avatar_status: null, status: "online", custom_status: "", dm_privacy: "everyone", is_admin: false, strikes: 0,
  muted_until: null, banned: false, birth_year: 2010, created_at: "2020-01-01T00:00:00.000Z", playing: null, ...extra,
});
let db: DB, repo: MemoryRepo, owner: Profile, a: Profile, b: Profile, admin: Profile, sid: string, cid: string;
const act = (me: Profile, x: unknown) => runAction(repo, me, x as Action);
const roleOf = (id: string) => db.members.find((m) => m.server_id === sid && m.user_id === id)?.role;

beforeEach(async () => {
  db = emptyDB(); repo = new MemoryRepo(db, () => {});
  owner = person(U(1)); a = person(U(2)); b = person(U(3)); admin = person(U(4), { is_admin: true });
  db.profiles.push(owner, a, b, admin);
  [sid, cid] = (await act(owner, { type: "server.create", name: "Club", description: "", visibility: "public", tags: [], icon_color: "#f5c542" })).id!.split("/");
  for (const p of [a, b]) {
    await act(p, { type: "server.join", server_id: sid });
    await act(owner, { type: "member.role", server_id: sid, user_id: p.id, role: "admin" });
  }
});

describe("server roles", () => {
  it("a server admin can't demote another admin (and so can't demote-then-kick)", async () => {
    expect([roleOf(a.id), roleOf(b.id)]).toEqual(["admin", "admin"]);
    expect((await act(a, { type: "member.role", server_id: sid, user_id: b.id, role: "member" })).ok).toBe(false);
    expect(roleOf(b.id)).toBe("admin");
  });
  it("an admin can still step down, and the owner can still demote", async () => {
    expect((await act(a, { type: "member.role", server_id: sid, user_id: a.id, role: "member" })).ok).toBe(true);
    expect((await act(owner, { type: "member.role", server_id: sid, user_id: b.id, role: "member" })).ok).toBe(true);
  });
});

describe("message targets and images", () => {
  const img = `pending/${U(2)}/${U(77)}.jpg`;
  it("a message can't name a channel and a DM at once (only the channel was permission-checked)", async () => {
    const dm = await act(owner, { type: "dm.open", user_ids: [b.id] });
    expect((await act(a, { type: "message.send", channel_id: cid, convo_id: dm.id, content: "sneaky" })).ok).toBe(false);
    expect(db.messages.some((m) => m.content === "sneaky")).toBe(false);
  });
  it("an image an admin rejected can't be posted again", async () => {
    const m = await act(a, { type: "message.send", channel_id: cid, content: "", image_url: img });
    expect((await act(admin, { type: "admin.image", message_id: m.id, approve: false })).ok).toBe(true);
    expect((await act(a, { type: "message.send", channel_id: cid, content: "", image_url: img })).ok).toBe(false);
  });
  it("an image kept for minor safety can't be reposted after deleting its message", async () => {
    const m = await act(a, { type: "message.send", channel_id: cid, content: "", image_url: img });
    Object.assign(db.messages.find((x) => x.id === m.id)!, { image_status: "rejected", image_note: "minor_safety: x" });
    expect((await act(a, { type: "message.delete", message_id: m.id })).removedImage).toBeUndefined();
    expect((await act(a, { type: "message.send", channel_id: cid, content: "", image_url: img })).ok).toBe(false);
  });
});
