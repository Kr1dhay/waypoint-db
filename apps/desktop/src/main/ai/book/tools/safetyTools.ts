// The safety book's fixed tool vocabulary. This is the entire surface area
// the agent has over a safety book's operations (frames, cells) — there is no
// expression evaluator, no code path of any kind, and no way for the agent's
// own turn to touch a database or a filesystem beyond `run_sql`'s
// SELECT-or-approve rule. Everything the agent can do here is one of these
// named operations with validated arguments, and every call lands in the
// book as an inspectable cell.
//
// `write_python` used to live here, and its presence was the one hole in
// that argument. It moved to ./pythonTools.ts when books split by kind: a
// safety book now genuinely has no way to produce code, and a book that
// wants code is a python book.
//
// Split by who executes:
//   - `run_sql` has NO execute — it pauses the loop so SafetyBookProfile can
//     decide between auto-running a SELECT and asking the user to approve a
//     write. See runModelLoop's onPausableCall in ../../loop.ts.
//   - the derive_* tools below execute immediately and write a new named
//     frame into the same session-scoped Polars store the chat agent uses
//     (../../dataframe.ts) — no duplicate store, no second copy of the toolkit.
//   - the read-only df_*/chart tools are reused verbatim from ../../tools.ts
//     and ../../chartTools.ts; the profile assembles them alongside these.
import { tool } from 'ai';
import { z } from 'zod';
import { putDataframe, safeExecute } from '../../dataframe';
import { computeDerive, DERIVE_SCHEMAS, outputNameParam, type DeriveToolName } from '../deriveOps';
import { writeMarkdown } from './sharedBookTools';

export { MAX_DERIVED_FRAME_ROWS } from '../deriveOps';

// The propose-only SQL tool. No `execute`: that absence is what makes this a
// pause point in the AI SDK's tool loop, exactly like proposeSql in normal
// chat mode. Unlike that one, most calls here resolve without ever reaching
// the user — see resolveSqlCall in bookAgent.ts.
export const runSql = tool({
  description:
    "Run a SQL query against the connected database and read its result into a named frame. Write read-only SELECT statements. A verified read-only query may run immediately; anything else waits for the user to approve it. You receive a summary of the resulting frame (row count, column types, value counts) as this tool's result.",
  inputSchema: z.object({
    sql: z.string().describe('The SQL statement to run'),
    frameName: outputNameParam,
    explanation: z.string().describe('One sentence on what this query returns and why'),
  }),
});

// Every derive tool funnels through computeDerive (../deriveOps.ts), the same
// validated path replay uses, then stores the frame and hands back only its
// shape. The model never sees rows here.
function deriveTool(sessionId: string, name: DeriveToolName, description: string) {
  return tool({
    description,
    inputSchema: DERIVE_SCHEMAS[name],
    execute: async (input: Record<string, unknown>) =>
      safeExecute(() => {
        const df = computeDerive(sessionId, name, input);
        const outputName = String(input.outputName);
        putDataframe(sessionId, outputName, df);
        return { frame: outputName, rows: df.height, cols: df.width, columns: df.columns };
      }),
  });
}

export function createBookTools(sessionId: string) {
  const deriveFilter = deriveTool(
    sessionId,
    'derive_filter',
    'Filter a frame to the rows matching a column/operator/value condition, and store the result as a new named frame.',
  );
  const deriveGroupAgg = deriveTool(
    sessionId,
    'derive_group_agg',
    'Group a frame by one or more columns, compute one or more aggregates per group, and store the result as a new named frame. This is the right way to shape a frame for a bar or pie chart.',
  );
  const deriveJoin = deriveTool(
    sessionId,
    'derive_join',
    'Join two frames on one or more shared key columns and store the result as a new named frame. Join on a key you have confirmed is selective: a join on a low-cardinality column multiplies rows and is refused if the result would be too large.',
  );
  const deriveSelect = deriveTool(
    sessionId,
    'derive_select',
    "Keep a subset of a frame's columns (optionally sorted, optionally limited to the top N rows) and store the result as a new named frame. Use this to narrow a wide frame before charting or displaying it.",
  );

  const updateCell = tool({
    description:
      'Replace the SQL of an existing SQL cell and re-run it, keeping its position in the book. Prefer this over adding a near-duplicate cell whenever you are correcting or refining a step you already wrote.',
    inputSchema: z.object({
      cellId: z.string().describe('Id of the SQL cell to update'),
      sql: z.string().describe('The corrected SQL'),
      explanation: z.string().describe('One sentence on what changed and why'),
    }),
    // No execute — same reason as write_markdown, plus this one re-runs SQL,
    // so it goes through the identical SELECT-vs-approval decision.
  });

  return {
    derive_filter: deriveFilter,
    derive_group_agg: deriveGroupAgg,
    derive_join: deriveJoin,
    derive_select: deriveSelect,
    // Shared with the python book — one definition, both kinds. See
    // ./sharedBookTools.ts.
    write_markdown: writeMarkdown,
    update_cell: updateCell,
  };
}

// Names of the tools above that create or replace a frame. bookAgent.ts uses
// this to decide whether a completed tool call should refresh the in-scope
// frame list.
export const deriveToolNames = new Set(['derive_filter', 'derive_group_agg', 'derive_join', 'derive_select']);

// The tools that pause the loop rather than executing inline.
export const pausableSafetyToolNames = new Set(['run_sql', 'write_markdown', 'update_cell']);
