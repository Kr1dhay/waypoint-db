import { Button } from "@/components/site/Button";
import type { Billing } from "@/content/pricing";
import { tiers } from "@/content/pricing";

/**
 * The three tier cards. Presentational and shared: the homepage renders it at monthly,
 * the pricing page renders it from a client-side billing toggle.
 *
 * The CTA is pinned with `mt-auto` so all three align regardless of body length.
 */
export function PricingCards({ billing = "monthly" }: { billing?: Billing }) {
  return (
    <ul className="mx-auto grid max-w-[1080px] list-none grid-cols-[repeat(auto-fit,minmax(280px,1fr))] gap-6">
      {tiers.map((tier) => {
        const dark = tier.emphasis;
        return (
          <li
            key={tier.id}
            className={`flex flex-col gap-5 rounded-card p-8 ${
              dark
                ? "bg-ink text-dark-hi"
                : "border border-ink/8 bg-raised text-ink"
            }`}
          >
            <h3 className="text-[16px] font-medium">{tier.name}</h3>

            <p className="text-price font-[450]">
              {tier.price[billing]}
              {tier.unit ? (
                <span
                  className={`text-[15px] tracking-normal ${
                    dark ? "text-dark-muted" : "text-faint"
                  }`}
                >
                  {tier.unit[billing]}
                </span>
              ) : null}
            </p>

            <p
              className={`text-[14.5px] leading-[1.6] ${
                dark ? "text-dark-body" : "text-body"
              }`}
            >
              {tier.body}
            </p>

            <Button
              href={tier.cta.href}
              variant={dark ? "light" : "outline"}
              size="block"
              className="mt-auto"
            >
              {tier.cta.label}
            </Button>
          </li>
        );
      })}
    </ul>
  );
}
