// The original (and, historically, only) driver — ported near-verbatim from
// the pre-abstraction pool.ts/query.ts/schema.ts. See those files' git
// history for the original comments this was extracted from.
import mysql from 'mysql2/promise';
import type { RowDataPacket, PoolOptions } from 'mysql2/promise';
import type { ColumnMeta, QueryResult, SchemaSnapshot, TableMeta } from '../../../shared/types';
import { formatDateTimeText } from './dateFormat';
import { parseSslMode } from './sslMode';
import type { DriverAdapter, DriverHandle } from './types';

// Mirrors sslOptionsFor in postgres.ts: mysql2's `uri` option does not
// reliably parse `?ssl=...`/`?sslmode=...` query params itself, and unlike
// Postgres, a server that requires TLS (require_secure_transport=ON on
// managed MariaDB — Aiven/Azure/DigitalOcean, etc.) doesn't fail the
// handshake with a clean "SSL required" error; it just drops the socket,
// which mysql2 reports as the generic PROTOCOL_CONNECTION_LOST /
// "Connection lost: The server closed the connection". So we read the
// query string ourselves, same as Postgres, rather than relying on mysql2.
function sslOptionsFor(url: string): PoolOptions['ssl'] {
  const mode = parseSslMode(url);
  if (mode === 'require' || mode === 'no-verify') {
    return { rejectUnauthorized: false };
  }
  if (mode === 'verify-full' || mode === 'verify-ca') {
    return { rejectUnauthorized: true };
  }
  return undefined;
}

// mysql2's `uri` option parses the URI's own query string into top-level
// config keys (it understands `?ssl=...`, not the `sslmode=...` convention
// this app's connection strings use across every driver) — left in place it
// logs "Ignoring invalid configuration option ... sslmode" on every
// connect. sslOptionsFor() above already reads `sslmode` off the original
// url and turns it into a real `ssl` option, so strip it before handing the
// url to mysql2 as `uri` to stop it re-parsing (and misunderstanding) the
// same param a second time.
function stripSslMode(url: string): string {
  try {
    const parsed = new URL(url);
    parsed.searchParams.delete('sslmode');
    return parsed.toString();
  } catch {
    return url;
  }
}

function typeCast(field: mysql.TypeCastField, next: () => unknown): unknown {
  switch (field.type) {
    case 'DATETIME':
    case 'TIMESTAMP': {
      const raw = field.string();
      return raw === null ? null : formatDateTimeText(raw);
    }
    // MySQL has no real boolean type — BOOLEAN/BOOL columns are stored as
    // TINYINT(1). field.length === 1 is the conventional signal that a
    // TINYINT was declared as a boolean rather than a small integer.
    case 'TINY':
      if (field.length === 1) {
        const raw = field.string();
        return raw === null ? null : raw !== '0';
      }
      return next();
    default:
      return next();
  }
}

async function createPool(url: string): Promise<DriverHandle> {
  const pool = mysql.createPool({
    uri: stripSslMode(url),
    connectionLimit: 5,
    // Keep date/time columns as plain strings and DECIMAL as a string
    // (never a lossy JS float) — these two options do most of the
    // type-fidelity work for free.
    dateStrings: true,
    decimalNumbers: false,
    ssl: sslOptionsFor(url),
  });
  await pool.query('SELECT 1');
  return pool;
}

async function testConnection(url: string): Promise<void> {
  const pool = mysql.createPool({
    uri: stripSslMode(url),
    connectionLimit: 1,
    ssl: sslOptionsFor(url),
  });
  try {
    await pool.query('SELECT 1');
  } finally {
    await pool.end().catch(() => {});
  }
}

// runQuery's handle is either the pool or a connection already pinned for a
// transaction (beginTransaction, or runReadOnly's READ ONLY one) — only the
// pool has getConnection(). A pinned connection remembers its pool here so
// KILL QUERY can still be sent from a second connection while it's busy.
const poolOfPinned = new WeakMap<mysql.PoolConnection, mysql.Pool>();

function isPool(handle: DriverHandle): handle is mysql.Pool {
  return typeof (handle as mysql.Pool).getConnection === 'function';
}

