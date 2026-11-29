// mssql (tedious under the hood) is the standard promise-based SQL Server
// driver, with a Pool-shaped API like pg/mysql2. Unlike those two, it has no
// connection-string parsing that matches this app's URL convention, so the
// URL is parsed by hand into a config object — same approach as
// parseSnowflakeUrl/parseDatabricksUrl for their SDKs' config-object APIs.
import sql, {
  type config as MssqlConfig,
  type ConnectionPool,
  type Transaction,
  type IColumnMetadata,
  type IResult,
} from 'mssql';
import type { CellValue, ColumnMeta, QueryResult, SchemaSnapshot, TableMeta } from '../../../shared/types';
import { parseSslMode } from './sslMode';
import type { DriverAdapter, DriverHandle } from './types';

// mssql's CJS module.exports has ConnectionPool/Transaction as plain
// properties, but they aren't statically analyzable named ESM exports (see
// Node's cjs-module-lexer), so they must come off the default import at
// runtime — only their types can be named-imported above.
const { ConnectionPool: ConnectionPoolCtor, Transaction: TransactionCtor } = sql;

// Mirrors sslOptionsFor in postgres.ts/mysql.ts: read the `sslmode` query
// param ourselves rather than relying on driver-specific parsing (mssql has
// none for this at all — it takes plain `encrypt`/`trustServerCertificate`
// booleans). No sslmode -> encrypt: false, which matches a bare local Docker
// container with no certificate configured at all. `require`/`no-verify`
// encrypts but doesn't verify the cert (same meaning as pg's
// rejectUnauthorized: false for RDS-style managed hosts with unverifiable
// certs); `verify-full`/`verify-ca` encrypts and verifies.
function tlsOptionsFor(url: string): { encrypt: boolean; trustServerCertificate: boolean } {
  const mode = parseSslMode(url);
  if (mode === 'require' || mode === 'no-verify') {
    return { encrypt: true, trustServerCertificate: true };
  }
  if (mode === 'verify-full' || mode === 'verify-ca') {
    return { encrypt: true, trustServerCertificate: false };
  }
  return { encrypt: false, trustServerCertificate: false };
}

