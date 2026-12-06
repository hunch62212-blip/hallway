import { GridSkeleton, Sk } from "@/components/skeleton";
export default function Loading() { return <div className="flex-1 min-w-0 overflow-y-auto bg-bg-2 p-6 space-y-5"><Sk className="h-44 w-full rounded-md" /><GridSkeleton n={18} /></div>; }
