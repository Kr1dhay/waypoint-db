// Builds a ready-to-run Python snippet that connects directly to a book's
// bound database, using the real decrypted credentials (getSavedConnections
// holds them in plaintext in main's memory only — see db/pool.ts).
//
// buildPythonDbConnection() only builds the text; ensurePythonDbConnection()
// below is what actually runs it — as a hidden execute request straight to
// the book's kernel (main/notebook/kernelClient.ts's runCell, the same
// primitive a visible cell uses), never as part of any cell's own source.
// That's deliberate: a cell's code is rendered in the UI, persisted to the
// book file, and sent to the model as context on later turns, so anything
// written there is not a place to put a live password. The model still
// never sees the credentials either way — only that a `conn` variable is
// now available in the kernel to write code against.
//
// Only drivers with a well-known, commonly-installed Python client are
// covered. Each snippet's leading comment names that package explicitly,
// since a missing import is otherwise an opaque ModuleNotFoundError in a
// cell the user didn't write themselves.
import { getSavedConnections } from '../../db/pool';
import { hasPythonModule, resolvePythonStatus } from '../../python/interpreter';
import { runCell as runKernelCell } from '../../notebook/kernelClient';
import { ensureSession, getInjectedConnection, setInjectedConnection } from '../../notebook/sessions';
import { parseConnectionInput } from '../../../shared/connectionUrl';
import type { DriverId } from '../../../shared/driver';
import type { PythonDbPackageStatus } from '../../../shared/python';

// One entry per driver this feature supports (sqlite and mssql are handled
// separately below: sqlite needs nothing beyond the stdlib, mssql tries two
// candidates). Checked *before* the cell runs — see checkPythonDbPackage —
// so a missing package surfaces as a plain sentence from the model instead
// of a ModuleNotFoundError buried in a traceback the user didn't expect.
const PACKAGE_BY_DRIVER: Partial<Record<DriverId, { module: string; pipName: string }>> = {
  mysql: { module: 'pymysql', pipName: 'pymysql' },
  mariadb: { module: 'pymysql', pipName: 'pymysql' },
  postgres: { module: 'psycopg2', pipName: 'psycopg2-binary' },
  redshift: { module: 'psycopg2', pipName: 'psycopg2-binary' },
  snowflake: { module: 'snowflake.connector', pipName: 'snowflake-connector-python' },
  databricks: { module: 'databricks.sql', pipName: 'databricks-sql-connector' },
  // Oracle's own official Python driver — like its Node counterpart, Thin
  // mode by default (no Instant Client install needed).
  oracle: { module: 'oracledb', pipName: 'oracledb' },
  // CockroachDB speaks the Postgres wire protocol — same client as
  // postgres/redshift above.
  cockroachdb: { module: 'psycopg2', pipName: 'psycopg2-binary' },
  bigquery: { module: 'google.cloud.bigquery', pipName: 'google-cloud-bigquery' },
};

// mssql alone has two acceptable clients (see buildPythonDbConnection's own
// comment on why) — either one importing is a pass.
const MSSQL_CANDIDATES = [
  { module: 'pyodbc', pipName: 'pyodbc' },
  { module: 'pymssql', pipName: 'pymssql' },
];

// Whether the Python package(s) a driver's connection snippet needs are
// actually importable on the given interpreter. Returns null for drivers
// that need nothing beyond the stdlib (sqlite) or nothing at all (unbound/
// unsupported) — distinct from `{ available: false }`, which means a real
// package is missing.
export async function checkPythonDbPackage(
  driver: DriverId,
  pythonPath: string,
): Promise<PythonDbPackageStatus | null> {
  if (driver === 'sqlite') return null;

  const candidates = driver === 'mssql' ? MSSQL_CANDIDATES : PACKAGE_BY_DRIVER[driver] ? [PACKAGE_BY_DRIVER[driver]!] : null;
  if (!candidates) return null;

  for (const candidate of candidates) {
    if (await hasPythonModule(pythonPath, candidate.module)) return { available: true };
  }
  return {
    available: false,
    pipName: candidates[0].pipName,
    installHint: `pip install ${candidates.map((c) => c.pipName).join(' (or: pip install ')}${candidates.length > 1 ? ')' : ''}`,
  };
}