function parseMssqlUrl(url: string, poolSize: number): MssqlConfig {
  const parsed = new URL(url);
  const database = decodeURIComponent(parsed.pathname.replace(/^\//, ''));
  return {
    server: parsed.hostname,
    port: parsed.port ? Number(parsed.port) : 1433,
    user: decodeURIComponent(parsed.username),
    password: decodeURIComponent(parsed.password),
    database,
    pool: { max: poolSize },
    options: tlsOptionsFor(url),
  };
}

async function createPool(url: string): Promise<DriverHandle> {
  const pool = new ConnectionPoolCtor(parseMssqlUrl(url, 5));
  await pool.connect();
  await pool.request().query('SELECT 1');
  return pool;
}

async function testConnection(url: string): Promise<void> {
  const pool = new ConnectionPoolCtor(parseMssqlUrl(url, 1));
  try {
    await pool.connect();
    await pool.request().query('SELECT 1');
  } finally {
    await pool.close().catch(() => {});
  }
}

// runQuery/getSchema both need a Request, but the handle can be either a
// ConnectionPool (normal queries) or a Transaction (queries run inside a
// begin/commit/rollback block) — mirrors the pg/mysql adapters' pinned
// PoolClient/PoolConnection handle during a transaction. Both classes expose
// the same .request() method, so no need to distinguish which one it is —
// that's what keeps DriverHandle opaque to callers.
function requestFor(handle: DriverHandle): sql.Request {
  return (handle as ConnectionPool | Transaction).request();
}

// Sorted by .index rather than object key order: recordset.columns is
// always an { [name]: metadata } map (even with arrayRowMode on, which only
// changes each *row*'s shape from object to positional array) — .index is
// what ties a column's metadata back to its position in those row arrays.
function orderedColumnNames(columns: IColumnMetadata): string[] {
  return Object.values(columns)
    .sort((a, b) => a.index - b.index)
    .map((c) => c.name);
}

function toCellValue(v: unknown): CellValue {
  if (v === null || typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
    return v;
  }
  // tedious returns real JS Date objects for DATETIME/DATETIME2/DATE/
  // SMALLDATETIME columns — unlike mysql2/pg, there's no pool option to get
  // these back as raw text instead, so the value itself (not column
  // metadata) is what's checked here. useUTC defaults to true, so the wall-
  // clock value as stored round-trips through these UTC getters unchanged —
  // same "timezone-naive, shown as stored" convention as formatDateTimeText.
  if (v instanceof Date) {
    const pad = (n: number, len = 2): string => String(n).padStart(len, '0');
    return (
      `${v.getUTCFullYear()}-${pad(v.getUTCMonth() + 1)}-${pad(v.getUTCDate())}` +
      `T${pad(v.getUTCHours())}:${pad(v.getUTCMinutes())}:${pad(v.getUTCSeconds())}`
    );
  }
  // BIGINT already comes back from tedious as a string, not a JS number —
  // its own docs call this out as deliberate, since a value can exceed the
  // 53 bits of precision a JS `number` can hold exactly. NUMERIC/DECIMAL has
  // no such affordance (tedious always returns those as `number`), unlike
  // mysql2's decimalNumbers:false or pg's identity type-parser override —
  // there's no equivalent "give me the raw text" option here, so very
  // high-precision DECIMAL columns can still lose precision. Accepted
  // limitation of this driver, not something worked around here.
  if (Buffer.isBuffer(v)) return v.toString('base64');
  // XML/UDT/etc. don't fit CellValue — stringify as a catch-all rather than
  // hand-listing every SQL Server type, same convention as the other
  // adapters' toCellValue.
  return JSON.stringify(v);
}

async function runQuery(
  handle: DriverHandle,
  sqlText: string,
  signal?: AbortSignal,
): Promise<Omit<QueryResult, 'elapsedMs' | 'truncated'>> {
  const request = requestFor(handle);
  request.arrayRowMode = true;

  // Unlike MySQL's KILL QUERY or Postgres's pg_cancel_backend() (which both
  // need a second connection to name the one being interrupted), mssql's
  // Request carries its own cancel() — it sends TDS's "attention" signal on
  // the same connection the request is already running on. The in-flight
  // request.query() call below rejects on its own once the server responds
  // to that, the same way any other server-side error would, so there's no
  // need to race this against that promise.
  const onAbort = (): void => request.cancel();
  if (signal) {
    if (signal.aborted) onAbort();
    else signal.addEventListener('abort', onAbort, { once: true });
  }

  try {
    const result = (await request.query(sqlText)) as IResult<unknown[]>;

    const recordset = result.recordsets[0];
    // Non-SELECT statements (INSERT/UPDATE/DELETE/DDL) come back with no
    // recordset — rowsAffected is one entry per batch statement, summed for
    // a single overall count, same as the postgres/mysql adapters' rowCount
    // fallback for their equivalent non-SELECT case.
    if (!recordset) {
      const affected = result.rowsAffected.reduce((sum, n) => sum + n, 0);
      return { columns: [], rows: [], rowCount: affected };
    }

    const columns = orderedColumnNames(recordset.columns);
    const rows = recordset.map((row) => (row as unknown[]).map(toCellValue));

    return { columns, rows: rows as QueryResult['rows'], rowCount: rows.length };
  } finally {
    signal?.removeEventListener('abort', onAbort);
  }
}

interface ForeignKeyRef {
  table: string;
  column: string;
}

async function getSchema(handle: DriverHandle): Promise<SchemaSnapshot> {
  const request = requestFor(handle);

  const {
    recordset: [{ schema_name: schemaName }],
  } = await request.query<{ schema_name: string }>('SELECT SCHEMA_NAME() AS schema_name');

  // Views come along in the same query (tagged by TABLE_TYPE) rather than a
  // second round trip, same as postgres.ts/mysql.ts.
  const schemaReq1 = requestFor(handle);
  schemaReq1.input('schema', sql.NVarChar, schemaName);
  const { recordset: tableRows } = await schemaReq1.query<{ TABLE_NAME: string; TABLE_TYPE: string }>(
    `SELECT TABLE_NAME, TABLE_TYPE FROM INFORMATION_SCHEMA.TABLES
     WHERE TABLE_SCHEMA = @schema AND TABLE_TYPE IN ('BASE TABLE', 'VIEW') ORDER BY TABLE_NAME`,
  );

  // Primary/foreign keys come from sys.* catalog views rather than
  // INFORMATION_SCHEMA.CONSTRAINT_COLUMN_USAGE — SQL Server's version of
  // that view is ambiguous when a column participates in more than one
  // constraint, so it can't be joined back to a specific FK the way
  // postgres.ts does. sys.* is the unambiguous, standard way to read this
  // (what SSMS/DBeaver/DataGrip use themselves). One schema-wide query each,
  // not per-table — same reasoning as postgres.ts/mysql.ts's N+1 avoidance.
  const pkReq = requestFor(handle);
  pkReq.input('schema', sql.NVarChar, schemaName);
  const { recordset: pkRows } = await pkReq.query<{ table_name: string; column_name: string }>(
    `SELECT t.name AS table_name, c.name AS column_name
     FROM sys.indexes i
     JOIN sys.index_columns ic ON ic.object_id = i.object_id AND ic.index_id = i.index_id
     JOIN sys.columns c ON c.object_id = ic.object_id AND c.column_id = ic.column_id
     JOIN sys.tables t ON t.object_id = i.object_id
     JOIN sys.schemas s ON s.schema_id = t.schema_id
     WHERE i.is_primary_key = 1 AND s.name = @schema`,
  );
  const primaryKeysByTable = new Map<string, Set<string>>();
  for (const row of pkRows) {
    const keys = primaryKeysByTable.get(row.table_name) ?? new Set<string>();
    keys.add(row.column_name);
    primaryKeysByTable.set(row.table_name, keys);
  }

  const fkReq = requestFor(handle);
  fkReq.input('schema', sql.NVarChar, schemaName);
  const { recordset: fkRows } = await fkReq.query<{
    table_name: string;
    column_name: string;
    referenced_table: string;
    referenced_column: string;
  }>(
    `SELECT tp.name AS table_name, cp.name AS column_name,
            tr.name AS referenced_table, cr.name AS referenced_column
     FROM sys.foreign_key_columns fkc
     JOIN sys.tables tp ON tp.object_id = fkc.parent_object_id
     JOIN sys.columns cp ON cp.object_id = fkc.parent_object_id AND cp.column_id = fkc.parent_column_id
     JOIN sys.tables tr ON tr.object_id = fkc.referenced_object_id
     JOIN sys.columns cr ON cr.object_id = fkc.referenced_object_id AND cr.column_id = fkc.referenced_column_id
     JOIN sys.schemas s ON s.schema_id = tp.schema_id
     WHERE s.name = @schema`,
  );
  const foreignKeysByTable = new Map<string, Map<string, ForeignKeyRef>>();
  for (const row of fkRows) {
    const refs = foreignKeysByTable.get(row.table_name) ?? new Map<string, ForeignKeyRef>();
    refs.set(row.column_name, { table: row.referenced_table, column: row.referenced_column });
    foreignKeysByTable.set(row.table_name, refs);
  }

  const columnsReq = requestFor(handle);
  columnsReq.input('schema', sql.NVarChar, schemaName);
  const { recordset: columnRows } = await columnsReq.query<{
    TABLE_NAME: string;
    COLUMN_NAME: string;
    DATA_TYPE: string;
    IS_NULLABLE: string;
  }>(
    `SELECT TABLE_NAME, COLUMN_NAME, DATA_TYPE, IS_NULLABLE FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = @schema ORDER BY TABLE_NAME, ORDINAL_POSITION`,
  );
  const columnsByTable = new Map<string, (typeof columnRows)[number][]>();
  for (const row of columnRows) {
    const rowsForTable = columnsByTable.get(row.TABLE_NAME) ?? [];
    rowsForTable.push(row);
    columnsByTable.set(row.TABLE_NAME, rowsForTable);
  }

  const toTableMeta = (tableName: string): TableMeta => {
    const primaryKeys = primaryKeysByTable.get(tableName) ?? new Set<string>();
    const foreignKeys = foreignKeysByTable.get(tableName) ?? new Map<string, ForeignKeyRef>();

    const columns: ColumnMeta[] = (columnsByTable.get(tableName) ?? []).map((row) => {
      const fk = foreignKeys.get(row.COLUMN_NAME);
      return {
        name: row.COLUMN_NAME,
        dataType: row.DATA_TYPE,
        isPrimaryKey: primaryKeys.has(row.COLUMN_NAME),
        isForeignKey: fk !== undefined,
        references: fk,
        nullable: row.IS_NULLABLE.toUpperCase() === 'YES',
      };
    });

    return { name: tableName, schema: schemaName, columns };
  };

  const tables: TableMeta[] = tableRows
    .filter((r) => r.TABLE_TYPE === 'BASE TABLE')
    .map((r) => toTableMeta(r.TABLE_NAME));
  const views: TableMeta[] = tableRows.filter((r) => r.TABLE_TYPE === 'VIEW').map((r) => toTableMeta(r.TABLE_NAME));

  return { schema: schemaName, tables, views };
}

async function closePool(handle: DriverHandle): Promise<void> {
  await (handle as ConnectionPool).close().catch(() => {});
}

async function beginTransaction(handle: DriverHandle): Promise<DriverHandle> {
  const transaction = new TransactionCtor(handle as ConnectionPool);
  await transaction.begin();
  return transaction;
}

async function commit(txHandle: DriverHandle): Promise<void> {
  await (txHandle as Transaction).commit();
}

async function rollback(txHandle: DriverHandle): Promise<void> {
  await (txHandle as Transaction).rollback();
}

// Auto-run path for read-only AI queries. SQL Server has no read-only
// transaction mode, so this runs inside a transaction that is always rolled
// back: any write the classifier missed is undone. (EXEC and system
// procedures are already refused by the classifier.)
async function runReadOnly(
  handle: DriverHandle,
  sql: string,
  signal?: AbortSignal,
): Promise<Omit<QueryResult, 'elapsedMs' | 'truncated'>> {
  const transaction = new TransactionCtor(handle as ConnectionPool);
  await transaction.begin();
  try {
    return await runQuery(transaction, sql, signal);
  } finally {
    await transaction.rollback().catch(() => {});
  }
}

export const mssqlAdapter: DriverAdapter = {
  id: 'mssql',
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
