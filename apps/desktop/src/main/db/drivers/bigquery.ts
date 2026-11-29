// @google-cloud/bigquery has no wire protocol and no connection/pool concept
// at all — a BigQuery client is a stateless HTTPS/gRPC wrapper, authenticated
// once via a service-account JSON key. Modeled loosely on snowflake.ts/
// databricks.ts's single-client pattern, but lighter still: there's no
// session to open or tear down either.
import { BigQuery, type BigQueryOptions, type Query } from '@google-cloud/bigquery';
import type { CellValue, ColumnMeta, QueryResult, SchemaSnapshot, TableMeta } from '../../../shared/types';
import type { DriverAdapter, DriverHandle } from './types';

// google-auth-library's own credentials type (a service-account JWTInput or
// a Workload Identity Federation ExternalAccountClientOptions — both are
// just JSON with a `type` field the auth library dispatches on itself, so
// one field covers both) — derived from BigQueryOptions rather than adding
// a direct dependency on google-auth-library's own import path, which this
// app doesn't otherwise depend on.
type BigQueryCredentials = NonNullable<BigQueryOptions['credentials']>;

interface BigQueryConnConfig {
  projectId: string;
  dataset: string;
  // At most one of these is set. Both absent means "no explicit
  // credentials" — the client falls back to Application Default
  // Credentials (gcloud's own cached login, or
  // GOOGLE_APPLICATION_CREDENTIALS) instead. See connect() below.
  keyFilename?: string;
  credentials?: BigQueryCredentials;
  location?: string;
}