function pyStr(value: string): string {
  // JSON's double-quoted string escaping is a valid subset of Python's —
  // same quote/backslash/control-char/unicode escape rules — so this is a
  // safe, simple way to embed an arbitrary credential as a Python literal.
  return JSON.stringify(value);
}

// A book's Python cells all share one kernel (see PythonCell.tsx), so a
// `conn` opened by an earlier cell is still alive — in scope, in
// `globals()` — by the time a later cell runs, the same way any other
// variable persists between cells in a real notebook. Every write_python
// call that touches the database still gets its own copy of this snippet
// (the model can't know at write-time whether some other cell already
// connected, or whether the user will run this one first), so the connect
// call itself is guarded: only run it if `conn` isn't already sitting in
// the kernel's namespace. A fresh kernel (first run, or after a restart)
// has no `conn`, so it connects normally; every subsequent cell reuses it
// instead of opening (and leaking) a second physical connection.
function guardAgainstReconnect(connectCode: string): string {
  const indented = connectCode
    .split('\n')
    .map((line) => (line.length > 0 ? `    ${line}` : line))
    .join('\n');
  return `if 'conn' not in globals():\n${indented}`;
}

// parseConnectionInput deliberately blanks the password (it's also used to
// prefill the renderer-facing edit-connection form) — re-extract the real
// one here, main-process-only, the same way connections.ts's
// withExistingPassword does.
function realPassword(url: string, driver: DriverId): string {
  if (driver === 'sqlite') return '';
  try {
    return decodeURIComponent(new URL(url).password);
  } catch {
    return '';
  }
}

export function buildPythonDbConnection(connectionId: string): { code: string; driver: DriverId } | { error: string } {
  const saved = getSavedConnections().find((c) => c.id === connectionId);
  if (!saved) return { error: 'No database connection is bound to this book.' };

  const input = parseConnectionInput(saved.name, saved.url);
  const password = realPassword(saved.url, input.driver);
  const driver = input.driver;

  switch (input.driver) {
    case 'sqlite':
      return { driver, code: guardAgainstReconnect(`import sqlite3\nconn = sqlite3.connect(${pyStr(input.filePath)})`) };

    case 'mysql':
    case 'mariadb':
      return {
        driver,
        code: `# Requires: pip install pymysql\n${guardAgainstReconnect(
          `import pymysql\nconn = pymysql.connect(host=${pyStr(input.host)}, port=${input.port}, user=${pyStr(input.user)}, password=${pyStr(password)}, database=${pyStr(input.database)})`,
        )}`,
      };

    case 'postgres':
    case 'redshift':
    case 'cockroachdb':
      return {
        driver,
        code: `# Requires: pip install psycopg2-binary\n${guardAgainstReconnect(
          `import psycopg2\nconn = psycopg2.connect(host=${pyStr(input.host)}, port=${input.port}, user=${pyStr(input.user)}, password=${pyStr(password)}, dbname=${pyStr(input.database)}${input.sslMode !== 'disable' ? `, sslmode='${input.sslMode}'` : ''})`,
        )}`,
      };

    case 'snowflake':
      return {
        driver,
        code: `# Requires: pip install snowflake-connector-python\n${guardAgainstReconnect(
          `import snowflake.connector\nconn = snowflake.connector.connect(account=${pyStr(input.account)}, user=${pyStr(input.user)}, password=${pyStr(password)}, database=${pyStr(input.database)}, schema=${pyStr(input.schema)}${input.warehouse ? `, warehouse=${pyStr(input.warehouse)}` : ''}${input.role ? `, role=${pyStr(input.role)}` : ''})`,
        )}`,
      };

    case 'databricks':
      return {
        driver,
        code: `# Requires: pip install databricks-sql-connector\n${guardAgainstReconnect(
          `from databricks import sql\nconn = sql.connect(server_hostname=${pyStr(input.host)}, http_path=${pyStr(input.httpPath)}, access_token=${pyStr(password)})`,
        )}`,
      };

    case 'oracle':
      return {
        driver,
        code: `# Requires: pip install oracledb\n${guardAgainstReconnect(
          `import oracledb\nconn = oracledb.connect(user=${pyStr(input.user)}, password=${pyStr(password)}, dsn=${pyStr(`${input.host}:${input.port}/${input.database}`)})`,
        )}`,
      };

    case 'bigquery': {
      // bigquery.Client isn't a DB-API connection object the way every other
      // branch's `conn` is, but it's the equivalent top-level handle code
      // then calls .query(sql) on — named `conn` anyway for the same
      // guard/reuse convention as every other driver here. No key file means
      // this connection uses gcloud Application Default Credentials instead
      // (see parseBigQueryUrl in main/db/drivers/bigquery.ts) — plain
      // bigquery.Client() picks those up on its own, same fallback the Node
      // adapter relies on.
      const locationKwarg = input.location ? `, location=${pyStr(input.location)}` : '';
      const connectCall = input.filePath
        ? `bigquery.Client.from_service_account_json(${pyStr(input.filePath)}, project=${pyStr(input.account)}${locationKwarg})`
        : `bigquery.Client(project=${pyStr(input.account)}${locationKwarg})`;
      return {
        driver,
        code: `# Requires: pip install google-cloud-bigquery\n${guardAgainstReconnect(
          `from google.cloud import bigquery\nconn = ${connectCall}`,
        )}`,
      };
    }

    case 'mssql':
      // Two different clients, deliberately both attempted: pyodbc is the
      // Microsoft-supported one but needs the actual ODBC Driver for SQL
      // Server installed at the OS level (msodbcsql17/18) — a system
      // dependency this app has no way to check for — while pymssql is a
      // pure Python wheel (bundles FreeTDS) with no such requirement, so
      // it's the more reliable fallback on a machine that's never had the
      // Microsoft driver set up. Whichever import succeeds first is used.
      return {
        driver,
        code: `# Requires: pip install pyodbc (or: pip install pymssql)
# pyodbc also needs the Microsoft ODBC Driver for SQL Server installed at the
# OS level (msodbcsql17/18) — if pyodbc.connect() fails with "Can't open
# lib", the driver name below doesn't match what's actually installed (check
# \`odbcinst -q -d\` for the exact name) or pymssql is the easier path.
${guardAgainstReconnect(
  `_host, _port, _user, _password, _database = ${pyStr(input.host)}, ${input.port}, ${pyStr(input.user)}, ${pyStr(password)}, ${pyStr(input.database)}
try:
    import pyodbc
    conn = pyodbc.connect(
        f"DRIVER={{ODBC Driver 18 for SQL Server}};SERVER={_host},{_port};"
        f"DATABASE={_database};UID={_user};PWD={_password};TrustServerCertificate=yes"
    )
except ImportError:
    import pymssql
    conn = pymssql.connect(server=_host, port=_port, user=_user, password=_password, database=_database)`,
)}`,
      };
  }
}

