"use client";
import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import ReactMarkdown from "react-markdown";
import { useHistory } from "@/lib/use-history";
import { useStore } from "@/lib/store";
import { blockedIds, byId, roomMessages, presenceOf, isFriend, roleOf, isModRole } from "@/lib/selectors";
import { isSafeLink } from "@/lib/filter";
import type { Message, Profile, Report } from "@/lib/types";
import { Avatar, Modal, Menu, MenuItem, cx, timeLabel, useToast } from "./ui";
import { Icon } from "./icons";

const QUICK = ["👍", "😂", "🔥", "💀", "❤️", "😭", "👀", "✅"];
const EMOJI = "😀 😂 🥲 😭 😅 😎 🤓 🥳 😴 🤔 🙃 😬 😤 🫠 🤯 👀 💀 🔥 ✨ 💯 ❤️ 🧡 💛 💚 💙 💜 👍 👎 👏 🙏 🙌 💪 🤝 ✅ ❌ ⭐ 🎉 🎮 🎧 🎵 📚 ✏️ 🧪 🧬 🏀 ⚽ 🎨 🍕 ☕ 🐱 🐶".split(" ");

type Room = { channel_id?: string; convo_id?: string };
const roomKey = (r: Room) => r.channel_id ?? r.convo_id!;

/* ───────────── Message body ───────────── */
function Body({ m, me }: { m: Message; me: Profile }) {
  const [warn, setWarn] = useState<string | null>(null);
  const text = useMemo(() => m.content.replace(/(^|\s)@([a-z0-9_.]{3,20}|everyone|here)\b/g, "$1[@$2](#mention-$2)"), [m.content]);
  return (
    <div className="prose-chat text-fg break-words">
      <ReactMarkdown
        allowedElements={["p", "strong", "em", "del", "code", "pre", "a", "blockquote", "ul", "ol", "li", "br"]}
        unwrapDisallowed
        components={{
          a: ({ href = "", children }) => {
            if (href.startsWith("#mention-")) {
              const who = href.slice(9);
              return <span className={cx("mention", who === me.username && "ring-1 ring-accent")}>{children}</span>;
            }
            return <a href={href} onClick={(e) => { if (!isSafeLink(href)) { e.preventDefault(); setWarn(href); } }} target="_blank" rel="noopener noreferrer nofollow">{children}</a>;
          },
        }}>{text}</ReactMarkdown>
      <Modal open={!!warn} onClose={() => setWarn(null)} title="Leaving Hallway"
        footer={<><button className="btn btn-ghost" onClick={() => setWarn(null)}>Go back</button><a className="btn btn-primary" href={warn ?? ""} target="_blank" rel="noopener noreferrer nofollow" onClick={() => setWarn(null)}>Open link</a></>}>
        <p className="text-fg-2 text-[14px]">This link goes to a site we don&apos;t know. Never type your password or personal info on a site someone sent you.</p>
        <p className="font-mono text-[12.5px] mt-3 p-2 rounded bg-bg break-all">{warn}</p>
      </Modal>
    </div>
  );
}

function Poll({ m, me }: { m: Message; me: Profile }) {
  const { b, db } = useStore();
  const votes = db.poll_votes.filter((v) => v.message_id === m.id);
  const mine = votes.find((v) => v.user_id === me.id)?.option;
  const total = votes.length || 1;
  return (
    <div className="mt-1.5 border border-line-2 rounded-md p-3 max-w-sm bg-bg-1">
      <div className="font-medium mb-2 flex items-center gap-2"><Icon name="poll" size={14} className="text-fg-3" />{m.poll!.question}</div>
      {m.poll!.options.map((o, i) => {
        const n = votes.filter((v) => v.option === i).length;
        return (
          <button key={i} aria-pressed={mine === i} onClick={() => b.act({ type: "poll.vote", message_id: m.id, option: i })} className={cx("relative w-full h-9 sm:h-8 rounded mb-1 text-left overflow-hidden border", mine === i ? "border-accent" : "border-transparent bg-bg-3 hover:bg-bg-4")}>
            <div className="absolute inset-y-0 left-0 bg-accent-soft transition-[width]" style={{ width: `${(n / total) * 100}%` }} />
            <span className="relative px-2.5 text-[13.5px] flex justify-between"><span>{o}</span><span className="text-fg-3 font-mono text-[12px]">{n}</span></span>
          </button>
        );
      })}
      <div className="text-fg-3 text-[12px] mt-1">{votes.length} vote{votes.length === 1 ? "" : "s"}</div>
    </div>
  );
}

function Img({ m, me }: { m: Message; me: Profile }) {
  const { b } = useStore();
  const src = b.imageSrc(m);
  if (m.image_status === "rejected") return <div className="mt-1 text-[12.5px] text-fg-3 italic">Image removed by moderation.</div>;
  if (!src && m.image_status === "approved") return <div role="img" aria-label="Loading image" className="mt-1.5 w-64 max-w-full h-36 rounded-md border border-line bg-bg-1 animate-pulse" />;
  if (!src) return (
    <div className="mt-1.5 w-64 max-w-full h-36 rounded-md border border-dashed border-line-2 grid place-items-center text-center px-4">
      <div><Icon name="shield" size={18} className="mx-auto text-fg-3" /><div className="text-[12.5px] text-fg-2 mt-1.5">Image in review</div>
        <div className="text-[11.5px] text-fg-3">{m.author_id === me.id ? "It'll show for everyone once it's cleared." : "Shows up once it's cleared."}</div></div>
    </div>
  );
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt="Shared image" loading="lazy" className="mt-1.5 max-h-72 max-w-full rounded-md border border-line" />;
}

