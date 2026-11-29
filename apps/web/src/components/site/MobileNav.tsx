"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { navActions, navLinks } from "@/content/site";

const FOCUSABLE = 'a[href], button:not([disabled]), input, select, textarea';

/**
 * Mobile nav sheet. Per the handoff: "collapse centre links + Sign in/Contact into a
 * sheet; keep `Download` visible" — so Download stays in the header bar and never enters
 * this panel.
 *
 * Closes on Escape, on route change, and on outside click; traps Tab while open.
 */
export function MobileNav() {
  const [open, setOpen] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const pathname = usePathname();
  const panelId = useId();

  const close = useCallback(() => setOpen(false), []);

  // Close whenever the route changes, so the sheet never survives a navigation — including
  // browser back/forward, which an onClick handler on the links would miss.
  //
  // Adjusted during render rather than in an effect: React discards this render and redoes
  // it immediately with the new state, so the open sheet is never painted on the new route.
  const [renderedPath, setRenderedPath] = useState(pathname);
  if (renderedPath !== pathname) {
    setRenderedPath(pathname);
    setOpen(false);
  }

  useEffect(() => {
    if (!open) return;

    const previouslyFocused = document.activeElement as HTMLElement | null;
    panelRef.current?.querySelector<HTMLElement>(FOCUSABLE)?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
        return;
      }

      if (event.key !== "Tab") return;

      const nodes = panelRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE);
      if (!nodes || nodes.length === 0) return;

      const first = nodes[0];
      const last = nodes[nodes.length - 1];

      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", onKeyDown);
    const { overflow } = document.body.style;
    document.body.style.overflow = "hidden";

    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = overflow;
      previouslyFocused?.focus?.();
    };
  }, [open]);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={open ? "Close menu" : "Open menu"}
        className="mid:hidden -ml-1 flex size-9 cursor-pointer items-center justify-center rounded-full text-body transition-colors duration-150 hover:bg-ink/5 hover:text-ink"
      >
        <svg
          viewBox="0 0 16 16"
          aria-hidden="true"
          className="size-4 fill-none stroke-current"
          strokeWidth={1.5}
          strokeLinecap="round"
        >
          {open ? (
            <>
              <path d="M3.5 3.5l9 9" />
              <path d="M12.5 3.5l-9 9" />
            </>
          ) : (
            <>
              <path d="M2 4.5h12" />
              <path d="M2 11.5h12" />
            </>
          )}
        </svg>
      </button>

      {open ? (
        <>
          {/* Sits below the sheet but above the page; click-through closes. */}
          <div
            className="mid:hidden fixed inset-x-0 top-[60px] bottom-0 z-40 bg-ink/10"
            onClick={close}
            aria-hidden="true"
          />
          <div
            ref={panelRef}
            id={panelId}
            className="mid:hidden fixed inset-x-0 top-[60px] z-50 border-t border-ink/10 bg-canvas px-6 pt-2 pb-7"
          >
            <nav aria-label="Main">
              <ul className="flex flex-col">
                {navLinks.map((link) => {
                  const active =
                    pathname === link.href || pathname.startsWith(`${link.href}/`);
                  return (
                    <li key={link.href}>
                      <Link
                        href={link.href}
                        aria-current={active ? "page" : undefined}
                        className={`block border-b border-ink/8 py-3.5 text-[19px] tracking-[-0.02em] transition-colors duration-150 hover:text-black ${
                          active ? "text-ink" : "text-body"
                        }`}
                      >
                        {link.label}
                      </Link>
                    </li>
                  );
                })}
                <li>
                  <Link
                    href={navActions.signIn.href}
                    className="block border-b border-ink/8 py-3.5 text-[19px] tracking-[-0.02em] text-body transition-colors duration-150 hover:text-black"
                  >
                    {navActions.signIn.label}
                  </Link>
                </li>
                <li>
                  <Link
                    href={navActions.contact.href}
                    className="block py-3.5 text-[19px] tracking-[-0.02em] text-body transition-colors duration-150 hover:text-black"
                  >
                    {navActions.contact.label}
                  </Link>
                </li>
              </ul>
            </nav>
          </div>
        </>
      ) : null}
    </>
  );
}
