import Link from "next/link";
import { brand } from "@/content/site";

/** 15×15 ink square at radius 4, gap 8, wordmark 15px/600 (handoff §Global shell). */
export function Wordmark({
  href = "/",
  className = "",
}: {
  href?: string | null;
  className?: string;
}) {
  const inner = (
    <>
      <span
        aria-hidden="true"
        className="block size-[15px] shrink-0 rounded-[4px] bg-ink"
      />
      {brand.name}
    </>
  );

  const classes = `inline-flex items-center gap-2 text-[15px] font-semibold tracking-[-0.01em] text-ink ${className}`;

  if (!href) {
    return <span className={classes}>{inner}</span>;
  }

  return (
    <Link href={href} className={classes}>
      {inner}
    </Link>
  );
}
