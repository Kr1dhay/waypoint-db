import type { ReactNode } from "react";
import { Container } from "./Container";

/**
 * Section rhythm from the handoff: top paddings of 80/88/110/120/130px, and 150/140 for
 * the closing CTA. Each keeps a smaller mobile value — the desktop rhythm is tuned for a
 * 1280px canvas and reads as dead space on a phone.
 */
const spacing = {
  hero: "pt-[72px] md:pt-[110px]",
  mock: "pt-14 md:pt-[88px]",
  logos: "pt-14 md:pt-20",
  lg: "pt-20 md:pt-[110px]",
  xl: "pt-20 md:pt-[120px]",
  xxl: "pt-24 md:pt-[130px]",
  closing: "pt-[96px] pb-[88px] md:pt-[150px] md:pb-[140px]",
} as const;

export type SectionSpace = keyof typeof spacing;

export function Section({
  space = "lg",
  id,
  children,
  className = "",
  contained = true,
  labelledBy,
}: {
  space?: SectionSpace;
  id?: string;
  children: ReactNode;
  className?: string;
  /** Set false when the child needs to manage its own width (e.g. a full-bleed plinth). */
  contained?: boolean;
  labelledBy?: string;
}) {
  return (
    <section id={id} aria-labelledby={labelledBy} className={`${spacing[space]} ${className}`}>
      {contained ? <Container>{children}</Container> : children}
    </section>
  );
}
