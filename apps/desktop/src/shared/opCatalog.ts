// Every Polars and chart operation a book cell can hold, described once.
//
// A tool cell used to render as `polars · derive_join` with a row of generic
// key/value chips built by stringifying the raw tool input. That told the
// user the tool's internal name and nothing about the operation. This
// catalog replaces it with a structured description — a friendly label, an
// ordered operand list, and the control each operand should be edited with —
// so one generic component (OpBlock.tsx) can both *show* the API call in
// human terms and let the user *change* it, Scratch-style, without a bespoke
// React component per operation.
//
// It is shared by main and renderer on purpose. Main uses it to summarise a
// call for the chat trace row and to validate an edited input; the renderer
// uses it to draw the block. A single definition is what stops the label the
// agent's trace row shows and the label the cell shows from disagreeing.
//
// Adding an operation is: one entry here, plus one case in applyDerive
// (main/ai/book/runner.ts) or rebuildChartSpec (main/ai/chartTools.ts).
// No new React.

// How an operand is edited. 'readonly' is the honest escape hatch for an
// argument with no sensible control — a chart `transform` is a nested object
// the agent composes — so it renders as a static chip rather than pretending
// to be editable.
export type OpControl =
  | 'frame'
  | 'column'
  | 'columns'
  | 'enum'
  | 'text'
  | 'number'
  | 'boolean'
  | 'aggregates'
  | 'readonly';

export interface OpParam {
  // Matches the key in the tool's zod input schema exactly — this is what
  // makes an edited block replayable through the very same code path the
  // agent's original call took.
  key: string;
  label: string;
  control: OpControl;
  // For 'enum'.
  options?: readonly string[];
  // For 'column'/'columns': which frame param supplies the column list. A
  // join's `on` reads from the left frame, everything else from `frame`.
  columnsFrom?: string;
  required: boolean;
  placeholder?: string;
}

export interface OpDefinition {
  toolName: string;
  // The badge on the cell: 'Polars' or 'Chart'.
  library: 'polars' | 'chart';
  // The operation, in the words a person would use. `derive_join` with
  // how: 'left' reads as "left join" via labelFor below.
  label: string;
  params: readonly OpParam[];
  // Whether this op writes a new named frame. Charts don't.
  emitsFrame: boolean;
  // One line for the chat trace row and the cell subtitle.
  summary(input: Record<string, unknown>): string;
}

const FILTER_OPS = ['eq', 'neq', 'gt', 'gte', 'lt', 'lte'] as const;
// Exported: the 'aggregates' control in OpBlock.tsx offers exactly these,
// and they must stay the same set derive_group_agg's zod schema accepts.
export const AGG_OPS = ['sum', 'mean', 'min', 'max', 'count'] as const;
export type AggOp = (typeof AGG_OPS)[number];

/** One entry in derive_group_agg's `aggregates` array. */
export interface AggregateSpec {
  column: string;
  op: AggOp;
  as?: string;
}
const JOIN_HOWS = ['inner', 'left', 'full', 'semi', 'anti'] as const;

// Operator symbols read better than their names in a one-line summary.
const OP_SYMBOL: Record<string, string> = {
  eq: '=',
  neq: '≠',
  gt: '>',
  gte: '≥',
  lt: '<',
  lte: '≤',
};

function str(input: Record<string, unknown>, key: string): string {
  const v = input[key];
  if (Array.isArray(v)) return v.map(String).join(', ');
  return v === undefined || v === null ? '' : String(v);
}

const outputParam: OpParam = {
  key: 'outputName',
  label: 'as',
  control: 'text',
  required: true,
  placeholder: 'lower_snake_case',
};

