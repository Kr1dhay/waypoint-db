import type { ReactNode } from "react";

/** Eyebrow: 13px uppercase, 0.08em tracking, faint. Sans, not mono (handoff §Typography). */
export function Eyebrow({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <p
      className={`text-[13px] uppercase tracking-[0.08em] text-faint ${className}`}
    >
      {children}
    </p>
  );
}
