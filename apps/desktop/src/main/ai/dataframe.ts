// The dataframe sandbox. This is the private copy the AI operates on —
// physically separate from the QueryResult sent to the results panel (see
// src/main/ai/agent.ts, which builds both from the same run_query output but
// never lets one mutate the other). Polars ops (`filter`, `groupBy`, ...)
// all return *new* frames rather than mutating in place, so as long as we
// only ever reassign a session's frames here — never hand out a mutable
// reference the results panel could see — the immutability guarantee holds
// by construction, not by convention.
//
// Scoped per session (one session per query tab — see agent.ts's
// `sessionId`, threaded in from the owning QueryTab.id), not globally: each
// approved query is kept as a named frame (q1, q2, ...) rather than
// overwriting a single slot, so a session can hold several results at once
// and — in a later phase — compare/join across them. `currentName` is the
// one df_*/chart/table tools operate on by default, preserving today's
// "operate on the last approved query" contract without every call site
// needing to know a frame name.
import pl from 'nodejs-polars';
import type { CellValue, QueryResult } from '../../shared/types';
import type { ColumnSummary, DataframeBaseline } from '../../shared/agent-types';
import type { FramePreview } from '../../shared/book-types';

// Caps how many distinct values we report per column in the automatic
// baseline. A high-cardinality column (e.g. an `id` column) would otherwise
// dump hundreds of rows worth of value counts into the AI's context on
// every single query — exactly what the "never dump the whole table"
// requirement rules out.
const MAX_TOP_VALUES = 10;

// Soft cap per session so a long-lived tab can't accumulate frames forever.
// Eviction is least-recently-USED (reads count, not just writes), so a frame
// that later notebook cells keep reading isn't the one thrown away.
const MAX_FRAMES_PER_SESSION = 60;

// Which connection a frame's underlying query ran against — 'primary' unless
// the session's chat has a designated Connection B and the query that
// produced this frame targeted it (see SqlProposal.target in agent-types.ts).
// Tagged per frame, not per session, since one migration conversation can
// hold frames from both connections at once.
type ConnectionOrigin = 'primary' | 'secondary';

interface Frame {
  df: pl.DataFrame;
  origin: ConnectionOrigin;
}

interface Session {
  frames: Map<string, Frame>;
  currentName: string | null;
  counter: number;
}

// `sessionId` is a good-enough key for this phase (it's `QueryTab.id`, an
// id that already exists) — not necessarily the permanent identity scheme.
// A future notebook UI with its own execution cells may want its own
// session granularity; don't assume this mapping is load-bearing beyond
// "one AI conversation's worth of dataframes."
const sessions = new Map<string, Session>();

function sessionFor(sessionId: string): Session {
  let session = sessions.get(sessionId);
  if (!session) {
    session = { frames: new Map(), currentName: null, counter: 0 };
    sessions.set(sessionId, session);
  }
  return session;
}

// MySQL DECIMAL columns arrive as strings (pool.ts sets
// `decimalNumbers: false` on purpose, so the user-visible results panel
// keeps exact values). For *this* copy — the AI's analytical sandbox —
// strings would make df_describe skip the column and comparisons sort
// lexicographically, so numeric-looking string columns get cast to floats
// here. Leading-zero strings ("00501") are excluded: those are codes, not
// quantities.
const NUMERIC_STRING = /^-?(0|[1-9]\d*)(\.\d+)?$/;

// Column-major construction — one native Series built directly per column —
// instead of pl.readRecords, which needs one JS object allocated per row
// (Object.fromEntries) AND makes polars infer/pivot row-by-row internally.
// Verified ~3x faster at the 10,000-row cap boundary with identical dtype
// inference and values.
//
// Single pass over the grid: each column tracks, inline, whether every value
// seen so far still looks like a numeric string (short-circuited the moment
// one doesn't). A column that stays numeric-looking the whole way through
// gets its already-collected values converted afterward — that second pass
// only touches the columns that qualify, not the whole grid again.
function buildColumnData(result: QueryResult): Record<string, unknown[]> {
  const columnData: Record<string, unknown[]> = Object.fromEntries(result.columns.map((c) => [c, []]));
  const stillNumeric = result.columns.map(() => true);
  const sawNumericValue = result.columns.map(() => false);

  for (const row of result.rows) {
    result.columns.forEach((col, i) => {
      const value = row[i];
      columnData[col].push(value);
      if (stillNumeric[i] && value !== null && value !== undefined) {
        if (typeof value === 'string' && NUMERIC_STRING.test(value)) {
          sawNumericValue[i] = true;
        } else {
          stillNumeric[i] = false;
        }
      }
    });
  }

  result.columns.forEach((col, i) => {
    if (stillNumeric[i] && sawNumericValue[i]) {
      columnData[col] = columnData[col].map((v) => (typeof v === 'string' ? Number(v) : v));
    }
  });

  return columnData;
}

