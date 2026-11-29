// Re-execution and staleness. No model is involved in anything here — that
// is the point. A book is meant to be a reproducible dashboard, so replaying
// it must be deterministic: same cells, same order, same frames out. If
// re-running a book needed the agent, the book would be a transcript of a
// conversation rather than an artifact that stands on its own.
//
// This is also what makes the frames not being persisted acceptable. A
// reloaded book has its cells but nothing in scope; Run all rebuilds the
// whole frame graph from the cells alone.
import pl from 'nodejs-polars';
import type { BookCell, ChartCell, RunAllOutcome, SqlCell, ToolCell } from '../../../shared/book-types';
import { getCells } from '../../db/books';
import { autoRunVerdict, driverIdFor, executeSqlCell } from './sqlExec';
import { rebuildChartSpec } from '../chartTools';
import { opFrameInputs } from '../../../shared/opCatalog';
import { buildFramePreview, putDataframe } from '../dataframe';
import { computeDerive } from './deriveOps';
import type { BookWriter } from './bookWriter';

/**
 * Re-executes every runnable cell top to bottom, rebuilding the frames.
 *
 * Stops at the first cell that fails or needs approval: every later cell may
 * read that cell's frame, and running them against a stale frame would
 * report "ok" for wrong numbers. Cells after the stop are marked stale.
 *
 * A statement that can't auto-run is never executed by Run all. It shows an
 * approval bar on the cell; approving runs that one cell, and the user can
 * then Run all again.
 */
export async function runAllCells(
  sessionId: string,
  connectionId: string,
  writer: BookWriter,
): Promise<RunAllOutcome> {
  const outcome: RunAllOutcome = { ran: 0, failed: 0, skipped: [] };
  const cells = getCells(sessionId);
  const driver = driverIdFor(connectionId);

  const stop = (index: number, reason: string): RunAllOutcome => {
    outcome.stoppedAt = { cellId: cells[index].id, reason };
    for (const later of cells.slice(index + 1)) {
      if (later.kind !== 'markdown' && later.kind !== 'python') writer.patch(later.id, { stale: true });
    }
    writer.framesChanged();
    return outcome;
  };

  for (let i = 0; i < cells.length; i++) {
    const cell = cells[i];
    if (cell.kind === 'markdown') continue;

    if (cell.kind === 'python') {
      outcome.skipped.push({ cellId: cell.id, reason: 'Python cells only run when you click Run on them.' });
      continue;
    }

    if (cell.kind === 'sql') {
      if (!cell.frameName) {
        outcome.failed++;
        writer.patch(cell.id, { status: 'error', error: 'Give this cell a frame name before running it.' });
        return stop(i, 'A SQL cell has no frame name.');
      }
      const verdict = autoRunVerdict(cell.sql, driver);
      if (!verdict.autoRun) {
        writer.patch(cell.id, {
          status: 'awaiting-approval',
          approvalRequired: true,
          approvalReason: verdict.reason,
          readOnly: verdict.readOnly,
        });
        return stop(i, `Waiting for approval: ${verdict.reason}`);
      }
      const result = await executeSqlCell({
        sessionId,
        connectionId,
        cell,
        sql: cell.sql,
        frameName: cell.frameName,
        approved: false,
        writer,
      });
      if (!result.ok) {
        outcome.failed++;
        return stop(i, result.error);
      }
      outcome.ran++;
      continue;
    }

    const ok = cell.kind === 'chart' ? rerunChartCell(sessionId, cell, writer) : rerunToolCell(sessionId, cell, writer);
    if (!ok) {
      outcome.failed++;
      return stop(i, 'A step failed.');
    }
    outcome.ran++;
  }

  writer.framesChanged();
  return outcome;
}

/**
 * Runs one SQL cell from its own Run button. `approve` is the user's
 * explicit approval from the cell's approval bar; without it, only a
 * statement that may auto-run is executed.
 */
