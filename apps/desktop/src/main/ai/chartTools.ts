// Chart tools — one per chart type, each auto-executed and read-only, same
// contract as the df_* tools in tools.ts: they only ever read the AI's
// private dataframe (getCurrentDataframe(sessionId)), never the
// user-visible results table, and none of them require approval.
//
// Unlike df_*, these don't aggregate anything themselves — the AI is
// expected to have already shaped the data it wants charted (via proposeSql
// or df_group_agg) before calling one of these; a chart tool only pivots
// already-shaped rows into a ChartSpec (src/shared/agent-types.ts), the
// language/tool-agnostic spec ECharts renders in the AgentPanel.
//
// A chart's full-resolution ChartSpec can run to hundreds or thousands of
// points (see MAX_SERIES_POINTS/MAX_SCATTER_POINTS below) — far more than
// should ever go back into the model's own context. So each tool's
// `execute` return value (which the model *does* see) is a small summary
// only; the full ChartSpec is stashed in a per-session slot below and read
// back out by agent.ts immediately after the tool call, purely for the
// 'chart-ready' event to the renderer. This mirrors dataframe.ts's
// per-session frame store — a second piece of "AI's private data" the model
// never has to see in full, this time chart data instead of the query
// result itself.
//
// The stash is keyed by sessionId (one per query tab), not a single
// module-level value — with per-tab agent loops able to run concurrently,
// a shared slot would let one tab's tool call overwrite another's chart
// data between that tab's tool-result chunk streaming and agent.ts reading
// the stash back out for it.
import { tool } from 'ai';
import { z } from 'zod';
import { getDataframe, requireColumn, requireNumericColumn, safeExecute } from './dataframe';
import { applyTransform, describeTransform, transformSchema, type TransformOp } from './transform';
import type { ChartSeries, ChartSpec, ChartType } from '../../shared/agent-types';

const MAX_SERIES_POINTS = 500; // line / bar / histogram
const MAX_SCATTER_POINTS = 5000; // scatter can hold more before it stops reading as a shape
const MAX_PIE_SLICES = 12;

// Optional frame selector, mirroring tools.ts's frameParam. Chat mode's
// model never passes it (charts follow the current frame); book mode charts
// a frame by name, since a book routinely holds several at once.
const frameParam = z
  .string()
  .optional()
  .describe('Name of the dataframe to chart. Omit to use the current one.');

const lastChartSpecs = new Map<string, ChartSpec>();

// Read once by agent.ts right after a chart tool's tool-result chunk —
// clearing on read means a stale spec can never leak into an unrelated
// later chart-ready event for the same session.
export function takeLastChartSpec(sessionId: string, toolCallId: string): ChartSpec | null {
  const key = `${sessionId}:${toolCallId}`;
  const spec = lastChartSpecs.get(key) ?? null;
  lastChartSpecs.delete(key);
  return spec;
}

// Pivots rows into one series per distinct `seriesColumn` value (or a
// single series named `defaultSeriesName` if none given). No aggregation —
// see the file header.
function toSeries(
  records: Record<string, unknown>[],
  xColumn: string,
  yColumn: string,
  seriesColumn: string | undefined,
  defaultSeriesName: string,
): ChartSeries[] {
  const groups = new Map<string, { x: string | number; y: number }[]>();
  for (const record of records) {
    const y = record[yColumn];
    if (y === null || y === undefined) continue;
    const key = seriesColumn ? String(record[seriesColumn]) : defaultSeriesName;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push({ x: record[xColumn] as string | number, y: y as number });
  }
  return Array.from(groups.entries()).map(([name, data]) => ({ name, data }));
}

// Evenly-spaced sample rather than a head-N slice, so a capped series still
// reflects the shape of the whole thing instead of only its first rows.
function capSeries(series: ChartSeries[], maxPoints: number): { series: ChartSeries[]; truncated: boolean } {
  let truncated = false;
  const capped = series.map((s) => {
    if (s.data.length <= maxPoints) return s;
    truncated = true;
    const step = s.data.length / maxPoints;
    const sampled: ChartSeries['data'] = [];
    for (let i = 0; i < maxPoints; i++) {
      sampled.push(s.data[Math.floor(i * step)]);
    }
    return { ...s, data: sampled };
  });
  return { series: capped, truncated };
}

