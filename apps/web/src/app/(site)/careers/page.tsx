import type { Metadata } from "next";
import { RoleFilter } from "@/components/careers/RoleFilter";
import { ClosingCta } from "@/components/home/ClosingCta";
import { AssetSlot } from "@/components/site/Card";
import { PageHero } from "@/components/site/PageHero";
import { Section } from "@/components/site/Section";
import { benefits, culture, hero, photo } from "@/content/careers";

export const metadata: Metadata = {
  title: "Careers",
  description: hero.sub,
};

export default function CareersPage() {
  return (
    <>
      <PageHero eyebrow={hero.eyebrow} heading={hero.heading} sub={hero.sub} />

      <Section space="mock">
        <AssetSlot
          caption={photo.caption}
          note={photo.note}
          className="min-h-[240px] bg-raised md:min-h-[320px]"
        />
      </Section>

      <Section space="lg" labelledBy="culture-heading">
        <h2 id="culture-heading" className="sr-only">
          How we work
        </h2>
        <ul className="grid list-none grid-cols-[repeat(auto-fit,minmax(260px,1fr))] gap-6">
          {culture.map((item) => (
            <li key={item.title}>
              <h3 className="mb-2.5 text-[17px] font-medium tracking-[-0.015em]">
                {item.title}
              </h3>
              <p className="text-[15px] leading-[1.6] text-body">{item.body}</p>
            </li>
          ))}
        </ul>
      </Section>

      <Section space="xl" labelledBy="roles-heading">
        <h2 id="roles-heading" className="mb-8 text-sub font-[450]">
          Open roles
        </h2>
        <RoleFilter />
      </Section>

      <Section space="xl" labelledBy="benefits-heading">
        <h2 id="benefits-heading" className="mb-10 text-sub font-[450]">
          {benefits.heading}
        </h2>
        <ul className="grid list-none grid-cols-[repeat(auto-fit,minmax(260px,1fr))] gap-6">
          {benefits.items.map((item) => (
            <li
              key={item.title}
              className="rounded-card border border-ink/8 bg-raised p-7"
            >
              <h3 className="mb-2 text-[15px] font-medium">{item.title}</h3>
              <p className="text-[13.5px] leading-[1.6] text-muted">{item.body}</p>
            </li>
          ))}
        </ul>
      </Section>

      <ClosingCta
        heading={["Not on the list?"]}
        sub="Tell us what you would build here. We read everything that comes in."
        primary={{ label: "Get in touch →", href: "/contact" }}
        secondary={{ label: "See the product →", href: "/product" }}
      />
    </>
  );
}