/* ───────────── One message row ───────────── */
const Row = memo(function Row({ m, prev, me, canMod, onReply, onThread, onProfile, onReport, threadCount, editing, setEditing, inThread }: {
  m: Message; prev: Message | null; me: Profile; canMod: boolean; onReply(m: Message): void; onThread(m: Message): void; onProfile(id: string): void;
  onReport(m: Message): void; threadCount: number; editing: boolean; setEditing(id: string | null): void; inThread?: boolean;
}) {
  const { b, db } = useStore();
  const toast = useToast();
  const author = byId(db, m.author_id);
  const grouped = !!prev && prev.author_id === m.author_id && !prev.system && !m.system && !m.reply_to && Date.parse(m.created_at) - Date.parse(prev.created_at) < 5 * 60_000;
  const reactions = db.reactions.filter((r) => r.message_id === m.id);
  const groups = [...new Set(reactions.map((r) => r.emoji))].map((e) => ({ e, n: reactions.filter((r) => r.emoji === e).length, mine: reactions.some((r) => r.emoji === e && r.user_id === me.id) }));
  const mentioned = m.content.includes(`@${me.username}`) || /@everyone|@here/.test(m.content);
  const replyTo = m.reply_to ? db.messages.find((x) => x.id === m.reply_to) : null;
  const [draft, setDraft] = useState(m.content);
  const [confirmDel, setConfirmDel] = useState(false);
  const del = async () => { setConfirmDel(false); const r = await b.act({ type: "message.delete", message_id: m.id }); if (!r.ok) toast(r.error!, "error"); };
  const copy = () => navigator.clipboard.writeText(m.content).then(() => toast("Copied text"), () => toast("Couldn't copy. Your browser blocked the clipboard.", "error"));
  const react = (emoji: string) => b.act({ type: "reaction.toggle", message_id: m.id, emoji }).then((r) => !r.ok && toast(r.error!, "error"));

  if (m.system) return (
    <div className="msg-row flex flex-wrap items-center gap-x-2 px-4 py-1 text-[13px] text-fg-3">
      <span className="w-10 flex justify-center"><Icon name="plus" size={13} className="text-ok" /></span>
      <button className="font-medium text-fg-2 hover:underline" onClick={() => onProfile(m.author_id)}>{author?.display_name}</button> {m.content}
      <span className="text-[11px]">{timeLabel(m.created_at)}</span>
    </div>
  );
  if (m.deleted) return <div className="msg-row px-4 py-0.5 pl-[68px] text-[13px] text-fg-3 italic" role="note">Message deleted</div>;

  return (
    <div tabIndex={0} aria-label={`Message from ${author?.display_name ?? "Unknown"}`} className={cx("msg-row group relative px-4 outline-none focus-visible:bg-bg-3 hover:bg-[color-mix(in_srgb,var(--bg-3)_45%,transparent)]", grouped ? "py-0.5" : "pt-2.5 pb-0.5", mentioned && "bg-[var(--mention)] border-l-2 border-accent pl-[14px]", Date.now() - new Date(m.created_at).getTime() < 4000 && "msg-new", m.id.startsWith("pending:") && "opacity-60")}>
      {replyTo && (
        <div className="flex items-center gap-1.5 text-[12.5px] text-fg-3 ml-[52px] mb-0.5 truncate">
          <span className="w-6 h-2.5 border-l-2 border-t-2 border-line-2 rounded-tl -mb-1.5" />
          <Avatar p={byId(db, replyTo.author_id)} size={14} />
          <span className="font-medium text-fg-2">{byId(db, replyTo.author_id)?.display_name}</span>
          <span className="truncate">{replyTo.deleted ? "deleted message" : replyTo.content || (replyTo.poll ? "poll" : "image")}</span>
        </div>
      )}
      <div className="flex gap-3">
        <div className="w-10 shrink-0">
          {grouped ? <span className="text-[10.5px] text-fg-3 font-mono opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 leading-[22px] block text-right pr-1">{new Date(m.created_at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }).replace(/ [AP]M/, "")}</span>
            : <button onClick={() => onProfile(m.author_id)} aria-label={`${author?.display_name} profile`}><Avatar p={author} size={40} /></button>}
        </div>
        <div className="min-w-0 flex-1">
          {!grouped && (
            <div className="flex items-baseline gap-2 leading-[22px]">
              <button className="font-semibold text-[14.5px] hover:underline" style={{ color: author?.avatar_color }} onClick={() => onProfile(m.author_id)}>{author?.display_name ?? "Unknown"}</button>
              <span className="text-[12px] text-fg-3">{timeLabel(m.created_at)}</span>
              {m.pinned && <Icon name="pin" size={12} className="text-accent" role="img" aria-hidden={false} aria-label="Pinned" />}
            </div>
          )}
          {editing ? (
            <div className="my-1">
              <textarea className="input" aria-label="Edit message" rows={2} autoFocus value={draft} onChange={(e) => setDraft(e.target.value)}
                onKeyDown={async (e) => {
                  if (e.key === "Escape") setEditing(null);
                  if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); const r = await b.act({ type: "message.edit", message_id: m.id, content: draft }); if (!r.ok) toast(r.error!, "error"); else { setEditing(null); if (r.warning === "selfharm") window.dispatchEvent(new Event("hallway:support")); } }
                }} />
              <div className="text-[12px] text-fg-3 mt-1">esc to cancel · enter to save</div>
            </div>
          ) : m.content && <div className="leading-[22px]"><Body m={m} me={me} />{m.edited_at && <span className="text-[11px] text-fg-3 ml-1">(edited)</span>}</div>}
          {m.poll && <Poll m={m} me={me} />}
          {m.image_url !== null || m.image_status ? <Img m={m} me={me} /> : null}
          {(groups.length > 0) && (
            <div className="flex flex-wrap gap-1 mt-1">
              {groups.map((g) => (
                <button key={g.e} aria-pressed={g.mine} aria-label={`${g.e} ${g.n}`} onClick={() => react(g.e)} className={cx("h-7 sm:h-6 px-2 sm:px-1.5 rounded border text-[13px] flex items-center gap-1", g.mine ? "border-accent bg-accent-soft" : "border-line-2 bg-bg-1 hover:border-fg-3")}>
                  <span>{g.e}</span><span className="font-mono text-[11.5px] text-fg-2">{g.n}</span>
                </button>
              ))}
            </div>
          )}
          {!inThread && threadCount > 0 && (
            <button onClick={() => onThread(m)} className="mt-1 flex items-center gap-1.5 text-[12.5px] text-accent hover:underline"><Icon name="thread" size={13} />{threadCount} {threadCount === 1 ? "reply" : "replies"} in thread</button>
          )}
        </div>
      </div>
      {/* hover toolbar */}
      <div className="absolute -top-3 right-4 hidden group-hover:flex group-focus-within:flex items-center bg-bg-2 border border-line-2 rounded-md p-0.5 z-10">
        {QUICK.slice(0, 4).map((e) => <button key={e} className="w-8 h-8 sm:w-7 sm:h-7 rounded hover:bg-bg-3 text-[15px]" aria-label={`React ${e}`} onClick={() => react(e)}>{e}</button>)}
        <EmojiButton onPick={react} />
        <ToolBtn icon="reply" label="Reply" onClick={() => onReply(m)} />
        {!inThread && <ToolBtn icon="thread" label="Thread" onClick={() => onThread(m)} />}
        <Menu trigger={(o) => <ToolBtn icon="more" label="More" onClick={o} />}>
          {(close) => (<>
            {m.author_id === me.id && m.content && <MenuItem icon="edit" onClick={() => { setDraft(m.content); setEditing(m.id); close(); }}>Edit</MenuItem>}
            {(canMod || m.convo_id) && <MenuItem icon="pin" onClick={() => { void b.act({ type: "message.pin", message_id: m.id, pinned: !m.pinned }); close(); }}>{m.pinned ? "Unpin" : "Pin"}</MenuItem>}
            <MenuItem icon="link" onClick={() => { void copy(); close(); }}>Copy text</MenuItem>
            {m.author_id !== me.id && <MenuItem icon="flag" danger onClick={() => { onReport(m); close(); }}>Report message</MenuItem>}
            {(m.author_id === me.id || canMod) && <MenuItem icon="trash" danger onClick={(e) => { close(); if (e.shiftKey) void del(); else setConfirmDel(true); }}>Delete</MenuItem>}
          </>)}
        </Menu>
      </div>
      <Modal open={confirmDel} onClose={() => setConfirmDel(false)} title="Delete message?"
        footer={<><button className="btn btn-ghost" onClick={() => setConfirmDel(false)}>Cancel</button><button className="btn btn-danger" autoFocus onClick={del}>Delete</button></>}>
        <p className="text-fg-2 text-[14px]">This can&apos;t be undone.</p>
        {m.content && <p className="mt-3 p-2 rounded bg-bg text-[13.5px] text-fg-2 break-words line-clamp-4">{m.content}</p>}
        <p className="text-fg-3 text-[12px] mt-3">Tip: hold Shift when you click Delete to skip this.</p>
      </Modal>
    </div>
  );
});