export const OP_CATALOG: Record<string, OpDefinition> = {
  derive_filter: {
    toolName: 'derive_filter',
    library: 'polars',
    label: 'filter',
    emitsFrame: true,
    params: [
      { key: 'frame', label: 'from', control: 'frame', required: true },
      { key: 'column', label: 'where', control: 'column', columnsFrom: 'frame', required: true },
      { key: 'operator', label: '', control: 'enum', options: FILTER_OPS, required: true },
      { key: 'value', label: '', control: 'text', required: true },
      outputParam,
    ],
    summary: (i) =>
      `${str(i, 'frame')} where ${str(i, 'column')} ${OP_SYMBOL[str(i, 'operator')] ?? str(i, 'operator')} ${str(i, 'value')} → ${str(i, 'outputName')}`,
  },

  derive_group_agg: {
    toolName: 'derive_group_agg',
    library: 'polars',
    label: 'group + aggregate',
    emitsFrame: true,
    params: [
      { key: 'frame', label: 'from', control: 'frame', required: true },
      { key: 'groupBy', label: 'group by', control: 'columns', columnsFrom: 'frame', required: true },
      { key: 'aggregates', label: 'aggregate', control: 'aggregates', columnsFrom: 'frame', required: true },
      outputParam,
    ],
    summary: (i) => `${str(i, 'frame')} by ${str(i, 'groupBy')} → ${str(i, 'outputName')}`,
  },

  derive_join: {
    toolName: 'derive_join',
    library: 'polars',
    label: 'join',
    emitsFrame: true,
    params: [
      { key: 'left', label: 'left', control: 'frame', required: true },
      { key: 'right', label: 'right', control: 'frame', required: true },
      { key: 'on', label: 'on', control: 'columns', columnsFrom: 'left', required: true },
      { key: 'how', label: 'how', control: 'enum', options: JOIN_HOWS, required: true },
      outputParam,
    ],
    summary: (i) => `${str(i, 'left')} ⋈ ${str(i, 'right')} on ${str(i, 'on')} → ${str(i, 'outputName')}`,
  },

  derive_select: {
    toolName: 'derive_select',
    library: 'polars',
    label: 'select',
    emitsFrame: true,
    params: [
      { key: 'frame', label: 'from', control: 'frame', required: true },
      { key: 'columns', label: 'keep', control: 'columns', columnsFrom: 'frame', required: true },
      { key: 'sortBy', label: 'sort by', control: 'column', columnsFrom: 'frame', required: false },
      { key: 'descending', label: 'descending', control: 'boolean', required: false },
      { key: 'limit', label: 'limit', control: 'number', required: false },
      outputParam,
    ],
    summary: (i) => {
      const sort = str(i, 'sortBy') ? ` sorted by ${str(i, 'sortBy')}` : '';
      const limit = str(i, 'limit') ? ` top ${str(i, 'limit')}` : '';
      return `${str(i, 'frame')} → ${str(i, 'outputName')}${sort}${limit}`;
    },
  },

  chartLine: {
    toolName: 'chartLine',
    library: 'chart',
    label: 'line',
    emitsFrame: false,
    params: [
      { key: 'frame', label: 'of', control: 'frame', required: false },
      { key: 'xColumn', label: 'x', control: 'column', columnsFrom: 'frame', required: true },
      { key: 'yColumn', label: 'y', control: 'column', columnsFrom: 'frame', required: false },
      { key: 'seriesColumn', label: 'split by', control: 'column', columnsFrom: 'frame', required: false },
      { key: 'transform', label: 'transform', control: 'readonly', required: false },
      { key: 'title', label: 'title', control: 'text', required: false },
    ],
    summary: (i) => `${str(i, 'yColumn') || 'transform'} over ${str(i, 'xColumn')}`,
  },

  chartBar: {
    toolName: 'chartBar',
    library: 'chart',
    label: 'bar',
    emitsFrame: false,
    params: [
      { key: 'frame', label: 'of', control: 'frame', required: false },
      { key: 'categoryColumn', label: 'category', control: 'column', columnsFrom: 'frame', required: true },
      { key: 'valueColumn', label: 'value', control: 'column', columnsFrom: 'frame', required: false },
      { key: 'seriesColumn', label: 'split by', control: 'column', columnsFrom: 'frame', required: false },
      { key: 'transform', label: 'transform', control: 'readonly', required: false },
      { key: 'title', label: 'title', control: 'text', required: false },
    ],
    summary: (i) => `${str(i, 'valueColumn') || 'transform'} by ${str(i, 'categoryColumn')}`,
  },

  chartScatter: {
    toolName: 'chartScatter',
    library: 'chart',
    label: 'scatter',
    emitsFrame: false,
    params: [
      { key: 'frame', label: 'of', control: 'frame', required: false },
      { key: 'xColumn', label: 'x', control: 'column', columnsFrom: 'frame', required: true },
      { key: 'yColumn', label: 'y', control: 'column', columnsFrom: 'frame', required: true },
      { key: 'seriesColumn', label: 'split by', control: 'column', columnsFrom: 'frame', required: false },
      { key: 'title', label: 'title', control: 'text', required: false },
    ],
    summary: (i) => `${str(i, 'yColumn')} vs ${str(i, 'xColumn')}`,
  },

  chartHistogram: {
    toolName: 'chartHistogram',
    library: 'chart',
    label: 'histogram',
    emitsFrame: false,
    params: [
      { key: 'frame', label: 'of', control: 'frame', required: false },
      { key: 'valueColumn', label: 'value', control: 'column', columnsFrom: 'frame', required: true },
      { key: 'bins', label: 'bins', control: 'number', required: false },
      { key: 'title', label: 'title', control: 'text', required: false },
    ],
    summary: (i) => `distribution of ${str(i, 'valueColumn')}`,
  },

  chartPie: {
    toolName: 'chartPie',
    library: 'chart',
    label: 'pie',
    emitsFrame: false,
    params: [
      { key: 'frame', label: 'of', control: 'frame', required: false },
      { key: 'categoryColumn', label: 'category', control: 'column', columnsFrom: 'frame', required: true },
      { key: 'valueColumn', label: 'value', control: 'column', columnsFrom: 'frame', required: true },
      { key: 'title', label: 'title', control: 'text', required: false },
    ],
    summary: (i) => `${str(i, 'valueColumn')} share by ${str(i, 'categoryColumn')}`,
  },
};

