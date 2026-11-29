# Changelog

All notable changes to Waypoint are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses
[Semantic Versioning](https://semver.org/).

## [1.0.0] — Unreleased

The first public, open-source release.

### Added

- **Bring your own AI key, from any of four providers.** Anthropic, OpenAI,
  Google Gemini or OpenRouter, chosen in Settings → AI. Keys are encrypted
  with the OS keychain, can be tested without spending tokens, and switching
  provider or model needs no restart.
- **Safety notebooks.** AI-built, re-runnable notebooks of SQL cells, derive
  steps and charts. Run all stops at the first failure or approval, and cells
  can be edited, reordered, inserted and re-run by hand.
- **Python notebooks.** A Jupyter kernel per notebook with HTML output,
  Interrupt and Restart, and a first-run setup checklist. Code only runs when
  you press Run, never during an AI turn.
- **Enforced read-only SQL.** A lexer-based classifier plus READ ONLY
  transactions on PostgreSQL, MySQL/MariaDB, SQLite, Oracle, SQL Server,
  Redshift and CockroachDB. Optional auto-run for provably read-only queries
  in Safety notebooks.
- **SSH host-key pinning** (trust on first use) and a `disable` / `require` /
  `verify-full` SSL mode per connection.
- **Dark, Light and System themes**, Inter and JetBrains Mono bundled locally,
  a native menu, keyboard shortcuts and toasts.
- **Settings → Privacy**: where your data goes, the schema-sharing toggle,
  and "Delete all local data".
- Installers for macOS on Apple Silicon (dmg/zip) and Windows (NSIS), built
  by GitHub Actions and published on GitHub Releases, with Electron fuses and
  a hardened runtime. Builds are not code-signed yet.

### Changed

- The app is now called **Waypoint**, with a new icon.
- "Books" are now called **notebooks** throughout the UI.
- AI settings moved from a `.env` file into the app. Existing `.env` files
  are ignored.
- Saved data is written atomically; a corrupt file is set aside as
  `*.corrupt-<timestamp>` instead of being lost.

### Security

- The renderer is fully sandboxed, can't navigate or open windows, has a
  strict CSP, and is denied all permission requests.
- Python processes receive an allowlisted environment with no secrets.
- Notebook edits arriving over IPC are validated.

### Removed

- The promptfoo evaluation suites.
