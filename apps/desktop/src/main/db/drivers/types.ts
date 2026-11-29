// Shared shape every database driver implements. pool.ts holds the active
// { driver, handle } pair; query.ts/schema.ts dispatch through it instead of
// containing any driver-specific SQL themselves.
import type { DriverId } from '../../../shared/driver';
import type { IndexMeta, QueryResult, SchemaSnapshot } from '../../../shared/types';

// Opaque per-driver connection handle — mysql.Pool | pg.Pool |
// better-sqlite3.Database. Only the owning adapter knows its real shape.
export type DriverHandle = unknown;

export interface DriverAdapter {
  readonly id: DriverId;

  // Opens whatever "pool" concept the driver has (a real pool for
  // mysql/postgres, a single file handle for sqlite) and pings it once so
  // bad credentials/paths fail here, not on the first real query.
  createPool(url: string): Promise<DriverHandle>;

  // Opens a throwaway handle, pings, closes. Used to validate a connection
  // before saving it.
  testConnection(url: string): Promise<void>;

  // elapsedMs is timed uniformly by the caller in query.ts, not per-driver.
  // truncated is likewise computed generically in query.ts (see
  // MAX_RESULT_ROWS/wrapForCap there) by wrapping the SQL before it ever
  // reaches a driver — no adapter needs to know the cap exists.
  //
  // `signal` aborts when the user cancels the query (see
  // main/db/queryCancellation.ts). Every adapter except sqlite honors it by
  // interrupting the query on the server via its own driver-native
  // mechanism (MySQL: KILL QUERY on a second connection; Postgres/Redshift:
  // pg_cancel_backend; Snowflake/Databricks: the SDK's own statement/
  // operation cancel) and then letting the original call reject on its own,
  // the same way a real server-side error would. sqlite ignores it: its
  // driver is synchronous, so a long query blocks the single-threaded main
  // process — there is no tick on which an abort listener could ever run
  // before the call already returned, so it wouldn't do anything.
  runQuery(handle: DriverHandle, sql: string, signal?: AbortSignal): Promise<Omit<QueryResult, 'elapsedMs' | 'truncated'>>;

  getSchema(handle: DriverHandle): Promise<SchemaSnapshot>;

  closePool(handle: DriverHandle): Promise<void>;

  // Runs a statement with a database-enforced guarantee that it can't change
  // anything (a READ ONLY transaction, query_only, or a forced rollback).
  // Used for AI-proposed queries that auto-run without an approval click.
  // Adapters that can't offer a guarantee (Snowflake, Databricks, BigQuery)
  // leave it undefined, and those queries always wait for approval instead.
  runReadOnly?(
    handle: DriverHandle,
    sql: string,
    signal?: AbortSignal,
  ): Promise<Omit<QueryResult, 'elapsedMs' | 'truncated'>>;

  // Transactions — optional because not every adapter implements them yet
  // (Snowflake doesn't, in this phase). beginTransaction returns a *new*
  // handle: a single checked-out connection/session pinned for the
  // duration of the transaction, since a pool's `.query()` doesn't
  // guarantee the same physical connection across calls the way BEGIN/
  // COMMIT/ROLLBACK require. commit/rollback release that pinned handle.
  beginTransaction?(handle: DriverHandle): Promise<DriverHandle>;
  commit?(txHandle: DriverHandle): Promise<void>;
  rollback?(txHandle: DriverHandle): Promise<void>;

  // Reserved for a later phase (query-plan viewer / index management UI).
  // Signatures only — deliberately not implemented by any adapter yet.
  // EXPLAIN output shape differs enough across MySQL/Postgres/SQLite/
  // Snowflake that the return shape here is provisional, not binding.
  explain?(handle: DriverHandle, sql: string): Promise<QueryResult>;
  listIndexes?(handle: DriverHandle, table: string): Promise<IndexMeta[]>;
}
