"use client";
import { useEffect, useState } from "react";
import { Modal } from "@/components/ui";

const label = (s: number) => (s >= 60 ? `${Math.round(s / 60)} minute${s >= 120 ? "s" : ""}` : `${s} second${s === 1 ? "" : "s"}`);

/** Pops up whenever the server times this user out (blocked word, flagged message, or messing with the AI). */
export function TimeoutPopup() {
  const [t, setT] = useState<{ seconds: number; reason: string; until: number } | null>(null);
  const [, tick] = useState(0);
  useEffect(() => {
    const on = (e: Event) => { const d = (e as CustomEvent<{ seconds: number; reason: string }>).detail; setT({ ...d, until: Date.now() + d.seconds * 1000 }); };
    window.addEventListener("hallway:timeout", on);
    return () => window.removeEventListener("hallway:timeout", on);
  }, []);
  useEffect(() => { if (!t) return; const i = setInterval(() => tick((n) => n + 1), 250); return () => clearInterval(i); }, [t]);
  if (!t) return null;
  const left = Math.max(0, Math.ceil((t.until - Date.now()) / 1000));
  const ai = t.seconds >= 60;
  return (
    <Modal open onClose={() => setT(null)} width={400} title={`You've been timed out for ${label(t.seconds)}`}
      footer={<button className="btn btn-primary min-w-[120px] justify-center" autoFocus onClick={() => setT(null)}>{left ? `OK (${left}s left)` : "OK"}</button>}>
      <div className="px-5 pb-2 space-y-2 text-[14px] text-fg-2" role="alert">
        <p>{ai ? "Trying to trick or mess with the AI isn't allowed." : "That message broke the Community Guidelines, so it wasn't sent."}</p>
        <p className="text-fg-3 text-[13px]">You can&apos;t send messages until the timer runs out. Moderators can see blocked messages, and repeat offences can get your account suspended.</p>
      </div>
    </Modal>
  );
}
