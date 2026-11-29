<p align="center">
  <img src="logo.png" alt="Waypoint" width="128" height="128">
</p>

<h1 align="center">Waypoint</h1>

<p align="center">
  An AI-assisted desktop database client. Ask in plain language; review and approve every query before it runs.
  <br>
  Bring your own AI key. No backend, no telemetry.
</p>

---

Waypoint connects to your databases, reads their schema, and lets an AI model
help you write and understand queries. The AI **proposes** SQL; nothing runs
until you approve it (and you can edit it first). After a query runs, the AI
inspects a private copy of the results to check its own work before
answering.

## Features

- **Chat with your database.** Ask a question, review the proposed SQL,
  approve or edit it, see the results and charts.
- **Safety notebooks.** The AI builds a re-runnable notebook of SQL cells,
  derive steps and charts. Writes always wait for approval; provably read-only
  queries can run automatically if you turn that on.
- **Python notebooks.** The AI writes Python cells that run on a local Jupyter
  kernel, with your database connection available as `conn`. Code only runs
  when you press Run.
- **A full SQL client.** Query editor with formatting and multiple tabs,
  results grid with filters and CSV export, schema explorer, ER diagrams,
  saved queries, and table transfer between two connections.
- **Dark, Light and System themes.**

### Supported databases

MySQL, MariaDB, PostgreSQL, Amazon Redshift, CockroachDB, SQLite, Snowflake,
Databricks, Microsoft SQL Server, Oracle and Google BigQuery. Connections can
go through an SSH tunnel and use `disable`, `require` or `verify-full` SSL.

### Supported AI providers

Anthropic (Claude), OpenAI, Google Gemini and OpenRouter. Open
**Settings → AI**, choose a provider, paste your API key and press Save. The
key is tested against the provider's model list (no tokens spent), and you
can switch provider or model at any time without restarting.

## Privacy

- Waypoint has **no server and no telemetry**. It talks only to the databases
  you connect to and the AI provider you choose.
- What goes to the AI provider: your messages, your database **schema**
  (table and column names; you can turn this off in Settings → Privacy), and
  the query results you choose to share with the AI.
- API keys and connection passwords are encrypted with your operating
  system's keychain (via Electron `safeStorage`) and never leave the main
  process.
- **Settings → Privacy → Delete all local data** removes every saved
  connection, key, chat, notebook and setting.

## Install

Download the latest installer from the
[Releases](https://github.com/Kr1dhay/ai-database/releases) page.

Installers are provided for **macOS on Apple Silicon** (M1 or later) and
**Windows** (x64). Builds aren't signed with a paid certificate yet, so your OS
will warn you the first time:

- **macOS:** the app is ad-hoc signed but not notarized. Right-click
  Waypoint in Applications → **Open** → **Open**. If macOS says the app is
  damaged, run `xattr -dr com.apple.quarantine /Applications/Waypoint.app`.
  If macOS asks whether Waypoint may use the keychain item "Waypoint Safe
  Storage" (this happens when the item was created by a different build, such
  as one you built from source), choose **Always Allow**. That keychain item
  holds the key Waypoint uses to encrypt your saved credentials.
- **Windows:** SmartScreen shows "Windows protected your PC". Choose
  **More info** → **Run anyway**.

Intel Macs and Linux aren't release targets, but you can build for them from
source (see below).

### Python notebooks

Python notebooks need a local Python 3 with Jupyter Kernel Gateway, plus the
driver for your database:

```bash
python3 -m pip install jupyter_kernel_gateway ipykernel <driver>
```

| Database | `<driver>` |
| --- | --- |
| PostgreSQL, Redshift, CockroachDB | `psycopg2-binary` |
| MySQL, MariaDB | `pymysql` |
| SQL Server | `pyodbc` or `pymssql` |
| Oracle | `oracledb` |
| Snowflake | `snowflake-connector-python` |
| Databricks | `databricks-sql-connector` |
| BigQuery | `google-cloud-bigquery` |
| SQLite | nothing extra (built in) |

Waypoint shows a setup checklist the first time you open a Python notebook
(also under **Settings → Python**), with the exact command for your
interpreter and a **Re-check** button.

## Build from source

You need Node.js (version in [`.nvmrc`](.nvmrc)) and pnpm via Corepack.

```bash
corepack enable
pnpm install       # also downloads Electron and builds better-sqlite3
pnpm dev           # run the app with hot reload
pnpm test          # unit tests
pnpm package       # installers for your platform in apps/desktop/dist
```

For a realistic database to try things against, [`local-tests/demo-olist`](local-tests/demo-olist/README.md)
builds a MySQL database from the real Olist e-commerce dataset in Docker.

The repository is a pnpm workspace: the desktop app is in `apps/desktop`, and
`apps/web` is the project website. [`CLAUDE.md`](CLAUDE.md) describes the
architecture in detail.

## Contributing

Contributions are welcome. See [`CONTRIBUTING.md`](CONTRIBUTING.md), and
please follow the [Code of Conduct](CODE_OF_CONDUCT.md). Report security
issues privately as described in [`SECURITY.md`](SECURITY.md).

## License

Waypoint is free software under the [GNU Affero General Public License
v3.0](LICENSE).
