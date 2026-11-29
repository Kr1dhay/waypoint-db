/**
 * Pricing — shared by the homepage section and the /pricing page.
 *
 * Tier copy is verbatim from the handoff. The comparison table below it is authored, and
 * every row in it is a capability the desktop client actually ships (see apps/desktop):
 * the six driver adapters, the approval gate, safety mode, the dataframe tools, chart
 * export, and safeStorage-encrypted credentials.
 */

export type Billing = "monthly" | "annual";

export type Tier = {
  id: "solo" | "team" | "enterprise";
  name: string;
  price: Record<Billing, string>;
  unit?: Record<Billing, string>;
  body: string;
  cta: { label: string; href: string };
  emphasis: boolean;
};

export const tiers: Tier[] = [
  {
    id: "solo",
    name: "Solo",
    price: { monthly: "Free", annual: "Free" },
    body: "One database, 5GB, community support. For evaluation and side projects.",
    cta: { label: "Download", href: "/download" },
    emphasis: false,
  },
  {
    id: "team",
    name: "Team",
    price: { monthly: "$40", annual: "$32" },
    unit: { monthly: " /user/mo", annual: " /user/mo, billed annually" },
    body: "Unlimited databases, shared query history, role-aware agents, SSO.",
    cta: { label: "Start free trial", href: "/signin" },
    emphasis: true,
  },
  {
    id: "enterprise",
    name: "Enterprise",
    price: { monthly: "Custom", annual: "Custom" },
    body: "Self-hosted or VPC, HIPAA, audit exports, dedicated support engineer.",
    cta: { label: "Contact sales", href: "/contact" },
    emphasis: false,
  },
];

export const page = {
  eyebrow: "Pricing",
  heading: "Pricing",
  sub: "Start free on a single database. Move to Team when more than one person needs the same query history.",
  toggle: {
    monthly: "Monthly",
    annual: "Annual",
    savingNote: "2 months free",
  },
};

export type ComparisonRow = {
  feature: string;
  solo: string;
  team: string;
  enterprise: string;
};

export type ComparisonGroup = {
  title: string;
  rows: ComparisonRow[];
};

/** "—" reads as "not included"; "•" as included. Both get an accessible label in the UI. */
export const comparison: ComparisonGroup[] = [
  {
    title: "Connect",
    rows: [
      {
        feature: "MySQL, MariaDB, PostgreSQL, Redshift, SQLite, Snowflake",
        solo: "•",
        team: "•",
        enterprise: "•",
      },
      { feature: "Saved connections", solo: "1", team: "Unlimited", enterprise: "Unlimited" },
      {
        feature: "Credentials encrypted with the OS keychain",
        solo: "•",
        team: "•",
        enterprise: "•",
      },
      { feature: "TLS / require-SSL connections", solo: "•", team: "•", enterprise: "•" },
      { feature: "Self-hosted or in-VPC deployment", solo: "—", team: "—", enterprise: "•" },
    ],
  },
  {
    title: "Query",
    rows: [
      { feature: "Dialect-aware SQL editor", solo: "•", team: "•", enterprise: "•" },
      { feature: "Schema browser and ERD diagram", solo: "•", team: "•", enterprise: "•" },
      { feature: "Sort and filter results in place", solo: "•", team: "•", enterprise: "•" },
      { feature: "Result row ceiling", solo: "10,000", team: "10,000", enterprise: "Configurable" },
      { feature: "CSV, .sql, and chart export", solo: "•", team: "•", enterprise: "•" },
      { feature: "Shared query history", solo: "—", team: "•", enterprise: "•" },
    ],
  },
  {
    title: "Agent",
    rows: [
      { feature: "Natural language to SQL", solo: "•", team: "•", enterprise: "•" },
      { feature: "Approval required before any query runs", solo: "•", team: "•", enterprise: "•" },
      { feature: "Read-only and write classification", solo: "•", team: "•", enterprise: "•" },
      { feature: "Safety mode blocking destructive statements", solo: "•", team: "•", enterprise: "•" },
      { feature: "Dataframe inspection tools", solo: "•", team: "•", enterprise: "•" },
      { feature: "Generated charts", solo: "•", team: "•", enterprise: "•" },
      { feature: "Bring your own model key", solo: "•", team: "•", enterprise: "•" },
      { feature: "Managed model access", solo: "—", team: "•", enterprise: "•" },
      { feature: "Role-aware agent scoping", solo: "—", team: "•", enterprise: "•" },
    ],
  },
  {
    title: "Team & governance",
    rows: [
      { feature: "SSO and SCIM directory sync", solo: "—", team: "•", enterprise: "•" },
      { feature: "Audit log export", solo: "—", team: "—", enterprise: "•" },
      { feature: "Data residency selection", solo: "—", team: "—", enterprise: "•" },
      { feature: "Support", solo: "Community", team: "Email", enterprise: "Dedicated engineer" },
      { feature: "Procurement and security review", solo: "—", team: "—", enterprise: "Contact sales" },
    ],
  },
];

export const faq = {
  heading: "Procurement",
  items: [
    {
      q: "How long does a security review usually take?",
      a: "Most reviews close in two to three weeks. We keep a current SOC 2 report, a completed CAIQ, a data-flow diagram, and our subprocessor list ready to send under NDA on the first call, so the queue is normally your side rather than ours.",
    },
    {
      q: "Can we run Waypoint without our data leaving our network?",
      a: "Yes. Enterprise deploys into your VPC or fully self-hosted. Connection credentials are encrypted at rest with the operating system keychain and never leave the machine that holds them; nothing is sent to us for training under any plan.",
    },
    {
      q: "Do you support annual invoicing and purchase orders?",
      a: "Annual plans can be invoiced against a PO with net-30 or net-60 terms. Team plans bought with a card renew monthly and can be cancelled from the billing page at any time.",
    },
    {
      q: "How is a seat counted?",
      a: "A seat is one person who connects to a database in a calendar month. Read-only viewers of exported results are not billable, and seats can be reassigned as often as you need.",
    },
    {
      q: "What does self-hosted licensing look like?",
      a: "Self-hosted is licensed per deployment with an annual term, and includes signed builds, an offline activation path, and a named support engineer. Air-gapped installs are supported.",
    },
    {
      q: "Is there a discount for startups or academic use?",
      a: "Yes — early-stage companies and accredited research groups get Team at a materially reduced rate. Tell us a little about the project on the contact form and we will send terms.",
    },
  ],
};
