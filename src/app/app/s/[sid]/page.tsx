"use client";
import { use, useEffect } from "react";
import { useRouter } from "next/navigation";
import { useStore } from "@/lib/store";
import { channelsOf } from "@/lib/selectors";
import { Empty } from "@/components/ui";

export default function ServerIndex({ params }: { params: Promise<{ sid: string }> }) {
  const { sid } = use(params);
  const { db } = useStore();
  const router = useRouter();
  const first = channelsOf(db, sid).find((c) => c.kind === "text" && !c.mod_only) ?? channelsOf(db, sid)[0];
  useEffect(() => { if (first) router.replace(`/app/s/${sid}/${first.id}`); }, [first, sid, router]);
  return first ? <div role="status" className="flex-1 grid place-items-center text-fg-3 text-[13px]">Loading…</div> : <Empty title="Nothing here." body="This server doesn't exist or you're not a member." />;
}
