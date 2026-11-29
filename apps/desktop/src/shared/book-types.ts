// The safety-book contract, shared between main and renderer.
//
// These types started life in renderer/src/lib/agentMode.ts as UI-only
// shapes ("nothing here crosses IPC", said its header). They live here now
// because main builds every one of them: cells are constructed in
// src/main/ai/book/bookAgent.ts as the agent works, streamed over
// `book:event`, and persisted by src/main/db/books.ts.
//
// The organising idea is unchanged: a chat is bound 1:1 to a *book*. The
// chat is the conversation; the book is the record of work. Clearing or
// compacting the conversation never touches the book, and the binding can't
// be re-pointed — which is why Book is nested inside BookSession rather than
// referenced by id from a separate collection.
import type { ChartSpec } from './agent-types';
import type { DriverId } from './driver';
import type { CellValue, SchemaSnapshot } from './types';

// Which kind of book this is, chosen when the book is created and fixed for
// its life. There is deliberately no UI to change it afterwards: the kind
// decides the agent's whole tool set and which cells may exist, so flipping
// it on a book with cells already in it would leave cells no tool can
// re-run. "Start a new book of the other kind" is the supported path.
export type BookKind = 'safety' | 'python';

// How much of a frame ever leaves the main process. The full QueryResult
// stops at src/main/ai/book/bookAgent.ts: it goes straight into Polars and
// is dropped. Only this head survives to cross IPC, render in the book, and
// land in books.json — which is what keeps a 30-cell book a few KB instead
// of 30 x 10,000 rows.
//
// Deliberately different from normal SQL mode, where the renderer runs the
// query itself and legitimately owns the whole result for the results panel.
export interface FramePreview {
  // The shown columns only — the first PREVIEW_COLS of the frame. A wide
  // frame can't render cleanly at any window width, so the rest are elided
  // and flagged rather than overflowed.
  columns: string[];
  rows: CellValue[][];
  // The real shape of the frame behind the preview, not of `rows`/`columns`.
  totalRows: number;
  totalCols: number;
  moreColumns: boolean;
  // The SQL behind this frame hit MAX_RESULT_ROWS (src/main/db/query.ts), so
  // even totalRows describes only the capped slice.
  truncated: boolean;
}

// A named Polars frame the agent has in scope. Unlike normal chat mode's
// auto-numbered q1/q2 frames, book frames are named by the agent from
// context ("churned", "regional") — those names are the variables the book's
// cells refer to each other by.
export interface DataframeRef {
  name: string;
  rows: number;
  cols: number;
  // The frame's column names. Needed by the renderer so an op block's
  // column dropdowns can offer what the frame actually has rather than a
  // free-text field the user can typo. Derived in main from
  // listDataframeNames, like the rest of this shape.
  columns: string[];
  // Emitted by the most recent cell — highlighted in the in-scope bar so the
  // user can see what just appeared.
  fresh?: boolean;
}

// 'awaiting-approval' means the statement is NOT SELECT-shaped and has never
// touched the database. SELECT-shaped SQL never enters this state: it runs
// on sight, which is the whole safety trade in book mode — the gate is on
// the statement's shape, not on every execution.
// 'idle': written (by the user) but never run.
export type SqlCellStatus = 'idle' | 'awaiting-approval' | 'running' | 'ok' | 'error' | 'rejected';

// 'idle' is a block the user added by hand and hasn't finished configuring
// or run yet — it reads as unfinished rather than broken. An agent-authored
// cell never starts here: the agent supplies every operand at once.
export type ToolCellStatus = 'idle' | 'running' | 'ok' | 'error';

// 'idle' means the code has never been run (or was edited since it last
// ran) — unlike a SQL cell, nothing here runs on sight. See PythonCell.
export type PythonCellStatus = 'idle' | 'running' | 'ok' | 'error';

// Every cell carries this. `stale` is set when the user hand-edits a cell,
// and propagates to every downstream cell through the frame-name graph (see
// markStaleFrom in src/main/ai/book/runner.ts). Nothing re-runs on an edit —
// the agent is told about it on its next turn and asks the user first.
interface CellBase {
  id: string;
  stale?: boolean;
}

export interface MarkdownCell extends CellBase {
  kind: 'markdown';
  author: 'agent' | 'user';
  source: string;
}