function ToolBtn({ icon, label, onClick }: { icon: Parameters<typeof Icon>[0]["name"]; label: string; onClick(): void }) {
  return <button className="w-8 h-8 sm:w-7 sm:h-7 rounded grid place-items-center text-fg-2 hover:bg-bg-3 hover:text-fg" title={label} aria-label={label} onClick={onClick}><Icon name={icon} size={15} /></button>;
}
function EmojiButton({ onPick, icon = "smile" }: { onPick(e: string): void; icon?: "smile" }) {
  return (
    <Menu trigger={(o) => <ToolBtn icon={icon} label="Emoji" onClick={o} />}>
      {(close) => <div className="grid grid-cols-8 gap-0.5 p-1.5 w-[264px] max-w-[calc(100vw-2rem)]">{EMOJI.map((e) => <button key={e} aria-label={`Emoji ${e}`} className="w-8 h-8 rounded hover:bg-bg-3 text-[17px]" onClick={() => { onPick(e); close(); }}>{e}</button>)}</div>}
    </Menu>
  );
}

/* ───────────── Composer ───────────── */
function resizeToJpeg(file: File, max = 1280): Promise<string> {
  // Re-encoding strips EXIF (incl. GPS location) and keeps uploads small for school Wi-Fi.
  return new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => {
      const s = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement("canvas"); c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
      c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
      res(c.toDataURL("image/jpeg", 0.8)); URL.revokeObjectURL(img.src);
    };
    img.onerror = rej; img.src = URL.createObjectURL(file);
  });
}

