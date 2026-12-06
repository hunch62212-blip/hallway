import { Sk } from "@/components/skeleton";
export default function Loading() { return <div className="flex-1 min-w-0 overflow-y-auto bg-bg-2 p-4 sm:p-6 space-y-4" role="status" aria-label="Loading"><Sk className="h-10 w-64 rounded-md" /><Sk className="aspect-video w-full max-w-3xl rounded-md" /><Sk className="h-9 w-full max-w-xl rounded-md" /></div>; }
