// Thin driver-agnostic dispatcher — see src/main/db/drivers/ for the actual
// per-database SQL and type-fidelity logic. elapsedMs and the row cap below
// are handled here, once, so every driver is measured and capped the same
// way instead of each adapter reimplementing it.
import type { QueryResult } from '../../shared/types';
import type { DriverId } from '../../shared/driver';
import { classifySql, isSelectShaped } from '../../shared/sqlSafety';
import { getDriverAdapter } from './drivers/registry';
import { requireBaseConnection, requireConnection } from './pool';

// Without a cap, a plain `SELECT * FROM huge_table` on a 1M+ row table pulls
// every row into main-process memory in one shot, structured-clones the
// whole thing across IPC to the renderer, and then the results table would
// try to render all of it into the DOM — any one of those alone is enough to
// hang or crash the app. This cap is enforced DB-side (see wrapForCap below)
// rather than by slicing after the fact, so oversized results never actually
// leave the database — and it's applied here, before a SQL string ever
// reaches a driver, so no adapter needs to know the cap exists.
const MAX_RESULT_ROWS = 10_000;

// Wraps a SELECT/WITH statement so the database itself enforces the cap —
// fetching one extra row beyond the cap so truncation can be detected
// without a separate COUNT(*) round trip. Standard `SELECT * FROM (...) AS
// alias LIMIT n` syntax holds across MySQL/Postgres/SQLite/Snowflake/
// Databricks alike; verified against a live MySQL instance that it preserves
// the inner query's ORDER BY and column names (MySQL's optimizer even pushes
// the LIMIT into the sort step rather than sorting the full set first — a
// top-N sort, not sort-then-truncate). T-SQL has no LIMIT at all — its
// closest equivalent, OFFSET/FETCH, requires an ORDER BY the inner query may
// not have, so `SELECT TOP (n) * FROM (...)` is used instead, which (like
// LIMIT) imposes no such requirement. Oracle has no LIMIT either, and no AS
// before a subquery alias at all — see wrapForCap's own oracle branch.
function wrapForCap(sql: string, driverId: DriverId): string {
  const withoutTrailingSemicolon = sql.trim().replace(/;\s*$/, '');
  if (driverId === 'mssql') {
    return `SELECT TOP (${MAX_RESULT_ROWS + 1}) * FROM (${withoutTrailingSemicolon}) AS _capped_result`;
  }
  if (driverId === 'oracle') {
    // Oracle has no LIMIT either, and (unlike mssql's TOP) doesn't allow AS
    // before a subquery's alias at all — `FROM (...) AS x` is a syntax
    // error, it must be `FROM (...) x`. FETCH FIRST n ROWS ONLY (12c+) is
    // the same non-restrictive shape as LIMIT/TOP: no ORDER BY required on
    // the inner query, unlike OFFSET/FETCH NEXT.
    return `SELECT * FROM (${withoutTrailingSemicolon}) _capped_result FETCH FIRST ${MAX_RESULT_ROWS + 1} ROWS ONLY`;
  }
  return `SELECT * FROM (${withoutTrailingSemicolon}) AS _capped_result LIMIT ${MAX_RESULT_ROWS + 1}`;
}

export async function runQuery(connectionId: string, sql: string, signal?: AbortSignal): Promise<QueryResult> {
  const { driver, handle } = requireConnection(connectionId);
  const selectShaped = isSelectShaped(sql);
  const sqlToRun = selectShaped ? wrapForCap(sql, driver.id) : sql;

  const start = performance.now();
  const partial = await driver.runQuery(handle, sqlToRun, signal);
  const elapsedMs = Math.round(performance.now() - start);

  // Non-SELECT statements were never wrapped, so partial.rowCount is a
  // driver-reported affected-row count, not a fetched-row length — pass it
  // through untouched rather than recomputing it from `rows` (empty for
  // those statements).
  if (!selectShaped) {
    return { ...partial, elapsedMs, truncated: false };
  }

  const truncated = partial.rows.length > MAX_RESULT_ROWS;
  const rows = truncated ? partial.rows.slice(0, MAX_RESULT_ROWS) : partial.rows;

  return { ...partial, rows, rowCount: rows.length, elapsedMs, truncated };
}

/** Whether this driver can enforce read-only execution (see runReadOnlyQuery). */
export function canEnforceReadOnly(driverId: DriverId): boolean {
  return typeof getDriverAdapter(driverId).runReadOnly === 'function';
}

/**
 * Runs an AI-proposed query without an approval click. Two independent
 * guards: the SQL must classify as read-only (shared/sqlSafety.ts), and the
 * database itself must enforce it (a READ ONLY transaction or equivalent).
 * Throws if either is unavailable, so callers fall back to asking the user.
 */
export async function runReadOnlyQuery(connectionId: string, sql: string, signal?: AbortSignal): Promise<QueryResult> {
  const verdict = classifySql(sql);
  if (!verdict.readOnly) throw new Error(`Refusing to auto-run: ${verdict.reason}`);
  const { driver, handle } = requireBaseConnection(connectionId);
  if (!driver.runReadOnly) throw new Error(`Read-only execution isn't supported for ${driver.id}.`);

  const selectShaped = isSelectShaped(sql);
  const sqlToRun = selectShaped ? wrapForCap(sql, driver.id) : sql;
  const start = performance.now();
  const partial = await driver.runReadOnly(handle, sqlToRun, signal);
  const elapsedMs = Math.round(performance.now() - start);
  if (!selectShaped) return { ...partial, elapsedMs, truncated: false };
  const truncated = partial.rows.length > MAX_RESULT_ROWS;
  const rows = truncated ? partial.rows.slice(0, MAX_RESULT_ROWS) : partial.rows;
  return { ...partial, rows, rowCount: rows.length, elapsedMs, truncated };
}
