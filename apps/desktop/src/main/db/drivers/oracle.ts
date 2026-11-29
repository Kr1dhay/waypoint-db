// oracledb is Oracle's own official driver. Since v6 it defaults to "Thin
// mode" — pure JavaScript, speaking Oracle's wire protocol directly, no
// Oracle Instant Client install and no native compile step (unlike
// better-sqlite3, the one other native-ish dependency in this app). Thick
// mode exists (via oracledb.initOracleClient()) for older/advanced auth
// needs, but nothing here ever calls it, so this is always Thin.
import oracledb, { type BindParameters } from 'oracledb';
import type { CellValue, ColumnMeta, QueryResult, SchemaSnapshot, TableMeta } from '../../../shared/types';
import type { DriverAdapter, DriverHandle } from './types';

// CLOB/BLOB come back as streaming Lob objects by default — flattened to
// plain string/Buffer instead, matching every other adapter's already-
// materialized rows. Module-level, not per-pool: oracledb has no per-pool
// equivalent of pg's `types` override or mysql2's per-connection dateStrings
// option, and this process only ever talks to one Oracle client config.
oracledb.fetchAsString = [oracledb.CLOB];
oracledb.fetchAsBuffer = [oracledb.BLOB];

// Oracle's modern "Easy Connect Plus" syntax: [protocol://]host[:port][/service_name].
// `database` in ConnectionInput carries the service name (the modern,
// recommended identifier — not the legacy SID) — same "reuse the generic
// field" convention as Snowflake's `database` holding its own database name.
// sslmode (any value) switches the protocol to tcps — Oracle has no
// verify/no-verify distinction at this layer the way postgres.ts's
// rejectUnauthorized does; a bare tcps:// connection encrypts without
// certificate pinning, which is what a local Docker instance's self-signed
// setup needs anyway.
function connectStringFor(url: string): string {
  const parsed = new URL(url);
  const serviceName = decodeURIComponent(parsed.pathname.replace(/^\//, ''));
  const scheme = parsed.searchParams.get('sslmode') ? 'tcps' : 'tcp';
  const port = parsed.port || '1521';
  return `${scheme}://${parsed.hostname}:${port}/${serviceName}`;
}

function credentialsFor(url: string): { user: string; password: string; connectString: string } {
  const parsed = new URL(url);
  return {
    user: decodeURIComponent(parsed.username),
    password: decodeURIComponent(parsed.password),
    connectString: connectStringFor(url),
  };
}

async function createPool(url: string): Promise<DriverHandle> {
  const pool = await oracledb.createPool({ ...credentialsFor(url), poolMax: 5, poolMin: 0 });
  const connection = await pool.getConnection();
  try {
    await connection.execute('SELECT 1 FROM DUAL');
  } finally {
    await connection.close();
  }
  return pool;
}

async function testConnection(url: string): Promise<void> {
  const connection = await oracledb.getConnection(credentialsFor(url));
  try {
    await connection.execute('SELECT 1 FROM DUAL');
  } finally {
    await connection.close().catch(() => {});
  }
}

// runQuery/getSchema both need a checked-out Connection — a Pool has no
// .execute() of its own. `handle` is either the Pool itself (an ordinary
// query: check one out, run, release, same as postgres.ts's pool.connect()
// per call) or a Connection already pinned for a transaction (beginTransaction
// below) — reused across calls, released only by commit/rollback.
// @types/oracledb declares Pool/Connection only as interfaces, not as
// runtime-checkable values (unlike mssql's ConnectionPool/Transaction, which
// mssql.ts imports off the default export specifically to instanceof-check),
// so the two are told apart structurally instead: only a Pool has
// .getConnection().
function isPool(handle: DriverHandle): handle is oracledb.Pool {
  return typeof (handle as oracledb.Pool).getConnection === 'function';
}

async function checkoutConnection(
  handle: DriverHandle,
): Promise<{ connection: oracledb.Connection; isTransaction: boolean; release: () => Promise<void> }> {
  if (!isPool(handle)) {
    const connection = handle as oracledb.Connection;
    return { connection, isTransaction: true, release: async () => {} };
  }
  const connection = await handle.getConnection();
  return { connection, isTransaction: false, release: () => connection.close() };
}

function toCellValue(v: unknown): CellValue {
  if (v === null || typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
    return v;
  }
  // oracledb returns real JS Date objects for DATE/TIMESTAMP columns (no
  // dateStrings-style raw-text option here, unlike mysql2/pg) — same
  // UTC-getter formatting as the mssql adapter's toCellValue, for the same
  // "wall-clock value as stored, timezone-naive" convention.
  if (v instanceof Date) {
    const pad = (n: number, len = 2): string => String(n).padStart(len, '0');
    return (
      `${v.getUTCFullYear()}-${pad(v.getUTCMonth() + 1)}-${pad(v.getUTCDate())}` +
      `T${pad(v.getUTCHours())}:${pad(v.getUTCMinutes())}:${pad(v.getUTCSeconds())}`
    );
  }
  if (Buffer.isBuffer(v)) return v.toString('base64');
  // NUMBER columns without a JS-safe precision come back as strings
  // automatically when they exceed Number.MAX_SAFE_INTEGER (oracledb's own
  // default heuristic) — those already satisfy the `string` branch above.
  // Anything else (RAW/interval/object types) doesn't fit CellValue —
  // stringify as a catch-all rather than hand-listing every Oracle type.
  return JSON.stringify(v);
}

async function runQuery(
  handle: DriverHandle,
  sqlText: string,
  signal?: AbortSignal,
): Promise<Omit<QueryResult, 'elapsedMs' | 'truncated'>> {
  const { connection, isTransaction, release } = await checkoutConnection(handle);

  // oracledb has no per-statement cancel the way mssql's Request does —
  // connection.break() sends an OCI break/interrupt for whatever is
  // currently running on that connection, the closest equivalent. The
  // in-flight execute() call below rejects on its own once the server
  // responds to the break, the same way any other server-side error would.
  const onAbort = (): void => {
    void connection.break();
  };
  if (signal) {
    if (signal.aborted) onAbort();
    else signal.addEventListener('abort', onAbort, { once: true });
  }

  try {
    // autoCommit only for a standalone call (not mid-transaction) — matches
    // mysql2/pg/mssql's own default-autocommit behavior for a single
    // approved statement; oracledb defaults autoCommit to false, which
    // inside an explicit transaction is exactly what's wanted (nothing
    // persists until this app's own commit/rollback below runs).
    const result = await connection.execute(sqlText, [] as BindParameters, {
      outFormat: oracledb.OUT_FORMAT_ARRAY,
      autoCommit: !isTransaction,
    });

    // Non-SELECT statements (INSERT/UPDATE/DELETE/DDL) have no metaData —
    // rowsAffected reports the affected count instead, same fallback shape
    // as the other adapters' non-SELECT case.
    if (!result.metaData) {
      return { columns: [], rows: [], rowCount: result.rowsAffected ?? 0 };
    }

    const columns = result.metaData.map((c) => c.name);
    const rows = (result.rows as unknown[][]).map((row) => row.map(toCellValue));

    return { columns, rows: rows as QueryResult['rows'], rowCount: rows.length };
  } finally {
    signal?.removeEventListener('abort', onAbort);
    if (!isTransaction) await release();
  }
}

interface ForeignKeyRef {
  table: string;
  column: string;
}

async function getSchema(handle: DriverHandle): Promise<SchemaSnapshot> {
  const { connection, isTransaction, release } = await checkoutConnection(handle);

  try {
    // Oracle has no `current_schema()`/`SCHEMA_NAME()` built-in the other
    // adapters use — SYS_CONTEXT('USERENV','CURRENT_SCHEMA') is the
    // documented equivalent (defaults to the connected user's own schema,
    // but reflects an ALTER SESSION SET CURRENT_SCHEMA if one was ever run).
    const schemaResult = await connection.execute<[string]>(
      `SELECT SYS_CONTEXT('USERENV', 'CURRENT_SCHEMA') FROM DUAL`,
      [],
      { outFormat: oracledb.OUT_FORMAT_ARRAY },
    );
    const schemaName = (schemaResult.rows as [string][])[0][0];

    // ALL_OBJECTS carries tables and views together (tagged by
    // OBJECT_TYPE), same "one query, tagged by type" convention as
    // postgres.ts's information_schema.tables / mssql.ts's
    // INFORMATION_SCHEMA.TABLES — cheaper than separately querying
    // ALL_TABLES then ALL_VIEWS.
    const objectsResult = await connection.execute<{ OBJECT_NAME: string; OBJECT_TYPE: string }>(
      `SELECT object_name AS "OBJECT_NAME", object_type AS "OBJECT_TYPE" FROM ALL_OBJECTS
       WHERE owner = :schema AND object_type IN ('TABLE', 'VIEW') ORDER BY object_name`,
      { schema: schemaName },
      { outFormat: oracledb.OUT_FORMAT_OBJECT },
    );
    const objectRows = objectsResult.rows ?? [];

    // Primary/foreign keys from ALL_CONSTRAINTS/ALL_CONS_COLUMNS — Oracle's
    // standard catalog-level way to read this (what SSMS/DBeaver/DataGrip
    // equivalents all use for Oracle), one schema-wide query each rather
    // than per-table, same N+1 avoidance as every other adapter's getSchema.
    const pkResult = await connection.execute<{ TABLE_NAME: string; COLUMN_NAME: string }>(
      `SELECT cols.table_name AS "TABLE_NAME", cols.column_name AS "COLUMN_NAME"
       FROM all_constraints cons
       JOIN all_cons_columns cols ON cons.constraint_name = cols.constraint_name AND cons.owner = cols.owner
       WHERE cons.constraint_type = 'P' AND cons.owner = :schema`,
      { schema: schemaName },
      { outFormat: oracledb.OUT_FORMAT_OBJECT },
    );
    const primaryKeysByTable = new Map<string, Set<string>>();
    for (const row of pkResult.rows ?? []) {
      const keys = primaryKeysByTable.get(row.TABLE_NAME) ?? new Set<string>();
      keys.add(row.COLUMN_NAME);
      primaryKeysByTable.set(row.TABLE_NAME, keys);
    }

    // Referencing and referenced constraint columns are matched by
    // `position` — Oracle's ALL_CONS_COLUMNS has no direct FK-to-PK-column
    // link the way information_schema.constraint_column_usage does, so the
    // join has to go through the referenced constraint (r_constraint_name)
    // and line columns up positionally within it.
    const fkResult = await connection.execute<{
      TABLE_NAME: string;
      COLUMN_NAME: string;
      REFERENCED_TABLE: string;
      REFERENCED_COLUMN: string;
    }>(
      `SELECT a.table_name AS "TABLE_NAME", a.column_name AS "COLUMN_NAME",
              c_pk.table_name AS "REFERENCED_TABLE", b.column_name AS "REFERENCED_COLUMN"
       FROM all_cons_columns a
       JOIN all_constraints c ON a.constraint_name = c.constraint_name AND a.owner = c.owner
       JOIN all_constraints c_pk ON c.r_constraint_name = c_pk.constraint_name AND c.r_owner = c_pk.owner
       JOIN all_cons_columns b
         ON c_pk.constraint_name = b.constraint_name AND b.owner = c_pk.owner AND b.position = a.position
       WHERE c.constraint_type = 'R' AND c.owner = :schema`,
      { schema: schemaName },
      { outFormat: oracledb.OUT_FORMAT_OBJECT },
    );
    const foreignKeysByTable = new Map<string, Map<string, ForeignKeyRef>>();
    for (const row of fkResult.rows ?? []) {
      const refs = foreignKeysByTable.get(row.TABLE_NAME) ?? new Map<string, ForeignKeyRef>();
      refs.set(row.COLUMN_NAME, { table: row.REFERENCED_TABLE, column: row.REFERENCED_COLUMN });
      foreignKeysByTable.set(row.TABLE_NAME, refs);
    }

    const columnsResult = await connection.execute<{
      TABLE_NAME: string;
      COLUMN_NAME: string;
      DATA_TYPE: string;
      NULLABLE: string;
    }>(
      `SELECT table_name AS "TABLE_NAME", column_name AS "COLUMN_NAME",
              data_type AS "DATA_TYPE", nullable AS "NULLABLE"
       FROM all_tab_columns WHERE owner = :schema ORDER BY table_name, column_id`,
      { schema: schemaName },
      { outFormat: oracledb.OUT_FORMAT_OBJECT },
    );
    const columnRows = columnsResult.rows ?? [];
    const columnsByTable = new Map<string, typeof columnRows>();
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
          // ALL_TAB_COLUMNS.NULLABLE is 'Y'/'N', not INFORMATION_SCHEMA's
          // 'YES'/'NO' — the one Oracle-catalog quirk here.
          nullable: row.NULLABLE === 'Y',
        };
      });

      return { name: tableName, schema: schemaName, columns };
    };

    const tables: TableMeta[] = objectRows
      .filter((r) => r.OBJECT_TYPE === 'TABLE')
      .map((r) => toTableMeta(r.OBJECT_NAME));
    const views: TableMeta[] = objectRows
      .filter((r) => r.OBJECT_TYPE === 'VIEW')
      .map((r) => toTableMeta(r.OBJECT_NAME));

    return { schema: schemaName, tables, views };
  } finally {
    if (!isTransaction) await release();
  }
}

