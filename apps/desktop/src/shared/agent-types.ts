// The streaming AI-loop contract between src/main/ai/* and the renderer.
// This is new — it didn't exist in the Tauri app (generate_sql was a single
// request/response, never implemented). See the "Core AI-loop redesign"
// section of project-plans/migrate-this-project-from-cozy-thacker.md.
import type { DriverId } from './driver';
import type { CellValue, ChatTurn, LastQueryResultSummary, QueryResult, SchemaSnapshot } from './types';
import type { TransferConfig } from './transfer-types';

// Which of the (at most two) connections a piece of AI-proposed SQL targets.
// 'primary' is the connection the conversation's schema/driver describe;
// 'secondary' only exists when AskAgentRequest.secondary is present.
export type ConnectionTarget = 'primary' | 'secondary';

export interface AskAgentRequest {
  requestId: string;
  // Scopes this conversation's private dataframe/chart/table state (see
  // src/main/ai/dataframe.ts) — one session per query tab, so two tabs can
  // each hold their own named dataframes and run agent loops concurrently
  // without sharing state. The renderer sends the owning QueryTab's id.
  sessionId: string;
  // Connection A's own id. Unlike proposeSql (which the *renderer* executes
  // against whatever tab is active, so main never needs to know it), the
  // proposeTransfer tool below runs its whole batched copy in main itself —
  // it needs both connection ids explicit up front to open/target the right
  // pools directly (see agent.ts's handleTransferCall and main/db/transfer/
  // engine.ts).
  connectionId: string;
  question: string;
  // Absent when the user has the "Share schema with AI" toggle off (see
  // App.tsx's shareSchemaWithAi) — buildSchemaContext (main/ai/prompt.ts)
  // tells the model explicitly when this is missing rather than the model
  // just seeing no schema section and guessing why.
  schema?: SchemaSnapshot;
  history: ChatTurn[];
  lastResult?: LastQueryResultSummary;
  driver: DriverId;
  // Present only when the user has designated a second, live connection
  // ("Connection B") — lets the model see both schemas/dialects at once and
  // propose SQL against either one (see SqlProposal.target) for cross-db
  // work like migrating a table from one dialect to another.
  secondary?: { connectionId: string; driver: DriverId; schema: SchemaSnapshot };
}

export interface ColumnSummary {
  name: string;
  dtype: string;
  nUnique: number;
  nullCount: number;
  // Capped (see MAX_TOP_VALUES in dataframe.ts) so a high-cardinality
  // column doesn't flood the AI's context with the automatic baseline.
  topValues: Array<{ value: unknown; count: number }>;
}

// The fixed, cheap summary computed automatically the moment a query result
// becomes a dataframe — the AI sees this for free, no tool call spent.
export interface DataframeBaseline {
  rowCount: number;
  columns: ColumnSummary[];
  // true when the underlying QueryResult was capped (see MAX_RESULT_ROWS in
  // src/main/db/query.ts) — `rowCount` and every column stat here describe
  // only the capped rows, not the query's real total, so the model doesn't
  // draw conclusions (totals, distributions) as if this were the whole
  // result.
  truncated: boolean;
}

export interface SqlProposal {
  sql: string;
  explanation: string;
  readOnly: boolean;
  // Which connection this should run against. Always 'primary' unless the
  // request had a `secondary` connection and the model explicitly asked to
  // target it (see the proposeSql tool in agent.ts) — old single-connection
  // behavior is unaffected since this is always 'primary' when no secondary
  // connection exists.
  target: ConnectionTarget;
}

// What running one Python cell against the local Jupyter kernel gateway
// produces — the single source of truth for that shape, imported by both
// main/notebook/kernelClient.ts (which builds one) and the preload bridge
// (which declares notebook:runCell's IPC return type; this crosses a real
// process boundary, structured-cloned over IPC). Python cells only exist in
// agent mode now (Scriptbook.tsx's PythonCell, written via the book's
// write_python tool) — there is no propose/approve flow here, only "run
// this code the user already has in front of them."
export interface PythonCellOutput {
  stdout: string;
  stderr: string;
  images: string[]; // base64 PNG, no `data:` prefix
  // The text/plain repr of the cell's last expression (e.g. a bare
  // `df.head()` as the final line) — Jupyter's normal "auto-display the
  // last expression" behavior, distinct from anything explicitly printed.
  textResult?: string;
  // Rich HTML repr of the last expression (e.g. a pandas DataFrame). Rendered
  // in a sandboxed, script-free iframe; never injected into the app's DOM.
  html?: string;
  error?: { ename: string; evalue: string; traceback: string[] };
  executionCount: number;
  // True when output was cut to the size caps in kernelClient.ts.
  truncated?: boolean;
}

