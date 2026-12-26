"use client";
import { useEffect, useState } from "react";
import { useStore } from "@/lib/store";
import type { DB, Message } from "@/lib/types";
import { timeLabel } from "./ui";

type Counts = { reports: number; images: number };
export type Queue = {
  total?: number; users?: DB["profiles"]; audit?: DB["audit_log"]; messages?: Message[];
  reports?: DB["reports"]; images?: (Message & { attempts?: number })[];
  job?: { finished_at: string; deleted_count: number; oldest_remaining: string | null };
  critical?: number; stalled?: number; alerts?: {id:string;event:string;created_at:string;host:string;release:string}[];
};

export function useStaffCounts() {
  const { b, me, db } = useStore();
  const [counts,setCounts] = useState<Counts>({ reports:0, images:0 });
  useEffect(() => {
    if (!me?.is_admin || b.mode !== "live") return;
    const stop = new AbortController();
    const refresh = async () => {
      if (document.hidden) return;
      try {
        const r = await fetch("/api/admin/queue?tab=counts",{ headers:b.authHeaders(),signal:AbortSignal.any([stop.signal,AbortSignal.timeout(12_000)]) });
        if (r.ok && !stop.signal.aborted) setCounts(await r.json());
      } catch { /* Keep the last badge. The queue has a separate error state. */ }
    };
    void refresh();
    const timer = setInterval(refresh,60_000);
    window.addEventListener("hallway:staff",refresh);
    document.addEventListener("visibilitychange",refresh);
    return () => {
      clearInterval(timer); stop.abort();
      window.removeEventListener("hallway:staff",refresh);
      document.removeEventListener("visibilitychange",refresh);
    };
  },[b,me?.id,me?.is_admin]);
  return b.mode === "live" ? counts : {
    reports:db.reports.filter(r => r.status==="open").length,
    images:db.messages.filter(m => !m.deleted && m.image_status==="pending").length,
  };
}

export function useQueue(tab: string, q: string) {
  const { b,me } = useStore();
  const [page,setPage] = useState(0);
  const [change,setChange] = useState(0);
  const [view,setView] = useState<{key:string;error?:boolean;data?:Queue}>({key:""});
  const search = tab === "users" ? q : "";
  const enabled = b.mode === "live" && !!me?.is_admin && ["reports","images","audit","users","operations"].includes(tab);
  const key = JSON.stringify([me?.id,tab,page,search,change]);
  useEffect(() => {
    if (!enabled) return;
    const stop = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const params = new URLSearchParams({tab,page:String(page),q:search});
        const res = await fetch("/api/admin/queue?" + params,{headers:b.authHeaders(),signal:AbortSignal.any([stop.signal,AbortSignal.timeout(15_000)])});
        if (!res.ok) throw new Error();
        const data: Queue = await res.json();
        if (stop.signal.aborted) return;
        if (page && data.total !== undefined && data.total <= page*25) setPage(page-1);
        else setView({key,data});
      } catch { if (!stop.signal.aborted) setView({key,error:true}); }
    },search ? 250 : 0);
    return () => { clearTimeout(timer); stop.abort(); };
  },[enabled,tab,page,search,key,b]);
  const refresh = () => { setChange(x => x + 1); window.dispatchEvent(new Event("hallway:staff")); };
  const data = view.key === key ? view.data : undefined;
  const error = enabled && view.key === key && view.error;
  const loading = enabled && !data && !error;
  const nav = enabled && <div className="flex flex-wrap gap-2 items-center mb-3 text-sm">
    {loading && <span role="status">Loading…</span>}
    {error && <span role="alert" className="text-danger">Couldn’t load this view.</span>}
    <button className="btn btn-ghost h-8" disabled={loading} onClick={refresh}>{error ? "Retry" : "Refresh"}</button>
    {(data?.total ?? 0)>25 && <>
      <button className="btn btn-ghost h-8" disabled={page===0} onClick={() => setPage(page-1)}>Previous</button>
      <span>Page {page+1} of {Math.ceil(data!.total!/25)}</span>
      <button className="btn btn-ghost h-8" disabled={(page+1)*25>=data!.total!} onClick={() => setPage(page+1)}>Next</button>
    </>}
  </div>;
  return {data,enabled,refresh,nav,reset:() => setPage(0),loaded:!enabled || !!data};
}

export function CaseImage({ message, report = false }: { message: Message; report?: boolean }) {
  const { b } = useStore();
  const [url,setUrl] = useState<string | null | undefined>();
  useEffect(() => {
    if (b.mode === "demo") { setUrl(b.imageSrc(message,true)); return; }
    const controller = new AbortController();
    const reason = report ? "report" : "pending";
    fetch("/api/admin/image?" + new URLSearchParams({id:message.id,reason}), {
      headers:b.authHeaders(),signal:AbortSignal.any([controller.signal,AbortSignal.timeout(15_000)]),
    }).then(r => r.ok ? r.json() : null).then(d => { if (!controller.signal.aborted) setUrl(d?.url ?? null); })
      .catch(() => { if (!controller.signal.aborted) setUrl(null); });
    return () => controller.abort();
  },[b,message,report]);
  if (!url) return <p role="status" className="p-4 text-sm text-fg-3">{url === null ? "Preview unavailable. Refresh the queue." : "Loading preview…"}</p>;
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={url} onError={() => setUrl(null)} alt="Image under review" className="w-full max-h-64 object-contain bg-black" />;
}

export function Operations({data}:{data:Queue}) {
  const overdue = !data.job || Date.now()-Date.parse(data.job.finished_at)>15*60_000;
  return <>
    <h1 className="text-[22px] font-semibold">Operations</h1>
    <div className="my-4 text-sm space-y-2">
      <p className={overdue ? "text-danger":""}>Last maintenance {data.job ? timeLabel(data.job.finished_at) : "unavailable"} {overdue && "· Overdue"}</p>
      <p>{data.job?.deleted_count ?? 0} expired chats removed in the last sweep. Oldest remaining chat {data.job?.oldest_remaining ? timeLabel(data.job.oldest_remaining) : "none"}.</p>
      <p className={data.critical || data.stalled ? "text-danger":""}>{data.critical} critical reports older than 15 minutes · {data.stalled} stalled file removals</p>
    </div>
    <h2 className="font-semibold">Recent incidents</h2>
    {!data.alerts?.length && <p className="text-fg-3">No incidents recorded.</p>}
    {data.alerts?.map(a => <p key={a.id} className="border-b border-line py-2 text-sm break-words">
      {timeLabel(a.created_at)} · {a.event.replaceAll("_"," ")} · {a.host} · {a.release?.slice(0,8)} · {a.id}
    </p>)}
  </>;
}
