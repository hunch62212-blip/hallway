import { MemoryRepo } from "./repo";
import { runAction, uid } from "./actions";
import { emptyDB, type DB, type Profile } from "./types";

const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
export const BOT_IDS = ["bot-maya", "bot-jordan", "bot-priya", "bot-leo", "bot-sam"];

function bot(id: string, username: string, display_name: string, avatar_color: string, bio: string, custom_status: string, status: Profile["status"] = "online", playing: string | null = null): Profile {
  return {
    id, username, display_name, bio, pronouns: "", avatar_color, banner_color: "#26241f", avatar_url: null, avatar_status: null,
    status, custom_status, dm_privacy: "everyone", is_admin: false, strikes: 0, muted_until: null, banned: false,
    birth_year: 2009, created_at: ago(60 * 24 * 40), playing,
  };
}

/** Demo world so the app never looks empty on first open. */
export async function seed(): Promise<DB> {
  const db = emptyDB();
  const repo = new MemoryRepo(db, () => {});
  const people = [
    bot("bot-maya", "maya", "Maya", "#f2a65a", "junior. draws on everything. ask me about blender", "finals szn 😵"),
    bot("bot-jordan", "jordan.k", "Jordan", "#7fb685", "soccer + speedrunning", "", "online", "Trap Castle"),
    bot("bot-priya", "priya", "Priya", "#e26d5c", "AP bio survivor. lo-fi dealer", "studying — dnd", "dnd"),
    bot("bot-leo", "leo_builds", "Leo", "#6fa8dc", "redstone > homework", "", "idle"),
    bot("bot-sam", "sam", "Sam", "#c7a8f0", "new here 👋", ""),
  ];
  db.profiles.push(...people);
  const [maya, jordan, priya, leo, sam] = people;
  const make = async (owner: Profile, name: string, description: string, tags: string[], icon_color: string) => {
    const r = await runAction(repo, owner, { type: "server.create", name, description, visibility: "public", tags, icon_color });
    const [sid] = r.id!.split("/");
    await repo.update("servers", { id: sid }, { created_at: ago(60 * 24 * 30) });
    return sid;
  };
  const lounge = await make(maya, "Hallway Lounge", "The front door. Say hi, find your people, post your best memes.", ["general", "memes"], "#f5c542");
  const bio = await make(priya, "AP Bio Study Hall", "Flashcards, past FRQs and quiet co-studying. Exam May 12.", ["study", "science"], "#7fb685");
  const lofi = await make(priya, "Lo-fi & Chill", "Always-on listening room. Queue songs, vote to skip.", ["music"], "#c7a8f0");
  const mc = await make(leo, "Blocky Builders", "Minecraft builds, redstone help and weekly build challenges.", ["gaming", "minecraft"], "#6fa8dc");
  const art = await make(maya, "Sketchbook", "Share WIPs, get kind critique, monthly prompts.", ["art"], "#e26d5c");
  await repo.update("servers", { id: lounge }, { featured: true });
  await repo.update("servers", { id: lofi }, { featured: true });

  for (const [s, who] of [[lounge, [jordan, priya, leo, sam]], [bio, [maya, sam]], [lofi, [maya, jordan, leo]], [mc, [jordan, sam]], [art, [priya]]] as const)
    for (const p of who) await repo.insert("members", { id: uid(), server_id: s, user_id: p.id, role: "member", joined_at: ago(60 * 24 * 20), nickname: null });
  await repo.update("members", { server_id: lounge, user_id: jordan.id }, { role: "mod" });

  const general = async (sid: string, name = "general") => (await repo.one("channels", { server_id: sid, name }))!.id;
  let t = 300;
  const say = async (p: Profile, ch: string, content: string, extra: Record<string, unknown> = {}) => {
    const id = uid();
    db.messages.push({ id, channel_id: ch, convo_id: null, author_id: p.id, content, reply_to: null, thread_root: null,
      created_at: ago((t -= 7)), edited_at: null, deleted: false, pinned: false, image_url: null, image_status: null,
      image_note: null, poll: null, system: false, ...extra });
    return id;
  };
  const lg = await general(lounge);
  await say(maya, await general(lounge, "announcements"), "Welcome to Hallway 👋 Read #rules-ish: be kind, no slurs, nothing you wouldn't show a teacher. Report anything sketchy with the ⋯ menu.", { pinned: true });
  await say(jordan, lg, "who else has a chem test tomorrow");
  const q = await say(priya, lg, "me. i've accepted my fate");
  await say(sam, lg, "first day here, this place looks clean");
  await say(maya, lg, "welcome sam!! grab a role in #intros when that's a thing lol", { reply_to: q });
  const poll = await say(leo, lg, "", { poll: { question: "Friday game night?", options: ["Trap Castle", "Kiwi Run", "something new"] } });
  db.poll_votes.push({ id: uid(), message_id: poll, user_id: jordan.id, option: 0 }, { id: uid(), message_id: poll, user_id: maya.id, option: 2 });
  await say(jordan, lg, "**Trap Castle** obviously. i'm 3 levels from the end");
  db.reactions.push({ id: uid(), message_id: poll, user_id: sam.id, emoji: "🔥" }, { id: uid(), message_id: q, user_id: jordan.id, emoji: "💀" }, { id: uid(), message_id: q, user_id: leo.id, emoji: "💀" });

  const bg = await general(bio);
  await say(priya, bg, "FRQ practice set 3 is up. Cellular respiration — do 1, 2 and 4.", { pinned: true });
  await say(maya, bg, "is the krebs cycle on this or just glycolysis");
  await say(priya, bg, "both 😭 think *2 ATP, 6 NADH, 2 FADH2 per glucose* for the cycle");
  await say(sam, await general(bio, "homework-help"), "can someone explain why ETC needs oxygen? like what actually happens");
  await say(maya, await general(art), "monthly prompt: **draw your locker but haunted**. due the 20th");
  await say(leo, await general(mc), "redstone tip: observers are your friend. build log in a thread later");

  const watch = (await repo.one("channels", { server_id: lofi, name: "watch-party" }))!.id;
  db.watch_rooms.push({ id: watch, video_id: "jfKfPfyJRdk", title: "lofi hip hop radio 📚 beats to relax/study to", playing: true, position: 0,
    updated_at: ago(30), queue: [{ video_id: "4xDzrJKXOOY", title: "synthwave radio 🌌 beats to chill/game to", added_by: maya.id }], skip_votes: [], updated_by: priya.id });
  return db;
}
