import { closing } from "@/content/home";
import { Button } from "@/components/site/Button";
import { Section } from "@/components/site/Section";

export function ClosingCta({
  heading,
  sub,
  primary,
  secondary,
  id,
}: {
  heading?: string[];
  sub?: string;
  primary?: { label: string; href: string };
  secondary?: { label: string; href: string };
  id?: string;
} = {}) {
  const lines = heading ?? closing.headlineLines;
  const body = sub ?? closing.sub;
  const cta1 = primary ?? closing.primary;
  const cta2 = secondary ?? closing.secondary;

  return (
    <Section space="closing" id={id} className="text-center">
      <h2 className="mb-5 text-closing font-[450]">
        {lines.map((line, index) => (
          <span key={line} className="block">
            {line}
            {index < lines.length - 1 ? <span className="sr-only"> </span> : null}
          </span>
        ))}
      </h2>
      <p className="mx-auto mb-10 max-w-[640px] text-[19px] text-pretty text-body">
        {body}
      </p>
      <div className="flex flex-wrap justify-center gap-3">
        <Button href={cta1.href} variant="solid" size="lg">
          {cta1.label}
        </Button>
        <Button href={cta2.href} variant="tint" size="lg">
          {cta2.label}
        </Button>
      </div>
    </Section>
  );
}
