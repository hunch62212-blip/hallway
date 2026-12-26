"use client";
import { useEffect } from "react";
/** Last resort: the root layout itself failed, so the site's styles may be missing. */
export default function GlobalError({ error }: { error: Error }) {
  useEffect(() => { void fetch("/api/client-error", { method: "POST", keepalive: true }).catch(() => {}); }, [error]);
  return (
    <html lang="en"><body style={{ fontFamily: "system-ui", padding: 32 }}>
      <h1>Hallway hit a problem.</h1>
      <p>It&apos;s not you. Reload the page to try again.</p>
      <button type="button" onClick={() => location.reload()}>Reload</button>
    </body></html>
  );
}
