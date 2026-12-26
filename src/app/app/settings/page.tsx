"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useStore, LIVE } from "@/lib/store";
import { Frame } from "@/components/shell";
import { Avatar, cx, usePrefs, useToast } from "@/components/ui";
import { Field } from "@/components/field";
import type { DmPrivacy } from "@/lib/types";

const COLORS = ["#f5c542", "#f2a65a", "#e26d5c", "#7fb685", "#6fa8dc", "#c7a8f0", "#d9d3c4", "#9fd8cb"];
const ACCENTS = [undefined, "#7fb685", "#6fa8dc", "#e26d5c", "#c7a8f0"];
type Tab = "profile" | "privacy" | "appearance" | "notifications" | "data";

export default function Settings() {
  const { b, me } = useStore();
  const toast = useToast(); const router = useRouter();
  const [prefs, setPrefs] = usePrefs();
  const [exporting, setExporting] = useState(false);
  const [tab, setTab] = useState<Tab>("profile");
  const [f, setF] = useState(() => ({ display_name: me?.display_name ?? "", bio: me?.bio ?? "", pronouns: me?.pronouns ?? "", custom_status: me?.custom_status ?? "", avatar_color: me?.avatar_color ?? COLORS[0], banner_color: me?.banner_color ?? "#26241f" }));
  if (!me) return null;
  const save = async (patch: Parameters<typeof b.act>[0]) => { const r = await b.act(patch); if (!r.ok) toast(r.error!, "error"); else toast("Saved", "ok"); };
  const nav = (["profile", "privacy", "appearance", "notifications", "data"] as const);
  return (
    <Frame sidebar={
      <>
        <div className="h-12 px-4 flex items-center border-b border-line font-semibold">Settings</div>
        <nav aria-label="Settings sections" className="py-3">{nav.map((t) => <button key={t} aria-current={tab === t ? "page" : undefined} onClick={() => setTab(t)} className={cx("w-[calc(100%-16px)] mx-2 h-10 md:h-8 px-2 rounded text-left capitalize text-[14px]", tab === t ? "bg-bg-3 text-fg" : "text-fg-2 hover:bg-bg-2")}>{t === "data" ? "Your data" : t}</button>)}</nav>
      </>
    }>
      <div className="flex-1 overflow-y-auto">
        <div className="max-w-[640px] px-4 sm:px-8 py-6 sm:py-8">
          {tab === "profile" && (
            <div className="space-y-5">
              <h1 className="text-[22px] font-semibold tracking-tight">Profile</h1>
              <div className="rounded-md border border-line overflow-hidden">
                <div className="h-20" style={{ background: f.banner_color === "#26241f" ? `color-mix(in srgb, ${f.avatar_color} 35%, var(--bg-1))` : f.banner_color }} />
                <div className="px-4 pb-4 -mt-8 flex items-end gap-3"><div className="p-1 rounded-full bg-bg-2"><Avatar p={{ display_name: f.display_name || "?", avatar_color: f.avatar_color }} size={64} /></div>
                  <div className="pb-1"><div className="font-semibold">{f.display_name}</div><div className="text-fg-3 font-mono text-[12px]">@{me.username}</div></div></div>
              </div>
              <div><span className="text-[13px] font-medium text-fg-2 block mb-1.5">Avatar color</span>
                <div className="flex gap-2 flex-wrap">{COLORS.map((c) => <button key={c} aria-label={`Avatar color ${c}`} aria-pressed={f.avatar_color === c} onClick={() => setF({ ...f, avatar_color: c })} className="w-8 h-8 rounded-full" style={{ background: c, outline: f.avatar_color === c ? "2px solid var(--fg)" : undefined, outlineOffset: 2 }} />)}</div></div>
              <Field label="Display name"><input className="input" maxLength={32} value={f.display_name} onChange={(e) => setF({ ...f, display_name: e.target.value })} /></Field>
              <Field label="Pronouns" hint="optional"><input className="input" maxLength={20} value={f.pronouns} onChange={(e) => setF({ ...f, pronouns: e.target.value })} /></Field>
              <Field label="Status" hint="60 characters"><input className="input" maxLength={60} value={f.custom_status} placeholder="studying for the chem test" onChange={(e) => setF({ ...f, custom_status: e.target.value })} /></Field>
              <Field label="About me" hint={`${190 - f.bio.length} left`}><textarea className="input" rows={3} maxLength={190} value={f.bio} onChange={(e) => setF({ ...f, bio: e.target.value })} /></Field>
              <p className="text-[12.5px] text-fg-3">Don&apos;t put your full name, school, address or phone number in your profile.</p>
              <button className="btn btn-primary" disabled={!f.display_name.trim()} onClick={() => save({ type: "profile.update", patch: f })}>Save profile</button>
            </div>
          )}
          {tab === "privacy" && (
            <div className="space-y-6">
              <h1 className="text-[22px] font-semibold tracking-tight">Privacy & safety</h1>
              <div>
                <div className="font-medium mb-1" id="dm-priv">Who can send you direct messages</div>
                <p className="text-fg-3 text-[13px] mb-3">Friends-only is the default and what we recommend.</p>
                <div role="radiogroup" aria-labelledby="dm-priv">{([["friends", "Friends only"], ["everyone", "Anyone who shares a server with me"], ["nobody", "Nobody"]] as [DmPrivacy, string][]).map(([v, l]) => (
                  <label key={v} className={cx("flex items-center gap-3 px-3 min-h-11 py-2 rounded border mb-1.5 cursor-pointer focus-within:ring-2 focus-within:ring-accent/40", me.dm_privacy === v ? "border-accent bg-accent-soft" : "border-line hover:bg-bg-3")}>
                    <input type="radio" className="accent-[var(--accent)]" checked={me.dm_privacy === v} onChange={() => save({ type: "profile.update", patch: { dm_privacy: v } })} />{l}
                  </label>
                ))}</div>
              </div>
              <div className="border-t border-line pt-5">
                <div className="font-medium mb-1">Always on</div>
                <ul className="text-[13.5px] text-fg-2 space-y-1.5 list-disc pl-5">
                  <li>Slurs, explicit words and phone numbers / emails are blocked in every message.</li>
                  <li>Images are held for review before anyone else sees them, and photo location data is removed.</li>
                  <li>Links to unknown sites show a warning before opening.</li>
                  <li>Blocked people can&apos;t message you, and their messages are hidden everywhere.</li>
                </ul>
              </div>
              <div className="border-t border-line pt-5">
                <div className="font-medium mb-1">Strikes</div>
                <p className="text-[13.5px] text-fg-2">You have <b>{me.strikes}</b> strike{me.strikes === 1 ? "" : "s"}. 3 strikes means a 10-minute mute; 6 means 24 hours.</p>
              </div>
            </div>
          )}
          {tab === "appearance" && (
            <div className="space-y-6">
              <h1 className="text-[22px] font-semibold tracking-tight">Appearance</h1>
              <div><div className="font-medium mb-2">Theme</div>
                <div className="grid grid-cols-3 gap-2">{(["dark", "light", "contrast"] as const).map((t) => (
                  <button key={t} aria-pressed={prefs.theme === t} onClick={() => setPrefs({ theme: t })} className={cx("h-20 rounded-md border-2 p-2 text-left capitalize text-[13px] font-medium", prefs.theme === t ? "border-accent" : "border-line")}
                    style={{ background: { dark: "#12110e", light: "#f5f2ea", contrast: "#000" }[t], color: t === "light" ? "#1d1b16" : "#ede8dd" }}>{t === "contrast" ? "High contrast" : t}</button>
                ))}</div></div>
              <div><div className="font-medium mb-2">Accent</div>
                <div className="flex gap-2 flex-wrap">{ACCENTS.map((a) => <button key={a ?? "default"} aria-label={a ? `Accent ${a}` : "Hall pass yellow"} aria-pressed={prefs.accent === a} onClick={() => setPrefs({ accent: a })} className="w-9 h-9 rounded-full" style={{ background: a ?? "#f5c542", outline: prefs.accent === a ? "2px solid var(--fg)" : undefined, outlineOffset: 2 }} />)}</div></div>
              <Toggle label="Compact mode" hint="Smaller text, more messages on screen" on={prefs.compact} set={(v) => setPrefs({ compact: v })} />
              <Toggle label="Animations" hint="Turn off to save battery on older Chromebooks" on={prefs.motion} set={(v) => setPrefs({ motion: v })} />
            </div>
          )}
          {tab === "notifications" && (
            <div className="space-y-6">
              <h1 className="text-[22px] font-semibold tracking-tight">Notifications</h1>
              <Toggle label="Desktop notifications" hint="For DMs and @mentions while Hallway is in the background" on={prefs.notify} set={async (v) => {
                if (v && "Notification" in window && Notification.permission !== "granted" && (await Notification.requestPermission()) !== "granted") return toast("Notifications were blocked by the browser.", "error");
                setPrefs({ notify: v });
              }} />
              <p className="text-[13px] text-fg-3">Mute individual servers from the server name menu.</p>
            </div>
          )}
          {tab === "data" && (
            <div className="space-y-5">
              <h1 className="text-[22px] font-semibold tracking-tight">Your data</h1>
              <p className="text-fg-2 text-[14px]">We store your username, display name, birth year, profile, messages, and the servers you join. We never sell it and there are no ads in chat. See the <a className="underline" href="/privacy" target="_blank" rel="noopener noreferrer">Privacy Policy</a>.</p>
              <button className="btn btn-ghost" disabled={exporting} onClick={async () => {
                setExporting(true);
                const read = async (table: "messages" | "members") => {
                  const rows: unknown[] = [];
                  let cursor: string | null = null;
                  do {
                    if (b.meId !== me.id) throw new Error();
                    const params = new URLSearchParams({ table });
                    if (cursor) params.set("after",cursor);
                    const res = await fetch("/api/export?" + params, { headers:b.authHeaders(), signal:AbortSignal.timeout(20_000) });
                    if (!res.ok || b.meId !== me.id) throw new Error();
                    const page = await res.json();
                    rows.push(...page.rows);
                    cursor = page.next;
                  } while (cursor);
                  return rows;
                };
                try {
                  const [messages, servers] = LIVE ? await Promise.all([read("messages"),read("members")]) :
                    [b.db.messages.filter(m => m.author_id === me.id), b.db.members.filter(m => m.user_id === me.id)];
                  if (b.meId !== me.id) return;
                  const a = document.createElement("a");
                  a.href = URL.createObjectURL(new Blob([JSON.stringify({ profile:me,messages,servers },null,2)], { type:"application/json" }));
                  a.download = "hallway-data.json"; a.click();
                  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
                } catch { toast("Couldn’t finish the export. Please retry.", "error"); }
                finally { setExporting(false); }
              }}>{exporting ? "Preparing download…" : "Download my data"}</button>
              {!LIVE && (
                <div className="border-t border-line pt-5"><div className="font-medium mb-1">Demo mode</div>
                  <p className="text-fg-3 text-[13px] mb-3">Everything is stored in this browser. Reset to start over with fresh demo data.</p>
                  <button className="btn btn-danger" onClick={() => { localStorage.removeItem("hallway:db:v1"); localStorage.removeItem("hallway:me"); sessionStorage.clear(); router.replace("/"); setTimeout(() => location.reload(), 50); }}>Reset demo data</button></div>
              )}
              {LIVE && <p className="text-fg-3 text-[13px] border-t border-line pt-5">To delete your account, contact the site admin. A parent or guardian can also request deletion.</p>}
            </div>
          )}
        </div>
      </div>
    </Frame>
  );
}

function Toggle({ label, hint, on, set }: { label: string; hint?: string; on: boolean; set(v: boolean): void }) {
  return (
    <label className="flex items-center justify-between gap-4 sm:gap-6 cursor-pointer">
      <span><span className="block font-medium">{label}</span>{hint && <span className="block text-fg-3 text-[13px]">{hint}</span>}</span>
      <button type="button" role="switch" aria-checked={on} aria-label={label} onClick={(e) => { e.preventDefault(); set(!on); }} className={cx("w-10 h-6 rounded-full relative shrink-0 transition-colors", on ? "bg-accent" : "bg-bg-4")}>
        <span className={cx("absolute top-1 w-4 h-4 rounded-full transition-all", on ? "left-5 bg-accent-ink" : "left-1 bg-fg-2")} />
      </button>
    </label>
  );
}