export interface SqlCell extends CellBase {
  kind: 'sql';
  author: 'agent' | 'user';
  sql: string;
  // The named variable this SELECT reads into — chosen by the agent from
  // context, and the handle every downstream cell uses to refer to it.
  frameName: string;
  // Which connection this ran (or would run) against, e.g. "postgres · prod".
  sourceLabel: string;
  status: SqlCellStatus;
  readOnly: boolean;
  // Set when the statement can't auto-run (not verified read-only, auto-run
  // turned off, or the database can't enforce read-only). The cell shows an
  // approval bar; Run all stops here rather than running it.
  approvalRequired?: boolean;
  // A replacement statement the AI proposed via update_cell, waiting for
  // approval. `sql` keeps the current statement until it's approved, so
  // rejecting leaves the cell exactly as it was.
  proposedSql?: string;
  // Why the approval is needed, for the approval bar.
  approvalReason?: string;
  elapsedMs?: number;
  preview?: FramePreview;
  emits?: DataframeRef;
  error?: string;
}

// A tool cell is NOT free-form nodejs-polars code. The agent picks one of a
// fixed set of tools and supplies arguments — that's the whole surface area
// it has over the dataframes, and the reason no code is ever written.
export interface ToolCell extends CellBase {
  kind: 'tool';
  // Both are possible now that op blocks are user-addable. The agent still
  // writes most of them; a user-authored one starts empty and 'idle'.
  author: 'agent' | 'user';
  toolName: string;
  // The validated tool input, kept verbatim so Run all can replay the cell
  // without a model in the loop.
  input: Record<string, unknown>;
  // Frame names this cell reads. Together with `emits.name` this is the
  // entire dependency graph: no SQL or expression parsing required.
  inputs: string[];
  status: ToolCellStatus;
  preview?: FramePreview;
  emits?: DataframeRef;
  error?: string;
}

export interface ChartCell extends CellBase {
  kind: 'chart';
  author: 'agent' | 'user';
  toolName: string;
  // Absent while the block is 'idle': a chart the user has just added has no
  // operands yet, so there is nothing to render. Present for every chart the
  // agent produced, which is why it was non-optional before blocks became
  // user-addable.
  chart?: ChartSpec;
  caption: string;
  sourceFrame: string;
  input: Record<string, unknown>;
  status: ToolCellStatus;
  error?: string;
}

// Only a python book holds these — a safety book has no tool that can
// produce one, and BookWriter refuses one outright.
//
// A Python cell runs in its own local Jupyter kernel (main/notebook/*, the
// same real @jupyterlab/services client the standalone AI-proposed notebook
// feature uses) — one kernel per book, shared across its cells so state
// (imports, variables) persists between runs the way a real notebook's does.
//
// The agent writes code into one via `write_python`, but execution is
// exclusively a user action — clicking Run on the cell — never automatic on
// the agent's turn, and never on Run all, which python books don't have at
// all (see BOOK_PROFILES.supportsRunAll). Nothing in main can execute a
// Python cell; the only path runs from PythonCell.tsx through
// notebook/kernelClient.ts, and its result comes back over
// books:recordCellResult rather than through the agent loop.
//
// That split is what lets the user get real code out of the app while
// leaving the safety book's "no escape hatch" argument
// (main/ai/book/tools/safetyTools.ts) true for every tool it has: the agent
// can draft code, but nothing except a human click ever runs it.
export interface PythonCell extends CellBase {
  kind: 'python';
  author: 'agent' | 'user';
  code: string;
  status: PythonCellStatus;
  stdout?: string;
  stderr?: string;
  textResult?: string;
  // Base64 PNG data, no `data:` prefix — same shape as the standalone
  // notebook feature's CellOutput (main/notebook/kernelClient.ts).
  images?: string[];
  // Rich HTML repr (pandas DataFrames), shown in a sandboxed iframe.
  html?: string;
  error?: { ename: string; evalue: string; traceback: string[] };
  executionCount?: number;
  truncated?: boolean;
}

// Cells split by the kind of book allowed to hold them. Markdown is the one
// kind both share — it is framing, not work, so it belongs everywhere.
//
// `BookCell` keeps its full membership so storage (books.ts), IPC
// (BookAgentEvent), and the renderer's reducer need no signature changes.
// The per-kind unions are what a BookProfile advertises and what
// BookWriter's guard enforces — see main/ai/book/profiles/BookProfile.ts.
export type SafetyBookCell = MarkdownCell | SqlCell | ToolCell | ChartCell;
export type PythonBookCell = MarkdownCell | PythonCell;
export type BookCell = SafetyBookCell | PythonBookCell;

