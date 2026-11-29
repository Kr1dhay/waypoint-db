"use client";

import { useState } from "react";
import { ActionButton } from "@/components/site/Button";
import { hero, platforms, type PlatformId } from "@/content/download";
import { usePlatform } from "@/lib/usePlatform";

/**
 * Platform-detected primary button, with every other build one click away — the handoff's
 * note for this page.
 *
 * The detected platform is the default; picking one from the list overrides it and updates
 * the primary button, so the secondary list is real UI rather than decoration. The download
 * itself is scaffolded, like every other CTA on the site.
 */
export function DownloadCta() {
  const detected = usePlatform();
  const [chosen, setChosen] = useState<PlatformId | null>(null);

  const active = chosen ?? detected;
  const match = platforms.find((platform) => platform.id === active);
  const label = match
    ? `${hero.detectedPrefix} ${match.short} →`
    : `${hero.fallbackLabel} →`;

  return (
    <div className="flex flex-col items-center gap-6">
      <ActionButton variant="solid" size="lg" type="button">
        {label}
      </ActionButton>

      <ul className="flex list-none flex-wrap items-center justify-center gap-x-3.5 gap-y-2 font-mono text-[11.5px] text-faint">
        {platforms.map((platform, index) => (
          <li key={platform.id} className="flex items-center gap-3.5">
            <button
              type="button"
              aria-pressed={platform.id === active}
              onClick={() => setChosen(platform.id)}
              className={`cursor-pointer transition-colors duration-150 hover:text-ink ${
                platform.id === active ? "text-ink" : ""
              }`}
            >
              {platform.label}
            </button>
            {index < platforms.length - 1 ? (
              <span aria-hidden="true">·</span>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}
