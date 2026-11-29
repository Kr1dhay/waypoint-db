import type { ReactNode } from "react";
import { Eyebrow } from "./Eyebrow";
import { Section } from "./Section";

/**
 * Inner-page hero. Reuses the homepage type scale one step down (section rather than
 * display), which is what the handoff asks for: "Reuses homepage type scale; no new
 * components."
 */
export function PageHero({
  eyebrow,
  heading,
  sub,
  align = "left",
  children,
}: {
  eyebrow?: string;
  heading: string;
  sub?: string;
  align?: "left" | "center";
  children?: ReactNode;
}) {
  const centered = align === "center";

  return (
    <Section space="hero" labelledBy="page-heading">
      <div className={centered ? "text-center" : undefined}>
        {eyebrow ? (
          <Eyebrow className={`mb-5 ${centered ? "" : ""}`}>{eyebrow}</Eyebrow>
        ) : null}
        <h1
          id="page-heading"
          className={`text-section font-[450] ${centered ? "mx-auto max-w-[900px]" : "max-w-[860px]"}`}
        >
          {heading}
        </h1>
        {sub ? (
          <p
            className={`mt-5 text-[19px] leading-[1.6] text-pretty text-body ${
              centered ? "mx-auto max-w-[640px]" : "max-w-[640px]"
            }`}
          >
            {sub}
          </p>
        ) : null}
        {children ? (
          <div
            className={`mt-9 flex flex-wrap gap-3 ${centered ? "justify-center" : ""}`}
          >
            {children}
          </div>
        ) : null}
      </div>
    </Section>
  );
}
