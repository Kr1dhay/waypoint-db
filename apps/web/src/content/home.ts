/**
 * Homepage copy — reproduced verbatim from `Waypoint Home.dc.html`, which the handoff
 * marks as high fidelity ("Recreate pixel-close").
 *
 * NOTE: three claims below describe capabilities the shipping desktop client does not have
 * — the vector/relational single planner, engine-enforced row-level policy, and the
 * Postgres wire protocol. They ship as written because the handoff copy was approved as-is.
 * They are isolated here precisely so they can be swapped for accurate ones in one edit.
 */

/**
 * Handoff §3: "Controlled by a boolean prop `showLogoWall` (default true) — implement as a
 * CMS flag or drop it once real logos exist." There are no customers yet, so the wall
 * renders neutral placeholder blocks rather than invented company names.
 */
export const showLogoWall = true;

export const hero = {
  headline: "The agent-native database.",
  sub: "Waypoint answers questions across your entire data estate — in plain language, with verified SQL, auditable plans, and your permissions enforced in the engine.",
  primary: { label: "Get started →", href: "/download" },
  secondary: { label: "Request a demo →", href: "/contact" },
};

/**
 * The product mock. Static content, exactly as specified — the prototype does not animate
 * it and neither do we.
 */
export const mock = {
  windowTitle: "Waypoint — acme-prod · us-east",
  workspaces: {
    label: "Workspaces",
    group: "Revenue ops",
    items: [
      { name: "Churn analysis", selected: false },
      { name: "Late shipment impact", selected: true },
      { name: "Renewal forecast", selected: false },
    ],
  },
  sources: {
    label: "Sources",
    items: [
      { name: "postgres · prod", status: "ok" as const },
      { name: "snowflake · finance", status: "ok" as const },
      { name: "s3 · support_tickets", status: "warn" as const },
    ],
  },
  agent: {
    title: "Late shipment impact",
    question:
      "Which enterprise customers churned after a late shipment last quarter, and what did it cost us?",
    trace: [
      { verb: "Read", detail: "schema · 41 tables" },
      { verb: "Checked", detail: "row-level policy · sales_read" },
      { verb: "Thought", detail: "4s" },
    ],
    reply:
      "I'll join shipment SLA breaches to churned enterprise accounts and total the revenue at risk.",
    planLabel: "plan verified · 3 joins · 412ms",
  },
  results: {
    meta: "Result · 14 rows",
    exportLabel: "Export ↗",
    columns: ["name", "arr", "lost"],
    rows: [
      { name: "Northwind Freight", arr: "$412,000", lost: "$88,240" },
      { name: "Halcyon Retail", arr: "$298,500", lost: "$61,900" },
      { name: "Ardent Foods", arr: "$186,000", lost: "$44,115" },
      { name: "Calder Group", arr: "$154,200", lost: "$31,780" },
    ],
    chartTitle: "Lost revenue by region",
    // First two bars are ink; the rest are the muted wire grey.
    chart: [
      { label: "NA", height: 72, emphasis: true },
      { label: "EU", height: 100, emphasis: true },
      { label: "UK", height: 44, emphasis: false },
      { label: "APAC", height: 58, emphasis: false },
      { label: "LAT", height: 29, emphasis: false },
    ],
    summaryBefore: "Enterprise churn tied to SLA breaches cost ",
    summaryHighlight: "$226K",
    summaryAfter: " in Q1, concentrated in EU freight lanes.",
  },
};

export const logoWall = {
  /**
   * The spec's caption is "Trusted by data teams at". With placeholder blocks in place of
   * real logos that would read as a claim we can't support, so it's a neutral label until
   * there are logos to put here.
   */
  caption: "Customer logos",
  note: "Placeholder — no named customers yet",
  /** Widths approximate the rendered names they stand in for, so the rhythm survives. */
  slots: [104, 84, 74, 102, 60, 62],
};

export const pillars = {
  heading: "One engine for storage, retrieval, and reasoning.",
  sub: "No glue code. No drifting vector copies. No prompt-level access control.",
  cards: [
    {
      swatch: "ink" as const,
      title: "Semantic and relational, one query",
      body: "Vector search joins directly onto your tables under a single planner and a single transaction.",
    },
    {
      swatch: "keyword" as const,
      title: "Plans your auditors can read",
      body: "Every generated query ships with assumptions, row estimates, and lineage — reviewable before it runs.",
    },
    {
      swatch: "string" as const,
      title: "Permissions the model can't talk past",
      body: "Row-level policy is enforced in the engine, not the prompt. Agents see exactly what the caller may see.",
    },
  ],
};

/**
 * Stat labels describe what will be measured; the values are deliberately absent. Nothing
 * here asserts a number we haven't earned.
 */
export const stats = [
  { label: "of generated queries pass verification on first run" },
  { label: "p50 hybrid vector and relational lookup" },
  { label: "rows under management in production clusters" },
  { label: "Type II, HIPAA, and VPC or self-hosted deployment" },
];

export const statPlaceholderNote = "Measuring";

export const adoption = {
  eyebrow: "Adoption",
  heading: "Point it at Postgres. Keep everything running.",
  body: "Waypoint speaks the Postgres wire protocol, so your ORM, BI dashboards, and existing migrations keep working while the AI layer indexes alongside them. Most teams are in production in a week.",
  link: { label: "Read the migration guide →", href: "/product" },
  terminal: [
    { kind: "comment" as const, text: "# connect anything that speaks postgres" },
    { kind: "command" as const, text: "waypoint connect ", arg: "postgres://prod" },
    {
      kind: "output" as const,
      text: "→ 41 tables indexed · 2 embedding columns found",
    },
    {
      kind: "command" as const,
      text: "waypoint ask ",
      arg: '"top refund reasons, by region"',
      spaced: true,
    },
    { kind: "output" as const, text: "→ plan ready · ⏎ to run, e to edit" },
  ],
};

export const security = {
  eyebrow: "Security",
  heading: "Built for the compliance review, not just the demo.",
  body: "Deploy inside your VPC or fully air-gapped. Policy is enforced in the engine, and every agent action lands in an immutable audit log your security team already knows how to read.",
  primary: { label: "Talk to sales →", href: "/contact" },
  secondary: { label: "Security overview →", href: "/product" },
  tiles: [
    { title: "SSO & SCIM", body: "Okta, Entra, and directory-synced roles" },
    { title: "Immutable audit", body: "Every prompt, plan, and row read" },
    { title: "Data residency", body: "US, EU, and in-region private cloud" },
    {
      title: "No training on your data",
      body: "Nothing leaves your trust boundary",
    },
  ],
};

export const closing = {
  // The handoff specifies an explicit line break here.
  headlineLines: ["Ask your data", "something hard."],
  sub: "Install in under a minute. Connect an existing database or start fresh.",
  primary: { label: "Download Waypoint →", href: "/download" },
  secondary: { label: "Contact sales →", href: "/contact" },
};
