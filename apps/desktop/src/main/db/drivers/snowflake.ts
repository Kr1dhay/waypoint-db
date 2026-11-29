// snowflake-sdk predates promises — every call here is hand-wrapped in a
// Promise rather than util.promisify because execute()'s `complete` callback
// lives nested inside an options object, not as a trailing (err, result) =>
// void argument the way connect()/destroy() are.
import snowflake, { type Binds, type Column, type Connection, type RowStatement } from 'snowflake-sdk';
import type { CellValue, ColumnMeta, QueryResult, SchemaSnapshot, TableMeta } from '../../../shared/types';
import { formatDateTimeText } from './dateFormat';
import type { DriverAdapter, DriverHandle } from './types';

interface SnowflakeConnConfig {
  account: string;
  username: string;
  password: string;
  database: string;
  schema: string;
  warehouse?: string;
  role?: string;
}

// Snowflake's own SDK takes a config object (account/warehouse/role, no
// host:port), not a connection string — but this app treats the URL as the
// single source of truth for every driver (src/shared/driver.ts's
// parseDriverId reads the scheme). So Snowflake's config is shaped onto the
// same convention:
//   snowflake://user:pass@account/DATABASE/SCHEMA?warehouse=WH&role=ROLE
function parseSnowflakeUrl(url: string): SnowflakeConnConfig {
  const parsed = new URL(url);
  const [, database, schema] = parsed.pathname.split('/');
  if (!database || !schema) {
    throw new Error(
      'Snowflake connection URL must include both database and schema: snowflake://user:pass@account/DATABASE/SCHEMA',
    );
  }
  return {
    account: parsed.hostname,
    username: decodeURIComponent(parsed.username),
    password: decodeURIComponent(parsed.password),
    database: decodeURIComponent(database),
    schema: decodeURIComponent(schema),
    warehouse: parsed.searchParams.get('warehouse') ?? undefined,
    role: parsed.searchParams.get('role') ?? undefined,
  };
}

function connect(config: SnowflakeConnConfig): Promise<Connection> {
  const connection = snowflake.createConnection(config);
  return new Promise((resolve, reject) => {
    connection.connect((err, conn) => {
      if (err) reject(err);
      else resolve(conn);
    });
  });
}

function destroy(connection: Connection): Promise<void> {
  return new Promise((resolve) => {
    connection.destroy(() => resolve());
  });
}

interface ExecResult {
  rows: Record<string, unknown>[];
  statement: RowStatement;
}

// fetchAsString keeps NUMBER/DATE/TIME/TIMESTAMP* columns as the exact text
// Snowflake would print, mirroring the "raw text for anything numeric or
// date-shaped, never a lossy JS float" convention the postgres/mysql
// adapters use (buildTypeParsers in postgres.ts, dateStrings/decimalNumbers
// in mysql.ts).
//
// connection.execute() returns its Statement synchronously (the `complete`
// callback fires later, once the query finishes) — capturing that return
// value is what lets `signal` reach statement.cancel(), the SDK's own
// cancellation call. Cancelling makes `complete` fire with an error, so the
// returned promise rejects on its own, same as any other server-side error.
function execute(connection: Connection, sqlText: string, binds?: Binds, signal?: AbortSignal): Promise<ExecResult> {
  return new Promise((resolve, reject) => {
    const statement = connection.execute({
      sqlText,
      binds,
      fetchAsString: ['Number', 'Date'],
      complete: (err, statement, rows) => {
        if (err) reject(err);
        else resolve({ rows: (rows ?? []) as Record<string, unknown>[], statement });
      },
    });

    if (signal) {
      const onAbort = (): void => statement.cancel();
      if (signal.aborted) onAbort();
      else signal.addEventListener('abort', onAbort, { once: true });
    }
  });
}

async function createPool(url: string): Promise<DriverHandle> {
  const connection = await connect(parseSnowflakeUrl(url));
  await execute(connection, 'SELECT 1');
  return connection;
}

