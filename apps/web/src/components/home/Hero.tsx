import { hero } from "@/content/home";
import { Button } from "@/components/site/Button";
import { Section } from "@/components/site/Section";

export function Hero() {
  return (
    <Section space="hero" className="text-center">
      <h1 className="mx-auto mb-9 max-w-[1080px] text-display font-[450]">
        {hero.headline}
      </h1>
      <p className="mx-auto mb-11 max-w-[600px] text-[20px] leading-[1.5] text-pretty text-body">
        {hero.sub}
      </p>
      <div className="flex flex-wrap items-center justify-center gap-3">
        <Button href={hero.primary.href} variant="solid" size="lg">
          {hero.primary.label}
        </Button>
        <Button href={hero.secondary.href} variant="tint" size="lg">
          {hero.secondary.label}
        </Button>
      </div>
    </Section>
  );
}
