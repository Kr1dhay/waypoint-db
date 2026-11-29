// A small whitelisted vocabulary of order-dependent column transforms
// (rolling windows, cumulative aggregates, diff, percent change) that the AI
// can compose freely via structured params instead of needing one bespoke
// tool per aggregation — see tools.ts's dfTransform and chartTools.ts's
// optional `transform` param on chartLine/chartBar. Deliberately NOT a
// code-execution escape hatch: every op below dispatches to a fixed,
// enumerated polars call, so the AI can request *parameters* but never
// arbitrary code, keeping the same validate-then-dispatch shape as every
// other df_* tool.
import pl from 'nodejs-polars';
import { z } from 'zod';
import { requireNumericColumn } from './dataframe';

export const transformSchema = z.discriminatedUnion('op', [
  z.object({
    op: z.literal('rolling'),
    column: z.string().describe('Numeric column to compute the rolling window over'),
    window: z.number().int().min(2).max(365).describe('Window size in rows (e.g. 20 for a 20-day rolling average, assuming one row per day)'),
    agg: z.enum(['mean', 'sum', 'min', 'max', 'std', 'median']),
  }),
  z.object({
    op: z.literal('cumulative'),
    column: z.string().describe('Numeric column to accumulate'),
    agg: z.enum(['sum', 'max', 'min', 'prod']),
  }),
  z.object({
    op: z.literal('diff'),
    column: z.string().describe('Numeric column to difference'),
    periods: z.number().int().min(1).max(365).default(1).describe('Row offset to diff against (1 = difference from the previous row)'),
  }),
  z.object({
    op: z.literal('pct_change'),
    column: z.string().describe('Numeric column to compute percent change over'),
    periods: z.number().int().min(1).max(365).default(1).describe('Row offset to compare against (1 = percent change from the previous row)'),
  }),
]);

export type TransformOp = z.infer<typeof transformSchema>;

export function transformOutputColumn(t: TransformOp): string {
  switch (t.op) {
    case 'rolling':
      return `${t.column}_rolling_${t.agg}_${t.window}`;
    case 'cumulative':
      return `${t.column}_cum_${t.agg}`;
    case 'diff':
      return `${t.column}_diff_${t.periods}`;
    case 'pct_change':
      return `${t.column}_pct_change_${t.periods}`;
  }
}

// Human-readable label used for chart titles/axis labels when a transform
// is applied — e.g. "20-row rolling mean of revenue".
export function describeTransform(t: TransformOp): string {
  switch (t.op) {
    case 'rolling':
      return `${t.window}-row rolling ${t.agg} of ${t.column}`;
    case 'cumulative':
      return `cumulative ${t.agg} of ${t.column}`;
    case 'diff':
      return `${t.periods}-row diff of ${t.column}`;
    case 'pct_change':
      return `${t.periods}-row % change of ${t.column}`;
  }
}

function buildExpr(t: TransformOp): pl.Expr {
  const col = pl.col(t.column);
  switch (t.op) {
    case 'rolling':
      switch (t.agg) {
        case 'mean':
          return col.rollingMean(t.window);
        case 'sum':
          return col.rollingSum(t.window);
        case 'min':
          return col.rollingMin(t.window);
        case 'max':
          return col.rollingMax(t.window);
        case 'std':
          return col.rollingStd(t.window);
        case 'median':
          return col.rollingMedian(t.window);
      }
      break;
    case 'cumulative':
      switch (t.agg) {
        case 'sum':
          return col.cumSum();
        case 'max':
          return col.cumMax();
        case 'min':
          return col.cumMin();
        case 'prod':
          return col.cumProd();
      }
      break;
    case 'diff':
      return col.diff(t.periods, 'ignore');
    case 'pct_change': {
      const shifted = col.shift(t.periods);
      return col.sub(shifted).div(shifted);
    }
  }
}

// Applies one whitelisted transform to `df`, returning a new DataFrame with
// the derived column appended (original columns untouched) plus the name of
// that new column. `sortBy`, when given, sorts ascending before computing —
// rolling/cumulative/diff/pct_change are all order-dependent, and query
// results aren't guaranteed to already be in the right order for whatever
// column the AI wants to treat as the sequence axis.
export function applyTransform(
  df: pl.DataFrame,
  transform: TransformOp,
  sortBy?: string,
): { df: pl.DataFrame; outputColumn: string } {
  if (sortBy && !df.columns.includes(sortBy)) {
    throw new Error(`Sort column "${sortBy}" not found. Available columns: ${df.columns.join(', ')}`);
  }

  // A dtype check, not a full-column scan — the previous version called
  // .toArray() to materialize the entire column into a JS array just to
  // .find() a violation; polars already knows the dtype without touching
  // the data.
  requireNumericColumn(df, transform.column);

  const sorted = sortBy ? df.sort(sortBy) : df;
  const outputColumn = transformOutputColumn(transform);
  const result = sorted.withColumn(buildExpr(transform).alias(outputColumn));
  return { df: result, outputColumn };
}