async function testConnection(url: string): Promise<void> {
  const connection = await connect(parseSnowflakeUrl(url));
  try {
    await execute(connection, 'SELECT 1');
  } finally {
    await destroy(connection);
  }
}

function toCellValue(v: unknown): CellValue {
  if (v === null || typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
    return v;
  }
  // VARIANT/OBJECT/ARRAY don't fit CellValue — stringify as a catch-all
  // rather than hand-listing every Snowflake semi-structured type.
  return JSON.stringify(v);
}

async function runQuery(
  handle: DriverHandle,
  sql: string,
  signal?: AbortSignal,
): Promise<Omit<QueryResult, 'elapsedMs' | 'truncated'>> {
  const connection = handle as Connection;
  const { rows, statement } = await execute(connection, sql, undefined, signal);
  const columns: Column[] | undefined = statement.getColumns();

  // Non-SELECT statements (INSERT/UPDATE/DELETE/DDL) have no columns —
  // surface the affected-row count instead, same as the postgres/mysql
  // adapters do for their equivalent non-SELECT case.
  if (!columns) {
    return { columns: [], rows: [], rowCount: statement.getNumUpdatedRows() ?? 0 };
  }

  const columnNames = columns.map((c) => c.getName());
  const timestampColumns = new Set(
    columns
      .filter((c) => c.isTimestamp() || c.isTimestampLtz() || c.isTimestampNtz() || c.isTimestampTz())
      .map((c) => c.getName()),
  );

  const outRows = rows.map((row) =>
    columnNames.map((name) => {
      const raw = row[name];
      // Same "YYYY-MM-DDTHH:MM:SS" reformatting TIMESTAMP columns get in the
      // postgres/mysql adapters — DATE/TIME columns are left as raw text.
      if (typeof raw === 'string' && timestampColumns.has(name)) {
        return formatDateTimeText(raw);
      }
      return toCellValue(raw);
    }),
  );

  return { columns: columnNames, rows: outRows as QueryResult['rows'], rowCount: outRows.length };
}

interface ForeignKeyRef {
  table: string;
  column: string;
}

// Snowflake's INFORMATION_SCHEMA has TABLE_CONSTRAINTS and
// REFERENTIAL_CONSTRAINTS, unlike Postgres it has no KEY_COLUMN_USAGE or
// CONSTRAINT_COLUMN_USAGE view to join against for column-level detail — so
// column-level PK/FK info instead comes from Snowflake's own SHOW commands
// (SHOW PRIMARY KEYS / SHOW IMPORTED KEYS IN SCHEMA), which return their
// result columns lowercased regardless of the object's actual casing —
// hence the case-insensitive field() lookup below rather than direct
// bracket access.
function field(row: Record<string, unknown>, name: string): string {
  const key = Object.keys(row).find((k) => k.toLowerCase() === name.toLowerCase());
  return key === undefined ? '' : String(row[key]);
}

function quoteIdent(id: string): string {
  return `"${id.replace(/"/g, '""')}"`;
}

