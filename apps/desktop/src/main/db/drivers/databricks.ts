// Databricks SQL warehouses speak Thrift over HTTPS (no wire-protocol
// relative in this app, like Snowflake) via the official @databricks/sql
// driver. Auth is a personal access token, not a user/password pair, so
// there is no real "pool" concept here either — createPool opens one
// long-lived client + session, mirroring Snowflake's single Connection.
import { DBSQLClient, thrift } from '@databricks/sql';
import type { CellValue, ColumnMeta, QueryResult, SchemaSnapshot, TableMeta } from '../../../shared/types';
import { formatDateTimeText } from './dateFormat';
import type { DriverAdapter, DriverHandle } from './types';

const { TTypeId } = thrift.TCLIService_types;

// @databricks/sql exports only its concrete classes (DBSQLClient,
// DBSQLSession), not the IDBSQLSession/IOperation interfaces its own
// methods are typed against — derived instead of reaching into the
// package's internal contracts/ path, which isn't part of its public API.
type DatabricksSession = Awaited<ReturnType<DBSQLClient['openSession']>>;
type DatabricksOperation = Awaited<ReturnType<DatabricksSession['executeStatement']>>;

interface DatabricksConnConfig {
  host: string;
  httpPath: string;
  token: string;
  catalog: string;
  schema: string;
}

// Databricks' own SDK takes a config object (host/path/token), not a
// connection string — same situation as Snowflake (see parseSnowflakeUrl in
// ./snowflake.ts). Shaped onto this app's one-URL-per-connection
// convention:
//   databricks://token:<pat>@host/CATALOG/SCHEMA?httpPath=/sql/1.0/warehouses/xxxx
// `token` in the userinfo slot is a fixed placeholder (Databricks has no
// notion of a username) — must stay in sync with buildConnectionUrl in
// shared/connectionUrl.ts, which writes it.
function parseDatabricksUrl(url: string): DatabricksConnConfig {
  const parsed = new URL(url);
  const [, catalog, schema] = parsed.pathname.split('/');
  const httpPath = parsed.searchParams.get('httpPath');
  if (!catalog || !schema || !httpPath) {
    throw new Error(
      'Databricks connection URL must include catalog, schema, and httpPath: databricks://token:<pat>@host/CATALOG/SCHEMA?httpPath=/sql/1.0/warehouses/xxxx',
    );
  }
  return {
    host: parsed.hostname,
    httpPath,
    token: decodeURIComponent(parsed.password),
    catalog: decodeURIComponent(catalog),
    schema: decodeURIComponent(schema),
  };
}

interface DatabricksHandle {
  client: DBSQLClient;
  session: DatabricksSession;
  // Carried from the connection URL rather than re-derived later via
  // `current_catalog()`/`current_schema()` — getSchema used to do that, but
  // openSession's initialCatalog/initialSchema aren't reliably reflected
  // back by those session-context functions on every SQL warehouse/DBR
  // version, which meant getSchema silently queried the wrong (or no)
  // catalog/schema and came back empty. The catalog/schema the user
  // actually typed into the connection form is the source of truth.
  catalog: string;
  schema: string;
}

async function connect(config: DatabricksConnConfig): Promise<DatabricksHandle> {
  const client = new DBSQLClient();
  await client.connect({
    host: config.host,
    path: config.httpPath,
    token: config.token,
    // Exact DECIMAL text and real BIGINT values instead of a lossy JS
    // `number` — same "never round a numeric column" convention as
    // dateStrings/decimalNumbers in mysql.ts and fetchAsString in
    // snowflake.ts.
    preserveBigNumericPrecision: true,
  });
  const session = await client.openSession({
    initialCatalog: config.catalog,
    initialSchema: config.schema,
  });
  return { client, session, catalog: config.catalog, schema: config.schema };
}

async function destroy(handle: DatabricksHandle): Promise<void> {
  await handle.session.close().catch(() => {});
  await handle.client.close().catch(() => {});
}

// runAsync only gets set when `signal` is passed in: it makes
// executeStatement resolve as soon as the statement is submitted, instead of
// blocking server-side until it finishes — that's the window in which
// operation.cancel() (the SDK's own cancellation call) can actually be
// reached, but it's an unnecessary behavior change for the other call sites
// below (getSchema, the SELECT 1 pings) that never need to cancel anything.
async function execute(
  session: DatabricksSession,
  statement: string,
  ordinalParameters?: string[],
  signal?: AbortSignal,
): Promise<DatabricksOperation> {
  const operation = await session.executeStatement(statement, {
    ...(ordinalParameters ? { ordinalParameters } : {}),
    ...(signal ? { runAsync: true } : {}),
  });

  if (signal) {
    const onAbort = (): void => {
      operation.cancel().catch(() => {});
    };
    if (signal.aborted) onAbort();
    else signal.addEventListener('abort', onAbort, { once: true });
  }

  return operation;
}

