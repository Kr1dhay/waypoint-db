/**
 * Contact page copy. Wireframed only. Per the handoff note: "One form routed by team size
 * — under 50 seats goes to self-serve, above to an AE. Response-time promise sits under
 * the button."
 *
 * The form is scaffolded: it validates in the browser and submits nowhere.
 */

export const hero = {
  eyebrow: "Contact",
  heading: "Tell us what you are trying to answer.",
  sub: "The most useful first call starts with a real question you cannot get out of your data today. Bring one and we will show you what the plan looks like against a schema shaped like yours.",
};

export const bullets = [
  "A working session against your schema, not a canned demo",
  "Security documentation on the first call, under NDA",
  "A written answer on self-hosting and data residency before you ask twice",
];

export const logoStrip = {
  caption: "Customer logos",
  note: "Placeholder — no named customers yet",
  slots: [72, 58, 66, 54],
};

export const teamSizes = [
  { value: "1", label: "Just me" },
  { value: "2-9", label: "2–9 people" },
  { value: "10-49", label: "10–49 people" },
  { value: "50-199", label: "50–199 people" },
  { value: "200+", label: "200 or more" },
];

/** Seats below this go to self-serve; at or above it, an account executive picks it up. */
export const AE_THRESHOLD_VALUES = ["50-199", "200+"];

export const routing = {
  selfServe:
    "At this size you will likely move faster on the free tier — we will send a setup guide and stay out of your way.",
  assisted:
    "We will route this to an account executive who covers your region and can start a security review straight away.",
};

export const dataStacks = [
  { value: "postgres", label: "PostgreSQL" },
  { value: "mysql", label: "MySQL or MariaDB" },
  { value: "snowflake", label: "Snowflake" },
  { value: "redshift", label: "Amazon Redshift" },
  { value: "sqlite", label: "SQLite" },
  { value: "mixed", label: "A mix of the above" },
  { value: "other", label: "Something else" },
];

export const form = {
  firstName: "First name",
  lastName: "Last name",
  email: "Work email",
  company: "Company",
  teamSize: "Team size",
  dataStack: "Data stack",
  question: "What are you trying to answer?",
  questionPlaceholder:
    "e.g. Which enterprise accounts churned after a late shipment last quarter, and what did it cost us?",
  submit: "Send message",
  promise: "We reply within one business day, from a person, in your timezone where we can.",
  /** Shown on submit — this build has no backend and says so rather than faking success. */
  scaffoldNotice:
    "This form is not connected yet. Nothing was sent — no backend is wired up in this build.",
  errors: {
    required: "This field is required",
    email: "Enter a valid email address",
    workEmail: "Please use your work email address",
  },
};

/** Free-mail domains get a nudge toward a work address, per the handoff's domain check. */
export const CONSUMER_EMAIL_DOMAINS = [
  "gmail.com",
  "yahoo.com",
  "hotmail.com",
  "outlook.com",
  "icloud.com",
  "proton.me",
  "protonmail.com",
  "aol.com",
];

export const signIn = {
  heading: "Sign in to Waypoint",
  sub: "Use the email your workspace was created with.",
  emailLabel: "Work email",
  continueLabel: "Continue",
  divider: "or",
  sso: "Continue with SSO",
  github: "Continue with GitHub",
  legal: "By continuing you agree to our Terms of Service and Privacy Policy.",
  noAccount: "No account yet?",
  noAccountCta: "Download Waypoint",
  scaffoldNotice:
    "Authentication is not wired up in this build — nothing was submitted.",
};
