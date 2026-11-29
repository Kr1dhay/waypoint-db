import { logoWall } from "@/content/home";
import { Section } from "@/components/site/Section";

/**
 * There are no customers yet, so this renders neutral placeholder blocks in the geometry
 * real logos will occupy — not invented company names, and not the spec's "Trusted by data
 * teams at" caption, which would be a claim we cannot make.
 */
export function LogoWall() {
  return (
    <Section space="logos" labelledBy="logo-wall-caption">
      <p
        id="logo-wall-caption"
        className="micro mb-2 text-center text-[11px] text-faint"
      >
        {logoWall.caption}
      </p>
      <p className="mb-9 text-center text-[13px] text-subtle">{logoWall.note}</p>
      <ul className="mx-auto flex max-w-[960px] list-none flex-wrap items-center justify-center gap-x-16 gap-y-6">
        {logoWall.slots.map((width, index) => (
          <li key={index}>
            <span
              aria-hidden="true"
              style={{ width }}
              className="block h-[19px] rounded-[3px] bg-wire-hi"
            />
          </li>
        ))}
      </ul>
    </Section>
  );
}
