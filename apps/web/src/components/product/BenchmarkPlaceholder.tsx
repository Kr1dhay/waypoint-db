import { benchmarks } from "@/content/product";

/** Neutral bars, no axis values — we have no benchmark data and will not invent one. */
const BARS = [46, 62, 38, 71, 54, 44];

export function BenchmarkPlaceholder() {
  return (
    <figure className="m-0 rounded-panel border border-ink/8 bg-raised p-6 md:p-8">
      <figcaption className="micro mb-6 text-[11px] text-faint">
        {benchmarks.note}
      </figcaption>
      <div aria-hidden="true" className="flex h-[170px] items-end gap-3">
        {BARS.map((height, index) => (
          <div
            key={index}
            style={{ height: `${height}%` }}
            className="flex-1 rounded-[3px] bg-wire"
          />
        ))}
      </div>
      <div aria-hidden="true" className="mt-3 flex gap-3">
        {BARS.map((_, index) => (
          <span key={index} className="h-[8px] flex-1 rounded-[3px] bg-wire-lo" />
        ))}
      </div>
    </figure>
  );
}