async function createPool(url: string): Promise<DriverHandle> {
  const handle = await connect(parseDatabricksUrl(url));
  const op = await execute(handle.session, 'SELECT 1');
  await op.close();
  return handle;
}

async function testConnection(url: string): Promise<void> {
  const handle = await connect(parseDatabricksUrl(url));
  try {
    const op = await execute(handle.session, 'SELECT 1');
    await op.close();
  } finally {
    await destroy(handle);
  }
}

function toCellValue(v: unknown): CellValue {
  if (v === null || typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
    return v;
  }
  // preserveBigNumericPrecision turns BIGINT into a real JS bigint, which
  // CellValue has no slot for.
  if (typeof v === 'bigint') return v.toString();
  if (Buffer.isBuffer(v)) return v.toString('base64');
  // STRUCT/MAP/ARRAY don't fit CellValue either — stringify as a catch-all
  // rather than hand-listing every Spark SQL complex type, same as
  // Snowflake's VARIANT/OBJECT/ARRAY handling.
  return JSON.stringify(v);
}

async function runQuery(
  handle: DriverHandle,
  sql: string,
  signal?: AbortSignal,
): Promise<Omit<QueryResult, 'elapsedMs' | 'truncated'>> {
  const { session } = handle as DatabricksHandle;
  const operation = await execute(session, sql, undefined, signal);
  const schema = await operation.getSchema();
  const rows = (await operation.fetchAll()) as Record<string, unknown>[];
  await operation.close();

  // DDL (CREATE/ALTER/DROP) comes back with no result-set schema — surface
  // the row count (0, in practice) rather than trying to shape absent
  // columns. DML (INSERT/UPDATE/DELETE/MERGE) does return a one-row
  // "num_affected_rows"-shaped schema on Databricks, so it falls through to
  // the normal column-mapped path below like any SELECT.
  if (!schema || schema.columns.length === 0) {
    return { columns: [], rows: [], rowCount: rows.length };
  }

  const columns = [...schema.columns].sort((a, b) => a.position - b.position);
  const columnNames = columns.map((c) => c.columnName);
  const timestampColumns = new Set(
    columns
      .filter((c) => {
        const typeId = c.typeDesc.types[0]?.primitiveEntry?.type;
        return typeId === TTypeId.TIMESTAMP_TYPE || typeId === TTypeId.DATE_TYPE;
      })
      .map((c) => c.columnName),
  );

  const outRows = rows.map((row) =>
    columnNames.map((name) => {
      const raw = row[name];
      // Same "YYYY-MM-DDTHH:MM:SS" reformatting TIMESTAMP columns get in the
      // mysql/postgres/snowflake adapters.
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

// Every information_schema view in Databricks is scoped to a single catalog
// (there's no cross-catalog information_schema the way Postgres has one
// information_schema per database) — every query below must be qualified
// with the catalog name rather than left bare like postgres.ts/mysql.ts do.
function quoteIdent(id: string): string {
  return `\`${id.replace(/`/g, '``')}\``;
}

async function getSchema(handle: DriverHandle): Promise<SchemaSnapshot> {
  const { session, catalog: catalogName, schema: schemaName } = handle as DatabricksHandle;
  const infoSchema = `${quoteIdent(catalogName)}.information_schema`;

  // Views come along in the same query (tagged by table_type) rather than a
  // second round trip — the column/PK/FK queries below already run
  // schema-wide with no table-type filter, so a view's columns are fetched
  // for free too.
  //
  // No table_type filter here, unlike mysql.ts/postgres.ts/snowflake.ts:
  // Unity Catalog doesn't use ANSI's 'BASE TABLE' at all. A plain
  // CREATE TABLE shows up as 'MANAGED' or 'EXTERNAL' (storage-location
  // dependent), plus 'STREAMING_TABLE', 'FOREIGN', 'MANAGED_SHALLOW_CLONE',
  // 'EXTERNAL_SHALLOW_CLONE' for other table flavors — filtering on
  // 'BASE TABLE' the way the other adapters do silently hid every real
  // table. Every non-view/non-materialized-view type is bucketed as a
  // table below instead of hand-listing them all, so a future Unity
  // Catalog table_type doesn't silently disappear again the same way.
  // lower() on both sides of every table_schema match below: Unity Catalog
  // identifiers are canonically lowercase, but information_schema string
  // columns are compared case-sensitively like any other Spark SQL string —
  // a schema name typed into the connection form with different casing
  // than it was created with (e.g. "Default") would otherwise match
  // nothing and silently come back empty.
  const tablesOp = await execute(
    session,
    `SELECT table_name, table_type FROM ${infoSchema}.tables WHERE lower(table_schema) = lower(?) ORDER BY table_name`,
    [schemaName],
  );
  const tableRows = (await tablesOp.fetchAll()) as Record<string, unknown>[];
  await tablesOp.close();

  // All three fetched once for the whole schema, not once per table — same
  // reasoning as postgres.ts/mysql.ts (a per-table query here would mean
  // 1 + 3N round trips for N tables). Unity Catalog constraints are
  // informational-only (not enforced), but still populate these views —
  // legacy hive_metastore-backed catalogs have no constraint support, so
  // these two queries just come back empty there and every column reports
  // isPrimaryKey/isForeignKey: false, which is a reasonable degrade.
  const pkOp = await execute(
    session,
    `SELECT kcu.table_name, kcu.column_name
     FROM ${infoSchema}.table_constraints tc
     JOIN ${infoSchema}.key_column_usage kcu
       ON tc.constraint_name = kcu.constraint_name AND tc.table_schema = kcu.table_schema
     WHERE tc.constraint_type = 'PRIMARY KEY' AND lower(tc.table_schema) = lower(?)`,
    [schemaName],
  );
  const pkRows = (await pkOp.fetchAll()) as Record<string, unknown>[];
  await pkOp.close();
  const primaryKeysByTable = new Map<string, Set<string>>();
  for (const row of pkRows) {
    const table = String(row.table_name);
    const keys = primaryKeysByTable.get(table) ?? new Set<string>();
    keys.add(String(row.column_name));
    primaryKeysByTable.set(table, keys);
  }

  const fkOp = await execute(
    session,
    `SELECT kcu.table_name, kcu.column_name, ccu.table_name AS referenced_table, ccu.column_name AS referenced_column
     FROM ${infoSchema}.table_constraints tc
     JOIN ${infoSchema}.key_column_usage kcu
       ON tc.constraint_name = kcu.constraint_name AND tc.table_schema = kcu.table_schema
     JOIN ${infoSchema}.constraint_column_usage ccu
       ON tc.constraint_name = ccu.constraint_name AND tc.table_schema = ccu.table_schema
     WHERE tc.constraint_type = 'FOREIGN KEY' AND lower(tc.table_schema) = lower(?)`,
    [schemaName],
  );
  const fkRows = (await fkOp.fetchAll()) as Record<string, unknown>[];
  await fkOp.close();
  const foreignKeysByTable = new Map<string, Map<string, ForeignKeyRef>>();
  for (const row of fkRows) {
    const table = String(row.table_name);
    const refs = foreignKeysByTable.get(table) ?? new Map<string, ForeignKeyRef>();
    refs.set(String(row.column_name), {
      table: String(row.referenced_table),
      column: String(row.referenced_column),
    });
    foreignKeysByTable.set(table, refs);
  }

  const columnsOp = await execute(
    session,
    `SELECT table_name, column_name, data_type, is_nullable FROM ${infoSchema}.columns WHERE lower(table_schema) = lower(?) ORDER BY table_name, ordinal_position`,
    [schemaName],
  );
  const columnRows = (await columnsOp.fetchAll()) as Record<string, unknown>[];
  await columnsOp.close();
  const columnsByTable = new Map<string, Record<string, unknown>[]>();
  for (const row of columnRows) {
    const table = String(row.table_name);
    const rowsForTable = columnsByTable.get(table) ?? [];
    rowsForTable.push(row);
    columnsByTable.set(table, rowsForTable);
  }

  const tables: TableMeta[] = [];
  const views: TableMeta[] = [];

  for (const tableRow of tableRows) {
    const tableName = String(tableRow.table_name);
    const primaryKeys = primaryKeysByTable.get(tableName) ?? new Set<string>();
    const foreignKeys = foreignKeysByTable.get(tableName) ?? new Map<string, ForeignKeyRef>();
    const columnRowsForTable = columnsByTable.get(tableName) ?? [];

    const columns: ColumnMeta[] = columnRowsForTable.map((row) => {
      const name = String(row.column_name);
      const fk = foreignKeys.get(name);
      return {
        name,
        dataType: String(row.data_type),
        isPrimaryKey: primaryKeys.has(name),
        isForeignKey: fk !== undefined,
        references: fk,
        nullable: String(row.is_nullable).toUpperCase() === 'YES',
      };
    });

    const meta: TableMeta = { name: tableName, schema: schemaName, columns };
    const tableType = String(tableRow.table_type);
    (tableType === 'VIEW' || tableType === 'MATERIALIZED_VIEW' ? views : tables).push(meta);
  }

  return { schema: schemaName, tables, views };
}

async function closePool(handle: DriverHandle): Promise<void> {
  await destroy(handle as DatabricksHandle);
}

export const databricksAdapter: DriverAdapter = {
  id: 'databricks',
  createPool,
  testConnection,
  runQuery,
  getSchema,
  closePool,
};
