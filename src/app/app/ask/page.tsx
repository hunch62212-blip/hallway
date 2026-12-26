"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { AnswerSkeleton } from "@/components/skeleton";
import { useStore, LIVE, announceTimeout } from "@/lib/store";
import { askBody, historyBody, QUESTION_MAX } from "@/lib/ask";
import { Frame } from "@/components/shell";
import { cx, useToast } from "@/components/ui";
import { Icon } from "@/components/icons";

type Msg = { role: "user" | "assistant"; content: string; provider?: string; error?: boolean };
/** The model that answered this chat last, so the whole thread stays with one model. */
const pinOf = (ms: Msg[]) => ms.findLast((m) => m.role === "assistant" && m.provider && !m.error)?.provider?.split(" · ")[0];
type Chat = { id: string; title: string; messages: Msg[]; updated_at: string };
const KEEP_MS = 14 * 86400_000;
const LS = (uid: string) => `hallway:ask:${uid}`;
const MODEL_KEY = "hallway:ask:model";

const STARTERS = [
  { t: "Walk me through it", d: "solving 2x² − 7x + 3 = 0", q: "Walk me through solving 2x^2 - 7x + 3 = 0 step by step." },
  { t: "Explain like I'm new", d: "how photosynthesis makes ATP", q: "Explain how photosynthesis makes ATP like I've never heard of it." },
  { t: "Help me outline", d: "an essay on the causes of WWI", q: "Help me outline a 5-paragraph essay on the causes of World War I." },
  { t: "Quiz me", d: "on Spanish preterite vs imperfect", q: "Quiz me with 5 questions on Spanish preterite vs imperfect, one at a time." },
];

function useChats(uid: string, headers: () => Record<string, string>) {
  const [chats, setChats] = useState<Chat[]>([]);
  const toast = useToast();
  const requests = useRef(new Map<string, AbortController>());
  const deleting = useRef(new Set<string>());
  const removed = useRef(new Set<string>());
  useEffect(() => {
    const controller = new AbortController();
    const pending = requests.current;
    const deleted = removed.current;
    const deletingIds = deleting.current;
    setChats([]);
    const merge = (history: Chat[]) => {
      if (controller.signal.aborted) return;
      setChats(current => [...current, ...history.filter(c => !deleted.has(c.id) && !current.some(x => x.id === c.id)
        && Date.now() - Date.parse(c.updated_at) < KEEP_MS)].slice(0,30));
    };
    if (LIVE) {
      fetch("/api/ask/history", { headers: headers(), signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]) })
        .then(r => { if (!r.ok) throw new Error(); return r.json(); }).then(merge)
        .catch(() => { if (!controller.signal.aborted) toast("Couldn’t load chat history. Reload to retry.", "error"); });
    } else {
      try { merge(JSON.parse(localStorage.getItem(LS(uid)) || "[]")); } catch {}
    }
    return () => {
      controller.abort();
      for (const request of pending.values()) request.abort();
      pending.clear(); deleted.clear(); deletingIds.clear();
    };
  }, [uid, headers, toast]);

  async function save(c: Chat) {
    if (removed.current.has(c.id) || deleting.current.has(c.id)) return;
    const request = new AbortController();
    requests.current.get(c.id)?.abort();
    requests.current.set(c.id, request);
    try {
      if (LIVE) {
        const result = await fetch("/api/ask/history", { method: "PUT", headers: { "content-type": "application/json", ...headers() },
          signal: AbortSignal.any([request.signal, AbortSignal.timeout(15_000)]), body: historyBody(c) });
        if (!result.ok) throw new Error();
      }
      if (!request.signal.aborted) setChats(list => {
        const next = [{ ...c, messages: c.messages.slice(-60) }, ...list.filter(x => x.id !== c.id)].slice(0, 30);
        if (!LIVE) localStorage.setItem(LS(uid), JSON.stringify(next));
        return next;
      });
    } catch { if (!request.signal.aborted) toast("This chat couldn’t be saved.", "error"); }
    finally { if (requests.current.get(c.id) === request) requests.current.delete(c.id); }
  }
  async function remove(id: string) {
    if (deleting.current.has(id)) return false;
    deleting.current.add(id);
    requests.current.get(id)?.abort();
    try {
      if (LIVE) {
        const result = await fetch(`/api/ask/history?id=${id}`, { method: "DELETE", headers: headers(), signal: AbortSignal.timeout(15_000) });
        if (!result.ok || !(await result.json()).ok) throw new Error();
      }
      removed.current.add(id);
      setChats(list => {
        const next = list.filter(x => x.id !== id);
        if (!LIVE) localStorage.setItem(LS(uid), JSON.stringify(next));
        return next;
      });
      return true;
    } catch { toast("Couldn’t delete this chat. Try again.", "error"); return false; }
    finally { deleting.current.delete(id); }
  }
  return { chats, save, remove, deleting };
}

