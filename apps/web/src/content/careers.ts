/**
 * Careers page copy. Wireframed only in the handoff ("Moved off the homepage — full page
 * with role list"), so the words are authored. Roles link to `#` — the ATS is not wired.
 */

export const hero = {
  eyebrow: "Careers",
  heading: "Small team, unusually high stakes.",
  sub: "We are building the layer that decides whether an agent is allowed to touch production data. Getting that wrong is not a bug report — it is an incident. We hire people who feel that.",
};

export const photo = {
  caption: "Team photo — SF office",
  note: "Asset pending",
};

export const culture = [
  {
    title: "Correctness is the product",
    body: "A query client that is right 98% of the time is not 2% worse than one that is always right — it is unusable, because you have to check everything anyway. We spend our time on the last two percent.",
  },
  {
    title: "Write it down first",
    body: "Design decisions land in a document before they land in code, and the reasoning stays in the repository next to what it explains. New engineers should be able to read why, not just what.",
  },
  {
    title: "Two offices, one clock",
    body: "San Francisco and Berlin overlap for four hours a day and we protect them. Outside that window, work is asynchronous by default and nobody is expected to be reachable.",
  },
];

export type Role = {
  title: string;
  team: "Engineering" | "GTM";
  location: "SF" | "Berlin" | "Remote";
  locationLabel: string;
  href: string;
};

export const filters = ["All", "Engineering", "GTM", "SF", "Berlin"] as const;
export type Filter = (typeof filters)[number];

export const roles: Role[] = [
  {
    title: "Staff Engineer, Query Engine",
    team: "Engineering",
    location: "SF",
    locationLabel: "San Francisco",
    href: "#",
  },
  {
    title: "Senior Engineer, Database Drivers",
    team: "Engineering",
    location: "Berlin",
    locationLabel: "Berlin",
    href: "#",
  },
  {
    title: "Engineer, Agent Evaluation",
    team: "Engineering",
    location: "SF",
    locationLabel: "San Francisco",
    href: "#",
  },
  {
    title: "Product Engineer, Desktop Client",
    team: "Engineering",
    location: "Berlin",
    locationLabel: "Berlin",
    href: "#",
  },
  {
    title: "Security Engineer",
    team: "Engineering",
    location: "Remote",
    locationLabel: "Remote · EU or US",
    href: "#",
  },
  {
    title: "Founding Solutions Architect",
    team: "GTM",
    location: "SF",
    locationLabel: "San Francisco",
    href: "#",
  },
  {
    title: "Enterprise Account Executive",
    team: "GTM",
    location: "SF",
    locationLabel: "San Francisco",
    href: "#",
  },
  {
    title: "Developer Advocate",
    team: "GTM",
    location: "Berlin",
    locationLabel: "Berlin",
    href: "#",
  },
];

export const benefits = {
  heading: "What you get",
  items: [
    {
      title: "Meaningful equity",
      body: "Four-year vesting with a ten-year exercise window, so leaving never costs you the work you did.",
    },
    {
      title: "Health, fully covered",
      body: "Medical, dental, and vision at 100% for you and your dependents in both regions.",
    },
    {
      title: "Real time off",
      body: "Twenty-eight days plus public holidays, with a four-week sabbatical at five years.",
    },
    {
      title: "Whatever you need to work",
      body: "Machine of your choice, a home-office budget, and the desk setup you actually want.",
    },
    {
      title: "Two weeks together",
      body: "The whole company meets in person twice a year, alternating between the two offices.",
    },
    {
      title: "Learning budget",
      body: "An annual allowance for conferences, courses, and books, with no approval theatre.",
    },
  ],
};

export const noRoles = {
  title: "Nothing open in that filter",
  body: "We still want to hear from you — send us something you have built.",
  cta: { label: "Get in touch →", href: "/contact" },
};
