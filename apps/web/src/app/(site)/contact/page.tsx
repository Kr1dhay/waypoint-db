import type { Metadata } from "next";
import { ContactForm } from "@/components/contact/ContactForm";
import { Eyebrow } from "@/components/site/Eyebrow";
import { Section } from "@/components/site/Section";
import { bullets, hero, logoStrip } from "@/content/contact";

export const metadata: Metadata = {
  title: "Contact",
  description: hero.sub,
};

export default function ContactPage() {
  return (
    <Section space="hero" className="pb-24 md:pb-32" labelledBy="contact-heading">
      <div className="grid grid-cols-1 gap-12 mid:grid-cols-[1fr_1.15fr] mid:gap-16">
        <div className="flex flex-col">
          <Eyebrow className="mb-5">{hero.eyebrow}</Eyebrow>
          <h1 id="contact-heading" className="mb-5 text-sub font-[450]">
            {hero.heading}
          </h1>
          <p className="mb-8 max-w-[460px] text-[17px] leading-[1.65] text-pretty text-body">
            {hero.sub}
          </p>

          <ul className="mb-12 flex list-none flex-col gap-3.5">
            {bullets.map((bullet) => (
              <li key={bullet} className="flex items-start gap-3">
                <span
                  aria-hidden="true"
                  className="mt-2 block size-[7px] shrink-0 rounded-full bg-ink"
                />
                <span className="text-[15px] leading-[1.6] text-body">{bullet}</span>
              </li>
            ))}
          </ul>

          <div className="mt-auto rounded-window border border-ink/10 p-5">
            <p className="micro mb-1 text-[10.5px] text-faint">
              {logoStrip.caption}
            </p>
            <p className="mb-4 text-[12.5px] text-subtle">{logoStrip.note}</p>
            <div aria-hidden="true" className="flex flex-wrap items-center gap-6">
              {logoStrip.slots.map((width, index) => (
                <span
                  key={index}
                  style={{ width }}
                  className="block h-[15px] rounded-[3px] bg-wire-hi"
                />
              ))}
            </div>
          </div>
        </div>

        <ContactForm />
      </div>
    </Section>
  );
}
