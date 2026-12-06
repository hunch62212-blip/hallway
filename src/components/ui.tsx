"use client";
import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import type { Profile } from "@/lib/types";
import { createPortal } from "react-dom";
import { Icon } from "./icons";

export const cx = (...c: (string | false | null | undefined | 0)[]) => c.filter(Boolean).join(" ");

export function initials(name: string) {
  const parts = name.trim().split(/\s+/);
  return (parts[0]?.[0] ?? "?").toUpperCase() + (parts[1]?.[0] ?? "").toUpperCase();
}

const STATUS_COLOR = { online: "var(--ok)", idle: "var(--idle)", dnd: "var(--danger)", invisible: "var(--fg-3)", offline: "var(--fg-3)" };
export function StatusDot({ status, ring = "var(--bg-1)", size = 10 }: { status: keyof typeof STATUS_COLOR; ring?: string; size?: number }) {
  return <span aria-hidden className="absolute -right-0.5 -bottom-0.5 rounded-full" style={{ width: size, height: size, background: STATUS_COLOR[status], boxShadow: `0 0 0 2.5px ${ring}` }} />;
}

export function Avatar({ p, size = 36, status, ring }: { p: Pick<Profile, "display_name" | "avatar_color"> | null | undefined; size?: number; status?: keyof typeof STATUS_COLOR; ring?: string }) {
  if (!p) return <div className="rounded-full bg-bg-4 shrink-0" style={{ width: size, height: size }} />;
  return (
    <div className="relative shrink-0 select-none" style={{ width: size, height: size }}>
      <div className="w-full h-full rounded-full grid place-items-center font-semibold"
        style={{ background: p.avatar_color, color: "#1a1712", fontSize: size * 0.38, letterSpacing: "-0.02em" }}>
        {initials(p.display_name)}
      </div>
      {status && <StatusDot status={status} ring={ring} size={Math.max(8, size * 0.28)} />}
    </div>
  );
}

const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';
export function Modal({ open, onClose, title, children, width = 440, footer }: { open: boolean; onClose: () => void; title?: ReactNode; children: ReactNode; width?: number; footer?: ReactNode }) {
  const titleId = useId();
  const box = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose); closeRef.current = onClose;
  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    const k = (e: KeyboardEvent) => {
      if (e.key === "Escape") { closeRef.current(); return; }
      if (e.key !== "Tab" || !box.current) return;
      const els = Array.from(box.current.querySelectorAll<HTMLElement>(FOCUSABLE));
      if (!els.length) { e.preventDefault(); box.current.focus(); return; }
      const first = els[0], last = els[els.length - 1], a = document.activeElement;
      if (e.shiftKey && (a === first || !box.current.contains(a))) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && (a === last || !box.current.contains(a))) { e.preventDefault(); first.focus(); }
    };
    window.addEventListener("keydown", k);
    // Move focus into the dialog unless a child (autoFocus) already took it.
    if (box.current && !box.current.contains(document.activeElement)) box.current.focus();
    return () => { window.removeEventListener("keydown", k); if (prev && document.contains(prev)) prev.focus(); };
  }, [open]);
  if (!open) return null;
  // Portaled to <body>: a modal opened from inside a contained element (e.g. a .msg-row with content-visibility) would otherwise be clipped to it.
  return createPortal(
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby={title ? titleId : undefined} aria-label={title ? undefined : "Dialog"} className="pop w-full max-h-[90vh] flex flex-col bg-bg-2 border border-line-2 rounded-md outline-none" style={{ maxWidth: width }}>
        {title && (
          <div className="flex items-center justify-between px-5 pt-4 pb-2">
            <h2 id={titleId} className="text-[17px] font-semibold tracking-tight">{title}</h2>
            <button onClick={onClose} className="text-fg-3 hover:text-fg p-2 -mr-2 rounded" aria-label="Close"><Icon name="x" /></button>
          </div>
        )}
        <div className="px-5 pb-5 overflow-y-auto">{children}</div>
        {footer && <div className="px-5 py-3 border-t border-line flex justify-end gap-2 bg-bg-1 rounded-b-md">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

/** Small anchored menu. Closes on outside click / Esc. */
export function Menu({ trigger, children, align = "right" }: { trigger: (open: () => void) => ReactNode; children: (close: () => void) => ReactNode; align?: "left" | "right" }) {
  const [o, setO] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!o) return;
    const h = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setO(false); };
    const k = (e: KeyboardEvent) => e.key === "Escape" && setO(false);
    document.addEventListener("mousedown", h); window.addEventListener("keydown", k);
    return () => { document.removeEventListener("mousedown", h); window.removeEventListener("keydown", k); };
  }, [o]);
  return (
    <div ref={ref} className="relative">
      {trigger(() => setO((v) => !v))}
      {o && <div role="menu" className={cx("pop absolute z-40 mt-1 min-w-48 py-1 bg-bg-2 border border-line-2 rounded-md shadow-[0_8px_24px_rgb(0_0_0/.35)]", align === "right" ? "right-0" : "left-0")}>{children(() => setO(false))}</div>}
    </div>
  );
}
export function MenuItem({ onClick, children, danger, icon }: { onClick: (e: ReactMouseEvent<HTMLButtonElement>) => void; children: ReactNode; danger?: boolean; icon?: Parameters<typeof Icon>[0]["name"] }) {
  return (
    <button role="menuitem" onClick={onClick} className={cx("w-full flex items-center gap-2.5 px-3 h-9 text-left text-[13.5px] hover:bg-bg-3", danger ? "text-danger" : "text-fg-2 hover:text-fg")}>
      {icon && <Icon name={icon} size={15} />}{children}
    </button>
  );
}

