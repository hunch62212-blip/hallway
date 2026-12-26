"use client";
import { AppSkeleton } from "@/components/skeleton";
import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { StoreProvider, useStore } from "@/lib/store";
import { ToastHost } from "@/components/ui";
import { PlayerProvider } from "@/components/player";
import { Rail, QuickSwitcher } from "@/components/shell";
import { Notifier } from "@/components/notifier";
import { TimeoutPopup } from "@/components/timeout-popup";

function Gate({ children }: { children: React.ReactNode }) {
  const { b, me } = useStore();
  const router = useRouter();
  useEffect(() => { if (b.ready && !b.loadError && !me) router.replace(b.meId ? "/join" : "/login"); }, [b.ready, b.loadError, b.meId, me, router]);
  if (!b.ready || !me) return <AppSkeleton />;
  if (me.banned) return (
    <div className="h-screen grid place-items-center p-6" role="alert"><div className="max-w-md">
      <h1 className="font-display text-[40px] leading-none mb-3">This account is suspended.</h1>
      <p className="text-fg-2">It broke the Community Guidelines. If you think this is a mistake, contact the site admin.</p>
      <button className="btn btn-ghost mt-5" onClick={() => b.signOut()}>Log out</button>
    </div></div>
  );
  return <div key={me.id} className="contents">{children}</div>;
}

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <StoreProvider>
      <ToastHost>
        <PlayerProvider>
          <Gate>
            <div className="h-screen h-dvh flex overflow-hidden">
              <Rail />
              {children}
            </div>
            <QuickSwitcher />
            <Notifier />
            <TimeoutPopup />
          </Gate>
        </PlayerProvider>
      </ToastHost>
    </StoreProvider>
  );
}