// `yColumn`/`transform` are mutually exclusive: pass a plain column name to
// chart it as-is, or a transform to have the chart tool compute a derived
// column (rolling/cumulative/diff/pct_change) via transform.ts and chart
// that instead — no separate df_transform call or new SQL round-trip
// needed. When a transform is given, the dataframe is sorted by `xColumn`
// first, since rolling/cumulative/diff are order-dependent and `xColumn` is
// the chart's natural sequence axis (e.g. date, month).
function buildXYChart(
  sessionId: string,
  chartType: ChartType,
  xColumn: string,
  yColumn: string | undefined,
  seriesColumn: string | undefined,
  title: string | undefined,
  requireNumericX: boolean,
  maxPoints: number,
  transform: TransformOp | undefined,
  frame: string | undefined,
): ChartSpec {
  const baseDf = getDataframe(sessionId, frame);
  requireColumn(baseDf.columns, xColumn, 'x');
  if (seriesColumn) requireColumn(baseDf.columns, seriesColumn, 'series');

  let df = baseDf;
  let yColumnResolved: string;
  let yLabel: string;
  if (transform) {
    const applied = applyTransform(baseDf, transform, xColumn);
    df = applied.df;
    yColumnResolved = applied.outputColumn;
    yLabel = describeTransform(transform);
  } else {
    if (!yColumn) throw new Error('Either a y column or a transform must be provided.');
    requireColumn(baseDf.columns, yColumn, 'y');
    yColumnResolved = yColumn;
    yLabel = yColumn;
  }

  requireNumericColumn(df, yColumnResolved, 'y');
  if (requireNumericX) requireNumericColumn(df, xColumn, 'x');

  const selectedColumns = seriesColumn ? [xColumn, yColumnResolved, seriesColumn] : [xColumn, yColumnResolved];
  const records = df.select(...selectedColumns).toRecords() as Record<string, unknown>[];
  const rawSeries = toSeries(records, xColumn, yColumnResolved, seriesColumn, yColumnResolved);
  const { series, truncated } = capSeries(rawSeries, maxPoints);
  const totalPoints = rawSeries.reduce((sum, s) => sum + s.data.length, 0);

  return {
    chartType,
    title: title ?? `${yLabel} by ${xColumn}`,
    xLabel: xColumn,
    yLabel,
    series,
    truncated: truncated || undefined,
    totalPoints: truncated ? totalPoints : undefined,
  };
}

function summarize(spec: ChartSpec): Record<string, unknown> {
  return {
    chartType: spec.chartType,
    title: spec.title,
    series: spec.series.map((s) => ({ name: s.name, pointCount: s.data.length })),
    truncated: spec.truncated ?? false,
  };
}