export interface Book {
  id: string;
  cells: BookCell[];
  // Derived in main from listDataframeNames(sessionId) and pushed as a
  // 'frames-changed' event — never edited by the renderer, so it can't drift
  // out of sync with what the sandbox actually holds.
  frames: DataframeRef[];
}

// The chat thread is a *summary* view: what the agent looked at, what it
// decided, and which cells it wrote. The detail lives in the book. That's
// why this is its own union rather than a reuse of shared/types.ts's
// ChatPart, whose inline SQL proposals and inline charts map to cells here
// instead — the book chat deliberately renders no graphs or diagrams.
export type BookThreadPart =
  | { type: 'ask'; text: string }
  | { type: 'trace'; lines: { label: string; value: string }[] }
  | { type: 'say'; text: string }
  | { type: 'calls'; calls: TraceCall[] }
  | { type: 'error'; message: string };

export interface TraceCall {
  toolName: string;
  // A one-line human summary. Never the arguments and never the output —
  // those belong to the cell, which is where the user goes to see them.
  summary: string;
  // The cell this call produced — clicking the row reveals it in the book,
  // which is what ties the two panes together.
  cellId: string;
  ok: boolean;
}

// Real token accounting, unlike the scaffold's hardcoded 41k/128k. `used`
// accumulates streamText's totalUsage across a turn; `limit` comes from the
// active model's contextWindow in shared/aiModels.ts.
export interface BookContextUsage {
  used: number;
  limit: number;
}

export interface BookSession {
  id: string;
  title: string;
  // Set at creation, never changed. Main reads this from the persisted
  // session rather than trusting AskBookRequest, so the renderer cannot ask
  // for a tool set the book isn't entitled to.
  kind: BookKind;
  book: Book;
  thread: BookThreadPart[];
  context: BookContextUsage;
  createdAt: string;
  updatedAt: string;
  // The connection this book runs its SQL/dataframe tools against, set via
  // AgentRail's Sources list (double-click a source to bind it). null means
  // "not yet bound" — App.tsx falls back to whatever connection the rest of
  // the app is on, so an unbound book behaves exactly as books always have.
  connectionId: string | null;
}

// What actually lands in books.json. Frames are omitted on purpose: they're
// in-memory Polars frames, and rebuilding them is exactly what Run all is
// for. `context` is omitted too — the model message history it counts is
// also in-memory, so a reloaded book starts a fresh conversation against an
// intact book.
export interface PersistedBookSession {
  id: string;
  title: string;
  // Absent in files written before books had kinds — defaulted to 'safety'
  // on load, which is what every book that predates this field was.
  kind: BookKind;
  book: Omit<Book, 'frames'>;
  thread: BookThreadPart[];
  createdAt: string;
  updatedAt: string;
  connectionId: string | null;
}

// 'agent' runs the full loop and writes cells; 'ask' answers without
// touching the book. Surfaced as the segmented control in the composer.
export type BookComposerMode = 'agent' | 'ask';

// Renderer -> main, starting one turn. Unlike AskAgentRequest there's no
// `history` field: book mode keeps the real ModelMessage conversation in
// main (see src/main/ai/book/session.ts) rather than having the renderer
// rebuild a prose summary of it each turn.
export interface AskBookRequest {
  requestId: string;
  sessionId: string;
  question: string;
  // Absent when the user has the "Share schema with AI" toggle off. Since
  // schema is only ever sent on a book session's first turn (see
  // runBookAgent's isFirstTurn), the toggle's value at that moment is what
  // sticks for the rest of the conversation — flipping it later has no
  // effect until the conversation is cleared or a new book is started.
  schema?: SchemaSnapshot;
  driver: DriverId;
  // Book mode runs its own SQL in main, so it needs to know which pool to
  // run it against — the same active connection the SQL editor uses.
  connectionId: string;
  // Display label for SQL cells, e.g. "postgres · prod".
  sourceLabel: string;
  // 'agent' gets the full tool set (run_sql, derive_*, write_markdown,
  // update_cell — everything that can write a cell) plus the read-only
  // df_* inspection tools. 'ask' gets only the read-only df_* tools: it can
  // look at frames already in the book but cannot query, derive, chart, or
  // annotate — see runBookAgent in main/ai/book/bookAgent.ts.
  mode: BookComposerMode;
}

