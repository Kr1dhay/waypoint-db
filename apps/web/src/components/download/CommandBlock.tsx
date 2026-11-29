"use client";

import { useEffect, useState } from "react";
import { install } from "@/content/download";
import { usePlatform } from "@/lib/usePlatform";

/**
 * Install command with a copy button. The checksum is a visible placeholder — real
 * checksums are per-release and there is no release to hash yet.
 */
export function CommandBlock() {
  const detected = usePlatform();
  const [chosen, setChosen] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  // Derived rather than synced: the detected platform is the default, and picking a tab
  // overrides it. No effect, so no render-then-correct flash.
  const active =
    chosen ??
    (detected && install.tabs.some((tab) => tab.id === detected)
      ? detected
      : install.tabs[0].id);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1600);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const command =
    install.tabs.find((tab) => tab.id === active)?.command ?? install.tabs[0].command;

  async function copy() {
    try {
      await navigator.clipboard.writeText(command);
      setCopied(true);
    } catch {
      // Clipboard can be blocked by permissions; failing silently is better than an alert.
    }
  }

  return (
    <div className="overflow-hidden rounded-card border border-ink/10 bg-raised">
      <div
        role="tablist"
        aria-label="Install method"
        className="flex flex-wrap items-center gap-1 border-b border-ink/8 bg-inset px-2.5 py-2"
      >
        {install.tabs.map((tab) => {
          const selected = tab.id === active;
          return (
            <button
              key={tab.id}
              role="tab"
              type="button"
              aria-selected={selected}
              onClick={() => setChosen(tab.id)}
              className={`micro cursor-pointer rounded-full px-3 py-1 text-[10.5px] transition-colors duration-150 ${
                selected ? "bg-ink text-canvas" : "text-faint hover:text-ink"
              }`}
            >
              {tab.label}
            </button>
          );
        })}

        <button
          type="button"
          onClick={copy}
          className="ml-auto cursor-pointer rounded-full border border-ink/14 px-3 py-1 font-mono text-[11px] text-muted transition-colors duration-150 hover:bg-ink/5 hover:text-ink"
        >
          {copied ? install.copiedLabel : install.copyLabel}
        </button>
      </div>

      <div className="overflow-x-auto px-5 py-4">
        <code className="font-mono text-[13px] whitespace-pre text-ink-2">
          <span className="mr-2 text-string select-none">$</span>
          {command}
        </code>
      </div>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-ink/8 px-5 py-3">
        <span className="micro text-[10.5px] text-faint">
          {install.checksumLabel}
        </span>
        <span aria-hidden="true" className="font-mono text-[12px] text-ink/25">
          ————————————————————————
        </span>
        <span className="text-[12px] text-subtle">{install.checksumNote}</span>
      </div>
    </div>
  );
}
