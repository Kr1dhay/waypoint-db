import { Pool, TypeOverrides, types, type PoolClient, type PoolConfig } from 'pg';
import type { CellValue, ColumnMeta, QueryResult, SchemaSnapshot, TableMeta } from '../../../shared/types';
import { formatDateTimeText } from './dateFormat';
import { parseSslMode } from './sslMode';
import type { DriverAdapter, DriverHandle } from './types';

// Scoped per-pool via `types:` below — never pg's module-level
// setTypeParser, which would mutate global parser state and leak into any
// other Pool in the process. DATE/TIMESTAMP/TIMESTAMPTZ get the same
// "YYYY-MM-DDTHH:MM:SS, no fractional seconds" reformatting as the mysql
// adapter. TIMESTAMPTZ's offset is discarded (not converted) to match that
// existing timezone-naive convention — a deliberate choice, not an
// oversight. NUMERIC is already returned as raw text by pg by default; the
// explicit identity parser here is just insurance against that changing.
function buildTypeParsers(): TypeOverrides {
  const overrides = new TypeOverrides();
  const identity = (raw: string): string => raw;
  const dateTime = (raw: string): string => formatDateTimeText(raw);
  overrides.setTypeParser(types.builtins.DATE, identity);
  overrides.setTypeParser(types.builtins.TIMESTAMP, dateTime);
  overrides.setTypeParser(types.builtins.TIMESTAMPTZ, dateTime);
  overrides.setTypeParser(types.builtins.NUMERIC, identity);
  return overrides;
}

// pg's connection-string parsing of `sslmode=...` is inconsistent across
// hosted-Postgres providers (RDS/Supabase/Neon all commonly require TLS but
// present certs that fail default Node verification) — so we read the query
// string ourselves and translate it into `ssl` pool options explicitly
// rather than relying on pg to do it from the connection string alone.
function sslOptionsFor(url: string): PoolConfig['ssl'] {
  const mode = parseSslMode(url);
  if (mode === 'require' || mode === 'no-verify') {
    return { rejectUnauthorized: false };
  }
  if (mode === 'verify-full' || mode === 'verify-ca') {
    return { rejectUnauthorized: true };
  }
  return undefined;
}

function toCellValue(v: unknown): CellValue {
  if (v === null || typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
    return v;
  }
  // JSON/JSONB/array/etc. don't fit CellValue — stringify as a catch-all
  // rather than hand-listing every OID.
  return JSON.stringify(v);
}

async function createPool(url: string): Promise<DriverHandle> {
  const pool = new Pool({
    connectionString: url,
    max: 5,
    types: buildTypeParsers(),
    ssl: sslOptionsFor(url),
  });
  await pool.query('SELECT 1');
  return pool;
}

async function testConnection(url: string): Promise<void> {
  const pool = new Pool({ connectionString: url, max: 1, ssl: sslOptionsFor(url) });
  try {
    await pool.query('SELECT 1');
  } finally {
    await pool.end().catch(() => {});
  }
}

// runQuery's handle is either the pool or a client already pinned for a
// transaction (beginTransaction, or runReadOnly's READ ONLY one). A pinned
// client remembers its pool here so pg_cancel_backend() can still be sent
// from a second client while it's busy.
const poolOfPinned = new WeakMap<PoolClient, Pool>();

async function pinClient(pool: Pool): Promise<PoolClient> {
  const client = await pool.connect();
  poolOfPinned.set(client, pool);
  return client;
}