// Pushed main -> renderer over the `book:event` channel. Note what is NOT
// here: no raw tool-call/tool-result pass-through, and no chart spec outside
// a cell. Tool activity reaches the chat only as a 'calls' thread part
// (name + one-line summary + a cell to jump to), while the full call becomes
// a cell in the book. That split is the "tool calls shown on the frontend,
// but not in the chat" rule, enforced by the event vocabulary itself.
export type BookAgentEvent =
  | { type: 'text-delta'; sessionId: string; requestId: string; text: string }
  | { type: 'thread-part'; sessionId: string; requestId: string; part: BookThreadPart }
  | { type: 'cell-added'; sessionId: string; requestId: string; cell: BookCell; afterCellId?: string }
  | { type: 'cells-reordered'; sessionId: string; requestId: string; cellIds: string[] }
  | {
      type: 'cell-updated';
      sessionId: string;
      requestId: string;
      cellId: string;
      patch: Partial<BookCell>;
    }
  | { type: 'frames-changed'; sessionId: string; requestId: string; frames: DataframeRef[] }
  | {
      type: 'approval-required';
      sessionId: string;
      requestId: string;
      cellId: string;
      toolCallId: string;
      sql: string;
    }
  | { type: 'usage'; sessionId: string; requestId: string; context: BookContextUsage }
  | { type: 'title'; sessionId: string; requestId: string; title: string }
  | { type: 'error'; sessionId: string; requestId: string; message: string }
  | { type: 'done'; sessionId: string; requestId: string };

// Renderer -> main, over a fire-and-forget channel, resolving the pause that
// a non-SELECT statement created. Mirrors SqlApprovalResponse in
// agent-types.ts, minus the result: main runs the SQL in book mode, so the
// renderer only ever sends the decision.
export interface BookApprovalResponse {
  requestId: string;
  toolCallId: string;
  approved: boolean;
  // The user may edit the statement in the cell before approving it.
  sql?: string;
}

// The tool-vocabulary size moved to BOOK_PROFILES in ./bookProfiles.ts once
// it stopped being one number: each kind has its own tool set, and a single
// constant could only ever describe one of them.

// What a Run all reports back. `skipped` is never empty by accident: it
// holds the non-SELECT cells Run all deliberately refused to execute, so the
// UI can say why rather than silently doing nothing to them.
export interface RunAllOutcome {
  ran: number;
  failed: number;
  skipped: { cellId: string; reason: string }[];
  // Run all stops at the first failure or approval gate, because every cell
  // after it may read that cell's frame.
  stoppedAt?: { cellId: string; reason: string };
}

// Cell numbering is positional, not stored — inserting or deleting shouldn't
// leave gaps in what the user sees, and the chat's "cell 3" references
// resolve through cellId anyway.
export function cellNumber(cells: BookCell[], cellId: string): number {
  return cells.findIndex((c) => c.id === cellId) + 1;
}

export function frameLabel(frame: DataframeRef): string {
  return `${frame.rows.toLocaleString()} × ${frame.cols}`;
}

// The line under a cell's table. Says what was elided, in both dimensions —
// a reader who can't tell 5 rows from 5-of-10,000 will draw wrong
// conclusions from the preview, and a hidden column is just as misleading as
// a hidden row.
export function previewSummary(preview: FramePreview): string {
  const rows =
    preview.totalRows > preview.rows.length
      ? `head ${preview.rows.length} of ${preview.totalRows.toLocaleString()}${preview.truncated ? '+' : ''} rows`
      : `${preview.totalRows.toLocaleString()} row${preview.totalRows === 1 ? '' : 's'}`;

  const cols = preview.moreColumns
    ? ` · ${preview.columns.length} of ${preview.totalCols} columns`
    : '';

  return rows + cols;
}

// A chat and its book share one name now — there is no independent
// book.name field to drift out of sync with the title it's always shown
// next to. This is the one place that turns a title into the book's file
// name, so main (export default filename) and the renderer (the few spots
// that still want to say "your book file", not just "this chat") can't
// derive it two different ways.
export function bookFileName(title: string): string {
  const slug = title
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return `${slug || 'untitled'}.book`;
}
