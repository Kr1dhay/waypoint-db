/**
 * Download page copy. Wireframed only ("Platform detect, then the first-run path").
 *
 * The three first-run steps are the desktop client's genuine flow: add a connection and
 * hit Test & Save, ask a question in the agent panel, then approve the SQL it proposes.
 */

export type PlatformId = "mac" | "windows" | "linux" | "docker";

export type Platform = {
  id: PlatformId;
  label: string;
  short: string;
  file: string;
};

export const platforms: Platform[] = [
  { id: "mac", label: "macOS (Apple silicon)", short: "macOS", file: "Waypoint.dmg" },
  { id: "windows", label: "Windows", short: "Windows", file: "WaypointSetup.exe" },
  { id: "linux", label: "Linux .deb", short: "Linux", file: "waypoint.deb" },
  { id: "docker", label: "Docker", short: "Docker", file: "waypoint:latest" },
];

export const hero = {
  heading: "Download Waypoint",
  sub: "Runs on your machine, against your database, with your own model key. Nothing to provision and no data leaves your network.",
  /** Rendered before platform detection resolves, so the server and client agree. */
  fallbackLabel: "Download Waypoint",
  detectedPrefix: "Download for",
  otherLabel: "All platforms",
};

export const steps = [
  {
    step: "Step 1",
    title: "Add a connection",
    body: "Pick your driver, fill in host and credentials — or point at a SQLite file — and hit Test & Save. Waypoint opens the connection and pings it before storing anything, so bad credentials fail here rather than on your first query.",
  },
  {
    step: "Step 2",
    title: "Ask a question",
    body: "Your schema is introspected on connect and handed to the agent as structured context. Ask in plain language; every step it takes streams into the panel as it happens.",
  },
  {
    step: "Step 3",
    title: "Approve the query",
    body: "The proposed SQL lands in your editor, badged read-only or write, and stops there. Read it, edit it, run it, or reject it — the agent continues from whatever you decide.",
  },
];

export const install = {
  heading: "Or install from the command line",
  tabs: [
    { id: "mac", label: "Homebrew", command: "brew install --cask waypoint" },
    { id: "windows", label: "winget", command: "winget install WaypointLabs.Waypoint" },
    { id: "linux", label: "apt", command: "sudo apt install ./waypoint.deb" },
    { id: "docker", label: "Docker", command: "docker run -it waypointlabs/waypoint:latest" },
  ],
  checksumLabel: "SHA-256",
  checksumNote: "Published with each signed release",
  copyLabel: "Copy",
  copiedLabel: "Copied",
};

export const requirements = {
  heading: "Before you start",
  items: [
    {
      title: "A database you can reach",
      body: "MySQL, MariaDB, PostgreSQL, Amazon Redshift, SQLite, or Snowflake. Managed instances behind TLS are supported — tick require SSL when you add the connection.",
    },
    {
      title: "A model API key",
      body: "Waypoint is bring-your-own-key. The key is read from a local file, stays in the privileged process, and is never bundled into the interface or sent to us.",
    },
    {
      title: "Read access is enough",
      body: "The agent proposes; you approve. Point it at a read-only role for the first week if you would rather start there.",
    },
  ],
};

export const notes = {
  releaseLabel: "Release notes ↗",
  checksumsLabel: "Signed checksums ↗",
  href: "#",
};
