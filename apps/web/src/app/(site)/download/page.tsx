import type { Metadata } from "next";
import Link from "next/link";
import { CommandBlock } from "@/components/download/CommandBlock";
import { DownloadCta } from "@/components/download/DownloadCta";
import { Section } from "@/components/site/Section";
import { hero, install, notes, requirements, steps } from "@/content/download";

export const metadata: Metadata = {
  title: "Download",
  description: hero.sub,
};

export default function DownloadPage() {
  return (
    <>
      <Section space="hero" className="text-center" labelledBy="download-heading">
        <h1 id="download-heading" className="text-section font-[450]">
          {hero.heading}
        </h1>
        <p className="mx-auto mt-5 mb-10 max-w-[560px] text-[19px] leading-[1.6] text-pretty text-body">
          {hero.sub}
        </p>
        <DownloadCta />
      </Section>

      <Section space="lg" labelledBy="firstrun-heading">
        <h2 id="firstrun-heading" className="mb-10 text-sub font-[450]">
          Your first five minutes
        </h2>
        <ol className="grid list-none grid-cols-[repeat(auto-fit,minmax(260px,1fr))] gap-6">
          {steps.map((step) => (
            <li
              key={step.step}
              className="rounded-card border border-ink/8 bg-raised p-7"
            >
              <p className="micro mb-3.5 text-[10.5px] text-faint">{step.step}</p>
              <h3 className="mb-2 text-[17px] font-medium tracking-[-0.015em]">
                {step.title}
              </h3>
              <p className="text-[14.5px] leading-[1.6] text-body">{step.body}</p>
            </li>
          ))}
        </ol>
      </Section>

      <Section space="xl" labelledBy="install-heading">
        <div className="mx-auto max-w-[760px]">
          <h2 id="install-heading" className="mb-8 text-sub font-[450]">
            {install.heading}
          </h2>
          <CommandBlock />
          <p className="mt-5 flex flex-wrap gap-x-6 gap-y-2 text-[13.5px] text-body">
            <Link
              href={notes.href}
              className="border-b border-ink/25 pb-px transition-colors duration-150 hover:border-ink hover:text-black"
            >
              {notes.releaseLabel}
            </Link>
            <Link
              href={notes.href}
              className="border-b border-ink/25 pb-px transition-colors duration-150 hover:border-ink hover:text-black"
            >
              {notes.checksumsLabel}
            </Link>
          </p>
        </div>
      </Section>

      <Section space="xl" className="pb-28 md:pb-36" labelledBy="requirements-heading">
        <h2 id="requirements-heading" className="mb-10 text-sub font-[450]">
          {requirements.heading}
        </h2>
        <ul className="grid list-none grid-cols-[repeat(auto-fit,minmax(260px,1fr))] gap-6">
          {requirements.items.map((item) => (
            <li key={item.title}>
              <h3 className="mb-2 text-[16px] font-medium tracking-[-0.015em]">
                {item.title}
              </h3>
              <p className="text-[15px] leading-[1.6] text-body">{item.body}</p>
            </li>
          ))}
        </ul>
      </Section>
    </>
  );
}
