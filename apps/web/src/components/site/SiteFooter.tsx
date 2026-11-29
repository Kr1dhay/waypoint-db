import { brand } from "@/content/site";
import { Wordmark } from "./Wordmark";

/**
 * Top hairline, 48px/40px padding, space-between, bottom-aligned.
 * No link columns — the handoff omits them deliberately.
 */
export function SiteFooter() {
  return (
    <footer className="mt-auto border-t border-ink/10">
      <div className="mx-auto flex max-w-[1280px] flex-wrap items-end justify-between gap-10 px-6 py-12 md:px-10">
        <div>
          <Wordmark className="mb-3 gap-[9px]" />
          <p className="text-[14px] leading-[1.6] text-subtle">
            {brand.tagline}
            <br />
            {brand.locations}
          </p>
        </div>
        <p className="text-[13px] text-faint">{brand.legal}</p>
      </div>
    </footer>
  );
}
