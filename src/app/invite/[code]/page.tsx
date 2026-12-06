"use client";
import { use, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { StoreProvider, useStore } from "@/lib/store";

function Invite({ code }: { code: string }) {
  const { b, db, me } = useStore();
  const router = useRouter();
  const [err, setErr] = useState<string | null>(null);
  const [dead, setDead] = useState(false);
  const [remote, setRemote] = useState<{ valid: boolean; name?: string; description?: string } | null>(null);
  const inv = db.invites.find((i) => i.code === code.toLowerCase());
  const s = inv ? db.servers.find((x) => x.id === inv.server_id) : null;
  const lookup = b.ready && !inv && b.mode !== "demo";
  useEffect(() => {
    if (!lookup) return;
    let off = false;
    fetch(`/api/invite?code=${encodeURIComponent(code)}`).then((r) => r.json()).then((j) => { if (!off) setRemote(j); }).catch(() => { if (!off) setRemote({ valid: true }); });
    return () => { off = true; };
  }, [lookup, code]);
  if (!b.ready) return <main className="min-h-screen grid place-items-center p-6 text-fg-3 text-[13.5px]" role="status">Loading invite…</main>;
  // Demo mode holds every invite locally, so an unknown code is simply invalid. Live mode only lets members read
  // invites, so a non-member asks the server (/api/invite) whether the code works.
  if (lookup && !remote) return <main className="min-h-screen grid place-items-center p-6 text-fg-3 text-[13.5px]" role="status">Loading invite…</main>;
  const expired = !!inv && ((!!inv.expires_at && inv.expires_at < new Date().toISOString()) || (!!inv.max_uses && inv.uses >= inv.max_uses));
  if (dead || expired || (!inv && (b.mode === "demo" || remote?.valid === false)) || (inv && !s)) return (
    <main className="min-h-screen grid place-items-center p-6">
      <div className="w-full max-w-sm border border-line-2 rounded-md bg-bg-1 p-6 text-center">
        <h1 className="text-[22px] font-semibold tracking-tight">Invite invalid or expired</h1>
        <p className="text-fg-3 text-[13.5px] mt-2">{err ?? "This invite link doesn't work anymore. Ask whoever sent it for a new one."}</p>
        <Link href={me ? "/app" : "/"} className="btn btn-ghost w-full justify-center h-10 mt-5">{me ? "Back to Hallway" : "Go to Hallway"}</Link>
      </div>
    </main>
  );
  return (
    <main className="min-h-screen grid place-items-center p-6">
      <div className="w-full max-w-sm border border-line-2 rounded-md bg-bg-1 p-6 text-center">
        <p className="label mb-3">You&apos;ve been invited to</p>
        <h1 className="text-[24px] font-semibold tracking-tight break-words">{s?.name ?? remote?.name ?? "a Hallway server"}</h1>
        {(s?.description ?? remote?.description) && <p className="text-fg-3 text-[13.5px] mt-1">{s?.description ?? remote?.description}</p>}
        {err && <p role="alert" className="text-danger text-[13px] mt-3">{err}</p>}
        {me ? (
          <button className="btn btn-primary w-full justify-center h-10 mt-5" onClick={async () => { const r = await b.act({ type: "invite.use", code }); if (!r.ok) { setErr(r.error!); if (/invalid|expired|used up/i.test(r.error ?? "")) setDead(true); } else router.replace(`/app/s/${r.id}`); }}>Accept invite</button>
        ) : (
          <div className="mt-5 space-y-2"><Link href="/join" className="btn btn-primary w-full justify-center h-10">Create an account</Link><Link href="/login" className="btn btn-ghost w-full justify-center">Log in</Link>
            <p className="text-fg-3 text-[12px]">Then open this link again.</p></div>
        )}
      </div>
    </main>
  );
}
export default function Page({ params }: { params: Promise<{ code: string }> }) {
  const { code } = use(params);
  return <StoreProvider><Invite code={code} /></StoreProvider>;
}
