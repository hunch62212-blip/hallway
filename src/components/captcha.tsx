"use client";
import { useEffect, useRef } from "react";

/** Cloudflare Turnstile. Supabase Auth verifies the token (Auth → Attack Protection, where the secret key lives).
 *  The site key is public. Set NEXT_PUBLIC_TURNSTILE_SITE_KEY="" to turn the widget off, e.g. with a local Supabase. */
export const CAPTCHA_SITE_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? "0x4AAAAAAG8uTGOfFb1vMiwh";

type TS = { render(el: HTMLElement, o: object): string; reset(id?: string): void; remove(id: string): void };
declare global { interface Window { turnstile?: TS } }

export function Captcha({ onToken, resetKey }: { onToken(t: string): void; resetKey?: number }) {
  const ref = useRef<HTMLDivElement>(null), wid = useRef<string | null>(null);
  useEffect(() => {
    if (!CAPTCHA_SITE_KEY || !ref.current) return;
    const mount = () => {
      if (!window.turnstile || !ref.current || wid.current) return;
      wid.current = window.turnstile.render(ref.current, { sitekey: CAPTCHA_SITE_KEY, callback: onToken, "expired-callback": () => onToken(""), theme: "auto" });
    };
    if (window.turnstile) mount();
    else if (!document.getElementById("cf-turnstile")) {
      const s = document.createElement("script");
      s.id = "cf-turnstile"; s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"; s.async = true; s.onload = mount;
      document.head.appendChild(s);
    } else document.getElementById("cf-turnstile")!.addEventListener("load", mount);
    return () => { if (wid.current && window.turnstile) window.turnstile.remove(wid.current); wid.current = null; };
  }, [onToken]);
  useEffect(() => { if (resetKey && wid.current) window.turnstile?.reset(wid.current); }, [resetKey]);
  return CAPTCHA_SITE_KEY ? <div ref={ref} className="min-h-[65px]" /> : null;
}
