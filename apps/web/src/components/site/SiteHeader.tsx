import Link from "next/link";
import { navActions } from "@/content/site";
import { Button } from "./Button";
import { MobileNav } from "./MobileNav";
import { NavLinks } from "./NavLinks";
import { Wordmark } from "./Wordmark";

/**
 * Sticky, translucent, 60px, blur only — no shadow and no bottom border (handoff
 * §Global shell, restated in §Interactions).
 *
 * The centre links are absolutely positioned so they centre against the viewport rather
 * than against whatever the two flanking groups happen to measure.
 */
export function SiteHeader() {
  return (
    <header className="sticky top-0 z-50 bg-canvas/82 backdrop-blur-[16px]">
      <nav
        aria-label="Primary"
        className="relative mx-auto flex h-[60px] max-w-[1280px] items-center px-6 md:px-10"
      >
        <Wordmark />

        <NavLinks
          className="absolute left-1/2 hidden -translate-x-1/2 items-center gap-[30px] text-[14px] mid:flex"
        />

        <div className="ml-auto flex items-center gap-1.5 text-[14px]">
          <Link
            href={navActions.signIn.href}
            className="hidden px-3 py-1.5 text-body transition-colors duration-150 hover:text-black mid:inline-flex"
          >
            {navActions.signIn.label}
          </Link>
          <Button
            href={navActions.contact.href}
            variant="outline"
            size="xs"
            className="hidden mid:inline-flex"
          >
            {navActions.contact.label}
          </Button>
          {/* Stays visible at every width, per the handoff's mobile nav rule. */}
          <Button href={navActions.download.href} variant="solid" size="xs">
            {navActions.download.label}
          </Button>
          <MobileNav />
        </div>
      </nav>
    </header>
  );
}
