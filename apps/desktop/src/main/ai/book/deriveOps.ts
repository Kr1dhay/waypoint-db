// The four named frame operations (filter, group/aggregate, join, select),
// defined once. Both the agent's derive_* tools (tools/safetyTools.ts) and
// replay (runner.ts: Run all, a step's Run button, user-edited operands) go
// through computeDerive, so an operation the user edited by hand gets exactly
// the same validation as one the agent wrote: schema, column existence,
// typed filter values, and the join size check.
import pl from 'nodejs-polars';
import { z } from 'zod';
import { getDataframe, requireColumn } from '../dataframe';

// Bounds what a derive can build from already-capped inputs (a careless join
// of two 10k-row frames could otherwise produce 10^8 rows in memory).
export const MAX_DERIVED_FRAME_ROWS = 100_000;

export const frameNameSchema = z
  .string()
  .regex(
    /^[a-z][a-z0-9_]{0,47}$/,
    'Frame names must be lower_snake_case, start with a letter, and be at most 48 characters',
  );

export const outputNameParam = frameNameSchema.describe(
  'Name for the frame this produces: short, lower_snake_case, describing what the rows are (e.g. "churned_enterprise"). Reusing an existing name overwrites it.',
);

export const DERIVE_SCHEMAS = {
  derive_filter: z.object({
    frame: frameNameSchema.describe('Name of the frame to filter'),
    column: z.string().min(1),
    operator: z.enum(['eq', 'neq', 'gt', 'gte', 'lt', 'lte']),
    value: z.union([z.string(), z.number(), z.boolean()]),
    outputName: outputNameParam,
  }),
  derive_group_agg: z.object({
    frame: frameNameSchema.describe('Name of the frame to group'),
    groupBy: z.array(z.string().min(1)).min(1).describe('Column(s) to group by'),
    aggregates: z
      .array(
        z.object({
          column: z.string().min(1),
          op: z.enum(['sum', 'mean', 'min', 'max', 'count']),
          as: z.string().optional().describe('Name for the aggregated column. Defaults to "<column>_<op>".'),
        }),
      )
      .min(1),
    outputName: outputNameParam,
  }),
  derive_join: z.object({
    left: frameNameSchema.describe('Name of the left frame'),
    right: frameNameSchema.describe('Name of the right frame'),
    on: z.array(z.string().min(1)).min(1).describe('Key column(s) present in both frames'),
    how: z.enum(['inner', 'left', 'full', 'semi', 'anti']).describe('Join type'),
    outputName: outputNameParam,
  }),
  derive_select: z.object({
    frame: frameNameSchema.describe('Name of the frame to narrow'),
    columns: z.array(z.string().min(1)).min(1).describe('Columns to keep, in order'),
    sortBy: z.string().optional().describe('Column to sort by'),
    descending: z.boolean().optional().describe('Sort descending. Defaults to ascending.'),
    limit: z
      .number()
      .int()
      .min(1)
      .max(MAX_DERIVED_FRAME_ROWS)
      .optional()
      .describe('Keep only the first N rows after sorting'),
    outputName: outputNameParam,
  }),
} as const;

export type DeriveToolName = keyof typeof DERIVE_SCHEMAS;

export function isDeriveTool(name: string): name is DeriveToolName {
  return name in DERIVE_SCHEMAS;
}

const filterOps = {
  eq: (col: pl.Expr, v: unknown) => col.eq(v as never),
  neq: (col: pl.Expr, v: unknown) => col.neq(v as never),
  gt: (col: pl.Expr, v: unknown) => col.gt(v as never),
  gte: (col: pl.Expr, v: unknown) => col.gtEq(v as never),
  lt: (col: pl.Expr, v: unknown) => col.lt(v as never),
  lte: (col: pl.Expr, v: unknown) => col.ltEq(v as never),
} as const;

/**
 * A value typed into a text box is always a string. Comparing it against a
 * numeric or boolean column would silently match nothing, so convert it to
 * the column's type when that's unambiguous.
 */
export function coerceFilterValue(df: pl.DataFrame, column: string, value: string | number | boolean): unknown {
  if (typeof value !== 'string') return value;
  const dtype = String(df.getColumn(column).dtype);
  if (/^(Int|UInt|Float)/.test(dtype)) {
    const n = Number(value.trim());
    if (value.trim() !== '' && Number.isFinite(n)) return n;
    throw new Error(`"${column}" is a number column, but "${value}" isn't a number.`);
  }
  if (dtype === 'Bool') {
    const v = value.trim().toLowerCase();
    if (v === 'true') return true;
    if (v === 'false') return false;
    throw new Error(`"${column}" is a true/false column. Use true or false.`);
  }
  return value;
}

