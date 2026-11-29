import Link from "next/link";
import { adoption } from "@/content/home";
import { Eyebrow } from "@/components/site/Eyebrow";
import { Section } from "@/components/site/Section";

/** Dark terminal card — Geist Mono 13.5px/1.9 on ink, per the handoff. */
function Terminal() {
  return (
    <div className="rounded-card bg-ink p-[26px] font-mono text-[13.5px] leading-[1.9] text-dark-text">
      {adoption.terminal.map((line, index) => {
        if (line.kind === "comment") {
          return (
            <div key={index} className="text-faint">
              {line.text}
            </div>
          );
        }

        if (line.kind === "output") {
          return (
            <div key={index} className="text-faint">
              {line.text}
            </div>
          );
        }

        return (
          <div key={index} className={line.spaced ? "mt-3.5" : undefined}>
            <span className="text-term-green">$</span> {line.text}
            <span className="text-term-amber">{line.arg}</span>
          </div>
        );
      })}
    </div>
  );
}

export function Adoption() {
  return (
    <Section space="xl" labelledBy="adoption-heading">
      <div className="grid grid-cols-1 items-center gap-12 mid:grid-cols-2 mid:gap-[72px]">
        <div>
          <Eyebrow className="mb-5">{adoption.eyebrow}</Eyebrow>
          <h2 id="adoption-heading" className="mb-4.5 text-sub font-[450]">
            {adoption.heading}
          </h2>
          <p className="mb-7 text-[17px] leading-[1.65] text-pretty text-body">
            {adoption.body}
          </p>
          <Link
            href={adoption.link.href}
            className="inline-block border-b border-ink/30 pb-[3px] text-[16px] transition-colors duration-150 hover:border-ink hover:text-black"
          >
            {adoption.link.label}
          </Link>
        </div>
        <Terminal />
      </div>
    </Section>
  );
}
