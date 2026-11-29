import { pillars } from "@/content/home";
import { Card } from "@/components/site/Card";
import { Section } from "@/components/site/Section";

const swatchColor = {
  ink: "bg-ink",
  keyword: "bg-keyword",
  string: "bg-string",
} as const;

export function Pillars() {
  return (
    <Section space="xxl" id="product" labelledBy="pillars-heading">
      <h2
        id="pillars-heading"
        className="mb-4 max-w-[700px] text-section font-[450]"
      >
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
  );
}
