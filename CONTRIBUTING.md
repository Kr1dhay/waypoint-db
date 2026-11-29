# Contributing to Waypoint

Thanks for helping out! This guide covers how to get set up and how changes
land.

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

## Reporting bugs and security issues

Bugs and feature requests go in GitHub issues (templates are provided).
Security problems go through private reporting — see [`SECURITY.md`](SECURITY.md).

## License

By contributing you agree that your contributions are licensed under the
[GNU AGPL-3.0](LICENSE), the same license as the project.