// The language/tool-agnostic output of every chart tool (src/main/ai/
// chartTools.ts) — deliberately free of styling/color, so rendering (ECharts
// today, anything else later) and export formats can change independently of
// what the AI produces. `truncated`/`totalPoints` are generic — set whenever
// a tool had to cap or sample its data, not specific to any one chart type.
export type ChartType = 'line' | 'bar' | 'scatter' | 'histogram' | 'pie';

export interface ChartSeries {
  name: string;
  data: { x: string | number; y: number }[];
}

export interface ChartSpec {
  chartType: ChartType;
  title: string;
  xLabel: string;
  yLabel: string;
  series: ChartSeries[];
  truncated?: boolean;
  totalPoints?: number;
}

// The language/tool-agnostic output of the table tool (src/main/ai/
// tableTool.ts) — plays the same role for tabular output that ChartSpec
// plays for charts: rendering-agnostic, so the renderer's table component
// can change independently of what the AI produces. `truncated`/`totalRows`
// follow the same generic convention as ChartSpec's `truncated`/`totalPoints`.
export interface TableSpec {
  title: string;
  columns: string[];
  rows: CellValue[][];
  truncated?: boolean;
  totalRows?: number;
}

export interface SqlApprovalResponse {
  requestId: string;
  toolCallId: string;
  // false = rejected outright, before ever reaching the editor.
  approved: boolean;
  // Present when approved and the run succeeded — the renderer has already
  // run this SQL (via the same path as a manually-typed query) by the time
  // this message is sent, so main never executes SQL itself for AI
  // proposals anymore.
  result?: QueryResult;
  // Present when approved but the run itself failed (e.g. a SQL error) —
  // mutually exclusive with `result`. Lets the model see the failure and
  // propose a fix, same as today's runQuery-throws path.
  error?: string;
  // No share-with-AI flag here: whether the AI sees the values is a
  // per-chat setting main reads from the stored chat (Chat.shareResultsWithAi,
  // via chatSharesResults in main/db/chats.ts), not something each approval
  // can choose.
}

// Answers a pending 'transfer-proposal' event. Unlike SqlApprovalResponse,
// there's no `result`/`error` to carry back: a transfer is a multi-step,
// possibly long-running batched copy, not a single statement the renderer
// can run and hand back in one shot — so, unlike proposeSql, main runs
// proposeTransfer's approved config itself (see agent.ts's handleTransferCall
// and main/db/transfer/engine.ts) and reports progress/outcome via its own
// 'transfer-progress'/'transfer-done'/'error' events instead.
export interface TransferApprovalResponse {
  requestId: string;
  toolCallId: string;
  approved: boolean;
}

// Every step of the agent loop, pushed to the renderer live via
// webContents.send('agent:event', ...) as it happens.
export type AgentEvent =
  | { type: 'text-delta'; requestId: string; text: string }
  | { type: 'tool-call'; requestId: string; toolCallId: string; toolName: string; input: unknown }
  | { type: 'tool-result'; requestId: string; toolCallId: string; toolName: string; output: unknown }
  | ({ type: 'sql-proposal'; requestId: string; toolCallId: string } & SqlProposal)
  | {
      type: 'sql-executed';
      requestId: string;
      toolCallId: string;
      result: QueryResult;
      // Absent when the chat has "share results with AI" off — no
      // dataframe was ever built for this result (see agent.ts).
      baseline?: DataframeBaseline;
    }
  | { type: 'sql-rejected'; requestId: string; toolCallId: string }
  | { type: 'chart-ready'; requestId: string; toolCallId: string; chart: ChartSpec }
  | { type: 'table-ready'; requestId: string; toolCallId: string; table: TableSpec }
  // The proposeTransfer tool's pause point — same human-in-the-loop shape as
  // 'sql-proposal', but for a batched table/data copy instead of one
  // statement (see main/db/transfer/engine.ts). Only ever emitted when the
  // request carries a `secondary` connection, since a transfer needs two.
  | ({ type: 'transfer-proposal'; requestId: string; toolCallId: string; explanation: string } & TransferConfig)
  | { type: 'transfer-rejected'; requestId: string; toolCallId: string }
  | { type: 'transfer-progress'; requestId: string; toolCallId: string; rowsCopied: number; totalRows: number | null }
  | { type: 'transfer-done'; requestId: string; toolCallId: string; rowsCopied: number; elapsedMs: number }
  | { type: 'error'; requestId: string; message: string }
  | { type: 'done'; requestId: string };