function Composer({ room, placeholder, replyTo, clearReply, threadRoot, disabled, members }: { room: Room; placeholder: string; replyTo: Message | null; clearReply(): void; threadRoot?: string; disabled?: string; members: Profile[] }) {
  const { b, db, me } = useStore();
  const toast = useToast();
  const [text, setText] = useState("");
  const [image, setImage] = useState<string | null>(null);
  const [poll, setPoll] = useState<{ question: string; options: string[] } | null>(null);
  const [crisis, setCrisis] = useState(false);
  const [busy, setBusy] = useState(false);
  const ta = useRef<HTMLTextAreaElement>(null);
  const lastTyping = useRef(0);
  const file = useRef<HTMLInputElement>(null);
  const draftKey = `hallway:draft:${me!.id}:${roomKey(room)}:${threadRoot ?? ""}`;
  const retry = useRef<{ key: string; id: string; image: string | null; reply: string | null } | null>(null);
  useEffect(() => {
    if (threadRoot) return;
    const show = () => setCrisis(true);
    window.addEventListener("hallway:support", show);
    return () => window.removeEventListener("hallway:support", show);
  }, [threadRoot]);

  useEffect(() => { setText(sessionStorage.getItem(draftKey) ?? ""); }, [draftKey]);
  useEffect(() => { if (replyTo) ta.current?.focus(); }, [replyTo]);
  useEffect(() => { sessionStorage.setItem(draftKey, text); const el = ta.current; if (el) { el.style.height = "auto"; el.style.height = Math.min(el.scrollHeight, 200) + "px"; } }, [text, draftKey]);

  const mention = text.match(/(?:^|\s)@([a-z0-9_.]*)$/)?.[1];
  const suggestions = mention !== undefined ? members.filter((p) => p.username.startsWith(mention) && p.id !== me!.id).slice(0, 6) : [];

  async function send() {
    if (busy || (!text.trim() && !image && !poll)) return;
    const sent = { text, image, poll, replyTo };
    const pollOut = poll && poll.question && poll.options.filter(Boolean).length >= 2 ? { question: poll.question, options: poll.options.filter(Boolean) } : null;
    // Plain text: clear the box right away so the next message can be typed while this one posts.
    const instant = !image;
    if (instant) { setText(""); setPoll(null); clearReply(); sessionStorage.removeItem(draftKey); }
    else setBusy(true);
    try {
      const key = JSON.stringify([sent.text, sent.image, pollOut]);
      const old = retry.current;
      const attempt = old && old.key === key && (!sent.replyTo || old.reply === sent.replyTo.id) ? old : {
        key, id: crypto.randomUUID(), image: image ? await b.uploadImage(image) : null, reply: sent.replyTo?.id ?? null,
      };
      if (b.meId !== me?.id) return;
      const r = await b.act({ type: "message.send", client_id: attempt.id, ...room, content: sent.text, reply_to: attempt.reply,
        thread_root: threadRoot ?? null, image_url: attempt.image, poll: pollOut });
      retry.current = r.ok || (r.error ?? "").includes("Upload it again") ? null : attempt;
      if (!r.ok) {
        toast(r.error!, "error");
        if (instant) { setText((t) => t || sent.text); setPoll((p) => p ?? sent.poll); }
        return;
      }
      if (r.warning === "selfharm") setCrisis(true);
      if (!instant) { setText(""); setImage(null); setPoll(null); clearReply(); sessionStorage.removeItem(draftKey); }
    } catch (e) { toast((e as Error).message, "error"); if (instant) setText((t) => t || sent.text); }
    finally { setBusy(false); ta.current?.focus(); }
  }
  function typing() {
    if (Date.now() - lastTyping.current < 2500) return;
    lastTyping.current = Date.now();
    b.sendEphemeral({ type: "typing", scope: roomKey(room), room: roomKey(room) + (threadRoot ?? ""), user_id: me!.id, at: Date.now() });
  }
  async function pickImage(f: File | undefined) {
    if (!f) return;
    if (!/^image\/(png|jpe?g|webp|gif)$/.test(f.type)) return toast("Only images can be shared.", "error");
    if (f.size > 15_000_000) return toast("That image is too big.", "error");
    setImage(await resizeToJpeg(f));
  }

  if (disabled) return <div role="status" className="mx-4 mb-4 min-h-11 py-2 px-3 text-center rounded-md bg-bg-1 border border-line grid place-items-center text-fg-3 text-[13.5px]">{disabled}</div>;
  return (
    <div className="px-4 pb-4 relative">
      {suggestions.length > 0 && (
        <div aria-label="Mention suggestions" className="absolute bottom-full left-4 right-4 mb-1 bg-bg-2 border border-line-2 rounded-md py-1 pop z-20">
          <div className="label px-3 py-1">Members</div>
          {suggestions.map((p) => <button key={p.id} className="w-full flex items-center gap-2 px-3 h-9 hover:bg-bg-3 text-left" onClick={() => { setText(text.replace(/@[a-z0-9_.]*$/, `@${p.username} `)); ta.current?.focus(); }}><Avatar p={p} size={20} />{p.display_name}<span className="text-fg-3 font-mono text-[12px]">@{p.username}</span></button>)}
        </div>
      )}
      <div className="rounded-md bg-bg-1 border border-line-2 focus-within:border-fg-3 transition-colors"
        onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); void pickImage(e.dataTransfer.files[0]); }}>
        {replyTo && (
          <div className="flex items-center gap-2 px-3 h-8 border-b border-line text-[12.5px] text-fg-3">
            Replying to <span className="font-medium text-fg-2">{byId(db, replyTo.author_id)?.display_name}</span>
            <button className="ml-auto hover:text-fg" onClick={clearReply} aria-label="Cancel reply"><Icon name="x" size={14} /></button>
          </div>
        )}
        {image && (
          <div className="p-3 border-b border-line flex items-start gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={image} alt="Image to send" className="h-24 max-w-[40%] object-cover rounded border border-line" />
            <div className="text-[12.5px] text-fg-3 flex-1">Images are checked before anyone else can see them. Location data is removed.</div>
            <button onClick={() => setImage(null)} className="text-fg-3 hover:text-fg" aria-label="Remove image"><Icon name="x" /></button>
          </div>
        )}
        {poll && (
          <div className="p-3 border-b border-line space-y-1.5">
            <input className="input" aria-label="Poll question" placeholder="Ask a question" value={poll.question} maxLength={140} onChange={(e) => setPoll({ ...poll, question: e.target.value })} />
            {poll.options.map((o, i) => <input key={i} className="input h-8" aria-label={`Poll option ${i + 1}`} placeholder={`Option ${i + 1}`} value={o} maxLength={60} onChange={(e) => { const opts = [...poll.options]; opts[i] = e.target.value; if (i === opts.length - 1 && e.target.value && opts.length < 6) opts.push(""); setPoll({ ...poll, options: opts }); }} />)}
            <button className="text-[12.5px] text-fg-2 hover:text-fg" onClick={() => setPoll(null)}>Remove poll</button>
          </div>
        )}
        <div className="flex items-end gap-1 px-1.5">
          <input ref={file} type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden onChange={(e) => { void pickImage(e.target.files?.[0]); e.target.value = ""; }} />
          <button className="p-2 my-1 text-fg-3 hover:text-fg rounded" aria-label="Add image" title="Add image" onClick={() => file.current?.click()}><Icon name="image" size={18} /></button>
          {!threadRoot && <button className="p-2 my-1 text-fg-3 hover:text-fg rounded" aria-label="Create poll" title="Create poll" onClick={() => setPoll(poll ? null : { question: "", options: ["", ""] })}><Icon name="poll" size={18} /></button>}
          <textarea ref={ta} rows={1} value={text} placeholder={placeholder} maxLength={2000} aria-label={placeholder}
            className="flex-1 bg-transparent resize-none py-[11px] px-1 outline-none text-[14.5px] leading-[22px] max-h-[200px] placeholder:text-fg-3"
            onChange={(e) => { setText(e.target.value); typing(); }}
            onPaste={(e) => { const f = [...e.clipboardData.files].find((x) => x.type.startsWith("image/")); if (f) { e.preventDefault(); void pickImage(f); } }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void send(); }
              if (e.key === "Escape" && replyTo) clearReply();
              if (e.key === "ArrowUp" && !text) {
                const mine = roomMessages(db, me!, room, threadRoot ?? null).filter((m) => m.author_id === me!.id && !m.deleted && m.content).at(-1);
                if (mine) { e.preventDefault(); window.dispatchEvent(new CustomEvent("hallway:edit", { detail: mine.id })); }
              }
            }} />
          <div className="my-1"><EmojiButton onPick={(e) => { setText((t) => t + e); ta.current?.focus(); }} /></div>
          <button onClick={send} disabled={busy} className={cx("p-2 my-1 rounded", text.trim() || image || poll ? "text-accent" : "text-fg-3", busy && "opacity-50")} aria-label={busy ? "Sending" : "Send"}><Icon name="send" size={18} /></button>
        </div>
      </div>
      <div className="flex justify-between text-[11px] text-fg-3 mt-1 px-1 h-4">
        <Typing scope={roomKey(room)} room={roomKey(room) + (threadRoot ?? "")} />
        {text.length > 1800 && <span className="font-mono">{2000 - text.length}</span>}
      </div>
      <Modal open={crisis} onClose={() => setCrisis(false)} title="Hey — are you okay?"
        footer={<button className="btn btn-primary" onClick={() => setCrisis(false)}>Thanks</button>}>
        <p className="text-fg-2 text-[14px]">If you&apos;re going through something heavy, you don&apos;t have to handle it alone. These are free, confidential and open 24/7:</p>
        <ul className="mt-3 space-y-2 text-[14px]">
          <li><b>Call or text 988</b> — Suicide & Crisis Lifeline (US)</li>
          <li><b>Text HOME to 741741</b> — Crisis Text Line</li>
          <li>Or talk to a school counselor or an adult you trust.</li>
        </ul>
      </Modal>
    </div>
  );
}

