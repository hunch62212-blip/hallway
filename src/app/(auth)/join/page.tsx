"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { Captcha, CAPTCHA_SITE_KEY } from "@/components/captcha";
import { useStore, LIVE } from "@/lib/store";
import { AGE_LOCK_KEY } from "@/lib/signup";
import { Field } from "@/components/field";

export default function Join() {
  const { b, me } = useStore();
  const router = useRouter();
  const completing = LIVE && !!b.meId && !me;
  const [f, setF] = useState({ display_name: "", username: "", birthdate: "", email: "", password: "", agree: false });
  const [err, setErr] = useState<string | null>(null); const [show, setShow] = useState(false);
  const [token, setToken] = useState(""); const [reset, setReset] = useState(0);
  const onToken = useCallback((t: string) => setToken(t), []);
  const [state, setState] = useState<"form" | "under13" | "email" | "busy">("form");

  useEffect(() => { if (me) router.replace("/app"); }, [me, router]);
  useEffect(() => {
    const lock = Number(localStorage.getItem(AGE_LOCK_KEY) || 0);
    if (lock > Date.now()) setState("under13");
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault(); setErr(null);
    if (!f.agree) return setErr("Please agree to the Terms and Community Guidelines.");
    if (LIVE && !completing && CAPTCHA_SITE_KEY && !token) return setErr("Please complete the check below.");
    setState("busy");
    const r = await b.signUp({ ...f, username: f.username.toLowerCase(), captchaToken: token || undefined });
    setF(current => ({ ...current, password: "", birthdate: "" }));
    setToken(""); setReset((n) => n + 1);
    if (r === "UNDER_13") { localStorage.setItem(AGE_LOCK_KEY, String(Date.now() + 24 * 3600_000)); return setState("under13"); }
    if (r === "CHECK_EMAIL") return setState("email");
    if (r) { setErr(r); return setState("form"); }
    router.replace("/app");
  }

  if (state === "under13") return (
    <div className="max-w-sm" role="status">
      <h1 className="font-display text-[34px] sm:text-[40px] leading-none mb-3">Not yet — but soon.</h1>
      <p className="text-fg-2">Hallway is for people 13 and older, so we can&apos;t create an account for you right now. We didn&apos;t save anything you typed.</p>
      <Link href="/" className="btn btn-ghost mt-6">Back to home</Link>
    </div>
  );
  if (state === "email") return (
    <div className="max-w-sm" role="status">
      <h1 className="font-display text-[34px] sm:text-[40px] leading-none mb-3">Check your inbox.</h1>
      <p className="text-fg-2">We sent a confirmation link to <b className="break-all">{f.email}</b>. Open it, then log in. Not there? Check spam.</p>
      <Link href="/login" className="btn btn-primary mt-6">Go to log in</Link>
    </div>
  );

  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value });
  return (
    <form onSubmit={submit} className="w-full max-w-[380px] space-y-4">
      <div>
        <h1 className="text-[26px] font-semibold tracking-tight">{completing ? "Finish your profile" : "Get your hall pass"}</h1>
        <p className="text-fg-3 text-[13.5px] mt-1">{completing ? "You’re signed in. Choose a username and confirm your age." : LIVE ? "Takes a minute." : "Preview build: accounts are stored on this device only."}</p>
      </div>
      <Field label="Display name"><input className="input" required maxLength={32} value={f.display_name} onChange={set("display_name")} placeholder="What friends call you" autoComplete="nickname" /></Field>
      <Field label="Username" hint="lowercase, 3–20 characters"><input className="input font-mono" required pattern="[a-zA-Z0-9_.]{3,20}" value={f.username} onChange={set("username")} placeholder="your_name" autoComplete="username" autoCapitalize="none" spellCheck={false} /></Field>
      {LIVE && !completing && <Field label="Email"><input className="input" type="email" required value={f.email} onChange={set("email")} autoComplete="email" /></Field>}
      {!completing && <Field label="Password" hint="10+ characters"><div className="relative"><input className="input pr-16" type={show ? "text" : "password"} required minLength={10} value={f.password} onChange={set("password")} autoComplete="new-password" /><button type="button" onClick={() => setShow((v) => !v)} aria-label={show ? "Hide password" : "Show password"} aria-pressed={show} className="absolute right-1 top-1/2 -translate-y-1/2 h-8 px-2.5 rounded text-[12px] text-fg-3 hover:text-fg">{show ? "Hide" : "Show"}</button></div></Field>}
      <Field label="Birthday" hint="only your birth year is saved"><input className="input" type="date" required autoComplete="bday" value={f.birthdate} onChange={set("birthdate")} max={new Date().toISOString().slice(0, 10)} /></Field>
      <label className="flex gap-2.5 items-start text-[13px] text-fg-2">
        <input type="checkbox" className="mt-0.5 accent-[var(--accent)]" checked={f.agree} onChange={set("agree")} />
        <span>I agree to the <Link href="/terms" className="underline" target="_blank">Terms</Link> and <Link href="/guidelines" className="underline" target="_blank">Community Guidelines</Link>, and I&apos;ll follow my school&apos;s rules.</span>
      </label>
      {LIVE && !completing && <Captcha onToken={onToken} resetKey={reset} />}
      {err && <p role="alert" className="text-danger text-[13px]">{err}</p>}
      <button className="btn btn-primary w-full justify-center h-10" disabled={state === "busy"}>{state === "busy" ? "Creating…" : completing ? "Finish setup" : "Create account"}</button>
      {completing ? <button type="button" className="btn btn-ghost" onClick={() => void b.signOut()}>Use another account</button> : <p className="text-[13px] text-fg-3 text-center">Already have one? <Link href="/login" className="text-fg underline">Log in</Link></p>}
    </form>
  );
}
