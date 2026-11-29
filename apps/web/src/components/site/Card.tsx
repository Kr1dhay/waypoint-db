import type { ReactNode } from "react";

/**
 * Raised card: #fbfaf8 on a 1px 8%-ink hairline, radius 14, hover lifts the border to 22%
 * over 0.2s. Border-colour only — the handoff is explicit that nothing moves or scales.
 */
export function Card({
  children,
  className = "",
  interactive = true,
  as: Tag = "div",
}: {
  children: ReactNode;
  className?: string;
  interactive?: boolean;
  as?: "div" | "li" | "article";
}) {
  return (
    <Tag
      className={[
        "rounded-card border border-ink/8 bg-raised",
        interactive ? "transition-colors duration-200 hover:border-ink/22" : "",
        className,
      ].join(" ")}
    >
      {children}
    </Tag>
  );
}

/** Bordered tile without the raised fill — the security 2×2 grid and the stat cells. */
export function Tile({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={`rounded-window border border-ink/10 ${className}`}>
      {children}
    </div>
  );
}

/**
 * A slot where a real asset is still missing. The handoff's wireframes use dashed boxes
 * with a mono caption naming the content; we keep that language rather than dropping in a
 * stock photo, so what is unfinished stays visibly unfinished.
 */
export function AssetSlot({
  caption,
  note,
  className = "",
  children,
}: {
  caption: string;
  note?: string;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <div
      className={`flex flex-col items-center justify-center gap-2 rounded-window border border-dashed border-ink/28 px-6 py-10 text-center ${className}`}
    >
      {children}
      <span className="micro text-[11px] text-faint">{caption}</span>
      {note ? <span className="text-[12px] text-faint/80">{note}</span> : null}
    </div>
  );
}