// `frameName` lets a caller choose the frame's name instead of taking the
// auto-numbered q1/q2/... default. Normal chat mode omits it (the model has
// no say in naming there); safety books pass a name the agent picked from
// context ("churned", "regional"), because in a book those names are the
// variables its cells refer to each other by. `origin` tags which connection
// the query actually ran against — 'primary' unless the caller is proposing
// SQL against a designated Connection B (see SqlProposal.target).
export function setDataframeFromQueryResult(
  result: QueryResult,
  sessionId: string,
  frameName?: string,
  origin: ConnectionOrigin = 'primary',
): pl.DataFrame {
  const columnData = buildColumnData(result);

  const df =
    result.rows.length > 0
      ? pl.DataFrame(columnData)
      : pl.DataFrame(columnData, {
          // Zero rows means there's nothing to infer types from — fall back
          // to string columns just to preserve the column names/shape.
          schema: Object.fromEntries(result.columns.map((c) => [c, pl.String])),
        });

  const session = sessionFor(sessionId);
  session.counter += 1;
  putDataframe(sessionId, frameName ?? `q${session.counter}`, df, origin);

  return df;
}

// Stores a frame under an explicit name and makes it current, evicting the
// oldest non-current frame past the cap. Used both by the SQL path above and
// by the book's derive tools, which produce frames that never came from a
// query at all — those omit `origin` (defaults to 'primary'), since a
// derived frame isn't attributable to either connection specifically.
//
// Re-using an existing name overwrites it in place rather than adding a
// second entry — that's what makes a book cell re-runnable: Run all replays
// `orders -> filtered -> regional` and each step lands back on the same name
// instead of accumulating orders_1, orders_2, ...
export function putDataframe(
  sessionId: string,
  name: string,
  df: pl.DataFrame,
  origin: ConnectionOrigin = 'primary',
): void {
  const session = sessionFor(sessionId);
  // delete-then-set moves the key to the end of the Map's insertion order,
  // which is what makes the eviction below least-recently-used.
  session.frames.delete(name);
  session.frames.set(name, { df, origin });
  session.currentName = name;

  if (session.frames.size > MAX_FRAMES_PER_SESSION) {
    for (const key of session.frames.keys()) {
      if (key !== session.currentName) {
        session.frames.delete(key);
        break;
      }
    }
  }
}

// Called when an approval comes back with share-with-AI off: the sandbox
// must actively revoke *every* frame this session ever held from an
// earlier shared query, not just the current pointer — otherwise df_list/
// getDataframe could still read a frame from three turns ago even after
// the user turned sharing off, a real privacy-boundary leak.
export function clearDataframe(sessionId: string): void {
  const session = sessions.get(sessionId);
  if (session) {
    session.frames.clear();
    session.currentName = null;
  }
}

// Called when a query tab closes, so its frames don't outlive the tab for
// the rest of the app's lifetime.
export function endSession(sessionId: string): void {
  sessions.delete(sessionId);
}

// Resolves a frame by name, falling back to the session's current frame when
// no name is given. Every df_*/chart/table tool routes through this: normal
// chat mode never passes a name (preserving its "operate on the last
// approved query" contract), while book mode names every frame and passes
// one explicitly, so a book cell can read a frame from ten cells ago.
export function getDataframe(sessionId: string, name?: string): pl.DataFrame {
  const session = sessions.get(sessionId);

  if (name) {
    const named = session?.frames.get(name);
    if (named && session) {
      session.frames.delete(name);
      session.frames.set(name, named);
    }
    if (!named) {
      const available = session ? Array.from(session.frames.keys()) : [];
      throw new Error(
        available.length > 0
          ? `No dataframe named "${name}". Available: ${available.join(', ')}.`
          : `No dataframe named "${name}" — this session has no frames yet.`,
      );
    }
    return named.df;
  }

  const frame = session?.currentName ? session.frames.get(session.currentName) : undefined;
  if (!frame) {
    throw new Error('No dataframe available yet — a SQL query must be approved and run first.');
  }
  return frame.df;
}

export function getCurrentDataframe(sessionId: string): pl.DataFrame {
  return getDataframe(sessionId);
}

export function listDataframeNames(
  sessionId: string,
): Array<{ name: string; rowCount: number; columns: string[]; current: boolean; origin: ConnectionOrigin }> {
  const session = sessions.get(sessionId);
  if (!session) return [];
  return Array.from(session.frames.entries()).map(([name, frame]) => ({
    name,
    rowCount: frame.df.height,
    columns: frame.df.columns,
    current: name === session.currentName,
    origin: frame.origin,
  }));
}

// Shared by chartTools.ts and tableTool.ts — both need the same "does this
// column actually exist" check before touching a dataframe.
export function requireColumn(columns: string[], name: string, label: string): void {
  if (!columns.includes(name)) {
    throw new Error(`${label} column "${name}" not found. Available columns: ${columns.join(', ')}`);
  }
}

