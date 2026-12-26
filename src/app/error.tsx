"use client";
import { useEffect } from "react";
export default function Error({ error, reset }: { error: Error; reset: () => void }) {
  useEffect(() => { void fetch("/api/client-error", { method: "POST", keepalive: true }).catch(() => {}); }, [error]);
  return (
    <main role="alert" className="min-h-screen grid place-items-center p-6"><div className="max-w-sm">
      <p className="label mb-2">Something tripped</p>
      <h1 className="font-display text-[36px] sm:text-[44px] leading-none italic mb-3">That page hit a wall.</h1>
      <p className="text-fg-3 mb-5">It&apos;s not you. Try again, and if it keeps happening, reload.</p>
      <button type="button" className="btn btn-primary" onClick={reset}>Try again</button>
    </div></main>
  );
}
