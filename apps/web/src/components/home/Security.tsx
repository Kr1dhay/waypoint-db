import { security } from "@/content/home";
import { Button } from "@/components/site/Button";
import { Eyebrow } from "@/components/site/Eyebrow";
import { Section } from "@/components/site/Section";

export function Security() {
  return (
    <Section space="xl" labelledBy="security-heading">
      <div className="grid grid-cols-1 items-center gap-12 rounded-panel border border-ink/8 bg-raised p-7 mid:grid-cols-[1fr_1.15fr] mid:gap-16 md:p-14">
        <div>
          <Eyebrow className="mb-5">{security.eyebrow}</Eyebrow>
          <h2 id="security-heading" className="mb-4 text-panel font-[450]">
            {security.heading}
          </h2>
          <p className="mb-6.5 text-[16.5px] leading-[1.65] text-body">
            {security.body}
          </p>
          <div className="flex flex-wrap items-center gap-2.5">
            <Button href={security.primary.href} variant="solid" size="md">
              {security.primary.label}
            </Button>
            <Button href={security.secondary.href} variant="outline" size="md">
              {security.secondary.label}
            </Button>
          </div>
        </div>

        <ul className="grid list-none grid-cols-1 gap-4 sm:grid-cols-2">
          {security.tiles.map((tile) => (
            <li
              key={tile.title}
              className="rounded-window border border-ink/10 p-[22px]"
            >
              <h3 className="mb-1.5 text-[15px] font-medium">{tile.title}</h3>
              <p className="text-[13.5px] leading-[1.55] text-muted">
                {tile.body}
              </p>
            </li>
          ))}
        </ul>
      </div>
    </Section>
  );
}