export async function runSqlCell(
  sessionId: string,
  connectionId: string,
  cellId: string,
  approve: boolean,
  writer: BookWriter,
  sqlOverride?: string,
): Promise<boolean> {
  const cell = getCells(sessionId).find((c): c is SqlCell => c.id === cellId && c.kind === 'sql');
  if (!cell) return false;
  const sql = (sqlOverride ?? cell.proposedSql ?? cell.sql).trim();
  const frameName = cell.frameName || nextFrameName(sessionId);
  if (!sql) {
    writer.patch(cell.id, { status: 'error', error: 'Write a query first.' });
    return false;
  }
  const result = await executeSqlCell({ sessionId, connectionId, cell, sql, frameName, approved: approve, writer });
  if (result.ok) markStaleFrom(sessionId, cellId, writer, false);
  return result.ok;
}

/** frame_1, frame_2, … the first name no cell in the notebook uses yet. */
export function nextFrameName(sessionId: string): string {
  const used = new Set(
    getCells(sessionId)
      .map((c) => (c.kind === 'sql' ? c.frameName : c.kind === 'tool' ? String(c.input.outputName ?? '') : ''))
      .filter(Boolean),
  );
  for (let n = 1; ; n++) if (!used.has(`frame_${n}`)) return `frame_${n}`;
}

// Replays a derive tool from the input stored on the cell. This is the
// reason ToolCell keeps `input` (the validated tool arguments) separately
// from `display` (the stringified chips) — replaying from display strings
// would mean re-parsing numbers and arrays back out of labels.
function rerunToolCell(sessionId: string, cell: ToolCell, writer: BookWriter): boolean {
  writer.patch(cell.id, { status: 'running' });
  try {
    const df = applyDerive(sessionId, cell.toolName, cell.input);
    const outputName = String(cell.input.outputName ?? '');

    putDataframe(sessionId, outputName, df);
    writer.patch(cell.id, {
      status: 'ok',
      // Recomputed on every run rather than trusted from creation: a block
      // the user built by choosing operands one at a time started with no
      // declared inputs, and the staleness graph needs the real ones.
      inputs: opFrameInputs(cell.toolName, cell.input),
      preview: buildFramePreview(df, false),
      emits: { name: outputName, rows: df.height, cols: df.width, columns: df.columns },
      error: undefined,
      stale: false,
    });
    return true;
  } catch (e) {
    writer.patch(cell.id, { status: 'error', error: e instanceof Error ? e.message : String(e) });
    return false;
  }
}

// Replay of a derive step. Same validated function the agent's tools use.
export function applyDerive(sessionId: string, toolName: string, input: Record<string, unknown>): pl.DataFrame {
  return computeDerive(sessionId, toolName, input);
}

/**
 * Re-runs one op cell — a derive block or a chart block — after the user
 * edited its operands.
 *
 * Goes through the same applyDerive / rebuildChartSpec functions Run all
 * uses, so a hand-edited block and an agent-written one execute by exactly
 * one code path. Nothing about editing a block lets it do anything the agent
 * could not have asked for: the operation is still one of the named ops in
 * the catalog, with validated arguments.
 */
export function runOpCell(sessionId: string, cellId: string, writer: BookWriter): boolean {
  const cell = getCells(sessionId).find((c) => c.id === cellId);
  if (!cell) return false;

  const ok =
    cell.kind === 'tool'
      ? rerunToolCell(sessionId, cell, writer)
      : cell.kind === 'chart'
        ? rerunChartCell(sessionId, cell, writer)
        : false;

  if (ok) {
    // Downstream only. This cell's output now matches its arguments; every
    // cell built on the frame it just replaced does not.
    markStaleFrom(sessionId, cellId, writer, false);
  }
  writer.framesChanged();
  return ok;
}

function rerunChartCell(sessionId: string, cell: ChartCell, writer: BookWriter): boolean {
  try {
    const chart = rebuildChartSpec(sessionId, cell.toolName, cell.input);
    writer.patch(cell.id, {
      status: 'ok',
      chart,
      caption: chart.title,
      sourceFrame: String(cell.input.frame ?? cell.sourceFrame),
      error: undefined,
      stale: false,
    });
    return true;
  } catch (e) {
    writer.patch(cell.id, { status: 'error', error: e instanceof Error ? e.message : String(e) });
    return false;
  }
}

// --- staleness ----------------------------------------------------------

