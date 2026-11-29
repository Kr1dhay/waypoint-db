/**
 * Global shell copy — brand, navigation, footer.
 *
 * Nav is deliberately small (handoff README §Overview): Product · Careers · Pricing in the
 * centre, Sign in · Contact · Download on the right. There are no other top-level pages.
 */

export const brand = {
  name: "Waypoint",
  tagline: "The agent-native database.",
  locations: "San Francisco · Berlin",
  legal: "© 2026 Waypoint Labs, Inc.",
} as const;

export type NavLink = { label: string; href: string };

/** Centre links. These point at real routes, never at homepage anchors. */
export const navLinks: NavLink[] = [
  { label: "Product", href: "/product" },
  { label: "Careers", href: "/careers" },
  { label: "Pricing", href: "/pricing" },
];

export const navActions = {
  signIn: { label: "Sign in", href: "/signin" },
  contact: { label: "Contact", href: "/contact" },
  download: { label: "Download", href: "/download" },
} as const;
