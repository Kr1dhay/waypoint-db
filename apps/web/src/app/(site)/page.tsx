import { Adoption } from "@/components/home/Adoption";
import { AppMock } from "@/components/home/AppMock";
import { ClosingCta } from "@/components/home/ClosingCta";
import { Hero } from "@/components/home/Hero";
import { LogoWall } from "@/components/home/LogoWall";
import { Numbers } from "@/components/home/Numbers";
import { Pillars } from "@/components/home/Pillars";
import { PricingCards } from "@/components/home/PricingCards";
import { Security } from "@/components/home/Security";
import { Section } from "@/components/site/Section";
import { showLogoWall } from "@/content/home";
import { page as pricingPage } from "@/content/pricing";

export default function HomePage() {
  return (
    <>
      <Hero />

      {/* Full-bleed: the plinth manages its own 1280px width. */}
      <Section space="mock" contained={false} className="px-6 md:px-10">
        <AppMock />
      </Section>

      {showLogoWall ? <LogoWall /> : null}

      <Pillars />
      <Numbers />
      <Adoption />
      <Security />

      <Section space="xxl" id="pricing" labelledBy="home-pricing-heading">
        <h2
          id="home-pricing-heading"
          className="mb-14 text-center text-section font-[450]"
        >
          {pricingPage.heading}
        </h2>
        <PricingCards billing="monthly" />
      </Section>

      <ClosingCta id="download" />
    </>
  );
}
