# Prompts

Every system prompt this app sends is composed here, from markdown files under
[`content/`](content/). No prompt wording lives in a `.ts` file.

## The three layers

| Layer | Applies to | Where |
|---|---|---|
| **Base** | every prompt, unconditionally | `content/base/base.md` — one file |
| **Mode** | one surface — chat, or one kind of book | `content/modes/<mode>/<composer>/` |
| **Dialect** | whichever database is connected | `content/dialect/<driver>.md` |
| **Feature** | only when the session has that thing | `content/features/` |

The base layer is one file, and it is spliced in by [`render.ts`](render.ts) —
not listed per variant in [`manifest.ts`](manifest.ts). A variant has no way to
opt out of it. `base/base.md` is therefore the file you open to change what is
true of every prompt the app sends.

There are five variants — chat has no ask mode:

```
chat:agent   book-safety:agent   book-safety:ask   book-python:agent   book-python:ask
```

## Editing a prompt

1. Edit the `.md` file.
2. `pnpm prompts:build` (also runs automatically before `pnpm dev` and `pnpm build`).
3. Commit both the `.md` and the regenerated `content.generated.ts`.

CI runs `pnpm prompts:check`, which fails if the generated file is stale — that
is the only thing stopping an edited `.md` from reaching `main` without taking
effect.

## Adding a fragment

A fragment is one `.md` file with two-key frontmatter:

```md
---
slot: capabilities
vars: [dialect]
---
- You are writing {{dialect}}, so …
```

- `slot` must be one of `SLOT_ORDER` in [`spec.ts`](spec.ts). That array **is**
  the prompt's structure: it decides the order every variant renders in and
  which heading each section gets. A variant picks which slots it fills and
  nothing else.
- `vars` must exactly match the `{{placeholders}}` in the body — in both
  directions. An undeclared one and a declared-but-unused one are both build
  failures, because both are half-finished renames.

Then add the fragment's id to its variant in [`manifest.ts`](manifest.ts).
Because `FRAGMENTS` is `as const`, an id that does not exist is a compile
error, and so is a deleted or renamed `.md` — in every variant that used it.

## Sharing wording between variants

A file whose name starts with `_` is a **partial**: no frontmatter, no slot,
never a section on its own. Splice it in with `{{> base/_staleness}}` and the
codegen resolves it.

Partials live in `content/shared/`. Use one when wording must be *literally*
identical everywhere it appears — the staleness rule reads the same in a Python
book and a safety book, so it is written once and both include it.

Note the difference from the base layer: the base layer goes in **every**
prompt and the composer enforces that. A partial goes in **some** prompts and
each one opts in by name. If a rule needs to say "SQL" in one mode and "code"
in another, it is neither: put it in each mode's own file where the difference
is visible.

## Adding a database driver

1. Add the `DriverId` and its `DIALECT_LABEL` entry in `src/shared/driver.ts`.
2. Add `content/dialect/<driver>.md`.
3. Run `pnpm prompts:build`.

`render.ts` looks the dialect fragment up as `` `dialect/${driver}` ``, so a
missing file is a compile error.

## Testing a prompt change

```bash
pnpm prompts:build   # regenerate content.generated.ts
pnpm typecheck       # a missing fragment or slot is a compile error
```

Then try the change in the app (`pnpm dev`) against a real database —
`local-tests/demo-olist/` has a Docker MySQL demo database. CI runs `pnpm prompts:check`, which
fails if the committed `content.generated.ts` is stale.

## Why codegen rather than reading the `.md` at runtime

Several toolchains load this code with different module loaders: the
electron-vite main bundle (Rollup, shipped inside an asar), `tsx` (which runs
`build.ts` itself), vitest, and `tsc --noEmit`. A `?raw` import is invisible to
`tsx` and undeclared in `electron-vite/node`'s types; a `readFileSync` needs a
path resolution per loader and an `asarUnpack` rule. A plain `.ts` module of
string literals is the one artifact all of them load identically — and it is what makes a missing fragment a
compile error instead of a throw mid-turn.
