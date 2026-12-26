"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { Captcha, CAPTCHA_SITE_KEY } from "@/components/captcha";
import { useStore, LIVE } from "@/lib/store";

export default function Login() {
  const { b, me } = useStore();
  const router = useRouter();
  const [id, setId] = useState(""); const [pw, setPw] = useState(""); const [remember, setRemember] = useState(false);
  const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false); const [show, setShow] = useState(false);
  const [token, setToken] = useState(""); const [reset, setReset] = useState(0);
  const onToken = useCallback((t: string) => setToken(t), []);
  useEffect(() => { if (me) router.replace("/app"); else if (b.ready && b.meId && !b.loadError) router.replace("/join"); }, [b.ready, b.meId, b.loadError, me, router]);

  async function go(e?: React.FormEvent) {
    e?.preventDefault(); setErr(null);
    if (LIVE && CAPTCHA_SITE_KEY && !token) return setErr("Please complete the check below.");
    setBusy(true);
    const r = await b.signIn(id, pw, token || undefined, remember);
    setBusy(false);
    // Same message for wrong email and wrong password, so accounts can't be enumerated.
    if (r) { setErr(LIVE ? "That email and password don't match." : r); setToken(""); setReset((n) => n + 1); } else router.replace("/app");
  }
  return (
    <div className="w-full max-w-[380px] space-y-5">
      <div><h1 className="text-[26px] font-semibold tracking-tight">Welcome back</h1></div>
      <form onSubmit={go} className="space-y-3">
        <input className="input" aria-label={LIVE ? "Email" : "Username"} placeholder={LIVE ? "Email" : "Username"} value={id} onChange={(e) => setId(e.target.value)} required autoComplete={LIVE ? "email" : "username"} autoCapitalize="none" spellCheck={false} />
        <div className="relative"><input className="input pr-16" type={show ? "text" : "password"} aria-label="Password" placeholder="Password" value={pw} onChange={(e) => setPw(e.target.value)} required autoComplete="current-password" /><button type="button" onClick={() => setShow((v) => !v)} aria-label={show ? "Hide password" : "Show password"} aria-pressed={show} className="absolute right-1 top-1/2 -translate-y-1/2 h-8 px-2.5 rounded text-[12px] text-fg-3 hover:text-fg">{show ? "Hide" : "Show"}</button></div>
        <label className="flex items-center gap-2 text-[13px] text-fg-2 select-none cursor-pointer">
          <input type="checkbox" className="accent-[var(--accent)] w-4 h-4" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
          Remember me for 90 days <span className="text-fg-3">(not on shared computers)</span>
        </label>
        {LIVE && <Captcha onToken={onToken} resetKey={reset} />}
        {err && <p role="alert" className="text-danger text-[13px]">{err}</p>}
        <button className="btn btn-primary w-full justify-center h-10" disabled={busy}>{busy ? "Logging in…" : "Log in"}</button>
      </form>
      <p className="text-[13px] text-fg-3 text-center">New here? <Link href="/join" className="text-fg underline">Create an account</Link></p>
    </div>
  );
}