function Typing({ scope, room }: { scope: string; room: string }) {
  const { b, db, me } = useStore();
  const [who, setWho] = useState<Record<string, number>>({});
  useEffect(() => b.watchRoom(scope), [b, scope]); // only the open room's typing channel is joined
  useEffect(() => b.onEphemeral((e) => { if (e.type === "typing" && e.room === room && e.user_id !== me?.id) setWho((w) => ({ ...w, [e.user_id]: e.at })); }), [b, room, me?.id]);
  useEffect(() => { const t = setInterval(() => setWho((w) => Object.fromEntries(Object.entries(w).filter(([, at]) => Date.now() - at < 4000))), 1000); return () => clearInterval(t); }, []);
  const names = Object.keys(who).map((id) => byId(db, id)?.display_name).filter(Boolean);
  if (!names.length) return <span />;
  return <span role="status" aria-live="polite" className="flex items-center gap-1.5"><span className="flex gap-0.5" aria-hidden="true"><span className="typing-dot" /><span className="typing-dot [animation-delay:.15s]" /><span className="typing-dot [animation-delay:.3s]" /></span><b className="text-fg-2">{names.slice(0, 3).join(", ")}</b>{names.length > 1 ? " are" : " is"} typing…</span>;
}

/* ───────────── Report dialog ───────────── */
const REASONS = ["Harassment or bullying", "Hate speech or slurs", "Sexual content", "Someone may be a minor at risk / grooming", "Self-harm concern", "Spam or scam", "Sharing personal info", "Something else"];
export function ReportDialog({ target, onClose }: { target: { type: Report["target_type"]; id: string; label: string } | null; onClose(): void }) {
  const { b } = useStore(); const toast = useToast();
  const [reason, setReason] = useState(""); const [details, setDetails] = useState("");
  useEffect(() => { setReason(""); setDetails(""); }, [target]);
  if (!target) return null;
  return (
    <Modal open onClose={onClose} title={`Report ${target.type}`}
      footer={<><button className="btn btn-ghost" onClick={onClose}>Cancel</button><button className="btn btn-primary" disabled={!reason} onClick={async () => {
        const r = await b.act({ type: "report.create", target_type: target.type, target_id: target.id, reason, details });
        if (!r.ok) return toast(r.error!, "error");
        toast("Thanks — a moderator will review this.", "ok"); onClose();
      }}>Send report</button></>}>
      <p className="text-fg-3 text-[13px] mb-3 truncate">{target.label}</p>
      <div className="space-y-1" role="radiogroup" aria-label="Reason">
        {REASONS.map((r) => (
          <label key={r} className={cx("flex items-center gap-2.5 px-3 h-9 rounded border cursor-pointer text-[13.5px]", reason === r ? "border-accent bg-accent-soft" : "border-line hover:bg-bg-3")}>
            <input type="radio" name="reason" className="accent-[var(--accent)]" checked={reason === r} onChange={() => setReason(r)} />{r}
          </label>
        ))}
      </div>
      <textarea className="input mt-3" rows={3} placeholder="Anything else we should know? (optional)" maxLength={500} value={details} onChange={(e) => setDetails(e.target.value)} />
      <p className="text-fg-3 text-[12px] mt-2">The person won&apos;t know you reported them. If someone is in danger right now, tell a trusted adult or call 911.</p>
    </Modal>
  );
}