async function pinConnection(pool: mysql.Pool): Promise<mysql.PoolConnection> {
  const connection = await pool.getConnection();
  poolOfPinned.set(connection, pool);
  return connection;
}

// Runs on a single checked-out connection rather than pool.query() (which
// picks and releases one internally) so its threadId is known — KILL QUERY
// needs to name the specific connection to interrupt, not just "some query
// on this pool." Given a pinned connection, runs on it and leaves releasing
// it to whoever pinned it.
async function runQuery(
  handle: DriverHandle,
  sql: string,
  signal?: AbortSignal,
): Promise<Omit<QueryResult, 'elapsedMs' | 'truncated'>> {
  const ownsConnection = isPool(handle);
  const connection = ownsConnection ? await handle.getConnection() : (handle as mysql.PoolConnection);
  const pool = ownsConnection ? handle : poolOfPinned.get(connection);

  // KILL QUERY interrupts just the statement, not the connection — the
  // connection stays usable and gets released normally below. The
  // in-flight connection.query() call then rejects on its own once the
  // server drops it (ER_QUERY_INTERRUPTED), the same way any other
  // server-side error would surface, so there's no need to race this
  // against that promise.
  const onAbort = (): void => {
    pool?.query('KILL QUERY ?', [connection.threadId]).catch(() => {});
  };
  if (signal) {
    if (signal.aborted) onAbort();
    else signal.addEventListener('abort', onAbort, { once: true });
  }

  try {
    const [result, fields] = await connection.query({ sql, rowsAsArray: true, typeCast });

    // Non-SELECT statements (INSERT/UPDATE/DELETE/DDL) come back as a
    // ResultSetHeader, not a row array — `fields` is undefined in that case
    // too. We surface a sensible empty result carrying the affected-row
    // count, since the app's write-gate lives in the AI-approval layer, not
    // in the query executor.
    if (!Array.isArray(result)) {
      const header = result as mysql.ResultSetHeader;
      return { columns: [], rows: [], rowCount: header.affectedRows ?? 0 };
    }

    const rows = result as unknown[][];
    const columns = (fields ?? []).map((f) => f.name);

    return { columns, rows: rows as QueryResult['rows'], rowCount: rows.length };
  } finally {
    signal?.removeEventListener('abort', onAbort);
    if (ownsConnection) connection.release();
  }
}

interface ForeignKeyRef {
  table: string;
  column: string;
}

const isPrimaryKey = (columnKey: string): boolean => columnKey.toUpperCase() === 'PRI';
const isNullable = (value: string): boolean => value.toUpperCase() === 'YES';