export function createChartTools(sessionId: string) {
  const chartLine = tool({
    description:
      'Render a line chart of the current query result. Use for a value across an ordered sequence — time periods, ranks, or anything already aggregated/sorted along an ordered x-axis (e.g. sales per year, orders per month). Do NOT use for the raw distribution of one numeric column — use chartHistogram for that. Pass `transform` instead of `yColumn` to chart a rolling average/sum, cumulative total, diff, or percent change computed on the fly (e.g. a 20-row rolling mean) — no separate df_transform call or new SQL query needed.',
    inputSchema: z.object({
      xColumn: z.string().describe('Column for the x-axis — the ordered value (e.g. year, month). Also used to sort before computing `transform`, if given.'),
      yColumn: z.string().optional().describe('Numeric column for the y-axis. Omit if using `transform` instead.'),
      transform: transformSchema.optional().describe('Compute a derived column (rolling/cumulative/diff/pct_change) and chart that instead of a raw column — mutually exclusive with yColumn'),
      seriesColumn: z.string().optional().describe('Optional column to split into multiple lines, one per distinct value'),
      title: z.string().optional(),
      frame: frameParam,
    }),
    execute: async ({ xColumn, yColumn, transform, seriesColumn, title, frame }, { toolCallId }) =>
      safeExecute(() => {
        const spec = buildXYChart(sessionId, 'line', xColumn, yColumn, seriesColumn, title, false, MAX_SERIES_POINTS, transform, frame);
        lastChartSpecs.set(`${sessionId}:${toolCallId}`, spec);
        return summarize(spec);
      }),
  });

  const chartBar = tool({
    description:
      'Render a bar chart comparing a value across discrete categories (e.g. sales by region). Not for an ordered/time sequence — use chartLine for that. Pass `transform` instead of `valueColumn` to chart a cumulative total, rolling aggregate, diff, or percent change computed on the fly — no separate df_transform call or new SQL query needed.',
    inputSchema: z.object({
      categoryColumn: z.string().describe('Column for the category axis. Also used to sort before computing `transform`, if given.'),
      valueColumn: z.string().optional().describe('Numeric column for the bar height. Omit if using `transform` instead.'),
      transform: transformSchema.optional().describe('Compute a derived column (rolling/cumulative/diff/pct_change) and chart that instead of a raw column — mutually exclusive with valueColumn'),
      seriesColumn: z.string().optional().describe('Optional column to split into grouped bars, one series per distinct value'),
      title: z.string().optional(),
      frame: frameParam,
    }),
    execute: async ({ categoryColumn, valueColumn, transform, seriesColumn, title, frame }, { toolCallId }) =>
      safeExecute(() => {
        const spec = buildXYChart(sessionId, 'bar', categoryColumn, valueColumn, seriesColumn, title, false, MAX_SERIES_POINTS, transform, frame);
        lastChartSpecs.set(`${sessionId}:${toolCallId}`, spec);
        return summarize(spec);
      }),
  });

  const chartScatter = tool({
    description:
      'Render a scatter plot of two numeric columns against each other, to show correlation, clusters, or outliers across individual rows. Requires both columns to be numeric. If the underlying result is very large, points are sampled (never dropped silently — the AI is told when this happens).',
    inputSchema: z.object({
      xColumn: z.string().describe('Numeric column for the x-axis'),
      yColumn: z.string().describe('Numeric column for the y-axis'),
      seriesColumn: z.string().optional().describe('Optional column to color/split points into multiple series'),
      title: z.string().optional(),
      frame: frameParam,
    }),
    execute: async ({ xColumn, yColumn, seriesColumn, title, frame }, { toolCallId }) =>
      safeExecute(() => {
        const spec = buildXYChart(sessionId, 'scatter', xColumn, yColumn, seriesColumn, title, true, MAX_SCATTER_POINTS, undefined, frame);
        lastChartSpecs.set(`${sessionId}:${toolCallId}`, spec);
        return summarize(spec);
      }),
  });

  const chartHistogram = tool({
    description:
      'Render a histogram of the distribution of a single continuous numeric column, binning its raw values (not pre-aggregated). Use for questions like "what does the distribution of order amounts look like" — NOT for a value already grouped by category or time.',
    inputSchema: z.object({
      valueColumn: z.string(),
      bins: z.number().int().min(2).max(50).optional().describe('Defaults to 20'),
      title: z.string().optional(),
      frame: frameParam,
    }),
    execute: async ({ valueColumn, bins, title, frame }, { toolCallId }) =>
      safeExecute(() => {
        const spec = buildHistogram(sessionId, valueColumn, bins, title, frame);
        lastChartSpecs.set(`${sessionId}:${toolCallId}`, spec);
        return summarize(spec);
      }),
  });

  const chartPie = tool({
    description:
      'Render a pie chart showing each category\'s share of a total. Use for "share of whole" questions — not time series or distributions. Categories beyond the top 12 by value are folded into "Other".',
    inputSchema: z.object({
      categoryColumn: z.string(),
      valueColumn: z.string(),
      title: z.string().optional(),
      frame: frameParam,
    }),
    execute: async ({ categoryColumn, valueColumn, title, frame }, { toolCallId }) =>
      safeExecute(() => {
        const spec = buildPie(sessionId, categoryColumn, valueColumn, title, frame);
        lastChartSpecs.set(`${sessionId}:${toolCallId}`, spec);
        return summarize(spec);
      }),
  });

  return {
    chartLine,
    chartBar,
    chartScatter,
    chartHistogram,
    chartPie,
  };
}

export const chartToolNames = new Set(['chartLine', 'chartBar', 'chartScatter', 'chartHistogram', 'chartPie']);

// --- pure spec builders -------------------------------------------------
//
// Extracted from the tool `execute` bodies above so a spec can be rebuilt
// from stored arguments with no model in the loop — the same split
// applyDerive (book/runner.ts) already represents for the derive tools, and
// for the same reason: a chart cell whose operands the user edited has to
// re-render, and Run all has to be able to replay a book deterministically.
//
// These throw rather than returning `{ error }`: the tools wrap them in
// safeExecute, which is what turns a throw into the model-facing error
// shape, while rebuildChartSpec's callers want the exception.