// Models disagree on math delimiters: normalise \[..\] and \(..\) to the $$ / $ that remark-math reads.
const normalizeMath = (t: string) => t
  .replace(/\\\[([\s\S]+?)\\\]/g, (_, m) => `\n$$\n${m.trim()}\n$$\n`)
  .replace(/\\\(([\s\S]+?)\\\)/g, (_, m) => `$${m.trim()}$`);

const Markdown = dynamic(() => import("./markdown"), { ssr: false, loading: () => <AnswerSkeleton /> });

function Answer({ text }: { text: string }) {
  return (
    <div className="prose-chat prose-ask">
      <Markdown text={normalizeMath(text)} />
    </div>
  );
}

function group(chats: Chat[]) {
  const today = new Date().toDateString();
  const g: [string, Chat[]][] = [["Today", []], ["Previous 7 days", []], ["Older", []]];
  for (const c of chats) {
    const d = new Date(c.updated_at);
    (d.toDateString() === today ? g[0][1] : Date.now() - d.getTime() < 7 * 86400_000 ? g[1][1] : g[2][1]).push(c);
  }
  return g.filter(([, l]) => l.length);
}

export default function Ask() {
  const { b, me } = useStore();
  const toast = useToast();
  const headers = useCallback(() => b.authHeaders(), [b]);
  const { chats, save, remove, deleting } = useChats(me?.id ?? "", headers);
  const [active, setActive] = useState<Chat | null>(null);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [providers, setProviders] = useState<{ id: string; label: string; model: string; up: boolean }[]>([]);
  // "auto" lets Hallway pick; anything else is a provider id the student chose (remembered on this device).
  const [choice, setChoice] = useState("auto");
  useEffect(() => { const v = localStorage.getItem(MODEL_KEY); if (v) setChoice(v); }, []);
  const pick = (v: string) => { setChoice(v); localStorage.setItem(MODEL_KEY, v); };
  const abort = useRef<AbortController | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const ta = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const load = new AbortController();
    fetch("/api/ask", { signal: load.signal }).then(r => r.json()).then(d => setProviders(d.providers ?? [])).catch(() => {});
    return () => { load.abort(); abort.current?.abort(); abort.current = null; };
  }, [me?.id]);
  function switchChat(next: Chat | null) {
    abort.current?.abort();
    abort.current = null;
    setBusy(false); setActive(next); setInput("");
  }
  async function deleteChat(id: string) {
    if (id === active?.id) {
      abort.current?.abort(); abort.current = null; setBusy(false);
    }
    if (await remove(id)) setActive(current => current?.id === id ? null : current);
  }
  const lastLen = active?.messages.at(-1)?.content.length;
  useEffect(() => { scroller.current?.scrollTo({ top: scroller.current.scrollHeight }); }, [active?.messages.length, lastLen]);
  useEffect(() => { const el = ta.current; if (el) { el.style.height = "auto"; el.style.height = Math.min(el.scrollHeight, 220) + "px"; } }, [input]);

  /** `from` = the chat to continue (regenerate passes the chat with the last Q+A removed, same id). */
  async function ask(q: string, from: Chat | null = active) {
    if (!q.trim() || busy || !me || (from && deleting.current.has(from.id))) return;
    const base: Chat = from ?? { id: crypto.randomUUID(), title: q.slice(0, 48), messages: [], updated_at: new Date().toISOString() };
    let chat: Chat = { ...base, messages: [...base.messages, { role: "user", content: q.trim() }, { role: "assistant", content: "" }], updated_at: new Date().toISOString() };
    setActive(chat); setInput(""); setBusy(true);
    const ctl = new AbortController(); abort.current = ctl;
    const chosen = choice !== "auto" && providers.some((p) => p.id === choice) ? choice : undefined;
    const patch = (fn: (m: Msg) => Msg) => { if (ctl.signal.aborted || ctl !== abort.current) return; chat = { ...chat, messages: [...chat.messages.slice(0, -1), fn(chat.messages.at(-1)!)] }; setActive(chat); };
    try {
      const res = await fetch("/api/ask", {
        method: "POST", signal: ctl.signal, headers: { "content-type": "application/json", ...headers() },
        body: askBody(chat.messages.slice(0, -1), chosen ?? pinOf(chat.messages.slice(0, -1))),
      });
      if (!res.ok) { const j = await res.json().catch(() => ({})); if (j.timeout && res.status === 400) announceTimeout(j.timeout, j.error ?? ""); patch((m) => ({ ...m, content: j.error ?? "Something went wrong.", error: true })); return; }
      const reader = res.body!.getReader(); const dec = new TextDecoder(); let buf = "";
      try { for (;;) {
        const { value, done } = await reader.read(); if (done) break;
        buf += dec.decode(value, { stream: true });
        const parts = buf.split("\n\n"); buf = parts.pop()!;
        for (const p of parts) {
          if (!p.startsWith("data: ")) continue;
          const e = JSON.parse(p.slice(6));
          if (e.type === "meta") patch((m) => ({ ...m, provider: e.provider + (e.web ? " · web" : "") }));
          if (e.type === "delta" || e.type === "notice") patch((m) => ({ ...m, content: m.content + e.text }));
          if (e.type === "error") patch((m) => ({ ...m, content: e.message, error: true }));
        }
      }
      } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
    } catch (e) { if ((e as Error).name !== "AbortError") patch((m) => ({ ...m, content: "Connection lost. Try again.", error: true })); }
    finally {
      if (abort.current === ctl) {
        setBusy(false); abort.current = null;
        const last = chat.messages.at(-1);
        if (!ctl.signal.aborted && last?.content && !last.error) void save(chat);
        ta.current?.focus();
      }
    }
  }

  const msgs = active?.messages ?? [];
  const anyUp = providers.some((p) => p.up);
  return (
    <Frame sidebar={
      <>
        <div className="h-12 px-3 flex items-center border-b border-line">
          <button onClick={() => { switchChat(null); ta.current?.focus(); }} className="btn btn-ghost w-full justify-start h-9"><Icon name="edit" size={14} />New chat</button>
        </div>
        <div className="flex-1 overflow-y-auto py-2">
          {group(chats).map(([label, list]) => (
            <div key={label} className="mb-3">
              <div className="label px-4 mb-1">{label}</div>
              {list.map((c) => (
                <div key={c.id} className={cx("group mx-2 h-10 md:h-8 px-2 rounded flex items-center text-[13.5px]", active?.id === c.id ? "bg-bg-3 text-fg" : "text-fg-2 hover:bg-bg-2")}>
                  <button className="flex-1 h-full truncate text-left" onClick={() => switchChat(c)}>{c.title}</button>
                  <button className="opacity-100 md:opacity-0 md:group-hover:opacity-100 focus-visible:opacity-100 p-2 -mr-1.5 rounded text-fg-3 hover:text-danger" aria-label="Delete chat" onClick={() => void deleteChat(c.id)}><Icon name="trash" size={13} /></button>
                </div>
              ))}
            </div>
          ))}
          {!chats.length && <p className="px-4 text-[12.5px] text-fg-3">Chats expire 14 days after your last saved reply.</p>}
        </div>
      </>
    }>
      <div className="h-12 shrink-0 px-3 sm:px-4 flex items-center gap-2 border-b border-line">
        <Icon name="ask" size={18} className="text-accent shrink-0" /><h1 className="font-semibold whitespace-nowrap">Hallway Help</h1>
        <select value={providers.some((p) => p.id === choice) ? choice : "auto"} onChange={(e) => pick(e.target.value)} aria-label="Choose AI model"
          className="ml-1 h-8 min-w-0 max-w-[55%] sm:max-w-[320px] truncate rounded-full border border-line-2 bg-bg-2 px-3 text-[12px] text-fg-2 hover:border-fg-3 focus:outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent/40 cursor-pointer"
          title={choice === "auto" ? "Hallway picks the best available model for each question" : "If this model is down, another one answers"}>
          <option value="auto">Auto (best available)</option>
          {providers.map((p) => <option key={p.id} value={p.id}>{p.label}{p.model ? ` · ${p.model}` : ""}{p.up ? "" : " (resting)"}</option>)}
        </select>
        <span className="ml-auto flex items-center gap-1.5 text-[12px] text-fg-3 shrink-0" role="status"><span className={cx("w-2 h-2 rounded-full", anyUp ? "bg-ok" : "bg-idle")} /><span className="hidden sm:inline">{anyUp ? "Ready" : "Checking…"}</span><span className="sr-only sm:hidden">{anyUp ? "Ready" : "Checking"}</span></span>
      </div>

      <div ref={scroller} className="flex-1 min-h-0 overflow-y-auto">
        {!msgs.length ? (
          <div className="min-h-full flex flex-col items-center justify-center px-4 sm:px-6 py-8">
            <h2 className="font-display text-[30px] sm:text-[44px] leading-none text-center">What are we <span className="italic text-accent">figuring out</span>, {me?.display_name.split(" ")[0]}?</h2>
            <p className="text-fg-3 text-[14px] mt-3 text-center max-w-md">Homework help, explanations, quiz practice. It shows the steps so you actually learn it.</p>
            <div className="grid sm:grid-cols-2 gap-2 mt-8 w-full max-w-[640px]">
              {STARTERS.map((s) => (
                <button key={s.t} onClick={() => ask(s.q)} disabled={busy || !me} className="text-left p-3.5 rounded-md border border-line hover:bg-bg-3 hover:border-line-2 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-accent">
                  <div className="font-medium text-[14px]">{s.t}</div><div className="text-fg-3 text-[13px]">{s.d}</div>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="max-w-[760px] mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6 sm:space-y-7" aria-live="polite">
            {msgs.map((m, i) => m.role === "user" ? (
              <div key={i} className="flex justify-end"><div className="max-w-[85%] break-words bg-bg-3 rounded-[18px] rounded-br-md px-4 py-2.5 whitespace-pre-wrap text-[15px]">{m.content}</div></div>
            ) : (
              <div key={i} className="flex gap-3.5">
                <div className="w-7 h-7 rounded-full bg-accent text-accent-ink grid place-items-center shrink-0 mt-0.5"><Icon name="ask" size={15} /></div>
                <div className="min-w-0 flex-1 text-[15px] leading-[1.65]">
                  {m.content ? (m.error ? <p className="text-danger" role="alert">{m.content}</p> : <Answer text={m.content} />) : <span className="flex gap-1 mt-2.5" role="status" aria-label="Thinking"><span className="typing-dot" /><span className="typing-dot [animation-delay:.15s]" /><span className="typing-dot [animation-delay:.3s]" /></span>}
                  {m.content && !m.error && !(busy && i === msgs.length - 1) && (
                    <div className="flex items-center gap-1 mt-2 text-fg-3">
                      <button className="p-2.5 rounded hover:bg-bg-3 hover:text-fg" title="Copy" aria-label="Copy" onClick={() => { void navigator.clipboard.writeText(m.content); toast("Copied"); }}><Icon name="copy" size={14} /></button>
                      {i === msgs.length - 1 && i > 0 && <button className="p-2.5 rounded hover:bg-bg-3 hover:text-fg" title="Try again" aria-label="Regenerate" onClick={() => { const q = msgs[i - 1].content; void ask(q, { ...active!, messages: msgs.slice(0, i - 1) }); }}><Icon name="reply" size={14} /></button>}
                      {m.provider && <span className="text-[11px] font-mono ml-1">{m.provider}</span>}
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="px-3 sm:px-6 pb-4">
        <form onSubmit={(e) => { e.preventDefault(); void ask(input); }} className="max-w-[760px] mx-auto rounded-[22px] border border-line-2 bg-bg-1 focus-within:border-fg-3 flex items-end gap-2 pl-4 sm:pl-5 pr-2 py-2">
          <textarea ref={ta} rows={1} value={input} onChange={(e) => setInput(e.target.value)} maxLength={QUESTION_MAX} autoFocus
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void ask(input); } }}
            placeholder="Ask anything — math, science, writing, languages…" aria-label="Ask Hallway Help"
            className="flex-1 bg-transparent resize-none outline-none py-1.5 text-[15px] leading-6 max-h-[220px] placeholder:text-fg-3" />
          {busy ? (
            <button type="button" onClick={() => abort.current?.abort()} className="w-10 h-10 sm:w-9 sm:h-9 rounded-full bg-fg text-bg grid place-items-center shrink-0" aria-label="Stop"><Icon name="stop" size={13} fill="currentColor" /></button>
          ) : (
            <button disabled={!input.trim()} className="w-10 h-10 sm:w-9 sm:h-9 rounded-full bg-accent text-accent-ink grid place-items-center shrink-0 disabled:opacity-30" aria-label="Send"><Icon name="send" size={15} /></button>
          )}
        </form>
        <p className="text-center text-[11.5px] leading-snug text-fg-3 mt-2 px-2">{input.length.toLocaleString()} / {QUESTION_MAX.toLocaleString()} characters · AI can be wrong. Check important answers, and follow your teacher&apos;s rules on AI use.</p>
      </div>
    </Frame>
  );
}