async function closePool(handle: DriverHandle): Promise<void> {
  // drainTime 0: force-close immediately rather than waiting for checked-out
  // connections to return — same "Disconnect always means disconnected"
  // policy pool.ts's own header describes; a bare .close() with no drain
  // time rejects outright if anything is still checked out.
  await (handle as oracledb.Pool).close(0).catch(() => {});
}

async function beginTransaction(handle: DriverHandle): Promise<DriverHandle> {
  // Oracle has no BEGIN statement — a transaction is implicit from the first
  // statement on a connection with autoCommit off (runQuery's default for a
  // transaction handle). Pinning one checked-out connection here is what
  // actually makes it a transaction: the pool's other connections don't
  // share this one's uncommitted state.
  const pool = handle as oracledb.Pool;
  return pool.getConnection();
}

async function commit(txHandle: DriverHandle): Promise<void> {
  const connection = txHandle as oracledb.Connection;
  try {
    await connection.commit();
  } finally {
    await connection.close();
  }
}

async function rollback(txHandle: DriverHandle): Promise<void> {
  const connection = txHandle as oracledb.Connection;
  try {
    await connection.rollback();
  } finally {
    await connection.close();
  }
}

// Auto-run path for read-only AI queries: SET TRANSACTION READ ONLY on a
// pinned connection, always rolled back.
async function runReadOnly(
  handle: DriverHandle,
  sql: string,
  signal?: AbortSignal,
): Promise<Omit<QueryResult, 'elapsedMs' | 'truncated'>> {
  const connection = await (handle as oracledb.Pool).getConnection();
  try {
    await connection.execute('SET TRANSACTION READ ONLY');
    return await runQuery(connection, sql, signal);
  } finally {
    await connection.rollback().catch(() => {});
    await connection.close().catch(() => {});
  }
}

export const oracleAdapter: DriverAdapter = {
  id: 'oracle',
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
