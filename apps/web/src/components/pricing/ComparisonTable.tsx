import { Fragment } from "react";
import { comparison, tiers } from "@/content/pricing";

/**
 * "•" and "—" are decorative; each cell carries a text label for screen readers so the
 * table reads as included/not included rather than as punctuation.
 */
function Cell({ value }: { value: string }) {
  if (value === "•") {
    return (
      <>
        <span aria-hidden="true" className="text-ink">
          •
        </span>
        <span className="sr-only">Included</span>
      </>
    );
  }
  if (value === "—") {
    return (
      <>
        <span aria-hidden="true" className="text-faint">
          —
        </span>
        <span className="sr-only">Not included</span>
      </>
    );
  }
  return <span className="text-body">{value}</span>;
}

export function ComparisonTable() {
  return (
    // Wide content scrolls inside its own container; the page body never scrolls sideways.
    <div className="overflow-x-auto rounded-card border border-ink/10">
      <table className="w-full min-w-[680px] border-collapse text-left">
        <caption className="sr-only">Feature comparison across plans</caption>
        <thead>
          <tr className="bg-inset">
            <th
              scope="col"
              className="micro px-5 py-3 text-[11px] font-medium text-faint"
            >
              Feature
            </th>
            {tiers.map((tier) => (
              <th
                key={tier.id}
                scope="col"
                className="micro w-[15%] px-5 py-3 text-[11px] font-medium text-faint"
              >
                {tier.name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {comparison.map((group) => (
            <Fragment key={group.title}>
              <tr>
                <th
                  scope="colgroup"
                  colSpan={4}
                  className="border-t border-ink/10 bg-canvas px-5 pt-6 pb-2 text-[13px] font-medium text-ink"
                >
                  {group.title}
                </th>
              </tr>
              {group.rows.map((row) => (
                <tr key={row.feature} className="border-t border-ink/8">
                  <th
                    scope="row"
                    className="px-5 py-3 text-[14px] leading-[1.5] font-normal text-body"
                  >
                    {row.feature}
                  </th>
                  <td className="px-5 py-3 text-[14px]">
                    <Cell value={row.solo} />
                  </td>
                  <td className="px-5 py-3 text-[14px]">
                    <Cell value={row.team} />
                  </td>
                  <td className="px-5 py-3 text-[14px]">
                    <Cell value={row.enterprise} />
                  </td>
                </tr>
              ))}
            </Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );
}
