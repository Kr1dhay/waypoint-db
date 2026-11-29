import type { Metadata } from "next";
import Link from "next/link";
import { AppMock } from "@/components/home/AppMock";
import { ClosingCta } from "@/components/home/ClosingCta";
import { ArchitectureDiagram } from "@/components/product/ArchitectureDiagram";
import { BenchmarkPlaceholder } from "@/components/product/BenchmarkPlaceholder";
import { Button } from "@/components/site/Button";
import { Card } from "@/components/site/Card";
import { Eyebrow } from "@/components/site/Eyebrow";
import { PageHero } from "@/components/site/PageHero";
import { Section } from "@/components/site/Section";
import {
  benchmarks,
  closing,
  console as consoleContent,
  hero,
  hybrid,
  pillars,
  safety,
} from "@/content/product";

export const metadata: Metadata = {
  title: "Product",
  description: hero.sub,
};

const swatchColor = {
  ink: "bg-ink",
  keyword: "bg-keyword",
  string: "bg-string",
} as const;

export default function ProductPage() {
  return (
    <>
      <PageHero eyebrow={hero.eyebrow} heading={hero.heading} sub={hero.sub}>
        <Button href={hero.primary.href} variant="solid" size="lg">
          {hero.primary.label}
        </Button>
        <Button href={hero.secondary.href} variant="tint" size="lg">
          {hero.secondary.label}
        </Button>
      </PageHero>

      {/* Annotated console — the wireframe's screenshot slot, built from the real mock. */}
      <Section space="mock" contained={false} className="px-6 md:px-10">
        <AppMock />
      </Section>

      <Section space="lg" labelledBy="console-heading">
        <Eyebrow className="mb-5">{consoleContent.eyebrow}</Eyebrow>
        <h2 id="console-heading" className="mb-4 max-w-[760px] text-sub font-[450]">
          {consoleContent.heading}
        </h2>
        <p className="mb-12 max-w-[600px] text-[17px] leading-[1.65] text-pretty text-body">
          {consoleContent.sub}
        </p>
        <ol className="grid list-none grid-cols-[repeat(auto-fit,minmax(260px,1fr))] gap-6">
          {consoleContent.callouts.map((callout) => (
            <li key={callout.index}>
              <p className="micro mb-3 text-[11px] text-faint">{callout.index}</p>
              <h3 className="mb-2 text-[17px] font-medium tracking-[-0.015em]">
                {callout.title}
              </h3>
              <p className="text-[15px] leading-[1.6] text-body">{callout.body}</p>
            </li>
          ))}
        </ol>
      </Section>

      <Section space="xxl" labelledBy="engine-heading">
        <Eyebrow className="mb-5">{pillars.eyebrow}</Eyebrow>
        <h2 id="engine-heading" className="mb-4 max-w-[700px] text-section font-[450]">
          {pillars.heading}
        </h2>
        <p className="mb-16 max-w-[560px] text-[19px] text-pretty text-body">
          {pillars.sub}
        </p>
        <ul className="grid list-none grid-cols-[repeat(auto-fit,minmax(280px,1fr))] gap-6">
          {pillars.cards.map((card) => (
            <Card as="li" key={card.title} className="p-[30px]">
              <div
                aria-hidden="true"
                className={`mb-[22px] size-[30px] rounded-swatch ${swatchColor[card.swatch]}`}
              />
              <h3 className="mb-2.5 text-[18px] font-medium tracking-[-0.015em]">
                {card.title}
              </h3>
              <p className="text-[15px] leading-[1.6] text-body">{card.body}</p>
            </Card>
          ))}
        </ul>
      </Section>

      {/* Copy left / diagram right, per the wireframe. */}
      <Section space="xl" labelledBy="boundaries-heading">
        <div className="grid grid-cols-1 items-center gap-12 mid:grid-cols-2 mid:gap-[72px]">
          <div>
            <Eyebrow className="mb-5">{hybrid.eyebrow}</Eyebrow>
            <h2 id="boundaries-heading" className="mb-5 text-sub font-[450]">
              {hybrid.heading}
            </h2>
            {hybrid.body.map((paragraph) => (
              <p
                key={paragraph.slice(0, 24)}
                className="mb-4 text-[17px] leading-[1.65] text-pretty text-body last:mb-0"
              >
                {paragraph}
              </p>
            ))}
          </div>
          <ArchitectureDiagram />
        </div>
      </Section>

      <Section space="xl" labelledBy="safety-heading">
        <div className="rounded-panel border border-ink/8 bg-raised p-7 md:p-14">
          <Eyebrow className="mb-5">{safety.eyebrow}</Eyebrow>
          <h2 id="safety-heading" className="mb-4 max-w-[720px] text-panel font-[450]">
            {safety.heading}
          </h2>
          <p className="mb-10 max-w-[720px] text-[16.5px] leading-[1.65] text-body">
            {safety.body}
          </p>
          <ul className="grid list-none grid-cols-1 gap-4 sm:grid-cols-2">
            {safety.points.map((point) => (
              <li
                key={point.title}
                className="rounded-window border border-ink/10 p-[22px]"
              >
                <h3 className="mb-1.5 text-[15px] font-medium">{point.title}</h3>
                <p className="text-[13.5px] leading-[1.55] text-muted">
                  {point.body}
                </p>
              </li>
            ))}
          </ul>
        </div>
      </Section>

      {/* Chart left / copy right, per the wireframe. */}
      <Section space="xl" labelledBy="benchmarks-heading">
        <div className="grid grid-cols-1 items-center gap-12 mid:grid-cols-2 mid:gap-[72px]">
          <BenchmarkPlaceholder />
          <div className="mid:order-last">
            <Eyebrow className="mb-5">{benchmarks.eyebrow}</Eyebrow>
            <h2 id="benchmarks-heading" className="mb-5 text-sub font-[450]">
              {benchmarks.heading}
            </h2>
            <p className="mb-7 text-[17px] leading-[1.65] text-pretty text-body">
              {benchmarks.body}
            </p>
            <Link
              href={benchmarks.link.href}
              className="inline-block border-b border-ink/30 pb-[3px] text-[16px] transition-colors duration-150 hover:border-ink hover:text-black"
            >
              {benchmarks.link.label}
            </Link>
          </div>
        </div>
      </Section>

      <ClosingCta
        heading={[closing.heading]}
        sub={closing.sub}
        primary={closing.primary}
        secondary={closing.secondary}
      />
    </>
  );
}
