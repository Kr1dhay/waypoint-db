"use client";

import { useId, useState } from "react";
import { PricingCards } from "@/components/home/PricingCards";
import type { Billing } from "@/content/pricing";
import { page } from "@/content/pricing";

/**
 * Monthly/annual toggle plus the tier cards. The only stateful thing on this page, so it's
 * the only part that ships JavaScript — the table and FAQ below stay server-rendered.
 *
 * Built as a radiogroup rather than a checkbox: there are two named options, and screen
 * reader users should hear which one is selected, not "toggle, pressed".
 */
export function PricingTiers() {
  const [billing, setBilling] = useState<Billing>("monthly");
  const groupId = useId();

  const options: { value: Billing; label: string }[] = [
    { value: "monthly", label: page.toggle.monthly },
    { value: "annual", label: page.toggle.annual },
  ];

  return (
    <>
      <div className="mb-12 flex flex-col items-center gap-3">
        <div
          role="radiogroup"
          aria-labelledby={groupId}
          className="inline-flex items-center gap-1 rounded-full border border-ink/14 p-1"
        >
          <span id={groupId} className="sr-only">
            Billing period
          </span>
          {options.map((option) => {
            const selected = billing === option.value;
            return (
              <button
                key={option.value}
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => setBilling(option.value)}
                className={`cursor-pointer rounded-full px-4 py-1.5 text-[14px] transition-colors duration-150 ${
                  selected
                    ? "bg-ink text-canvas"
                    : "text-body hover:bg-ink/5 hover:text-ink"
                }`}
              >
                {option.label}
              </button>
            );
          })}
        </div>
        <p
          className={`text-[13px] transition-colors duration-150 ${
            billing === "annual" ? "text-body" : "text-faint"
          }`}
        >
          {page.toggle.savingNote}
        </p>
      </div>

      <PricingCards billing={billing} />
    </>
  );
}