// Runs on a single checked-out client rather than pool.query() (which picks
// and releases one internally) so its backend pid is known — canceling has
// to name the specific backend process to interrupt, not just "something on
// this pool." Also works for Redshift, which implements the same
// pg_cancel_backend() function. Given a pinned client, runs on it and leaves
// releasing it to whoever pinned it.
async function runQuery(
  handle: DriverHandle,
  sql: string,
  signal?: AbortSignal,
): Promise<Omit<QueryResult, 'elapsedMs' | 'truncated'>> {
  const ownsClient = handle instanceof Pool;
  const client = ownsClient ? await handle.connect() : (handle as PoolClient);
  const pool = ownsClient ? handle : poolOfPinned.get(client);

  // processID is set by pg internally once the connection handshake
  // completes (every checked-out client has one), but isn't part of
  // @types/pg's public Client typing.
  const processId = (client as unknown as { processID: number }).processID;

  // pg has no built-in query-cancel API. pg_cancel_backend() is the
  // documented, cross-version way to do it: a role may always cancel its
  // own backend's queries, and since this connects to the same backend
  // this pool's own credentials own, that permission always holds. Run
  // from a second checked-out client — the one executing `sql` is busy.
  // Like MySQL's KILL QUERY, this interrupts the query, not the connection:
  // the in-flight client.query() call rejects on its own once the server
  // reports "canceling statement due to user request," so there's no need
  // to race this against that promise.
  const onAbort = (): void => {
    pool?.query('SELECT pg_cancel_backend($1)', [processId]).catch(() => {});
  };
  if (signal) {
    if (signal.aborted) onAbort();
    else signal.addEventListener('abort', onAbort, { once: true });
  }

  try {
    const result = await client.query({ text: sql, rowMode: 'array' });

    // Non-SELECT statements (INSERT/UPDATE/DELETE/DDL) have no `fields` and
    // report affected rows via `rowCount` instead — the app's write-gate
    // lives in the AI-approval layer, not here.
    if (result.fields.length === 0) {
      return { columns: [], rows: [], rowCount: result.rowCount ?? 0 };
    }

    const columns = result.fields.map((f) => f.name);
    const rows = result.rows.map((row) => (row as unknown[]).map(toCellValue));

    return { columns, rows: rows as QueryResult['rows'], rowCount: rows.length };
  } finally {
    signal?.removeEventListener('abort', onAbort);
    if (ownsClient) client.release();
  }
}

interface ForeignKeyRef {
  table: string;
  column: string;
}

async function getSchema(handle: DriverHandle): Promise<SchemaSnapshot> {
  const pool = handle as Pool;

  const {
    rows: [{ current_schema: schemaName }],
  } = await pool.query<{ current_schema: string }>('SELECT current_schema()');

  // Views come along in the same query (tagged by table_type) rather than a
  // second round trip — the column/PK/FK queries below already run
  // schema-wide with no table-type filter, so a view's columns are fetched
  // for free too.
  const { rows: tableRows } = await pool.query<{ table_name: string; table_type: string }>(
    "SELECT table_name, table_type FROM information_schema.tables WHERE table_schema = $1 AND table_type IN ('BASE TABLE', 'VIEW') ORDER BY table_name",
    [schemaName],
  );

  // All three fetched once for the whole schema, not once per table — a
  // per-table query here would mean 1 + 3N round trips for N tables (a
  // 50-table schema costing 151 round trips just to populate the sidebar).
  // 5 queries total regardless of table count.
  const { rows: pkRows } = await pool.query<{ table_name: string; column_name: string }>(
    `SELECT kcu.table_name, kcu.column_name
     FROM information_schema.table_constraints tc
     JOIN information_schema.key_column_usage kcu
       ON tc.constraint_name = kcu.constraint_name AND tc.table_schema = kcu.table_schema
     WHERE tc.constraint_type = 'PRIMARY KEY' AND tc.table_schema = $1`,
    [schemaName],
  );
  const primaryKeysByTable = new Map<string, Set<string>>();
  for (const row of pkRows) {
    const keys = primaryKeysByTable.get(row.table_name) ?? new Set<string>();
    keys.add(row.column_name);
    primaryKeysByTable.set(row.table_name, keys);
  }

  const { rows: fkRows } = await pool.query<{
    table_name: string;
    column_name: string;
    referenced_table: string;
    referenced_column: string;
  }>(
    `SELECT kcu.table_name, kcu.column_name, ccu.table_name AS referenced_table, ccu.column_name AS referenced_column
     FROM information_schema.table_constraints tc
     JOIN information_schema.key_column_usage kcu
       ON tc.constraint_name = kcu.constraint_name AND tc.table_schema = kcu.table_schema
     JOIN information_schema.constraint_column_usage ccu
       ON tc.constraint_name = ccu.constraint_name AND tc.table_schema = ccu.table_schema
     WHERE tc.constraint_type = 'FOREIGN KEY' AND tc.table_schema = $1`,
    [schemaName],
  );
  const foreignKeysByTable = new Map<string, Map<string, ForeignKeyRef>>();
  for (const row of fkRows) {
    const refs = foreignKeysByTable.get(row.table_name) ?? new Map<string, ForeignKeyRef>();
    refs.set(row.column_name, { table: row.referenced_table, column: row.referenced_column });
    foreignKeysByTable.set(row.table_name, refs);
  }

  const { rows: columnRows } = await pool.query<{
    table_name: string;
    column_name: string;
    data_type: string;
    is_nullable: string;
  }>(
    'SELECT table_name, column_name, data_type, is_nullable FROM information_schema.columns WHERE table_schema = $1 ORDER BY table_name, ordinal_position',
    [schemaName],
  );
  const columnsByTable = new Map<string, typeof columnRows>();
  for (const row of columnRows) {
    const rowsForTable = columnsByTable.get(row.table_name) ?? [];
    rowsForTable.push(row);
    columnsByTable.set(row.table_name, rowsForTable);
  }

  const toTableMeta = (tableName: string): TableMeta => {
    const primaryKeys = primaryKeysByTable.get(tableName) ?? new Set<string>();
    const foreignKeys = foreignKeysByTable.get(tableName) ?? new Map<string, ForeignKeyRef>();

    const columns: ColumnMeta[] = (columnsByTable.get(tableName) ?? []).map((row) => {
      const fk = foreignKeys.get(row.column_name);
      return {
        name: row.column_name,
        dataType: row.data_type,
        isPrimaryKey: primaryKeys.has(row.column_name),
        isForeignKey: fk !== undefined,
        references: fk,
        nullable: row.is_nullable.toUpperCase() === 'YES',
      };
    });

    return { name: tableName, schema: schemaName, columns };
  };

  const tables: TableMeta[] = tableRows
    .filter((r) => r.table_type === 'BASE TABLE')
    .map((r) => toTableMeta(r.table_name));
  const views: TableMeta[] = tableRows
    .filter((r) => r.table_type === 'VIEW')
    .map((r) => toTableMeta(r.table_name));

  return { schema: schemaName, tables, views };
}

