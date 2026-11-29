// The dataframe tools the AI can call iteratively, beyond the automatic
// baseline (see dataframe.ts's computeBaseline). Every tool here reads from
// getCurrentDataframe(sessionId) fresh on each call — none of them mutate or
// chain off a previous tool's output, so the AI is always inspecting the
// current dataframe of the last approved query in this session, never a
// stale derived frame. All of them have an `execute`, so the AI SDK
// auto-runs them (no approval needed — they only ever read the AI's private
// copy, never the user-visible results panel).
//
// createDataframeTools is a factory, not a static object, because the
// dataframe store is scoped per session (dataframe.ts, keyed by the owning
// QueryTab.id) — since two tabs can now run agent loops concurrently
// (App.tsx's per-tab chat state), the tools each session's model calls must
// close over that session's id rather than reading an ambient global.
import pl from 'nodejs-polars';
import { tool } from 'ai';
import { z } from 'zod';
import { getDataframe, listDataframeNames, requireColumn, safeExecute } from './dataframe';
import { applyTransform, transformSchema } from './transform';

// Cap how many rows/groups/values any single tool call can hand back — the
// whole point of the tool interface is that the AI reaches specific values
// through targeted queries, not by ever seeing the table dumped in bulk.
const MAX_ROWS_RETURNED = 25;

// Every read-only inspection tool takes an optional frame name. Normal chat
// mode's model never passes it and keeps its "operate on the last approved
// query" contract for free; safety books name every frame and pass one
// explicitly, so a cell can inspect a frame from ten cells back.
const frameParam = z
  .string()
  .optional()
  .describe('Name of the dataframe to read. Omit to use the current one.');

function toRecords(df: pl.DataFrame, limit = MAX_ROWS_RETURNED): Record<string, unknown>[] {
  return df.head(limit).toRecords() as Record<string, unknown>[];
}

const filterOps = {
  eq: (col: pl.Expr, v: unknown) => col.eq(v as never),
  neq: (col: pl.Expr, v: unknown) => col.neq(v as never),
  gt: (col: pl.Expr, v: unknown) => col.gt(v as never),
  gte: (col: pl.Expr, v: unknown) => col.gtEq(v as never),
  lt: (col: pl.Expr, v: unknown) => col.lt(v as never),
  lte: (col: pl.Expr, v: unknown) => col.ltEq(v as never),
} as const;