/**
 * Marks a hand-edited cell stale, and every cell downstream of it.
 *
 * "Downstream" is resolved purely through frame names: a cell depends on
 * another if it reads a frame that one emits. No SQL parsing, no expression
 * analysis — which is only possible because the agent's vocabulary is fixed
 * and every frame is named. A free-form-code notebook could not do this.
 *
 * Nothing is re-run. The edit may be deliberate and half-finished, so the
 * agent is told about it on its next turn (see describeStaleCells) and asks
 * the user before touching anything.
 */
export function markStaleFrom(
  sessionId: string,
  editedCellId: string,
  writer: BookWriter,
  // false when the cell was just successfully re-run: its own output is
  // current, but everything built on its old frame is not.
  includeSelf = true,
): string[] {
  const cells = getCells(sessionId);
  const startIndex = cells.findIndex((c) => c.id === editedCellId);
  if (startIndex === -1) return [];

  const staleFrames = new Set<string>();
  const stale: string[] = includeSelf ? [editedCellId] : [];
  // Seeded from the start cell either way: what makes downstream cells stale
  // is that this cell's *frame* changed, which is true whether the cell was
  // edited or re-run with different arguments.
  const emitted = emittedFrameOf(cells[startIndex]);
  if (emitted) staleFrames.add(emitted);

  // A single forward pass is enough: a cell can only read a frame written
  // earlier in the book, so by the time we reach it every upstream cell has
  // already contributed its frames to the set.
  for (const cell of cells.slice(startIndex + 1)) {
    if (!readsStaleFrame(cell, staleFrames)) continue;
    stale.push(cell.id);
    const frame = emittedFrameOf(cell);
    if (frame) staleFrames.add(frame);
  }

  for (const cellId of stale) writer.patch(cellId, { stale: true });
  return stale;
}

function emittedFrameOf(cell: BookCell): string | null {
  if (cell.kind === 'sql') return cell.frameName;
  if (cell.kind === 'tool') return cell.emits?.name ?? (cell.input.outputName as string | undefined) ?? null;
  return null;
}

function readsStaleFrame(cell: BookCell, staleFrames: Set<string>): boolean {
  if (cell.kind === 'tool') return cell.inputs.some((name) => staleFrames.has(name));
  if (cell.kind === 'chart') return staleFrames.has(cell.sourceFrame);
  // A SQL cell reads the database, not a frame — an upstream edit can't
  // invalidate it. It only goes stale when edited itself.
  return false;
}

/**
 * The note prepended to the agent's next turn when cells have been
 * hand-edited since it last looked. Empty string when nothing is stale, so
 * callers can drop it from the prompt with a `.filter(Boolean)`.
 */
export function describeStaleCells(sessionId: string): string {
  const stale = getCells(sessionId).filter((c) => c.stale);
  if (stale.length === 0) return '';

  // Worded as a standing condition rather than "since your last turn": a
  // cell stays stale until it is actually re-run, so this note can appear on
  // several consecutive turns, and claiming a fresh edit each time would be
  // false after the first.
  const lines = [
    'IMPORTANT — these cells have been hand-edited by the user and have NOT been re-run since:',
    '',
  ];
  for (const cell of stale) {
    if (cell.kind === 'sql') {
      lines.push(`  [${cell.id}] SQL cell writing "${cell.frameName}", now reads:`);
      lines.push(`      ${cell.sql.replace(/\s+/g, ' ').trim()}`);
    } else if (cell.kind === 'markdown') {
      lines.push(`  [${cell.id}] markdown cell was edited`);
    } else if (cell.kind === 'tool') {
      lines.push(`  [${cell.id}] ${cell.toolName} — depends on an edited cell upstream`);
    } else if (cell.kind === 'python') {
      lines.push(`  [${cell.id}] python cell was edited — not re-run (only the user can run it)`);
    } else {
      lines.push(`  [${cell.id}] chart of "${cell.sourceFrame}" — depends on an edited cell upstream`);
    }
  }
  lines.push('');
  lines.push(
    'Nothing has been re-run, so the frames in scope still reflect the OLD versions of these cells. Read the changes, tell the user what you think they affect, and ask whether to re-run before you do anything else. Do not silently re-run them and do not build on their current frames as if they were up to date.',
  );
  return lines.join('\n');
}