function buildHistogram(
  sessionId: string,
  valueColumn: string,
  bins: number | undefined,
  title: string | undefined,
  frame: string | undefined,
): ChartSpec {
  const df = getDataframe(sessionId, frame);
  requireNumericColumn(df, valueColumn, 'value');
  const columnSeries = df.getColumn(valueColumn);

  const values = columnSeries.toArray().filter((v): v is number => v !== null && v !== undefined);
  if (values.length === 0) {
    throw new Error(`Column "${valueColumn}" has no non-null numeric values.`);
  }

  const min = columnSeries.min();
  const max = columnSeries.max();
  const binCount = bins ?? 20;
  const width = (max - min) / binCount || 1;
  const counts = new Array(binCount).fill(0) as number[];
  for (const v of values) {
    const idx = Math.min(binCount - 1, Math.floor((v - min) / width));
    counts[idx]++;
  }
  const data = counts.map((count, i) => {
    const lo = min + i * width;
    const hi = lo + width;
    return { x: `${lo.toFixed(2)}–${hi.toFixed(2)}`, y: count };
  });

  return {
    chartType: 'histogram',
    title: title ?? `Distribution of ${valueColumn}`,
    xLabel: valueColumn,
    yLabel: 'count',
    series: [{ name: valueColumn, data }],
  };
}

function buildPie(
  sessionId: string,
  categoryColumn: string,
  valueColumn: string,
  title: string | undefined,
  frame: string | undefined,
): ChartSpec {
  const df = getDataframe(sessionId, frame);
  requireColumn(df.columns, categoryColumn, 'category');
  requireNumericColumn(df, valueColumn, 'value');
  const records = df.select(categoryColumn, valueColumn).toRecords() as Record<string, unknown>[];

  const rows = records
    .map((r) => ({ x: String(r[categoryColumn]), y: r[valueColumn] as number | null | undefined }))
    .filter((r): r is { x: string; y: number } => r.y !== null && r.y !== undefined)
    .sort((a, b) => b.y - a.y);

  let data = rows;
  let truncated = false;
  if (rows.length > MAX_PIE_SLICES) {
    const top = rows.slice(0, MAX_PIE_SLICES - 1);
    const other = rows.slice(MAX_PIE_SLICES - 1).reduce((sum, r) => sum + r.y, 0);
    data = [...top, { x: 'Other', y: other }];
    truncated = true;
  }

  return {
    chartType: 'pie',
    title: title ?? `${valueColumn} by ${categoryColumn}`,
    xLabel: categoryColumn,
    yLabel: valueColumn,
    series: [{ name: valueColumn, data }],
    truncated: truncated || undefined,
    totalPoints: truncated ? rows.length : undefined,
  };
}

/**
 * Rebuilds a chart spec from the arguments stored on a ChartCell.
 *
 * Used when the user edits a chart block's operands and when Run all
 * replays a book. Deliberately does NOT touch `lastChartSpecs`: that stash
 * exists so a tool call\'s spec can be collected once by the agent loop, and
 * writing to it here would leave a stale spec for the next real tool call to
 * pick up.
 */
export function rebuildChartSpec(
  sessionId: string,
  toolName: string,
  input: Record<string, unknown>,
): ChartSpec {
  const str = (key: string): string | undefined => {
    const v = input[key];
    return typeof v === 'string' && v.length > 0 ? v : undefined;
  };
  const frame = str('frame');
  const title = str('title');

  switch (toolName) {
    case 'chartLine':
    case 'chartBar': {
      const isLine = toolName === 'chartLine';
      const x = str(isLine ? 'xColumn' : 'categoryColumn');
      const y = str(isLine ? 'yColumn' : 'valueColumn');
      if (!x) throw new Error(`${toolName} needs a ${isLine ? 'xColumn' : 'categoryColumn'}.`);
      return buildXYChart(
        sessionId,
        isLine ? 'line' : 'bar',
        x,
        y,
        str('seriesColumn'),
        title,
        false,
        MAX_SERIES_POINTS,
        input.transform as never,
        frame,
      );
    }
    case 'chartScatter': {
      const x = str('xColumn');
      const y = str('yColumn');
      if (!x || !y) throw new Error('chartScatter needs both an xColumn and a yColumn.');
      return buildXYChart(sessionId, 'scatter', x, y, str('seriesColumn'), title, true, MAX_SCATTER_POINTS, undefined, frame);
    }
    case 'chartHistogram': {
      const value = str('valueColumn');
      if (!value) throw new Error('chartHistogram needs a valueColumn.');
      const bins = typeof input.bins === 'number' ? input.bins : undefined;
      return buildHistogram(sessionId, value, bins, title, frame);
    }
    case 'chartPie': {
      const category = str('categoryColumn');
      const value = str('valueColumn');
      if (!category || !value) throw new Error('chartPie needs both a categoryColumn and a valueColumn.');
      return buildPie(sessionId, category, value, title, frame);
    }
    default:
      throw new Error(`Cell references unknown chart tool "${toolName}" and cannot be re-rendered.`);
  }
}