/* ───────────── Profile card ───────────── */
export function ProfileCard({ id, onClose, serverId }: { id: string | null; onClose(): void; serverId?: string }) {
  const { b, db, me } = useStore(); const toast = useToast(); const router = useRouter();
  const [report, setReport] = useState(false);
  const p = id ? byId(db, id) : null;
  if (!p || !me) return null;
  const friend = isFriend(db, me, p.id);
  const pending = db.friendships.some((f) => f.status === "pending" && ((f.requester_id === me.id && f.addressee_id === p.id) || (f.requester_id === p.id && f.addressee_id === me.id)));
  const blocked = db.blocks.some((x) => x.blocker_id === me.id && x.blocked_id === p.id);
  const role = serverId ? roleOf(db, serverId, p.id) : null;
  const mutual = db.servers.filter((s) => db.members.some((m) => m.server_id === s.id && m.user_id === p.id) && db.members.some((m) => m.server_id === s.id && m.user_id === me.id));
  const run = async (a: Parameters<typeof b.act>[0], ok?: string) => { const r = await b.act(a); if (!r.ok) toast(r.error!, "error"); else if (ok) toast(ok, "ok"); return r; };
  return (
    <>
      <Modal open={!report} onClose={onClose} width={380}>
        <div className="-mx-5 h-20 rounded-t-md" style={{ background: p.banner_color === "#26241f" ? `color-mix(in srgb, ${p.avatar_color} 35%, var(--bg-1))` : p.banner_color }} />
        <div className="-mt-9 flex items-end justify-between">
          <div className="p-1 rounded-full bg-bg-2"><Avatar p={p} size={72} status={presenceOf(p, b.online)} ring="var(--bg-2)" /></div>
          {role && role !== "member" && <span className="label border border-line-2 rounded px-1.5 py-0.5 mb-2">{role}</span>}
        </div>
        <div className="mt-2">
          <div className="text-[19px] font-semibold tracking-tight">{p.display_name}</div>
          <div className="text-fg-3 font-mono text-[12.5px]">@{p.username}{p.pronouns && ` · ${p.pronouns}`}</div>
          {p.custom_status && <div className="mt-2 text-[13.5px]">{p.custom_status}</div>}
          {p.playing && <div className="mt-2 text-[13px] flex items-center gap-1.5 text-ok"><Icon name="pad" size={14} />Playing {p.playing}</div>}
          {p.bio && <><div className="label mt-4 mb-1">About</div><p className="text-[13.5px] text-fg-2 whitespace-pre-wrap">{p.bio}</p></>}
          {mutual.length > 0 && <><div className="label mt-4 mb-1">Mutual servers</div><p className="text-[13px] text-fg-2">{mutual.map((s) => s.name).join(" · ")}</p></>}
          <div className="label mt-4 mb-1">Member since</div><p className="text-[13px] text-fg-2">{new Date(p.created_at).toLocaleDateString([], { month: "long", year: "numeric" })}</p>
        </div>
        {p.id !== me.id && (
          <div className="flex flex-wrap gap-2 mt-5">
            <button className="btn btn-primary" onClick={async () => { const r = await run({ type: "dm.open", user_ids: [p.id] }); if (r.ok) { onClose(); router.push(`/app/dm/${r.id}`); } }}><Icon name="send" size={14} />Message</button>
            {!friend && !pending && !blocked && <button className="btn btn-ghost" onClick={() => run({ type: "friend.request", username: p.username }, "Friend request sent")}>Add friend</button>}
            {pending && <span className="btn btn-ghost pointer-events-none">Request pending</span>}
            <Menu trigger={(o) => <button className="btn btn-ghost px-2" aria-label="More" onClick={o}><Icon name="more" /></button>}>
              {(close) => (<>
                {friend && <MenuItem onClick={() => { void run({ type: "friend.remove", user_id: p.id }); close(); }}>Remove friend</MenuItem>}
                <MenuItem danger onClick={() => { void run({ type: "block.toggle", user_id: p.id }, blocked ? "Unblocked" : "Blocked — you won't see their messages"); close(); }}>{blocked ? "Unblock" : "Block"}</MenuItem>
                <MenuItem danger icon="flag" onClick={() => { setReport(true); close(); }}>Report user</MenuItem>
              </>)}
            </Menu>
          </div>
        )}
      </Modal>
      {report && <ReportDialog target={{ type: "user", id: p.id, label: `@${p.username}` }} onClose={() => { setReport(false); onClose(); }} />}
    </>
  );
}

