# Security policy

Waypoint holds database credentials and AI provider keys, so security reports
are taken seriously and handled privately.

## Reporting a vulnerability

**Please don't open a public issue for security problems.** Report them through
GitHub's private vulnerability reporting instead:

1. Go to the repository's **Security** tab.
2. Choose **Report a vulnerability** (or open
   <https://github.com/Kr1dhay/ai-database/security/advisories/new>).
3. Describe the issue, the affected version, and steps to reproduce.

You'll get an acknowledgement within a few days. Once a fix is ready we'll
publish an advisory and credit you, unless you'd rather stay anonymous.

## Supported versions

Only the latest release receives security fixes.

## Scope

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

## How Waypoint protects your data

- No backend and no telemetry. The app talks only to the databases you
  configure and the AI provider you choose.
- AI keys and connection strings are encrypted with the OS keychain via
  Electron `safeStorage`; the renderer never receives them.
- The renderer is sandboxed with context isolation and a strict CSP, can't
  navigate or open windows, and has every permission request denied.
- Packaged builds flip Electron fuses that disable `ELECTRON_RUN_AS_NODE`,
  `NODE_OPTIONS`, `--inspect`, and loading code from outside the
  integrity-checked asar.