async function getSchema(handle: DriverHandle): Promise<SchemaSnapshot> {
  const pool = handle as mysql.Pool;

  const [[dbRow]] = await pool.query<RowDataPacket[]>('SELECT DATABASE() AS db');
  const databaseName: string = dbRow.db;

  // Views come along in the same query (tagged by TABLE_TYPE) rather than a
  // second round trip — the column/FK queries below already run schema-wide
  // with no table-type filter, so a view's columns are fetched for free too.
  const [tableRows] = await pool.query<RowDataPacket[]>(
    "SELECT TABLE_NAME, TABLE_TYPE FROM information_schema.tables WHERE table_schema = ? AND table_type IN ('BASE TABLE', 'VIEW') ORDER BY TABLE_NAME",
    [databaseName],
  );

  // Both fetched once for the whole schema, not once per table — a
  // per-table query here would mean 1 + 2N round trips for N tables (a
  // 50-table schema costing 101 round trips just to populate the sidebar).
  // 3 queries total regardless of table count.
  const [fkRows] = await pool.query<RowDataPacket[]>(
    'SELECT TABLE_NAME, COLUMN_NAME, REFERENCED_TABLE_NAME, REFERENCED_COLUMN_NAME FROM information_schema.key_column_usage WHERE CONSTRAINT_SCHEMA = ? AND REFERENCED_TABLE_NAME IS NOT NULL ORDER BY TABLE_NAME, ORDINAL_POSITION',
    [databaseName],
  );

  const [columnRows] = await pool.query<RowDataPacket[]>(
    'SELECT TABLE_NAME, COLUMN_NAME, DATA_TYPE, COLUMN_KEY, IS_NULLABLE FROM information_schema.columns WHERE table_schema = ? ORDER BY TABLE_NAME, ORDINAL_POSITION',
    [databaseName],
  );

  const foreignKeysByTable = new Map<string, Map<string, ForeignKeyRef>>();
  for (const fkRow of fkRows) {
    const tableName: string = fkRow.TABLE_NAME;
    if (!foreignKeysByTable.has(tableName)) foreignKeysByTable.set(tableName, new Map());
    foreignKeysByTable.get(tableName)!.set(fkRow.COLUMN_NAME, {
      table: fkRow.REFERENCED_TABLE_NAME,
      column: fkRow.REFERENCED_COLUMN_NAME,
    });
  }

  const columnsByTable = new Map<string, RowDataPacket[]>();
  for (const columnRow of columnRows) {
    const tableName: string = columnRow.TABLE_NAME;
    if (!columnsByTable.has(tableName)) columnsByTable.set(tableName, []);
    columnsByTable.get(tableName)!.push(columnRow);
  }

  const toTableMeta = (tableRow: RowDataPacket): TableMeta => {
    const tableName: string = tableRow.TABLE_NAME;
    const foreignKeys = foreignKeysByTable.get(tableName) ?? new Map<string, ForeignKeyRef>();

    const columns: ColumnMeta[] = (columnsByTable.get(tableName) ?? []).map((row) => {
      const name: string = row.COLUMN_NAME;
      const fk = foreignKeys.get(name);
      return {
        name,
        dataType: row.DATA_TYPE,
        isPrimaryKey: isPrimaryKey(row.COLUMN_KEY),
        isForeignKey: fk !== undefined,
        references: fk,
        nullable: isNullable(row.IS_NULLABLE),
      };
    });

    return { name: tableName, schema: databaseName, columns };
  };

  const tables: TableMeta[] = tableRows.filter((r) => r.TABLE_TYPE === 'BASE TABLE').map(toTableMeta);
  const views: TableMeta[] = tableRows.filter((r) => r.TABLE_TYPE === 'VIEW').map(toTableMeta);

  return { schema: databaseName, tables, views };
}

async function closePool(handle: DriverHandle): Promise<void> {
  await (handle as mysql.Pool).end().catch(() => {});
}

// Checks out a single physical connection and pins it for the transaction's
// duration — pool.query() doesn't guarantee two calls land on the same
// underlying connection, which BEGIN/COMMIT/ROLLBACK require. The returned
// connection is handed straight back to runQuery as the "handle" for every
// statement inside the transaction (runQuery tells it apart from the pool).
async function beginTransaction(handle: DriverHandle): Promise<DriverHandle> {
  const connection = await pinConnection(handle as mysql.Pool);
  await connection.query('BEGIN');
  return connection;
}

async function commit(txHandle: DriverHandle): Promise<void> {
  const connection = txHandle as mysql.PoolConnection;
  try {
    await connection.query('COMMIT');
  } finally {
    connection.release();
  }
}

async function rollback(txHandle: DriverHandle): Promise<void> {
  const connection = txHandle as mysql.PoolConnection;
  try {
    await connection.query('ROLLBACK');
  } finally {
    connection.release();
  }
}

// Auto-run path for read-only AI queries: a READ ONLY transaction, always
// rolled back. Writes inside it fail with ER_CANT_EXECUTE_IN_READ_ONLY_TRANSACTION.
async function runReadOnly(
  handle: DriverHandle,
  sql: string,
  signal?: AbortSignal,
): Promise<Omit<QueryResult, 'elapsedMs' | 'truncated'>> {
  const connection = await pinConnection(handle as mysql.Pool);
  try {
    await connection.query('START TRANSACTION READ ONLY');
    return await runQuery(connection, sql, signal);
  } finally {
    await connection.query('ROLLBACK').catch(() => {});
    connection.release();
  }
}

export const mysqlAdapter: DriverAdapter = {
  id: 'mysql',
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
