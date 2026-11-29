// SQLite is file-backed and embedded — no host/port/credentials, and no
// real "pool" concept; the DriverHandle here is just a single open
// Database. better-sqlite3's API is synchronous; runQuery/getSchema wrap
// it to satisfy the async DriverAdapter contract, but there's no network
// round-trip to overlap with a local file anyway, so this costs nothing in
// practice.
import Database from 'better-sqlite3';
import { basename } from 'node:path';
import type { CellValue, ColumnMeta, QueryResult, SchemaSnapshot, TableMeta } from '../../../shared/types';
import type { DriverAdapter, DriverHandle } from './types';

// "sqlite:" + the raw filesystem path, e.g. "sqlite:/Users/alice/app.db".
// Deliberately not parsed with `new URL()`, which mishandles Windows drive
// letters (`C:\...`) and would force lossy percent-encoding of the path.
function filePathFromUrl(url: string): string {
  return url.slice('sqlite:'.length);
}

async function createPool(url: string): Promise<DriverHandle> {
  // fileMustExist defaults to false — SQLite creates the file on first
  // open, so pointing at a not-yet-existing path just works, matching
  // normal SQLite semantics.
  const db = new Database(filePathFromUrl(url));
  db.pragma('quick_check');
  return db;
}

async function testConnection(url: string): Promise<void> {
  const db = new Database(filePathFromUrl(url));
  try {
    db.pragma('quick_check');
  } finally {
    db.close();
  }
}

function toCellValue(v: unknown): CellValue {
  if (v === null || typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
    return v;
  }
  // SQLite INTEGER can exceed Number.MAX_SAFE_INTEGER, in which case
  // better-sqlite3 returns a real bigint — keep it as a string, consistent
  // with how the mysql/postgres adapters keep large/precise numbers as
  // strings rather than risking float loss.
  if (typeof v === 'bigint') return v.toString();
  if (Buffer.isBuffer(v)) return v.toString('base64');
  return String(v);
}

// No `signal` parameter, unlike the other adapters (see DriverAdapter.runQuery
// in ./types.ts) — better-sqlite3 is synchronous, so a long query blocks the
// single-threaded main process for its whole duration. There is no tick on
// which an abort listener could run before this call already returned, so
// there'd be nothing for one to do; a cancel request just waits behind the
// query like anything else on the event loop.
async function runQuery(handle: DriverHandle, sql: string): Promise<Omit<QueryResult, 'elapsedMs' | 'truncated'>> {
  const db = handle as Database.Database;
  const stmt = db.prepare(sql);

  if (stmt.reader) {
    const columns = stmt.columns().map((c) => c.name);
    const rows = (stmt.raw().all() as unknown[][]).map((row) => row.map(toCellValue));
    return { columns, rows: rows as QueryResult['rows'], rowCount: rows.length };
  }

  // INSERT/UPDATE/DELETE/DDL — the app's write-gate lives in the
  // AI-approval layer, not here.
  const info = stmt.run();
  return { columns: [], rows: [], rowCount: info.changes };
}

interface PragmaTableInfoRow {
  name: string;
  type: string;
  notnull: number;
  pk: number;
}

interface PragmaForeignKeyRow {
  table: string;
  from: string;
  to: string;
}

async function getSchema(handle: DriverHandle): Promise<SchemaSnapshot> {
  const db = handle as Database.Database;

  // Views come along in the same query (tagged by `type`) rather than a
  // second one — the per-object PRAGMA calls below work the same for both.
  const objectRows = db
    .prepare("SELECT name, type FROM sqlite_master WHERE type IN ('table', 'view') AND name NOT LIKE 'sqlite_%' ORDER BY name")
    .all() as { name: string; type: string }[];

  const tables: TableMeta[] = [];
  const views: TableMeta[] = [];

  for (const { name: tableName, type } of objectRows) {
    // PRAGMA statements don't accept bound parameters — table names here
    // come from sqlite_master (driver-generated, not user input), so plain
    // interpolation is safe.
    const columnRows = db.prepare(`PRAGMA table_info('${tableName}')`).all() as PragmaTableInfoRow[];
    // A view has no foreign keys of its own — PRAGMA foreign_key_list
    // returns nothing for one, so this is a harmless no-op for views.
    const fkRows = db.prepare(`PRAGMA foreign_key_list('${tableName}')`).all() as PragmaForeignKeyRow[];

    const foreignKeys = new Map<string, { table: string; column: string }>();
    for (const fk of fkRows) {
      foreignKeys.set(fk.from, { table: fk.table, column: fk.to });
    }

    const columns: ColumnMeta[] = columnRows.map((col) => {
      const fk = foreignKeys.get(col.name);
      return {
        name: col.name,
        dataType: col.type,
        isPrimaryKey: col.pk !== 0,
        isForeignKey: fk !== undefined,
        references: fk,
        nullable: col.notnull === 0,
      };
    });

    // SQLite has no separate "database name" — a single file is the
    // database — so the file's basename stands in for it.
    const meta: TableMeta = { name: tableName, schema: basename(db.name), columns };
    (type === 'view' ? views : tables).push(meta);
  }

  return { schema: basename(db.name), tables, views };
}

async function closePool(handle: DriverHandle): Promise<void> {
  (handle as Database.Database).close();
}

// SQLite has no separate connection/pool concept — a transaction is just
// BEGIN/COMMIT/ROLLBACK run on the same handle, so beginTransaction returns
// it unchanged rather than checking out anything new.
async function beginTransaction(handle: DriverHandle): Promise<DriverHandle> {
  (handle as Database.Database).exec('BEGIN');
  return handle;
}

async function commit(txHandle: DriverHandle): Promise<void> {
  (txHandle as Database.Database).exec('COMMIT');
}

async function rollback(txHandle: DriverHandle): Promise<void> {
  (txHandle as Database.Database).exec('ROLLBACK');
}

// Auto-run path for read-only AI queries. query_only makes SQLite refuse any
// write for the duration. better-sqlite3 is synchronous, so nothing else can
// run on this handle between turning it on and off.
async function runReadOnly(handle: DriverHandle, sql: string): Promise<Omit<QueryResult, 'elapsedMs' | 'truncated'>> {
  const db = handle as Database.Database;
  db.pragma('query_only = ON');
  try {
    return await runQuery(db, sql);
  } finally {
    db.pragma('query_only = OFF');
  }
}

export const sqliteAdapter: DriverAdapter = {
  id: 'sqlite',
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
