import { statPlaceholderNote, stats } from "@/content/home";
import { Section } from "@/components/site/Section";

/**
 * Each cell carries its own 1px border and radius rather than being a 1px-gap divider grid
 * — the handoff calls that out specifically, because a divider grid leaves filled blocks
 * hanging when the row wraps.
 *
 * The labels describe what will be measured; the values are deliberately absent. Nothing
 * here asserts a number we have not earned.
 */
export function Numbers() {
  return (
    <Section space="lg">
      <h2 className="sr-only">Product metrics</h2>
      <ul className="grid list-none grid-cols-[repeat(auto-fit,minmax(210px,1fr))] gap-5">
        {stats.map((stat) => (
          <li
            key={stat.label}
            className="rounded-card border border-ink/10 px-7 py-[34px]"
          >
            <p className="micro mb-3 text-[10.5px] text-faint">
              {statPlaceholderNote}
            </p>
            <p
              aria-hidden="true"
              className="mb-2.5 text-stat font-[450] text-ink/25"
            >
              —
            </p>
            <p className="text-[14px] leading-[1.5] text-body">{stat.label}</p>
          </li>
        ))}
      </ul>
    </Section>
  );
}