/* ───────────── The full chat column ───────────── */
export function ChatView({ room, header, placeholder, members, canMod, disabled, intro }: {
  room: Room; header: ReactNode; placeholder: string; members: Profile[]; canMod: boolean; disabled?: string; intro: ReactNode;
}) {
  const { b, db, me, version } = useStore();
  const [replyTo, setReplyTo] = useState<Message | null>(null);
  const [thread, setThread] = useState<Message | null>(null);
  const [profile, setProfile] = useState<string | null>(null);
  const [report, setReport] = useState<Message | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [limit, setLimit] = useState(120);
  const scroller = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  const key = roomKey(room);
  const history = useHistory(room);
  const replies = useHistory(thread ? { ...room, thread: thread.id } : null);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const msgs = useMemo(() => roomMessages(db, me!, room), [db, me, key, version]);
  const threadCounts = useMemo(() => {
    const c: Record<string, number> = {}; db.messages.forEach((m) => { if (m.thread_root && !m.deleted) c[m.thread_root] = (c[m.thread_root] ?? 0) + 1; }); return c;
  }, [db.messages, version]); // eslint-disable-line react-hooks/exhaustive-deps
  const shown = b.fetchPage ? history.visible(msgs) : msgs.slice(-limit);
  const older = (page: ReturnType<typeof useHistory>) => <>
    {page.old && <button className="mx-auto my-2 btn btn-ghost" onClick={page.newest}>Back to newest</button>}
    {page.loading ? <p role="status" className="p-3 text-center text-fg-3">Loading messages…</p> :
      (page.more || page.error) && <button className="mx-auto my-3 btn btn-ghost" onClick={page.earlier}>
        {page.error ? "Couldn’t load messages. Retry" : "Load earlier messages"}
      </button>}
  </>;
  const threadRows = thread ? roomMessages(db, me!, room, thread.id) : [];
  const visibleReplies = thread ? [...threadRows.filter(m => m.id === thread.id), ...replies.visible(threadRows.filter(m => m.id !== thread.id))] : [];

  useEffect(() => { setReplyTo(null); setThread(null); setLimit(120); atBottom.current = true; }, [key]);
  useEffect(() => { const el = scroller.current; if (el && atBottom.current) el.scrollTop = el.scrollHeight; }, [msgs.length, key]);
  // Keep pinned to the newest message when the content or the window changes size afterwards (rows measuring in via
  // content-visibility, images and fonts loading, window resize, rotating a phone). Without this the last messages
  // end up below the fold on shorter screens.
  const inner = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = scroller.current, content = inner.current;
    if (!el || !content || typeof ResizeObserver === "undefined") return;
    const pin = () => { if (atBottom.current) el.scrollTop = el.scrollHeight; };
    const ro = new ResizeObserver(pin);
    ro.observe(el); ro.observe(content);
    return () => ro.disconnect();
  }, [key]);
  // Mark read (throttled) while this room is open and visible.
  const lastMark = useRef(0);
  useEffect(() => {
    const last = msgs.at(-1);
    if (!last || document.hidden || last.author_id === me!.id) return;
    const lr = db.read_marks.find((r) => r.user_id === me!.id && r.target_id === key)?.last_read_at ?? "";
    if (last.created_at <= lr || Date.now() - lastMark.current < 1500) return;
    lastMark.current = Date.now();
    void b.act({ type: "read.mark", target_id: key });
  }, [msgs, key, b, db.read_marks, me]);
  useEffect(() => {
    const h = (e: Event) => setEditing((e as CustomEvent<string>).detail);
    window.addEventListener("hallway:edit", h); return () => window.removeEventListener("hallway:edit", h);
  }, []);

  const rowProps = { me: me!, canMod, onReply: setReplyTo, onThread: setThread, onProfile: setProfile, onReport: setReport, editing: false, setEditing };
  return (
    <div className="flex-1 min-h-0 flex relative">
      <div className="flex-1 min-w-0 flex flex-col">
        {header}
        <div ref={scroller} role="log" aria-label="Messages" className="flex-1 min-h-0 overflow-y-auto" onScroll={(e) => { const el = e.currentTarget; atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80; }}>
          <div ref={inner} className="min-h-full flex flex-col justify-end pb-3">
            {b.fetchPage ? <>{older(history)}{!history.error && !history.loading && !history.more && intro}</> : msgs.length > limit ? <button className="mx-auto my-3 btn btn-ghost" onClick={() => setLimit((l) => l + 120)}>Load earlier messages</button> : intro}
            {shown.map((m, i) => <Row key={m.id} m={m} prev={shown[i - 1] ?? null} threadCount={b.threadCounts?.[m.id] ?? threadCounts[m.id] ?? 0} {...rowProps} editing={editing === m.id} />)}
          </div>
        </div>
        <Composer key={key} room={room} placeholder={placeholder} replyTo={replyTo} clearReply={() => setReplyTo(null)} disabled={disabled} members={members} />
      </div>
      {thread && (
        <aside aria-label="Thread" className="w-[380px] max-w-full shrink-0 border-l border-line flex flex-col bg-bg-2 max-lg:absolute max-lg:inset-y-0 max-lg:right-0 max-lg:z-20">
          <div className="h-12 px-4 flex items-center justify-between border-b border-line shrink-0">
            <span className="font-semibold flex items-center gap-2"><Icon name="thread" size={16} />Thread</span>
            <button onClick={() => setThread(null)} className="text-fg-3 hover:text-fg" aria-label="Close thread"><Icon name="x" /></button>
          </div>
          <div className="flex-1 overflow-y-auto py-2">
            {older(replies)}
            {visibleReplies.map((m, i, all) => <Row key={m.id} m={m} prev={i === 1 ? null : all[i - 1] ?? null} threadCount={0} inThread {...rowProps} editing={editing === m.id} />)}
          </div>
          <Composer key={thread.id} room={room} placeholder="Reply in thread" replyTo={null} clearReply={() => {}} threadRoot={thread.id} disabled={disabled} members={members} />
        </aside>
      )}
      <ProfileCard id={profile} onClose={() => setProfile(null)} serverId={room.channel_id ? db.channels.find((c) => c.id === room.channel_id)?.server_id : undefined} />
      <ReportDialog target={report ? { type: "message", id: report.id, label: `“${report.content.slice(0, 80) || "image/poll"}”` } : null} onClose={() => setReport(null)} />
    </div>
  );
}

