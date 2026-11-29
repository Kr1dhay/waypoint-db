import Link from "next/link";
import type { ButtonHTMLAttributes, ReactNode } from "react";

/**
 * The handoff's four button treatments. Per §Interactions: all hovers are 0.15s
 * colour/background transitions and **nothing moves or scales on hover**.
 *
 *   solid   #141412 → #000
 *   outline gains an rgba(20,20,18,0.05) fill
 *   tint    0.07 → 0.12 alpha
 *   light   on dark surfaces (the Team pricing card), fades to 88%
 */
type Variant = "solid" | "outline" | "tint" | "light";
type Size = "xs" | "sm" | "md" | "lg" | "block";

const variantClasses: Record<Variant, string> = {
  solid: "bg-ink text-canvas font-[450] hover:bg-black",
  outline: "border border-ink/14 text-ink hover:bg-ink/5",
  tint: "bg-ink/7 text-ink hover:bg-ink/12",
  light: "bg-canvas text-ink font-[450] hover:opacity-[.88]",
};

const sizeClasses: Record<Size, string> = {
  xs: "text-[14px] px-[15px] py-[7px]",
  sm: "text-[15px] px-5 py-2.5",
  md: "text-[14.5px] px-[22px] py-[11px]",
  lg: "text-[16px] px-[30px] py-[15px]",
  block: "text-[15px] px-4 py-3 w-full justify-center",
};

/**
 * Outline buttons carry a 1px border, so at the smallest size they lose a pixel of padding
 * to stay optically level with the solid pill beside them in the nav — which is exactly
 * what the spec does (6px 14px outline vs 7px 15px solid).
 */
const outlineXs = "text-[14px] px-[14px] py-[6px]";

function classesFor(variant: Variant, size: Size, className: string) {
  const sizing =
    variant === "outline" && size === "xs" ? outlineXs : sizeClasses[size];
  return [
    "inline-flex items-center gap-1.5 rounded-full whitespace-nowrap",
    "transition-colors duration-150 cursor-pointer",
    variantClasses[variant],
    sizing,
    className,
  ].join(" ");
}

type CommonProps = {
  variant?: Variant;
  size?: Size;
  children: ReactNode;
  className?: string;
};

type LinkProps = CommonProps & {
  href: string;
  external?: boolean;
};

type ActionProps = CommonProps &
  Omit<ButtonHTMLAttributes<HTMLButtonElement>, "className" | "children">;

export function Button({
  href,
  external,
  variant = "solid",
  size = "md",
  children,
  className = "",
}: LinkProps) {
  const classes = classesFor(variant, size, className);

  if (external) {
    return (
      <a href={href} target="_blank" rel="noreferrer" className={classes}>
        {children}
      </a>
    );
  }

  return (
    <Link href={href} className={classes}>
      {children}
    </Link>
  );
}

export function ActionButton({
  variant = "solid",
  size = "md",
  children,
  className = "",
  ...rest
}: ActionProps) {
  return (
    <button
      {...rest}
      className={`${classesFor(variant, size, className)} disabled:cursor-default disabled:opacity-55`}
    >
      {children}
    </button>
  );
}
