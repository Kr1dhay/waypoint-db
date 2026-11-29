# Waypoint — Claude Code Instructions

## What this project is

Waypoint is an open-source (AGPL-3.0) desktop database client built with Electron. It connects to MySQL, MariaDB, PostgreSQL, Amazon Redshift, CockroachDB, SQLite, Snowflake, Databricks, Microsoft SQL Server, Oracle, or Google BigQuery, introspects schemas, and uses an LLM (the user's own Anthropic, OpenAI, Google Gemini or OpenRouter key) to help write and understand queries — with the AI proposing SQL that the user must approve before it runs. There is no backend and no telemetry: data only goes to the user's databases and their chosen AI provider.

There are three AI surfaces:
- **Chat** (the right-hand agent panel): ask → the AI proposes SQL → approve/edit/reject → it inspects the result.
- **Safety notebook**: an AI-built, re-runnable notebook of SQL cells, derive steps and charts. Provably read-only SQL can auto-run (opt-in setting); everything else waits for approval.
- **Python notebook**: an AI-written Jupyter-style notebook run on a local kernel. Code never runs during an AI turn, only when the user presses Run.

Internally the notebooks are still called "books" (`book/`, `BookProfile`, `books:*` IPC); the user-facing name is **Notebook**. The repo previously held a Tauri version — see `git log` and `project-plans/` for history.

The repo is a pnpm workspace: the Electron client lives in `apps/desktop` (everything described below), alongside `apps/web`, a Next.js marketing site. They share one lockfile and root-level tooling (`.nvmrc`, CI, `pnpm-workspace.yaml`) but have independent `package.json`s. Shared version ranges (React, TypeScript, Tailwind) live in `pnpm-workspace.yaml`'s `catalog:`.

## Stack

- **Desktop:** Electron, built with `electron-vite`; packaged with `electron-builder` (`apps/desktop/electron-builder.yml` — fuses, hardened runtime, ad-hoc mac signature via `identity: '-'`, which is required: fused binaries with no signature are killed on Apple Silicon). As of Electron 42 the binary downloads on first run of the `electron` bin, so `apps/desktop/package.json` has `"postinstall": "electron --version"`.
- **Database:** `mysql2`, `pg`, `better-sqlite3`, `snowflake-sdk`, `@databricks/sql`, `mssql`, `oracledb`, `@google-cloud/bigquery` in the main process, behind the `DriverAdapter` in `apps/desktop/src/main/db/drivers/`. `better-sqlite3` is the only native compile (`onlyBuiltDependencies` in `pnpm-workspace.yaml`).
- **AI:** Vercel AI SDK v5 (`ai`) with `@ai-sdk/anthropic`, `@ai-sdk/openai`, `@ai-sdk/google` and `@openrouter/ai-sdk-provider` (pinned to the v5-compatible 1.5.x), all in the main process.
- **Dataframe sandbox:** `nodejs-polars`, main process only — the AI's private copy of query results.
- **Python notebooks:** a local `jupyter_kernel_gateway` + `ipykernel` the user installs; driven via `@jupyterlab/services`.
- **Charts:** ECharts. The AI's chart tools (`main/ai/chartTools.ts`) emit a library-agnostic `ChartSpec`; only the renderer knows it's ECharts (`renderer/src/lib/echartsTheme.ts` has the light/dark themes).
- **Frontend:** React, CodeMirror 6, Tailwind v4 (CSS-first, tokens in `renderer/src/styles/app.css`), Radix primitives wrapped in `renderer/src/components/ui/`, Inter + JetBrains Mono bundled via `@fontsource-variable`.
- **Quality gates:** `pnpm typecheck`, `pnpm lint` (ESLint flat config in `apps/desktop/eslint.config.mjs`), `pnpm test` (vitest), `pnpm prompts:check`.

## File layout

```
apps/desktop/
  src/
    main/                    # Electron main process — ALL backend logic
      index.ts               # app/BrowserWindow lifecycle, sandbox + navigation/permission lockdown
      ipc.ts                 # every ipcMain.handle/on registration (the IPC surface)
      menu.ts  errors.ts     # native menu; last-resort error logging + app:error toasts
      appSettings.ts         # theme / autoRunReadOnly / pythonSetupSeen (drives nativeTheme.themeSource)
      appPaths.ts            # the one place userData is resolved
      fsAtomic.ts            # writeFileAtomic / serialJsonWriter / readJsonStore (quarantines corrupt files)
      privacy.ts             # "Delete all local data"
      db/                    # pool, query (incl. runReadOnlyQuery), schema, persisted connections/chats/queries/books
        drivers/             # one adapter per database + registry.ts; each may implement runReadOnly
      security/              # secretStorage.ts (safeStorage), sshTunnel.ts (TOFU host-key pinning)
      python/                # interpreter discovery, settings, childEnv.ts (allowlisted env for Python children)
      notebook/              # kernel gateway process, kernel client, one session per notebook
      ai/
        aiSettings.ts        # provider, per-provider model + encrypted key, learned context windows
        providers/           # registry.ts (resolveActiveModel), remote.ts (list models / test key), errors.ts (friendlyAiError)
        agent.ts  loop.ts    # chat agent; shared runModelLoop (step cap, pausable tools, abort, dangling-call repair)
        tools.ts  dataframe.ts  chartTools.ts  tableTool.ts
        prompts/             # THE prompt pipeline — all prompt wording lives here as .md (see its README)
        book/                # notebooks: bookAgent, runner, sqlExec, deriveOps, cellValidation, profiles/, tools/
    preload/index.ts         # contextBridge: the typed window.api — the only thing the renderer can reach
    renderer/src/            # React app: App.tsx, components/ (ui/, agent/, settings/), lib/ (hooks, reducers)
    shared/                  # types + pure logic shared by main and renderer (sqlSafety.ts, aiModels.ts, ...)
  build/                     # icon.png (electron-builder generates .icns/.ico from it), entitlements
  electron-builder.yml
  package.json               # package name stays "ai-database" — userData is pinned to that folder
apps/web/                    # Next.js marketing site
local-tests/demo-olist/      # Olist demo MySQL database in Docker — see its README
```

## Key architecture decisions

- **Everything privileged lives in the main process.** The renderer is sandboxed (`sandbox: true`, context isolation, no Node), can't navigate or open windows, and only talks to main through `window.api`. The preload must stay a single CJS bundle that only `require`s `electron`.
- **No `.env`, no secrets in the environment.** AI keys are entered in Settings → AI and stored encrypted with `safeStorage` by `main/ai/aiSettings.ts`; the renderer only ever sees an `AiSettingsView` (which providers have a key, never the key). DB connection strings are encrypted the same way (`main/security/secretStorage.ts`); the renderer gets a redacted `SavedConnection`. Python child processes get an allowlisted environment (`main/python/childEnv.ts`).
- **Provider is resolved per turn.** `resolveActiveModel()` (`main/ai/providers/registry.ts`) reads the current settings at the start of every turn, so switching provider/model/key needs no restart. Provider failures go through `friendlyAiError()`, and `runModelLoop` reports at most one error per turn.
- **SQL safety is enforced, not just labelled.** `shared/sqlSafety.ts` lexes SQL (two ways, to defeat backslash-escape ambiguity) and only calls it read-only if it is SELECT-shaped with no write keywords, `INTO`, locking clauses, side-effect functions or dangerous procedure prefixes. Read-only runs additionally go through `DriverAdapter.runReadOnly` (READ ONLY transactions, `PRAGMA query_only`, etc.). Safety notebooks auto-run only when `main/ai/book/sqlExec.ts`'s `autoRunVerdict()` agrees: setting on, classified read-only, **and** the driver can enforce it. Snowflake/Databricks/BigQuery can't, so they always ask. Chat always asks.
- **Untrusted IPC input is validated.** Notebook cell edits/results from the renderer go through `main/ai/book/cellValidation.ts`; settings patches are validated with zod.
- **Persistence is crash-safe.** Every JSON store uses `main/fsAtomic.ts` (temp file + rename, serialized writers); a corrupt file is quarantined as `*.corrupt-<ts>`, never silently wiped.
- **All prompt wording lives in markdown, never in TypeScript.** `main/ai/prompts/` composes every system prompt from a **base** layer, a **mode** layer (chat, safety notebook, python notebook) and a **dialect** layer per driver. `content/` compiles to a committed `content.generated.ts` via `pnpm prompts:build`; CI runs `pnpm prompts:check`.
- **The AI never touches the user-visible results table.** Approved results go to the renderer as-is, and separately into a private `nodejs-polars` DataFrame (`main/ai/dataframe.ts`, LRU-capped) that only the AI's `df_*` tools operate on.
- **Theme flows through `nativeTheme`.** The renderer's Dark/Light/System choice is saved by `main/appSettings.ts`, which sets `nativeTheme.themeSource`; CSS follows via `prefers-color-scheme` and the window chrome follows via `nativeTheme.on('updated')`.

## Core AI loop (chat)

1. The user asks a question in the agent panel.
2. `main/ai/agent.ts` streams a response via `runModelLoop` (`main/ai/loop.ts`) and may call `proposeSql`. That tool has **no `execute` function** on purpose — it's the human-in-the-loop pause point.
3. The proposal streams to the renderer as a `sql-proposal` event; the user approves (optionally edited), or rejects (`AgentPanel.tsx` + `agent/SqlApprovalBar`).
4. On approval main runs the SQL, builds the dataframe copy, computes a baseline (`computeBaseline` in `dataframe.ts`) and feeds it back as the tool result.
5. The AI can call further `df_*` tools (`main/ai/tools.ts`); every call streams live via `agent:event`.
6. If the result doesn't answer the question, it proposes revised SQL and the cycle repeats. Stop (`ai:cancel`) aborts the turn; dangling tool calls are closed out so the session stays valid.

Notebooks use the same loop through `main/ai/book/bookAgent.ts` with a `BookProfile` per kind (`book/profiles/`).

## IPC pattern

Channel names live in `shared/ipcChannels.ts`; handlers are registered in `main/ipc.ts` and exposed through `preload/index.ts`'s `window.api`:
- Request/response: `ipcMain.handle(...)` ↔ `await window.api.xxx(...)`.
- Streaming / push: `webContents.send('agent:event' | 'book:event' | 'ai:settingsChanged' | 'app:error', ...)` ↔ `window.api.*.onXxx(callback)`.
- Fire-and-forget (approval decisions): `ipcRenderer.send(...)` ↔ `ipcMain.on(...)`.

## Commands

```bash
pnpm dev               # run the desktop app
pnpm typecheck         # tsc for main/preload/shared and renderer (and apps/web)
pnpm lint              # ESLint (desktop)
pnpm test              # vitest unit tests (desktop)
pnpm prompts:build     # regenerate content.generated.ts after editing a prompt .md
pnpm package           # build installers into apps/desktop/dist
```

## Out of scope

- Drivers beyond the eleven in `main/db/drivers/registry.ts`
- Cloud sync, accounts, any backend
- DBA advisory / performance recommendations

## Working style

Explain everything that you do.
- Keep explanations grounded in this codebase — use actual file paths and function names.

## Documentation for Electron, React and TypeScript

- For Electron, electron-vite, and related build tooling, fetch documentation using the Context7 MCP server. Use `/electron/electron` for core Electron APIs and `/websites/electron-vite` for electron-vite. Use even when you think you know the answer — API details across Electron versions change.
- For the Vercel AI SDK, use Context7 with `/vercel/ai`.
- For nodejs-polars, use Context7 with `/pola-rs/nodejs-polars`.
- For React and TypeScript, use your own knowledge. Only perform an MCP lookup if requested.
- THIS REPO USES PNPM
