import type { ReactNode } from "react";

/**
 * Content max width 1280px, side padding 40px (handoff §Global shell). The 40px relaxes to
 * 24px below md — 40px of gutter on a 390px phone eats a fifth of the screen.
 */
export function Container({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={`mx-auto w-full max-w-[1280px] px-6 md:px-10 ${className}`}>
      {children}
    </div>
  );
}