/* Toasts */
type Toast = { id: number; text: string; tone: "info" | "error" | "ok" };
const ToastCtx = createContext<(text: string, tone?: Toast["tone"]) => void>(() => {});
export function ToastHost({ children }: { children: ReactNode }) {
  const [list, setList] = useState<Toast[]>([]);
  const push = useCallback((text: string, tone: Toast["tone"] = "info") => {
    const id = Date.now() + Math.random();
    setList((l) => [...l.slice(-2), { id, text, tone }]);
    setTimeout(() => setList((l) => l.filter((t) => t.id !== id)), 4200);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="fixed top-4 left-1/2 -translate-x-1/2 z-[60] max-w-[calc(100vw-2rem)] flex flex-col gap-2 items-center pointer-events-none" aria-live="polite" role="status">
        {list.map((t) => (
          <div key={t.id} className="toast-in pointer-events-auto max-w-md px-3.5 py-2 rounded-md border bg-bg-2 text-[13.5px] flex items-center gap-2"
            style={{ borderColor: t.tone === "error" ? "var(--danger)" : t.tone === "ok" ? "var(--ok)" : "var(--line-2)" }}>
            {t.tone === "error" && <span aria-hidden className="w-1.5 h-1.5 rounded-full bg-danger shrink-0" />}{t.text}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}
export const useToast = () => useContext(ToastCtx);

/* Local UI preferences (theme, density, motion, notification mutes) */
export interface Prefs { theme: "dark" | "light" | "contrast"; compact: boolean; motion: boolean; accent?: string; muted: string[]; notify: boolean; }
const DEFAULT: Prefs = { theme: "dark", compact: false, motion: true, muted: [], notify: false };
export function usePrefs(): [Prefs, (p: Partial<Prefs>) => void] {
  const [p, setP] = useState<Prefs>(DEFAULT);
  useEffect(() => { try { setP({ ...DEFAULT, ...JSON.parse(localStorage.getItem("hallway:prefs") || "{}") }); } catch {} }, []);
  const update = useCallback((patch: Partial<Prefs>) => {
    setP((cur) => {
      const next = { ...cur, ...patch };
      localStorage.setItem("hallway:prefs", JSON.stringify(next));
      const d = document.documentElement;
      d.dataset.theme = next.theme; d.dataset.density = next.compact ? "compact" : "cozy"; d.dataset.motion = next.motion ? "on" : "off";
      if (next.accent) d.style.setProperty("--accent", next.accent); else d.style.removeProperty("--accent");
      return next;
    });
  }, []);
  return [p, update];
}

export function timeLabel(iso: string) {
  const d = new Date(iso), now = new Date();
  const t = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  if (d.toDateString() === now.toDateString()) return `Today ${t}`;
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return `Yesterday ${t}`;
  return d.toLocaleDateString([], { month: "short", day: "numeric" }) + " " + t;
}

export function Empty({ title, body, action }: { title: string; body: string; action?: ReactNode }) {
  return (
    <div className="h-full grid place-items-center p-6 sm:p-8">
      <div className="max-w-sm text-center">
        <div className="font-display text-[30px] sm:text-[34px] leading-none italic text-fg mb-2" role="heading" aria-level={2}>{title}</div>
        <p className="text-fg-3 text-[13.5px] mb-4">{body}</p>
        {action}
      </div>
    </div>
  );
}

/** Image that shows a skeleton until it has loaded, then fades in. Handles images that finished loading before hydration. */
export function FadeImg({ src, alt = "", className, wrapClass }: { src: string; alt?: string; className?: string; wrapClass?: string }) {
  const [loaded, setLoaded] = useState(false);
  const ref = useRef<HTMLImageElement>(null);
  useEffect(() => { if (ref.current?.complete && ref.current.naturalWidth) setLoaded(true); }, []);
  return (
    <div className={cx("sk !rounded-none", wrapClass)} style={loaded ? { background: "none" } : undefined}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img ref={ref} src={src} alt={alt} loading="lazy" decoding="async" onLoad={() => setLoaded(true)} onError={() => setLoaded(true)}
        className={cx("transition-opacity duration-300", loaded ? "opacity-100" : "opacity-0", className)} />
    </div>
  );
}
