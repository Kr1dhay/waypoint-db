// How a safety notebook's SQL cell gets executed. It's used by the agent's
// run_sql/update_cell tools, by Run all, and by a cell's own Run button, so
// the safety rule lives in exactly one place:
//
//   A statement runs WITHOUT an approval click only when all three hold:
//     1. auto-run is on (Settings → Safety),
//     2. the SQL classifies as read-only (shared/sqlSafety.ts), and
//     3. the database can enforce read-only execution (db/query.ts).
//   It then runs through runReadOnlyQuery, inside a read-only transaction.
//
//   Anything else needs an explicit approval, after which it runs normally.
import { parseDriverId, type DriverId } from '../../../shared/driver';
import type { SqlCell } from '../../../shared/book-types';
import { classifySql } from '../../../shared/sqlSafety';
import { getAppSettings } from '../../appSettings';
import { getSavedConnections } from '../../db/pool';
import { canEnforceReadOnly, runQuery, runReadOnlyQuery } from '../../db/query';
import { buildFramePreview, computeBaseline, setDataframeFromQueryResult } from '../dataframe';
import type { BookWriter } from './bookWriter';

export interface AutoRunVerdict {
  autoRun: boolean;
  readOnly: boolean;
  // Why it needs approval. Empty when autoRun.
  reason: string;
}

export function driverIdFor(connectionId: string): DriverId | null {
  const saved = getSavedConnections().find((c) => c.id === connectionId);
  if (!saved) return null;
  try {
    return parseDriverId(saved.url);
  } catch {
    return null;
  }
}

export function autoRunVerdict(sql: string, driver: DriverId | null): AutoRunVerdict {
  const { readOnly, reason } = classifySql(sql);
  if (!readOnly) return { autoRun: false, readOnly, reason };
  if (!getAppSettings().autoRunReadOnly) {
    return { autoRun: false, readOnly, reason: 'Auto-run is off in Settings → Safety.' };
  }
  if (!driver || !canEnforceReadOnly(driver)) {
    return {
      autoRun: false,
      readOnly,
      reason: "This database can't enforce read-only execution, so every statement needs approval.",
    };
  }
  return { autoRun: true, readOnly, reason: '' };
}

export type SqlRunResult =
  | { ok: true; baseline: ReturnType<typeof computeBaseline>; elapsedMs: number }
  | { ok: false; error: string };

/**
 * Runs `sql` and folds the outcome into the cell (status, preview, frame).
 * `approved` must be true unless autoRunVerdict said autoRun; this function
 * re-checks rather than trusting the caller.
 */
export async function executeSqlCell(params: {
  sessionId: string;
  connectionId: string;
  cell: SqlCell;
  sql: string;
  frameName: string;
  approved: boolean;
  writer: BookWriter;
}): Promise<SqlRunResult> {
  const { sessionId, connectionId, cell, sql, frameName, approved, writer } = params;
  const verdict = autoRunVerdict(sql, driverIdFor(connectionId));
  if (!approved && !verdict.autoRun) {
    writer.patch(cell.id, {
      status: 'awaiting-approval',
      approvalRequired: true,
      approvalReason: verdict.reason,
      readOnly: verdict.readOnly,
    });
    return { ok: false, error: `Needs approval: ${verdict.reason}` };
  }

  writer.patch(cell.id, { status: 'running', error: undefined });
  try {
    const result = approved ? await runQuery(connectionId, sql) : await runReadOnlyQuery(connectionId, sql);
    const df = setDataframeFromQueryResult(result, sessionId, frameName);
    const baseline = computeBaseline(df, result.truncated);
    writer.patch(cell.id, {
      status: 'ok',
      sql,
      frameName,
      readOnly: verdict.readOnly,
      approvalRequired: undefined,
      approvalReason: undefined,
      proposedSql: undefined,
      elapsedMs: result.elapsedMs,
      preview: buildFramePreview(df, result.truncated),
      emits: { name: frameName, rows: df.height, cols: df.width, columns: df.columns, fresh: true },
      error: undefined,
      stale: false,
    });
    writer.framesChanged(frameName);
    return { ok: true, baseline, elapsedMs: result.elapsedMs };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    writer.patch(cell.id, { status: 'error', sql, error: message, proposedSql: undefined });
    return { ok: false, error: message };
  }
}
