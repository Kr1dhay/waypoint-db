import type { ReactNode } from "react";
import Link from "next/link";
import { brand, navActions } from "@/content/site";
import { SkipLink } from "@/components/site/SkipLink";
import { Wordmark } from "@/components/site/Wordmark";

/**
 * Auth shell. Handoff §4: "no marketing chrome, minimal nav (logo only + 'Contact')."
 */
export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col">
      <SkipLink />
      <header className="border-b border-ink/8">
        <div className="mx-auto flex h-[60px] max-w-[1280px] items-center px-6 md:px-10">
          <Wordmark />
          <Link
            href={navActions.contact.href}
            className="ml-auto text-[14px] text-body transition-colors duration-150 hover:text-black"
          >
            {navActions.contact.label}
          </Link>
        </div>
      </header>
      <main id="main" className="flex flex-1 flex-col">
        {children}
      </main>
      <div className="border-t border-ink/8">
        <p className="mx-auto max-w-[1280px] px-6 py-6 text-[13px] text-faint md:px-10">
          {brand.legal}
        </p>
      </div>
    </div>
  );
}
