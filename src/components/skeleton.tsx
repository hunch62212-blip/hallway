"use client";
import { cx } from "./ui";

/** Base block. Size it with Tailwind classes; it carries the sweep animation. */
export const Sk = ({ className, round }: { className?: string; round?: boolean }) => <div aria-hidden className={cx("sk", round && "sk-round", className)} />;

const W = ["w-2/3", "w-1/2", "w-5/6", "w-1/3", "w-3/4", "w-2/5"];

/** Message rows shaped like the real ones (avatar, name line, 1-3 text lines). */
export function ChatSkeleton({ rows = 7 }: { rows?: number }) {
  return (
    <div className="flex-1 overflow-hidden px-4 py-4 flex flex-col justify-end gap-5" role="status" aria-label="Loading messages">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex gap-3 fade-in" style={{ animationDelay: `${i * 40}ms` }}>
          <Sk round className="w-9 h-9 shrink-0" />
          <div className="flex-1 space-y-2 pt-0.5">
            <div className="flex gap-2"><Sk className="h-3 w-24" /><Sk className="h-3 w-10 opacity-60" /></div>
            <Sk className={cx("h-3.5", W[i % W.length])} />
            {i % 3 === 0 && <Sk className={cx("h-3.5", W[(i + 2) % W.length])} />}
          </div>
        </div>
      ))}
    </div>
  );
}

/** Sidebar rows (channels, conversations). */
export function ListSkeleton({ rows = 8, avatar }: { rows?: number; avatar?: boolean }) {
  return (
    <div className="p-2 space-y-1.5" role="status" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-center gap-2.5 h-8 px-2">
          {avatar && <Sk round className="w-6 h-6 shrink-0" />}
          <Sk className={cx("h-3", W[i % W.length])} />
        </div>
      ))}
    </div>
  );
}

/** Cards in a grid (games, servers). */
export function GridSkeleton({ n = 12, ratio = "aspect-[4/3]" }: { n?: number; ratio?: string }) {
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(168px,1fr))] gap-4" role="status" aria-label="Loading">
      {Array.from({ length: n }, (_, i) => (
        <div key={i} className="fade-in" style={{ animationDelay: `${Math.min(i, 12) * 30}ms` }}>
          <Sk className={cx("w-full rounded-md", ratio)} />
          <div className="flex justify-between gap-3 mt-2"><Sk className="h-3 w-2/3" /><Sk className="h-3 w-1/5 opacity-60" /></div>
        </div>
      ))}
    </div>
  );
}

/** Page heading + a block of content. */
export function PageSkeleton() {
  return (
    <div className="p-8 max-w-3xl space-y-5" role="status" aria-label="Loading">
      <Sk className="h-3 w-20" />
      <Sk className="h-10 w-2/3" />
      <Sk className="h-9 w-full rounded-md" />
      <div className="space-y-3 pt-3">{[0, 1, 2, 3].map((i) => <Sk key={i} className="h-16 w-full rounded-md" />)}</div>
    </div>
  );
}

/** Whole-app shell: rail + sidebar + content. Shown while the account and servers load. */
export function AppSkeleton() {
  return (
    <div className="h-screen flex overflow-hidden" role="status" aria-label="Loading Hallway">
      <div className="w-[68px] shrink-0 flex flex-col items-center py-3 gap-2.5">
        <Sk className="w-11 h-11 rounded-[14px]" />
        <div className="w-8 h-px bg-line-2 my-0.5" />
        {[0, 1, 2, 3].map((i) => <Sk key={i} className="w-11 h-11 rounded-[16px]" />)}
      </div>
      <div className="w-60 shrink-0 bg-bg hidden sm:block"><div className="p-3"><Sk className="h-8 w-full rounded-md" /></div><ListSkeleton avatar /></div>
      <div className="flex-1 flex flex-col bg-bg-2 my-1.5 mr-1.5 rounded-[12px] border border-line overflow-hidden shadow-[var(--shadow)]"><div className="h-12 border-b border-line flex items-center px-4"><Sk className="h-4 w-32" /></div><ChatSkeleton /></div>
    </div>
  );
}

/** Answer text while the markdown renderer loads. */
export const AnswerSkeleton = () => <div className="space-y-2 py-1"><Sk className="h-3.5 w-full" /><Sk className="h-3.5 w-5/6" /><Sk className="h-3.5 w-2/3" /></div>;