/**
 * Validates and computes a derive operation, returning the new frame without
 * storing it. Throws a readable Error on any problem.
 */
export function computeDerive(sessionId: string, toolName: string, rawInput: unknown): pl.DataFrame {
  if (!isDeriveTool(toolName)) {
    throw new Error(`This step uses an unknown operation "${toolName}" and can't be run.`);
  }
  const parsed = DERIVE_SCHEMAS[toolName].safeParse(rawInput);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const where = issue.path.length ? `${issue.path.join('.')}: ` : '';
    throw new Error(`Invalid step settings. ${where}${issue.message}`);
  }

  let out: pl.DataFrame;
  switch (toolName) {
    case 'derive_filter': {
      const input = parsed.data as z.infer<(typeof DERIVE_SCHEMAS)['derive_filter']>;
      const df = getDataframe(sessionId, input.frame);
      requireColumn(df.columns, input.column, 'Filter');
      const value = coerceFilterValue(df, input.column, input.value);
      out = df.filter(filterOps[input.operator](pl.col(input.column), value));
      break;
    }
    case 'derive_group_agg': {
      const input = parsed.data as z.infer<(typeof DERIVE_SCHEMAS)['derive_group_agg']>;
      const df = getDataframe(sessionId, input.frame);
      for (const col of input.groupBy) requireColumn(df.columns, col, 'Group-by');
      for (const agg of input.aggregates) requireColumn(df.columns, agg.column, 'Aggregate');
      const exprs = input.aggregates.map((agg) =>
        pl.col(agg.column)[agg.op]().alias(agg.as ?? `${agg.column}_${agg.op}`),
      );
      out = df.groupBy(...input.groupBy).agg(...exprs);
      break;
    }
    case 'derive_join': {
      const input = parsed.data as z.infer<(typeof DERIVE_SCHEMAS)['derive_join']>;
      const leftDf = getDataframe(sessionId, input.left);
      const rightDf = getDataframe(sessionId, input.right);
      for (const col of input.on) {
        requireColumn(leftDf.columns, col, `Join key (in "${input.left}")`);
        requireColumn(rightDf.columns, col, `Join key (in "${input.right}")`);
      }
      // Refuse a row explosion BEFORE building it: for a row-multiplying
      // join, the worst case is every left row matching the most-repeated
      // right key.
      if (input.how === 'inner' || input.how === 'left' || input.how === 'full') {
        const maxRightMatches = Math.max(1, rightDf.height - rightDf.select(...input.on).unique().height + 1);
        const worstCase = leftDf.height * maxRightMatches;
        if (worstCase > MAX_DERIVED_FRAME_ROWS) {
          throw new Error(
            `This join could produce up to ${worstCase.toLocaleString()} rows (${leftDf.height.toLocaleString()} left rows x up to ${maxRightMatches.toLocaleString()} matches each), over the ${MAX_DERIVED_FRAME_ROWS.toLocaleString()}-row limit. "${input.on.join(', ')}" isn't selective enough in "${input.right}". Filter or aggregate the inputs first, or join on more key columns.`,
          );
        }
      }
      out = leftDf.join(rightDf, { on: input.on, how: input.how });
      break;
    }
    case 'derive_select': {
      const input = parsed.data as z.infer<(typeof DERIVE_SCHEMAS)['derive_select']>;
      const df = getDataframe(sessionId, input.frame);
      for (const col of input.columns) requireColumn(df.columns, col, 'Select');
      if (input.sortBy) requireColumn(df.columns, input.sortBy, 'Sort');
      out = df.select(...input.columns);
      if (input.sortBy) {
        // Sort while the sort column still exists: if it isn't kept, sort the
        // full frame first and narrow afterwards.
        out = input.columns.includes(input.sortBy)
          ? out.sort(input.sortBy, input.descending ?? false)
          : df.sort(input.sortBy, input.descending ?? false).select(...input.columns);
      }
      if (input.limit !== undefined) out = out.head(input.limit);
      break;
    }
  }

  if (out.height > MAX_DERIVED_FRAME_ROWS) {
    throw new Error(
      `That would produce ${out.height.toLocaleString()} rows, over the ${MAX_DERIVED_FRAME_ROWS.toLocaleString()}-row limit for a derived frame. Narrow the inputs first: filter, aggregate in SQL, or join on a more selective key.`,
    );
  }
  return out;
}