// Shared by every tool's `execute` in tools.ts/chartTools.ts/tableTool.ts —
// they're all "run a polars op, hand back its result or a `{ error }` the
// model can see and react to" with no other error handling needed. Removes
// the same try/catch boilerplate that was previously copy-pasted into each
// one individually.
export async function safeExecute<T>(fn: () => T | Promise<T>): Promise<T | { error: string }> {
  try {
    return await fn();
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

export function cleanDtype(dtype: unknown): string {
  // nodejs-polars' DataType.toString() renders as "DataType(Float64)" —
  // strip the wrapper for a cleaner label in the baseline/tool output.
  const match = /^DataType\((.+)\)$/.exec(String(dtype));
  return match ? match[1] : String(dtype);
}

const NUMERIC_DTYPES = new Set([
  'Int8', 'Int16', 'Int32', 'Int64',
  'UInt8', 'UInt16', 'UInt32', 'UInt64',
  'Float32', 'Float64',
]);

// Used by transform.ts/chartTools.ts to validate a column is numeric before
// running a rolling/cumulative/chart op on it — checking the column's dtype
// is O(1) and doesn't touch the data, unlike scanning every value (which
// was the previous approach in both call sites: materializing the whole
// column to a JS array via .toArray().find(...), or converting the whole
// frame to records first via .toRecords() just to scan for a violation).
export function isNumericDtype(dtype: unknown): boolean {
  return NUMERIC_DTYPES.has(cleanDtype(dtype));
}

// Shared by chartTools.ts and transform.ts — both need the same "column
// exists and is numeric" validation before running a chart/transform op.
export function requireNumericColumn(df: pl.DataFrame, column: string, label = 'value'): void {
  requireColumn(df.columns, column, label);
  if (!isNumericDtype(df.schema[column])) {
    throw new Error(`Column "${column}" must be numeric (found ${cleanDtype(df.schema[column])}).`);
  }
}

// Beyond this many columns, the baseline reports dtypes and null counts but
// skips topValues. The row cap (MAX_RESULT_ROWS in db/query.ts) says nothing
// about width, so `SELECT *` on a 200-column table would otherwise put
// 200 x MAX_TOP_VALUES entries into the model's context from a single query
// — and valueCounts() per column is the expensive part of this function to
// boot. nUnique/nullCount are O(n) scans and stay.
const MAX_BASELINE_VALUE_COUNT_COLUMNS = 40;

export function computeBaseline(df: pl.DataFrame, truncated: boolean): DataframeBaseline {
  const withTopValues = df.width <= MAX_BASELINE_VALUE_COUNT_COLUMNS;

  const columns: ColumnSummary[] = df.columns.map((name, i) => {
    const series = df.getColumn(name);
    let topValues: Array<{ value: unknown; count: number }> = [];
    if (withTopValues) {
      try {
        topValues = series
          .valueCounts()
          .sort('count', true)
          .head(MAX_TOP_VALUES)
          .toRecords()
          .map((r) => ({ value: (r as Record<string, unknown>)[name], count: (r as Record<string, unknown>).count as number }));
      } catch {
        // Some dtypes (e.g. nested/list columns) don't support valueCounts —
        // leave topValues empty rather than fail the whole baseline.
      }
    }

    return {
      name,
      dtype: cleanDtype(df.dtypes[i]),
      nUnique: series.nUnique(),
      nullCount: series.nullCount(),
      topValues,
    };
  });

  return { rowCount: df.height, columns, truncated };
}

// How much of a frame is allowed to leave the main process for display. See
// FramePreview in shared/book-types.ts for why this exists at all: in book
// mode the full QueryResult never crosses IPC and is never persisted, so
// this head is the only thing the renderer and books.json ever see.
const PREVIEW_ROWS = 5;
const PREVIEW_COLS = 8;

export function buildFramePreview(df: pl.DataFrame, truncated: boolean): FramePreview {
  const shownColumns = df.columns.slice(0, PREVIEW_COLS);
  const head = df.head(PREVIEW_ROWS);

  // Column-major read then transpose, matching how the frame is actually
  // laid out — .toRecords() would allocate one object per row just to be
  // unpacked back into an array immediately.
  const columnValues = shownColumns.map((name) => head.getColumn(name).toArray() as unknown[]);
  const rows: CellValue[][] = Array.from({ length: head.height }, (_, r) =>
    columnValues.map((values) => toCellValue(values[r])),
  );

  return {
    columns: shownColumns,
    rows,
    totalRows: df.height,
    totalCols: df.width,
    moreColumns: df.width > shownColumns.length,
    truncated,
  };
}

// Polars hands back Dates, bigints, and nested values that structuredClone
// either can't send over IPC or that React can't render — normalise to the
// same CellValue union the results panel already speaks. Mirrors
// tableTool.ts's toCellValue.
function toCellValue(value: unknown): CellValue {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value;
  if (typeof value === 'bigint') return Number(value);
  if (value instanceof Date) return value.toISOString();
  return String(value);
}
