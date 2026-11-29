# Contributing to Waypoint

Thanks for helping out! This guide covers how to get set up, how changes
land, and how to report security issues.

## Setup

You need Node.js (the version in `.nvmrc`; `nvm use` picks it up) and pnpm,
via Corepack:

```bash
corepack enable
pnpm install
pnpm dev
```

`pnpm install` also downloads the Electron binary and builds the one native
module (`better-sqlite3`). **This repo uses pnpm** — please don't commit an
`npm` or `yarn` lockfile.

For a database to test against, [`local-tests/demo-olist`](local-tests/demo-olist/README.md)
builds a MySQL database from the real Olist dataset (Docker required).

## Branches and pull requests

- Branch from `dev` and open your pull request **into `dev`**. `main` only
  receives merges from `dev` (CI enforces this).
- Keep pull requests focused; one change per PR is easiest to review.
- Fill in the pull request template, including how you tested.
- Anyone can open a pull request. Merging is limited to the maintainers
  (@Kr1dhay and @HansD123), and every PR needs a review from one of them
  (see [`.github/CODEOWNERS`](.github/CODEOWNERS)).

## Before you push

```bash
pnpm prompts:check   # generated prompts are current
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```

CI runs the same steps on macOS and Windows.

## Things to know

- **Architecture:** [`CLAUDE.md`](CLAUDE.md) is the most complete
  description of how the app fits together (it doubles as context for AI
  coding assistants).
- **Prompts are Markdown.** All prompt wording lives under
  `apps/desktop/src/main/ai/prompts/content/`. After editing a `.md`, run
  `pnpm prompts:build` and commit the regenerated `content.generated.ts`. See
  that folder's README.
- **Main vs renderer.** Anything touching the database, the file system, AI
  providers or secrets belongs in `apps/desktop/src/main/`. The renderer only
  talks to it through `window.api` (`apps/desktop/src/preload/index.ts`).
  Validate anything that arrives over IPC.
- **The preload stays dependency-free.** It's a sandboxed single CJS bundle;
  don't import npm packages into `src/preload`.
- **SQL safety.** Changes to `shared/sqlSafety.ts` need tests in
  `shared/sqlSafety.test.ts`. When in doubt, classify as *not* read-only.
- **UI.** Use the primitives in `renderer/src/components/ui/` and the colour
  tokens in `styles/app.css`. Check your change in both Dark and Light.

## Reporting bugs

Bugs and feature requests go in GitHub issues (templates are provided).

## Security

Waypoint holds database credentials and AI provider keys, so security reports
are taken seriously and handled privately.

### Reporting a vulnerability

**Please don't open a public issue for security problems.** Report them through
GitHub's private vulnerability reporting instead:

1. Go to the repository's **Security** tab.
2. Choose **Report a vulnerability** (or open
   <https://github.com/Kr1dhay/waypoint-db/security/advisories/new>).
3. Describe the issue, the affected version, and steps to reproduce.

You'll get an acknowledgement within a few days. Once a fix is ready we'll
publish an advisory and credit you, unless you'd rather stay anonymous.

Only the latest release receives security fixes.

### Scope

Things we especially want to hear about:

- A way for the renderer (web content) to reach Node.js, Electron APIs, the
  file system, or IPC channels beyond the typed `window.api` surface.
- Any path by which an AI key or database credential reaches the renderer,
  logs, disk in plain text, a Python child process, or the network (other
  than the intended database or AI provider).
- SQL that `shared/sqlSafety.ts` classifies as read-only but that can modify
  data, or a way to make an auto-run in a Safety notebook write to a database.
- Code execution from opening a notebook file, a saved query, or a malicious
  database (e.g. crafted schema names or result values).
- SSH host-key verification bypasses.

Out of scope: issues that require an attacker who already controls your user
account or machine, and the behaviour of the AI models themselves (prompt
injection that only produces a *proposal* you still have to approve is
expected; one that bypasses approval is in scope).

### How Waypoint protects your data

- No backend and no telemetry. The app talks only to the databases you
  configure and the AI provider you choose.
- AI keys and connection strings are encrypted with the OS keychain via
  Electron `safeStorage`; the renderer never receives them.
- The renderer is sandboxed with context isolation and a strict CSP, can't
  navigate or open windows, and has every permission request denied.
- Packaged builds flip Electron fuses that disable `ELECTRON_RUN_AS_NODE`,
  `NODE_OPTIONS`, `--inspect`, and loading code from outside the
  integrity-checked asar.

## License

By contributing you agree that your contributions are licensed under the
[GNU AGPL-3.0](LICENSE), the same license as the project.
