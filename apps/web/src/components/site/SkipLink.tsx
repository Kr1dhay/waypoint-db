/**
 * Visually hidden until focused. Not in the handoff, but a seven-page site with a sticky
 * header is exactly the case where keyboard users need it.
 */
export function SkipLink() {
  return (
    <a
      href="#main"
      className="sr-only rounded-full bg-ink px-4 py-2 text-[14px] text-canvas focus:not-sr-only focus:absolute focus:top-3 focus:left-3 focus:z-[60]"
    >
      Skip to content
    </a>
  );
}