// BigQuery has no connection-string convention of its own to parse — same
// situation as Snowflake/Databricks — so this app's own URL convention is
// shaped onto it instead:
//   bigquery://PROJECT_ID/DATASET?keyFilePath=/path/to/key.json&location=US
// or, with pasted credentials instead of a file path:
//   bigquery://PROJECT_ID/DATASET?credentialsJson=<url-encoded JSON>&location=US
// No userinfo segment at all: BigQuery authenticates purely via one of
// those two (or ADC — see keyFilename/credentials above), unlike every
// other driver (even Databricks keeps a placeholder username). Both are
// optional, unlike project id/dataset. Must stay in sync with the
// 'bigquery' case in shared/connectionUrl.ts.
function parseBigQueryUrl(url: string): BigQueryConnConfig {
  const parsed = new URL(url);
  const dataset = decodeURIComponent(parsed.pathname.replace(/^\//, ''));
  if (!parsed.hostname || !dataset) {
    throw new Error(
      'BigQuery connection URL must include a project id and dataset: bigquery://PROJECT_ID/DATASET?keyFilePath=/path/to/key.json',
    );
  }
  const credentialsJson = parsed.searchParams.get('credentialsJson');
  const keyFilePath = parsed.searchParams.get('keyFilePath');

  // URLSearchParams.get() already returns the decoded value — no extra
  // decodeURIComponent here, unlike `dataset` above (URL.pathname is *not*
  // auto-decoded the way searchParams is). Getting this wrong would
  // double-decode any '%' that happens to appear in the JSON/base64 content
  // itself, which credentialsJson especially is likely to contain.
  let credentials: BigQueryCredentials | undefined;
  if (credentialsJson) {
    try {
      credentials = JSON.parse(credentialsJson) as BigQueryCredentials;
    } catch {
      throw new Error('BigQuery credentials JSON is not valid JSON.');
    }
  }

  return {
    projectId: parsed.hostname,
    dataset,
    // credentialsJson takes priority if both are somehow present — mirrors
    // buildConnectionUrl's own precedence in shared/connectionUrl.ts.
    credentials,
    keyFilename: !credentials && keyFilePath ? keyFilePath : undefined,
    location: parsed.searchParams.get('location') ?? undefined,
  };
}

// Exported so db/transfer/writers/bigqueryWriter.ts can reach the same
// client/config pair for its own native insert() bulk-load path — this app's
// own wrapper struct is the true "handle shape" for BigQuery (there's no raw
// npm-package client type that alone would do, the way mysql.Pool/pg.Pool do
// for those drivers), so it's the correct source of truth to import rather
// than a duplicated structural type.
export interface BigQueryHandle {
  client: BigQuery;
  config: BigQueryConnConfig;
}

function connect(config: BigQueryConnConfig): BigQueryHandle {
  // Whichever of credentials/keyFilename is set is spread in; when neither
  // is, the key is omitted entirely (not passed as undefined) so
  // @google-cloud/bigquery's underlying google-auth-library falls back to
  // Application Default Credentials — it only does that when the option is
  // truly absent, the same "don't pass an explicit undefined" care every
  // other adapter's optional config already takes.
  const options: BigQueryOptions = {
    projectId: config.projectId,
    location: config.location,
    ...(config.credentials ? { credentials: config.credentials } : {}),
    ...(config.keyFilename ? { keyFilename: config.keyFilename } : {}),
  };
  return { client: new BigQuery(options), config };
}

interface ExecResult {
  rows: Record<string, unknown>[];
  // null signals a non-SELECT (DML/DDL) result — BigQuery's query-results
  // response has no `schema` in that case, same non-SELECT signal every
  // other adapter's runQuery branches on.
  columns: string[] | null;
  numDmlAffectedRows?: string;
}

// Runs a query as its own job (BigQuery has no lighter-weight "just run
// this" primitive) and reads the schema/rows straight off the job's own
// getQueryResults response instead of a second round trip.
async function execute(handle: BigQueryHandle, sqlText: string, signal?: AbortSignal): Promise<ExecResult> {
  const query: Query = {
    query: sqlText,
    defaultDataset: { datasetId: handle.config.dataset, projectId: handle.config.projectId },
    location: handle.config.location,
    // Wraps INT64 in a BigQueryInt (still exposing a `.value` string)
    // instead of a lossy JS number — same motivation as the mssql/oracle
    // adapters' equivalent choices for BIGINT/DECIMAL precision.
    wrapIntegers: true,
  };
  const [job] = await handle.client.createQueryJob(query);

  // Unlike mssql's Request.cancel() (same connection) or mysql/postgres'
  // KILL QUERY/pg_cancel_backend (a second connection), a BigQuery query is
  // a Job — cancelling it is just asking the job itself to stop. The
  // in-flight getQueryResults() call below rejects on its own once the job
  // actually stops, same as every other adapter's cancellation.
  const onAbort = (): void => {
    void job.cancel();
  };
  if (signal) {
    if (signal.aborted) onAbort();
    else signal.addEventListener('abort', onAbort, { once: true });
  }

  try {
    const [rows, , response] = (await job.getQueryResults({ wrapIntegers: true })) as [
      Record<string, unknown>[],
      Query | null,
      { schema?: { fields?: { name?: string | null }[] }; numDmlAffectedRows?: string },
    ];
    const columns = response.schema?.fields ? response.schema.fields.map((f) => f.name ?? '') : null;
    return { rows, columns, numDmlAffectedRows: response.numDmlAffectedRows };
  } finally {
    signal?.removeEventListener('abort', onAbort);
  }
}

async function createPool(url: string): Promise<DriverHandle> {
  const handle = connect(parseBigQueryUrl(url));
  await execute(handle, 'SELECT 1');
  return handle;
}

async function testConnection(url: string): Promise<void> {
  const handle = connect(parseBigQueryUrl(url));
  await execute(handle, 'SELECT 1');
}

// Every value class BigQuery's client wraps DATE/TIME/DATETIME/TIMESTAMP/
// GEOGRAPHY/INT64 in — BigQueryDate, BigQueryTimestamp, BigQueryDatetime,
// BigQueryTime, Geography, BigQueryInt — shares one plain `.value: string`
// property, so duck-typing on that covers all six without six instanceof
// checks. NUMERIC/BIGNUMERIC need no special handling: the client already
// returns them as plain strings (BigQuery's own JSON REST representation),
// unlike mssql/oracle's DECIMAL, which those drivers hand back as a
// precision-lossy `number`.
function toCellValue(v: unknown): CellValue {
  if (v === null || typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
    return v;
  }
  if (typeof v === 'object' && 'value' in v && typeof (v as { value: unknown }).value === 'string') {
    return (v as { value: string }).value;
  }
  if (Buffer.isBuffer(v)) return v.toString('base64');
  // STRUCT/ARRAY/JSON don't fit CellValue — stringify as a catch-all, same
  // convention as every other adapter's toCellValue.
  return JSON.stringify(v);
}

async function runQuery(
  handle: DriverHandle,
  sqlText: string,
  signal?: AbortSignal,
): Promise<Omit<QueryResult, 'elapsedMs' | 'truncated'>> {
  const { rows, columns, numDmlAffectedRows } = await execute(handle as BigQueryHandle, sqlText, signal);

  // Non-SELECT statements (INSERT/UPDATE/DELETE/MERGE) have no schema —
  // report the affected-row count instead, same fallback shape as every
  // other adapter's non-SELECT case.
  if (!columns) {
    return { columns: [], rows: [], rowCount: Number(numDmlAffectedRows ?? 0) };
  }

  const outRows = rows.map((row) => columns.map((c) => toCellValue(row[c])));
  return { columns, rows: outRows as QueryResult['rows'], rowCount: outRows.length };
}

interface ForeignKeyRef {
  table: string;
  column: string;
}

async function getSchema(handle: DriverHandle): Promise<SchemaSnapshot> {
  const bq = handle as BigQueryHandle;
  const schemaName = bq.config.dataset;
  // Every INFORMATION_SCHEMA view in BigQuery is scoped to a single dataset
  // and must be qualified with the project — there's no cross-dataset
  // INFORMATION_SCHEMA the way Postgres has one per database.
  const infoSchema = `\`${bq.config.projectId}.${schemaName}\`.INFORMATION_SCHEMA`;

  // Views come along in the same query (tagged by table_type) rather than a
  // second round trip, same convention as postgres.ts/mssql.ts. Still 4
  // queries total for the whole schema, not per-table — each one is its own
  // BigQuery job with real job-creation/poll latency (measured at ~1-1.5s
  // apiece even for a trivial query, unlike a plain round trip), so avoiding
  // an N+1 pattern here matters even more than for the wire-protocol
  // adapters. Run in parallel rather than sequentially — none of the four
  // depends on another's result, and sequential awaits were measured adding
  // their costs (~4.7s total for a two-table dataset) instead of just
  // taking as long as the slowest one; that latency was the actual cause of
  // a BigQuery connection appearing to "not connect" in the UI (its
  // createPool step is under a second — getSchema was the real bottleneck).
  const [{ rows: tableRows }, { rows: pkRows }, { rows: fkRows }, { rows: columnRows }] = await Promise.all([
    execute(
      bq,
      `SELECT table_name, table_type FROM ${infoSchema}.TABLES WHERE table_type IN ('BASE TABLE', 'VIEW') ORDER BY table_name`,
    ),
    // BigQuery's PK/FK constraints are informational-only (not enforced) —
    // same caveat Databricks' Unity Catalog constraints already carry in
    // this app. TABLE_CONSTRAINTS/KEY_COLUMN_USAGE/CONSTRAINT_COLUMN_USAGE
    // here are modeled on the ANSI-standard views (unlike SQL Server's
    // genuinely ambiguous CONSTRAINT_COLUMN_USAGE), so this mirrors
    // postgres.ts's three-way join rather than mssql.ts's sys.*-catalog
    // workaround.
    execute(
      bq,
      `SELECT kcu.table_name, kcu.column_name
       FROM ${infoSchema}.TABLE_CONSTRAINTS tc
       JOIN ${infoSchema}.KEY_COLUMN_USAGE kcu ON tc.constraint_name = kcu.constraint_name
       WHERE tc.constraint_type = 'PRIMARY KEY'`,
    ),
    execute(
      bq,
      `SELECT kcu.table_name, kcu.column_name, ccu.table_name AS referenced_table, ccu.column_name AS referenced_column
       FROM ${infoSchema}.TABLE_CONSTRAINTS tc
       JOIN ${infoSchema}.KEY_COLUMN_USAGE kcu ON tc.constraint_name = kcu.constraint_name
       JOIN ${infoSchema}.CONSTRAINT_COLUMN_USAGE ccu ON tc.constraint_name = ccu.constraint_name
       WHERE tc.constraint_type = 'FOREIGN KEY'`,
    ),
    execute(
      bq,
      `SELECT table_name, column_name, data_type, is_nullable FROM ${infoSchema}.COLUMNS ORDER BY table_name, ordinal_position`,
    ),
  ]);

  const primaryKeysByTable = new Map<string, Set<string>>();
  for (const row of pkRows) {
    const table = String(row.table_name);
    const keys = primaryKeysByTable.get(table) ?? new Set<string>();
    keys.add(String(row.column_name));
    primaryKeysByTable.set(table, keys);
  }

  const foreignKeysByTable = new Map<string, Map<string, ForeignKeyRef>>();
  for (const row of fkRows) {
    const table = String(row.table_name);
    const refs = foreignKeysByTable.get(table) ?? new Map<string, ForeignKeyRef>();
    refs.set(String(row.column_name), { table: String(row.referenced_table), column: String(row.referenced_column) });
    foreignKeysByTable.set(table, refs);
  }

  const columnsByTable = new Map<string, Record<string, unknown>[]>();
  for (const row of columnRows) {
    const table = String(row.table_name);
    const rowsForTable = columnsByTable.get(table) ?? [];
    rowsForTable.push(row);
    columnsByTable.set(table, rowsForTable);
  }

  const toTableMeta = (tableName: string): TableMeta => {
    const primaryKeys = primaryKeysByTable.get(tableName) ?? new Set<string>();
    const foreignKeys = foreignKeysByTable.get(tableName) ?? new Map<string, ForeignKeyRef>();

    const columns: ColumnMeta[] = (columnsByTable.get(tableName) ?? []).map((row) => {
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

    return { name: tableName, schema: schemaName, columns };
  };

  const tables: TableMeta[] = tableRows
    .filter((r) => r.table_type === 'BASE TABLE')
    .map((r) => toTableMeta(String(r.table_name)));
  const views: TableMeta[] = tableRows
    .filter((r) => r.table_type === 'VIEW')
    .map((r) => toTableMeta(String(r.table_name)));

  return { schema: schemaName, tables, views };
}

// No persistent connection or session to tear down — the BigQuery client is
// a stateless HTTPS wrapper. `handle` is unused, but kept (rather than
// dropped from the signature) to satisfy DriverAdapter's shared shape.
async function closePool(_handle: DriverHandle): Promise<void> {}

export const bigqueryAdapter: DriverAdapter = {
  id: 'bigquery',
  createPool,
  testConnection,
  runQuery,
  getSchema,
  closePool,
};
