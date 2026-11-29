/**
 * Product page copy.
 *
 * The handoff only wireframes this page ("Deep-dive on the engine — the page sales sends
 * after the demo"), so the words are authored here. Everything below is grounded in what
 * apps/desktop actually does — the DriverAdapter contract, the approval gate that exists
 * because `proposeSql` has no execute function, the separate polars dataframe, safety
 * mode, and the credential boundary between main and renderer.
 */

export const hero = {
  eyebrow: "Product",
  heading: "Read the query before it reads your database.",
  sub: "Waypoint proposes SQL, explains what it is about to do, and then waits. Nothing touches your data until you say so — and the guard you switched on is not something the model can talk its way past.",
  primary: { label: "Download Waypoint →", href: "/download" },
  secondary: { label: "Request a demo →", href: "/contact" },
};

export const console = {
  eyebrow: "The console",
  heading: "One window: schema, question, plan, result.",
  sub: "The agent works where you work. Every step it takes is on screen as it happens — no post-hoc summary, no hidden calls.",
  /** Callouts anchor to the mock's three panes. */
  callouts: [
    {
      index: "01",
      title: "Schema in context",
      body: "Tables, columns, primary and foreign keys, and nullability are introspected from the live connection and handed to the model as structured context — not guessed from table names.",
    },
    {
      index: "02",
      title: "The plan, before the query",
      body: "Each proposal arrives with the reasoning that produced it and a read-only or write classification, so you know the blast radius before you approve.",
    },
    {
      index: "03",
      title: "Results stay yours",
      body: "Approved SQL runs through the same path a hand-typed query takes. The result set the agent reasons over is a separate copy — your table is never rewritten underneath you.",
    },
  ],
};

export const pillars = {
  eyebrow: "Engine",
  heading: "Three things the architecture guarantees.",
  sub: "Not policies we ask the model to follow — properties of how the client is built.",
  cards: [
    {
      swatch: "ink" as const,
      title: "Six dialects, one contract",
      body: "MySQL, MariaDB, PostgreSQL, Amazon Redshift, SQLite, and Snowflake sit behind a five-method adapter interface. The driver is derived from your connection string rather than stored, so the editor, the schema browser, and the model's prompt can never disagree about which dialect they are speaking.",
    },
    {
      swatch: "keyword" as const,
      title: "Approval is structural, not a setting",
      body: "The tool the model uses to suggest SQL has no execution path attached to it. The agent loop physically cannot resolve that call on its own — it stops and waits for a human decision. There is no configuration that turns this off, because there is nothing to turn off.",
    },
    {
      swatch: "string" as const,
      title: "The agent's data is a copy",
      body: "Approved results are handed to the results table as-is and, separately, copied into an in-memory dataframe that only the agent's tools touch. Every operation returns a new frame, so the table you are reading cannot drift while the model works.",
    },
  ],
};

export const hybrid = {
  eyebrow: "Boundaries",
  heading: "Your credentials never reach the part that renders.",
  body: [
    "Database drivers, the model client, and your API key all live in one privileged process. The interface runs in a separate, sandboxed one and reaches the first only through an explicit, typed bridge — a fixed list of channels, nothing more.",
    "What crosses that bridge is deliberately thin. The interface can ask for a connection list and receive names and hosts with the password stripped out. It can ask whether a model key is configured and receive a boolean. It cannot ask for the key, and there is no channel that would answer.",
    "Connection strings are encrypted at rest with the operating system's own keychain — Keychain on macOS, DPAPI on Windows, libsecret on Linux — in a file only your user account can read.",
  ],
  diagram: {
    caption: "Process boundaries",
    columns: [
      {
        title: "Main process",
        note: "privileged",
        items: [
          "Driver adapters",
          "Connection store · encrypted",
          "Model key · never leaves",
          "Agent loop",
          "Dataframe sandbox",
        ],
      },
      {
        title: "Bridge",
        note: "explicit channels",
        items: [
          "run query",
          "get schema",
          "list connections · redacted",
          "ask agent",
          "key configured? · boolean",
        ],
      },
      {
        title: "Renderer",
        note: "sandboxed",
        items: [
          "Editor and results",
          "Schema browser",
          "Agent panel",
          "No database access",
          "No filesystem access",
        ],
      },
    ],
  },
};

export const safety = {
  eyebrow: "Safety",
  heading: "Two gates, and the model sits behind both.",
  body: "Every proposal is classified as read-only or a write and badged accordingly. Independently, safety mode refuses destructive statements outright — dropping, truncating, or altering a table, or a delete with no where clause. That refusal applies to approved AI proposals exactly as it applies to something you typed, which is what stops 'ask the agent to do it' from becoming a way around your own guard.",
  points: [
    {
      title: "Classified, then badged",
      body: "Comments are stripped before classification, so a commented-out prefix cannot disguise a write.",
    },
    {
      title: "Refused, not warned",
      body: "A blocked statement does not run and cannot be approved into running.",
    },
    {
      title: "The model is told why",
      body: "A refusal is returned to the agent with its reason, so it revises rather than retries.",
    },
    {
      title: "Results stay optional",
      body: "Turn off result sharing and the agent's copy is cleared — it is told it is working blind rather than discovering it by failing.",
    },
  ],
};

export const benchmarks = {
  eyebrow: "Benchmarks",
  heading: "Published once they are reproducible.",
  body: "We would rather show you nothing than show you a chart you cannot rerun. Introspection latency across schema sizes, first-run query acceptance rate, and end-to-end time from question to approved result are all instrumented — the numbers land here with the harness that produced them.",
  note: "Benchmark pending",
  link: { label: "Ask for the current figures →", href: "/contact" },
};

export const closing = {
  heading: "See it against your own schema.",
  sub: "It runs on your machine, against your database, with your key. Nothing to provision.",
  primary: { label: "Download Waypoint →", href: "/download" },
  secondary: { label: "Talk to sales →", href: "/contact" },
};
