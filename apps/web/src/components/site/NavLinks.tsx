"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { navLinks } from "@/content/site";

/**
 * Centre nav. Client-only because it needs the current path for `aria-current` — the rest
 * of the header stays a Server Component.
 *
 * These point at real pages (/product, /careers, /pricing), never at homepage anchors.
 */
export function NavLinks({
  className = "",
  itemClassName = "",
  onNavigate,
}: {
  className?: string;
  itemClassName?: string;
  onNavigate?: () => void;
}) {
  const pathname = usePathname();

  return (
    <div className={className}>
      {navLinks.map((link) => {
        const active = pathname === link.href || pathname.startsWith(`${link.href}/`);
        return (
          <Link
            key={link.href}
            href={link.href}
            onClick={onNavigate}
            aria-current={active ? "page" : undefined}
            className={`transition-colors duration-150 hover:text-black ${
              active ? "text-ink" : "text-body"
            } ${itemClassName}`}
          >
            {link.label}
          </Link>
        );
      })}
    </div>
  );
}
