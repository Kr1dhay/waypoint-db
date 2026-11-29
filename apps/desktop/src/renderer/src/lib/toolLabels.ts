// Maps raw tool names (df_filter, chartBar, proposeSql, ...) to a pool
// of vague, ChatGPT/Claude-style status phrasings — a couple stay on-topic,
// a couple are generic filler ("Thinking…") — so the same tool doesn't show
// the identical caption every time. Unrecognized tool names fall back to
// DEFAULT_TOOL_LABELS so a new tool never regresses to showing its raw name.
//
// Shared between normal-mode chat (AgentPanel.tsx's ToolCallChip) and book
// mode (AgentThread.tsx's trace rows) — both features hide the same raw
// tool names behind the same friendly copy, so there's one pool to keep
// in tone rather than two that can drift.
export interface ToolLabel {
  running: string;
  done: string;
}

// Shared by all five chart tools below — they're identical, so keep the
// phrasing pool defined once instead of five verbatim copies.
const CHART_TOOL_LABELS: ToolLabel[] = [
  { running: 'Building a chart…', done: 'Built a chart' },
  { running: 'Sketching it out…', done: 'Sketched it out' },
  { running: 'Putting it together…', done: 'Put it together' },
  { running: 'Thinking…', done: 'Done' },
  { running: 'Plotting', done: 'Plotted' },
];

export const TOOL_LABELS: Record<string, ToolLabel[]> = {
  df_filter: [
    { running: 'Filtering…', done: 'Filtered' },
    { running: 'Narrowing things down…', done: 'Narrowed it down' },
    { running: 'Thinking…', done: 'Done' },
    { running: 'Sifting through the data…', done: 'Sifted through the data' },
    { running: 'Computing', done: 'Computed' },
  ],
  df_group_agg: [
    { running: 'Grouping…', done: 'Grouped' },
    { running: 'Crunching numbers…', done: 'Crunched the numbers' },
    { running: 'Working on it…', done: 'Done' },
    { running: 'Processing…', done: 'Completed Processing' },
  ],
  df_null_counts: [
    { running: 'Checking for missing data…', done: 'Checked for missing data' },
    { running: 'Scanning for gaps…', done: 'Scanned for gaps' },
    { running: 'One moment…', done: 'Done' },
    { running: 'Looking for blanks…', done: 'Looked for blanks' },
    { running: 'Calculating', done: 'Completed' },
  ],
  df_duplicates: [
    { running: 'Checking for duplicates…', done: 'Checked for duplicates' },
    { running: 'Looking for repeats…', done: 'Looked for repeats' },
    { running: 'Thinking…', done: 'Done' },
    { running: 'Double-checking the data…', done: 'Double-checked the data' },
  ],
  df_value_counts: [
    { running: 'Counting values…', done: 'Counted values' },
    { running: 'Tallying things up…', done: 'Tallied things up' },
    { running: 'Working on it…', done: 'Done' },
    { running: 'Breaking it down…', done: 'Broke it down' },
  ],
  df_unique_counts: [
    { running: 'Counting unique values…', done: 'Counted unique values' },
    { running: "Checking what's distinct…", done: "Checked what's distinct" },
    { running: 'One moment…', done: 'Done' },
    { running: 'Tallying uniques…', done: 'Tallied uniques' },
  ],
  df_transform: [
    { running: 'Transforming data…', done: 'Transformed data' },
    { running: 'Reshaping things…', done: 'Reshaped things' },
    { running: 'Thinking…', done: 'Done' },
    { running: 'Working on it…', done: 'Done' },
  ],
  df_describe: [
    { running: 'Analyzing…', done: 'Analyzed' },
    { running: 'Taking a closer look…', done: 'Took a closer look' },
    { running: 'Crunching numbers…', done: 'Crunched the numbers' },
    { running: 'Working on it…', done: 'Done' },
  ],
  df_get_cell: [
    { running: 'Looking that up…', done: 'Looked that up' },
    { running: 'Checking a value…', done: 'Checked a value' },
    { running: 'One moment…', done: 'Done' },
    { running: 'Pulling that up…', done: 'Pulled that up' },
  ],
  df_get_row: [
    { running: 'Looking that up…', done: 'Looked that up' },
    { running: 'Pulling up a row…', done: 'Pulled up a row' },
    { running: 'Thinking…', done: 'Done' },
    { running: 'Checking the details…', done: 'Checked the details' },
  ],
  df_list: [
    { running: 'Reviewing…', done: 'Reviewed' },
    { running: 'Taking a look…', done: 'Took a look' },
    { running: 'One moment…', done: 'Done' },
    { running: 'Going through the data…', done: 'Went through the data' },
    { running: 'Analyzing…', done: 'Analyzed' },
  ],
  chartLine: CHART_TOOL_LABELS,
  chartBar: CHART_TOOL_LABELS,
  chartScatter: CHART_TOOL_LABELS,
  chartHistogram: CHART_TOOL_LABELS,
  chartPie: CHART_TOOL_LABELS,
  renderTable: [
    { running: 'Building a table…', done: 'Built a table' },
    { running: 'Putting it together…', done: 'Put it together' },
    { running: 'One moment…', done: 'Done' },
    { running: 'Organizing the results…', done: 'Organized the results' },
    { running: 'Plotting', done: 'Plotted' },
  ],
  proposeSql: [
    { running: 'Drafting a query…', done: 'Drafted a query' },
    { running: 'Writing some SQL…', done: 'Wrote some SQL' },
    { running: 'Thinking…', done: 'Done' },
    { running: 'Working out the query…', done: 'Worked out the query' },
  ],
  proposeTransfer: [
    { running: 'Setting up a transfer…', done: 'Set up a transfer' },
    { running: 'Planning a data copy…', done: 'Planned a data copy' },
    { running: 'Thinking…', done: 'Done' },
    { running: 'Working out the transfer…', done: 'Worked out the transfer' },
  ],
};

export const DEFAULT_TOOL_LABELS: ToolLabel[] = [
  { running: 'Thinking…', done: 'Done' },
  { running: 'Working on it…', done: 'Done' },
  { running: 'One moment…', done: 'Done' },
  { running: 'Pondering…', done: 'Done' },
  { running: 'Calculating', done: 'Completed' },
];

// Picks one variant for a tool name. Callers memoize this (keyed on
// whatever identifies the call) so the choice doesn't change caption
// mid-flight — see AgentPanel.tsx's ToolCallChip and AgentThread.tsx's
// CallLabel.
export function pickToolLabel(toolName: string): ToolLabel {
  const variants = TOOL_LABELS[toolName] ?? DEFAULT_TOOL_LABELS;
  return variants[Math.floor(Math.random() * variants.length)];
}