async function getSchema(handle: DriverHandle): Promise<SchemaSnapshot> {
  const connection = handle as Connection;

  const { rows: contextRows } = await execute(
    connection,
    'SELECT CURRENT_SCHEMA() AS SCHEMA_NAME, CURRENT_DATABASE() AS DATABASE_NAME',
  );
  const schemaName = String(contextRows[0]?.SCHEMA_NAME);
  const databaseName = String(contextRows[0]?.DATABASE_NAME);
  // SHOW ... IN SCHEMA requires the schema qualified with its database
  // ("Must specify the full search path starting from database for
  // <schema>") — unlike INFORMATION_SCHEMA queries, which resolve a bare
  // schema name against the session's current database implicitly.
  const qualifiedSchema = `${quoteIdent(databaseName)}.${quoteIdent(schemaName)}`;

  // Views come along in the same query (tagged by TABLE_TYPE) rather than a
  // second round trip — the column query below already runs schema-wide
  // with no table-type filter, so a view's columns are fetched for free too.
  const { rows: tableRows } = await execute(
    connection,
    "SELECT TABLE_NAME, TABLE_TYPE FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_TYPE IN ('BASE TABLE', 'VIEW') ORDER BY TABLE_NAME",
    [schemaName],
  );

  // One SHOW per schema rather than one per table — SHOW ... IN SCHEMA
  // returns every table's keys in a single result set (with its own
  // table_name/fk_table_name column to group by), avoiding an N+1 query
  // pattern across a schema with many tables.
  const { rows: pkRowsAll } = await execute(connection, `SHOW PRIMARY KEYS IN SCHEMA ${qualifiedSchema}`);
  const primaryKeysByTable = new Map<string, Set<string>>();
  for (const row of pkRowsAll) {
    const table = field(row, 'table_name');
    const keys = primaryKeysByTable.get(table) ?? new Set<string>();
    keys.add(field(row, 'column_name'));
    primaryKeysByTable.set(table, keys);
  }

  const { rows: fkRowsAll } = await execute(connection, `SHOW IMPORTED KEYS IN SCHEMA ${qualifiedSchema}`);
  const foreignKeysByTable = new Map<string, Map<string, ForeignKeyRef>>();
  for (const row of fkRowsAll) {
    const table = field(row, 'fk_table_name');
    const refs = foreignKeysByTable.get(table) ?? new Map<string, ForeignKeyRef>();
    refs.set(field(row, 'fk_column_name'), {
      table: field(row, 'pk_table_name'),
      column: field(row, 'pk_column_name'),
    });
    foreignKeysByTable.set(table, refs);
  }

  // Same reasoning as the SHOW PRIMARY KEYS / SHOW IMPORTED KEYS calls above:
  // one schema-wide query grouped in JS, instead of one INFORMATION_SCHEMA.COLUMNS
  // round trip per table. Each Snowflake round trip goes through its cloud
  // services layer (auth check, query compile, metadata lookup) and commonly
  // costs hundreds of ms even for a trivial SELECT, so an N-table loop here
  // was the dominant cost of loading a schema.
  const { rows: columnRowsAll } = await execute(
    connection,
    'SELECT TABLE_NAME, COLUMN_NAME, DATA_TYPE, IS_NULLABLE FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = ? ORDER BY TABLE_NAME, ORDINAL_POSITION',
    [schemaName],
  );
  const columnsByTable = new Map<string, Record<string, unknown>[]>();
  for (const row of columnRowsAll) {
    const table = String(row.TABLE_NAME);
    const rowsForTable = columnsByTable.get(table) ?? [];
    rowsForTable.push(row);
    columnsByTable.set(table, rowsForTable);
  }

  const tables: TableMeta[] = [];
  const views: TableMeta[] = [];

  for (const tableRow of tableRows) {
    const tableName = String(tableRow.TABLE_NAME);
    const primaryKeys = primaryKeysByTable.get(tableName) ?? new Set<string>();
    const foreignKeys = foreignKeysByTable.get(tableName) ?? new Map<string, ForeignKeyRef>();
    const columnRows = columnsByTable.get(tableName) ?? [];

    const columns: ColumnMeta[] = columnRows.map((row) => {
      const name = String(row.COLUMN_NAME);
      const fk = foreignKeys.get(name);
      return {
        name,
        dataType: String(row.DATA_TYPE),
        isPrimaryKey: primaryKeys.has(name),
        isForeignKey: fk !== undefined,
        references: fk,
        nullable: String(row.IS_NULLABLE).toUpperCase() === 'YES',
      };
    });

    const meta: TableMeta = { name: tableName, schema: schemaName, columns };
    (String(tableRow.TABLE_TYPE) === 'VIEW' ? views : tables).push(meta);
  }

  return { schema: schemaName, tables, views };
}

async function closePool(handle: DriverHandle): Promise<void> {
  await destroy(handle as Connection).catch(() => {});
}

export const snowflakeAdapter: DriverAdapter = {
  id: 'snowflake',
  createPool,
  testConnection,
  runQuery,
  getSchema,
  closePool,
};
