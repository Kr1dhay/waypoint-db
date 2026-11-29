"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import type { Filter } from "@/content/careers";
import { filters, noRoles, roles } from "@/content/careers";

/**
 * Client-side filtering over a static role list, per the handoff note ("Filters are
 * client-side"). Chips are a radiogroup — one selection at a time — and the list announces
 * its own count so the change is perceivable without sight.
 */
export function RoleFilter() {
  const [active, setActive] = useState<Filter>("All");

  const visible = useMemo(() => {
    if (active === "All") return roles;
    if (active === "Engineering" || active === "GTM") {
      return roles.filter((role) => role.team === active);
    }
    return roles.filter((role) => role.location === active);
  }, [active]);

  return (
    <>
      <div
        role="radiogroup"
        aria-label="Filter roles"
        className="mb-8 flex flex-wrap gap-2"
      >
        {filters.map((filter) => {
          const selected = active === filter;
          return (
            <button
              key={filter}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => setActive(filter)}
              className={`micro cursor-pointer rounded-full border px-3.5 py-1.5 text-[11px] transition-colors duration-150 ${
                selected
                  ? "border-ink bg-ink text-canvas"
                  : "border-ink/18 text-faint hover:border-ink/40 hover:text-body"
              }`}
            >
              {filter}
            </button>
          );
        })}
      </div>

      <p aria-live="polite" className="sr-only">
        {visible.length} {visible.length === 1 ? "role" : "roles"} shown
      </p>

      {visible.length > 0 ? (
        <ul className="list-none border-t border-ink/12">
          {visible.map((role) => (
            <li key={role.title} className="border-b border-ink/10">
              <Link
                href={role.href}
                className="group flex flex-wrap items-center justify-between gap-3 py-4 transition-colors duration-150"
              >
                <span className="text-[17px] tracking-[-0.015em] transition-colors duration-150 group-hover:text-black">
                  {role.title}
                </span>
                <span className="font-mono text-[12px] text-faint">
                  {role.locationLabel}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <div className="rounded-card border border-ink/8 bg-raised p-8">
          <h3 className="mb-2 text-[17px] font-medium">{noRoles.title}</h3>
          <p className="mb-4 text-[15px] leading-[1.6] text-body">{noRoles.body}</p>
          <Link
            href={noRoles.cta.href}
            className="inline-block border-b border-ink/30 pb-[3px] text-[15px] transition-colors duration-150 hover:border-ink hover:text-black"
          >
            {noRoles.cta.label}
          </Link>
        </div>
      )}
    </>
  );
}
