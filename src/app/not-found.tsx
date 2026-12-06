import Link from "next/link";
export default function NotFound() {
  return (
    <main className="min-h-screen grid place-items-center p-6"><div className="max-w-sm">
      <p className="label mb-2">404 · wrong door</p>
      <h1 className="font-display text-[36px] sm:text-[44px] leading-none italic mb-3">Nothing in this room.</h1>
      <p className="text-fg-3 mb-5">That page doesn&apos;t exist, or it moved.</p>
      <Link href="/app" className="btn btn-primary">Back to the hallway</Link>
    </div></main>
  );
}
