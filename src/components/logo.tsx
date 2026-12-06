import { useId } from "react";

/** The Hallway mark: a hall pass. A tag with a lanyard slot and an H punched out of it. */
export function Mark({ size = 24, color = "var(--accent)" }: { size?: number; color?: string }) {
  const id = useId();
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden className="shrink-0">
      <defs>
        <mask id={id}>
          <rect width="64" height="64" fill="#fff" />
          <rect x="26" y="10" width="12" height="4.5" rx="2.25" fill="#000" />
          <path d="M22 25h6v10h8V25h6v28h-6V41h-8v12h-6z" fill="#000" />
        </mask>
      </defs>
      <rect x="13" y="3" width="38" height="58" rx="7" fill={color} mask={`url(#${id})`} />
    </svg>
  );
}

export function Logo({ size = 22 }: { size?: number }) {
  return (
    <span className="inline-flex items-center gap-2">
      <Mark size={size} />
      <span className="font-semibold tracking-[-0.03em]" style={{ fontSize: size * 0.72 }}>Hallway</span>
    </span>
  );
}
