export function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="flex justify-between mb-1.5"><span className="text-[13px] font-medium text-fg-2">{label}</span>{hint && <span className="text-[12px] text-fg-3">{hint}</span>}</span>
      {children}
    </label>
  );
}