async function closePool(handle: DriverHandle): Promise<void> {
  await (handle as Pool).end().catch(() => {});
}

// Checks out a single physical client and pins it for the transaction's
// duration — same reasoning as the mysql adapter's beginTransaction: a
// pool doesn't guarantee two calls land on the same connection, which
// BEGIN/COMMIT/ROLLBACK require. The returned client satisfies the same
// `.query()` shape runQuery expects.
async function beginTransaction(handle: DriverHandle): Promise<DriverHandle> {
  const client = await pinClient(handle as Pool);
  await client.query('BEGIN');
  return client;
}

async function commit(txHandle: DriverHandle): Promise<void> {
  const client = txHandle as PoolClient;
  try {
    await client.query('COMMIT');
  } finally {
    client.release();
  }
}

async function rollback(txHandle: DriverHandle): Promise<void> {
  const client = txHandle as PoolClient;
  try {
    await client.query('ROLLBACK');
  } finally {
    client.release();
  }
}

// Auto-run path for AI-proposed queries the classifier judged read-only: a
// READ ONLY transaction that is always rolled back, so even a function with a
// hidden side effect can't commit anything. Works on Postgres, Redshift and
// CockroachDB alike.
async function runReadOnly(
  handle: DriverHandle,
  sql: string,
  signal?: AbortSignal,
): Promise<Omit<QueryResult, 'elapsedMs' | 'truncated'>> {
  const client = await pinClient(handle as Pool);
  try {
    await client.query('BEGIN TRANSACTION READ ONLY');
    return await runQuery(client, sql, signal);
  } finally {
    await client.query('ROLLBACK').catch(() => {});
    client.release();
  }
}

export const postgresAdapter: DriverAdapter = {
  id: 'postgres',
  createPool,
  testConnection,
  runQuery,
  getSchema,
  closePool,
  beginTransaction,
  commit,
  rollback,
  runReadOnly,
};