/**
 * Which frames this call reads, derived from the catalog's `frame` params.
 *
 * This plus the frame a cell emits is the entire dependency graph the
 * staleness walk uses (markStaleFrom in main/ai/book/runner.ts) — no SQL or
 * expression parsing, which is only possible because every operation is a
 * named one with declared operands.
 *
 * Derived rather than stored so a block the user built by picking operands
 * one at a time ends up with the same dependency edges as one the agent
 * wrote in a single call. Storing it at creation time would leave a
 * user-added block claiming to read nothing.
 */
export function opFrameInputs(toolName: string, input: Record<string, unknown>): string[] {
  const def = OP_CATALOG[toolName];
  if (!def) return [];
  return def.params
    .filter((p) => p.control === 'frame')
    .map((p) => input[p.key])
    .filter((v): v is string => typeof v === 'string' && v.length > 0);
}

export function opDefinition(toolName: string): OpDefinition | undefined {
  return OP_CATALOG[toolName];
}

/**
 * The cell's header label — "Polars · left join", "Chart · bar".
 *
 * A join folds its `how` into the label because "left join" is the name of
 * the operation as anyone would say it, while "join (how: left)" is the name
 * of a function call.
 */
export function opLabel(toolName: string, input: Record<string, unknown>): string {
  const def = OP_CATALOG[toolName];
  if (!def) return toolName;

  const library = def.library === 'polars' ? 'Polars' : 'Chart';
  const how = toolName === 'derive_join' ? str(input, 'how') : '';
  return `${library} · ${how ? `${how} ` : ''}${def.label}`;
}

/** One line describing the call, for the chat trace row. */
export function opSummary(toolName: string, input: Record<string, unknown>): string {
  return OP_CATALOG[toolName]?.summary(input) ?? str(input, 'outputName');
}

/**
 * The ops a user may add by hand, grouped for the two add-cell menus. Order
 * is the order they appear.
 */
export const POLARS_OPS = ['derive_filter', 'derive_group_agg', 'derive_join', 'derive_select'] as const;
export const CHART_OPS = ['chartBar', 'chartLine', 'chartScatter', 'chartHistogram', 'chartPie'] as const;

/**
 * Whether every required operand is filled in. A block the user has just
 * added is empty by design — this is what tells the UI to show it as
 * unfinished rather than broken, and what stops a half-built block being
 * sent to Polars.
 */
export function isOpComplete(toolName: string, input: Record<string, unknown>): boolean {
  const def = OP_CATALOG[toolName];
  if (!def) return false;
  return def.params.every((p) => {
    if (!p.required) return true;
    const v = input[p.key];
    if (Array.isArray(v)) return v.length > 0;
    return v !== undefined && v !== null && String(v).length > 0;
  });
}
