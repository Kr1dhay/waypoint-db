import { Button } from "@/components/site/Button";
import { SiteFooter } from "@/components/site/SiteFooter";
import { SiteHeader } from "@/components/site/SiteHeader";
import { SkipLink } from "@/components/site/SkipLink";

/**
 * Global 404. It renders under the root layout rather than the (site) group, so it brings
 * its own chrome.
 */
export default function NotFound() {
  return (
    <div className="flex min-h-screen flex-col">
      <SkipLink />
      <SiteHeader />
      <main
        id="main"
        className="flex flex-1 items-center justify-center px-6 py-32 text-center md:px-10"
      >
        <div className="max-w-[520px]">
          <p className="micro mb-6 text-[11px] text-faint">Error 404</p>
          <h1 className="mb-5 text-sub font-[450]">
            That page isn&apos;t in the schema.
          </h1>
          <p className="mb-9 text-[17px] leading-[1.65] text-pretty text-body">
            The link may be out of date, or the page may have moved. Everything the site has
            is reachable from the nav above.
          </p>
          <div className="flex flex-wrap justify-center gap-3">
            <Button href="/" variant="solid" size="md">
              Back to home →
            </Button>
            <Button href="/contact" variant="outline" size="md">
              Tell us what broke →
            </Button>
          </div>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