export function createDataframeTools(sessionId: string) {
  const dfFilter = tool({
    description:
      'Filter the current query result to rows matching a simple column/operator/value condition. Returns up to 25 matching rows plus the total match count.',
    inputSchema: z.object({
      column: z.string().describe('Column name to filter on'),
      operator: z.enum(['eq', 'neq', 'gt', 'gte', 'lt', 'lte']).describe('Comparison operator'),
      value: z.union([z.string(), z.number(), z.boolean()]).describe('Value to compare against'),
      frame: frameParam,
    }),
    execute: async ({ column, operator, value, frame }) =>
      safeExecute(() => {
        const df = getDataframe(sessionId, frame);
        requireColumn(df.columns, column, 'Filter');
        const predicate = filterOps[operator](pl.col(column), value);
        const filtered = df.filter(predicate);
        return { matchCount: filtered.height, rows: toRecords(filtered) };
      }),
  });

  const dfGroupAgg = tool({
    description:
      'Group the current query result by one or more columns and compute an aggregate (sum, mean, min, max, or count) per group. Returns up to 25 groups.',
    inputSchema: z.object({
      groupBy: z.array(z.string()).min(1).describe('Column(s) to group by'),
      aggregateColumn: z.string().describe('Column to aggregate'),
      aggregateOp: z.enum(['sum', 'mean', 'min', 'max', 'count']),
      frame: frameParam,
    }),
    execute: async ({ groupBy, aggregateColumn, aggregateOp, frame }) =>
      safeExecute(() => {
        const df = getDataframe(sessionId, frame);
        for (const col of groupBy) requireColumn(df.columns, col, 'Group-by');
        requireColumn(df.columns, aggregateColumn, 'Aggregate');
        const expr = pl.col(aggregateColumn)[aggregateOp]().alias(`${aggregateColumn}_${aggregateOp}`);
        const grouped = df.groupBy(...groupBy).agg(expr);
        return { groupCount: grouped.height, groups: toRecords(grouped) };
      }),
  });

  const dfNullCounts = tool({
    description: 'Get the number of null values in each column of the current query result.',
    inputSchema: z.object({ frame: frameParam }),
    execute: async ({ frame }) =>
      safeExecute(() => {
        const df = getDataframe(sessionId, frame);
        return Object.fromEntries(df.columns.map((c) => [c, df.getColumn(c).nullCount()]));
      }),
  });

  const dfDuplicates = tool({
    description: 'Count fully-duplicated rows in the current query result, and return a few example rows.',
    inputSchema: z.object({ frame: frameParam }),
    execute: async ({ frame }) =>
      safeExecute(() => {
        const df = getDataframe(sessionId, frame);
        const mask = df.isDuplicated();
        const duplicateRows = df.filter(mask);
        return { duplicateCount: duplicateRows.height, examples: toRecords(duplicateRows, 10) };
      }),
  });

  const dfValueCounts = tool({
    description:
      'Get value counts for one column of the current query result, sorted most-common first. Use this for a deeper look than the automatic baseline (which caps at 10 values).',
    inputSchema: z.object({
      column: z.string(),
      limit: z.number().int().min(1).max(100).default(20),
      frame: frameParam,
    }),
    execute: async ({ column, limit, frame }) =>
      safeExecute(() => {
        const df = getDataframe(sessionId, frame);
        requireColumn(df.columns, column, 'Value');
        const vc = df.getColumn(column).valueCounts().sort('count', true).head(limit);
        return { values: toRecords(vc, limit) };
      }),
  });

  const dfUniqueCounts = tool({
    description: 'Get the number of distinct values per column (all columns, or a specific subset).',
    inputSchema: z.object({
      columns: z.array(z.string()).optional().describe('Omit to check every column'),
      frame: frameParam,
    }),
    execute: async ({ columns, frame }) =>
      safeExecute(() => {
        const df = getDataframe(sessionId, frame);
        const target = columns && columns.length > 0 ? columns : df.columns;
        for (const col of target) requireColumn(df.columns, col, 'Unique-count');
        return Object.fromEntries(target.map((c) => [c, df.getColumn(c).nUnique()]));
      }),
  });

  const dfTransform = tool({
    description:
      'Apply a rolling window, cumulative aggregate, diff, or percent-change transform to a numeric column of the current query result, and preview the derived column. Use this instead of asking for a new SQL query when you need a computed sequence (e.g. a 20-row rolling average) from data you already have. Returns up to 25 preview rows; combine with chartLine/chartBar\'s own `transform` param to chart the result directly without calling this tool first.',
    inputSchema: z.object({
      transform: transformSchema,
      sortBy: z.string().optional().describe('Column to sort ascending before computing — required for a meaningful result whenever row order matters (e.g. sort by date before a rolling average)'),
      frame: frameParam,
    }),
    execute: async ({ transform, sortBy, frame }) =>
      safeExecute(() => {
        const df = getDataframe(sessionId, frame);
        const { df: transformed, outputColumn } = applyTransform(df, transform, sortBy);
        return { outputColumn, rows: toRecords(transformed) };
      }),
  });

  const dfDescribe = tool({
    description:
      'Get summary statistics (mean, std, min, max, median) for numeric columns of the current query result.',
    inputSchema: z.object({ frame: frameParam }),
    execute: async ({ frame }) =>
      safeExecute(() => {
        const df = getDataframe(sessionId, frame);
        return { summary: toRecords(df.describe(), 10) };
      }),
  });

  const dfGetCell = tool({
    description: 'Read a single cell value at a given row index and column name from the current query result.',
    inputSchema: z.object({
      rowIndex: z.number().int().min(0),
      column: z.string(),
      frame: frameParam,
    }),
    execute: async ({ rowIndex, column, frame }) =>
      safeExecute(() => {
        const df = getDataframe(sessionId, frame);
        requireColumn(df.columns, column, 'Cell');
        if (rowIndex >= df.height) {
          return { error: `Row index ${rowIndex} is out of range (result has ${df.height} rows).` };
        }
        return { value: df.getColumn(column).get(rowIndex) };
      }),
  });

  const dfGetRow = tool({
    description: 'Read every column value for a single row index from the current query result.',
    inputSchema: z.object({
      rowIndex: z.number().int().min(0),
      frame: frameParam,
    }),
    execute: async ({ rowIndex, frame }) =>
      safeExecute(() => {
        const df = getDataframe(sessionId, frame);
        if (rowIndex >= df.height) {
          return { error: `Row index ${rowIndex} is out of range (result has ${df.height} rows).` };
        }
        const values = df.row(rowIndex) as unknown[];
        return { row: Object.fromEntries(df.columns.map((c, i) => [c, values[i]])) };
      }),
  });

  const dfList = tool({
    description:
      'List every named dataframe kept in this session so far (one per approved query, e.g. q1, q2, ...), including row/column counts, which one is "current" (the frame every other df_*/chart/table tool operates on by default), and which connection ("primary" or "secondary") it was queried from when a second connection is in play. Use this to check what you already have before asking for a new SQL query.',
    inputSchema: z.object({}),
    execute: async () => safeExecute(() => ({ frames: listDataframeNames(sessionId) })),
  });

  return {
    df_filter: dfFilter,
    df_group_agg: dfGroupAgg,
    df_null_counts: dfNullCounts,
    df_duplicates: dfDuplicates,
    df_value_counts: dfValueCounts,
    df_unique_counts: dfUniqueCounts,
    df_transform: dfTransform,
    df_describe: dfDescribe,
    df_get_cell: dfGetCell,
    df_get_row: dfGetRow,
    df_list: dfList,
  };
}