export function useCanMod(serverId?: string) {
  const { db, me } = useStore();
  return !!me && (me.is_admin || (!!serverId && isModRole(roleOf(db, serverId, me.id))));
}

/** Pinned + search panel used in channel headers. */
export function HeaderTools({ room, serverId }: { room: Room; serverId?: string }) {
  const { b, db, me } = useStore();
  const [panel, setPanel] = useState<"pins" | "search" | null>(null);
  const [q, setQ] = useState("");
  const fromName = q.match(/from:(\S+)/)?.[1]?.toLowerCase();
  const term = q.replace(/from:\S+/, "").trim().toLowerCase();
  const author = fromName ? db.profiles.find(p => p.username === fromName)?.id : undefined;
  const search = useHistory(panel === "pins" ? { ...room, pins:true } :
    panel === "search" && (term || author) && (!fromName || author) ?
      { ...(serverId ? { server_id: serverId } : room), search:term, author } : null);
  const results = useMemo(() => {
    if (!me) return [];
    if (b.fetchPage) {
      const blocked = blockedIds(db, me);
      return search.rows.filter(m => !blocked.has(m.author_id));
    }
    const pool = serverId ? db.messages.filter((m) => m.channel_id && db.channels.find((c) => c.id === m.channel_id)?.server_id === serverId) : roomMessages(db, me, room);
    if (panel === "pins") return pool.filter((m) => m.pinned && (room.channel_id ? m.channel_id === room.channel_id : true));
    const from = q.match(/from:(\S+)/)?.[1]; const term = q.replace(/from:\S+/, "").trim().toLowerCase();
    if (!term && !from) return [];
    return pool.filter((m) => !m.deleted && (!term || m.content.toLowerCase().includes(term)) && (!from || byId(db, m.author_id)?.username === from)).slice(-50).reverse();
  }, [b, db, me, room, serverId, panel, q, search.rows]);
  return (
    <div className="relative flex items-center gap-1 shrink-0">
      <button aria-pressed={panel === "pins"} className={cx("p-1.5 rounded hover:text-fg", panel === "pins" ? "text-fg" : "text-fg-3")} aria-label="Pinned messages" title="Pinned" onClick={() => setPanel(panel === "pins" ? null : "pins")}><Icon name="pin" size={17} /></button>
      <div className="relative">
        <input maxLength={120} aria-label={serverId ? "Search server" : "Search messages"} className="input h-7 w-28 sm:w-40 focus:w-36 sm:focus:w-56 transition-all text-[13px] pl-7" placeholder={serverId ? "Search server" : "Search"} value={q} onFocus={() => setPanel("search")} onChange={(e) => { setQ(e.target.value); setPanel("search"); }} />
        <Icon name="search" size={13} className="absolute left-2 top-2 text-fg-3" />
      </div>
      {panel && (panel === "pins" || q) && (
        <div className="absolute right-0 top-9 w-[380px] max-w-[calc(100vw-1.5rem)] max-h-[60vh] overflow-y-auto bg-bg-1 border border-line-2 rounded-md z-30 pop">
          <div className="flex items-center justify-between px-3 h-10 border-b border-line"><span className="label">{panel === "pins" ? "Pinned" : `Results · try from:username`}</span><button onClick={() => { setPanel(null); setQ(""); }} aria-label="Close" className="text-fg-3 hover:text-fg p-1"><Icon name="x" size={14} /></button></div>
          {results.map((m) => (
            <div key={m.id} className="px-3 py-2 border-b border-line last:border-0">
              <div className="text-[12px] text-fg-3"><b className="text-fg-2">{byId(db, m.author_id)?.display_name}</b> · {timeLabel(m.created_at)}{serverId && m.channel_id && ` · #${db.channels.find((c) => c.id === m.channel_id)?.name}`}</div>
              <div className="text-[13.5px] line-clamp-3">{m.content || (m.poll ? `Poll: ${m.poll.question}` : "Image")}</div>
            </div>
          ))}
          {search.loading && <p role="status" className="p-3 text-fg-3">Searching…</p>}
          {!search.loading && (search.more || search.error) && <button className="btn btn-ghost m-2" onClick={search.earlier}>{search.error ? "Search failed. Retry" : "More results"}</button>}
          {!results.length && !search.loading && !search.error && <p className="px-3 py-5 text-fg-3 text-[13px]">{panel === "pins" ? "Nothing pinned yet." : "No matches."}</p>}
        </div>
      )}
    </div>
  );
}