// Run before connecting a kernel that already has `conn` from a different
// database (the notebook was rebound): close and drop the old connection so
// the guarded connect snippet actually runs again.
const RESET_CONN = `try:
    conn.close()
except Exception:
    pass
globals().pop('conn', None)`;

// Credentials the connect snippet used as temporaries shouldn't linger as
// readable variables in the kernel (where any cell, or the AI's view of a
// cell's output, could print them).
const SCRUB_TEMPORARIES = `for _n in ('_host', '_port', '_user', '_password', '_database', '_n'):
    globals().pop(_n, None)`;

/** Forget that `conn` was injected (e.g. after a kernel restart). */
export function clearInjectedConnection(sessionId: string): void {
  setInjectedConnection(sessionId, null);
}

export async function ensurePythonDbConnection(
  sessionId: string,
  connectionId: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const previous = getInjectedConnection(sessionId);
  if (previous === connectionId) return { ok: true };

  const connection = buildPythonDbConnection(connectionId);
  if ('error' in connection) return { ok: false, error: connection.error };

  const pythonStatus = await resolvePythonStatus();
  if (!pythonStatus.interpreter) {
    return { ok: false, error: 'No local Python interpreter found. Install Python and try again.' };
  }
  const packageStatus = await checkPythonDbPackage(connection.driver, pythonStatus.interpreter.path);
  if (packageStatus && !packageStatus.available) {
    return { ok: false, error: `Required package not installed: ${packageStatus.installHint}` };
  }

  try {
    const handle = await ensureSession(sessionId);
    if (previous) await runKernelCell(handle, RESET_CONN);
    const output = await runKernelCell(handle, `${connection.code}\n${SCRUB_TEMPORARIES}`);
    if (output.error) {
      return { ok: false, error: `${output.error.ename}: ${output.error.evalue}` };
    }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }

  setInjectedConnection(sessionId, connectionId);
  return { ok: true };
}
