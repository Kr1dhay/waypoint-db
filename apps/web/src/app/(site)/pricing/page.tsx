import type { Metadata } from "next";
import { ClosingCta } from "@/components/home/ClosingCta";
import { ComparisonTable } from "@/components/pricing/ComparisonTable";
import { PricingTiers } from "@/components/pricing/PricingTiers";
import { Section } from "@/components/site/Section";
import { faq, page } from "@/content/pricing";

export const metadata: Metadata = {
  title: "Pricing",
  description: page.sub,
};

export default function PricingPage() {
  return (
    <>
      <Section space="hero" labelledBy="pricing-heading" className="text-center">
        <h1 id="pricing-heading" className="text-section font-[450]">
          {page.heading}
        </h1>
        <p className="mx-auto mt-5 max-w-[560px] text-[19px] leading-[1.6] text-pretty text-body">
          {page.sub}
        </p>
      </Section>

      <Section space="logos">
        <PricingTiers />
      </Section>

      <Section space="xl" labelledBy="comparison-heading">
        <h2 id="comparison-heading" className="mb-10 text-sub font-[450]">
          Compare plans
        </h2>
        <ComparisonTable />
      </Section>

      <Section space="xl" labelledBy="faq-heading">
        <h2 id="faq-heading" className="mb-10 text-sub font-[450]">
          {faq.heading}
        </h2>
        <ul className="grid list-none grid-cols-1 gap-6 mid:grid-cols-2">
          {faq.items.map((item) => (
            <li
              key={item.q}
              className="rounded-card border border-ink/8 bg-raised p-7"
            >
              <h3 className="mb-2.5 text-[16px] font-medium tracking-[-0.01em]">
                {item.q}
              </h3>
              <p className="text-[14.5px] leading-[1.65] text-body">{item.a}</p>
            </li>
          ))}
        </ul>
      </Section>

      <ClosingCta
        heading={["Start on the free tier."]}
        sub="One database, no card, no call. Move up when a second person needs the same query history."
        primary={{ label: "Download Waypoint →", href: "/download" }}
        secondary={{ label: "Contact sales →", href: "/contact" }}
      />
    </>
  );
}
