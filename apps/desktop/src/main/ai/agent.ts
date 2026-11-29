// The core AI-loop redesign: AI drafts SQL -> user approves -> SQL executes
// -> AI inspects the result via the dataframe sandbox -> repeats if needed.
// This replaces the old single-shot generate_sql contract entirely.
//
// Implementation follows the AI SDK's "manual agent loop" pattern: the
// df_* tools all have `execute`, so streamText auto-runs and streams them
// within a single call (multi-step, via stopWhen). `proposeSql` has no
// `execute` — that's what pauses the loop. When streamText's internal
// multi-step loop hits a tool call it can't auto-resolve, it stops and
// returns finishReason 'tool-calls' with that call left pending; something
// then has to wait for the user to accept or reject it (see
// handleAcceptSql/handleRejectSql in App.tsx — the SQL is auto-inserted into
// the editor, locked, the moment it's proposed). Accept feeds the
// already-executed result back in as that tool call's result and starts a
// fresh streamText call to let the model continue; reject ends the turn
// immediately instead of looping.
//
// That "something" is runModelLoop in ./loop.ts, which owns the streaming
// pump and the tool_use/tool_result invariant for BOTH agent modes. This
// file is now just normal chat mode's answers to its policy hooks: forward
// every tool event to the transcript, pause on proposeSql, and let the
// *renderer* execute approved SQL. Safety books (./book/bookAgent.ts) answer
// all three differently on the same kernel. Notebook generation (Python
// cells) is agent-mode-only, via the book's own write_python tool
// (./book/tools/pythonTools.ts) — this loop has no notebook tool at all.
//
// proposeTransfer (only offered when request.secondary exists) is the one
// exception to "the renderer executes approved work": a table/data transfer
// is a batched, possibly long-running copy (see ../db/transfer/engine.ts),
// not a single statement the renderer's own execute() can run in one shot —
// so main runs it directly once approved and streams its own progress
// events, the same engine the dedicated (non-AI) Transfer UI uses.
import { tool, type JSONValue, type ModelMessage, type TypedToolCall } from 'ai';
import { z } from 'zod';
import { isReadOnlySql } from '../../shared/sqlSafety';
import type {
  AgentEvent,
  AskAgentRequest,
  SqlApprovalResponse,
  SqlProposal,
  TransferApprovalResponse,
} from '../../shared/agent-types';
import type { TransferConfig } from '../../shared/transfer-types';
import { runTransfer } from '../db/transfer/engine';
import { clearDataframe, computeBaseline, setDataframeFromQueryResult } from './dataframe';
import { chatSharesResults } from '../db/chats';
import { runModelLoop, type PausableOutcome, type PushToolResult } from './loop';
import { buildHistoryContext, buildLastResultContext, buildSchemaContext, buildSystemPrompt } from './prompt';
import { createDataframeTools } from './tools';
import { chartToolNames, createChartTools, takeLastChartSpec } from './chartTools';
import { tableToolNames, createTableTools, takeLastTableSpec } from './tableTool';


// A large literal multi-row INSERT is the tell-tale shape of the model
// hand-rolling a table copy through proposeSql instead of using
// proposeTransfer — e.g. it read a table with a prior proposeSql SELECT,
// then tries to retype every row it saw as a second proposeSql INSERT.
// That doesn't scale (every row round-trips through the model's own output
// tokens) and proposeTransfer exists specifically so it never has to: see
// handleSqlCall's bulk-insert guard below, which catches this shape before
// it ever reaches the user for approval and bounces the model back to the
// batched, non-LLM-driven copy engine instead.
//
// Counts top-level parenthesized VALUES groups by tracking paren depth
// (ignoring parens inside string literals) rather than a naive
// `),\s*\(` regex split, so a value like `TO_DATE('...', 'YYYY-MM-DD')`
// inside a row doesn't get miscounted as an extra row boundary.
function countInsertValueTuples(sql: string): number {
  const valuesMatch = /INSERT\s+INTO[\s\S]*?\bVALUES\b/i.exec(sql);
  if (!valuesMatch) return 0;

  let depth = 0;
  let tuples = 0;
  let inString = false;
  for (let i = valuesMatch.index + valuesMatch[0].length; i < sql.length; i++) {
    const ch = sql[i];
    if (inString) {
      if (ch === "'" && sql[i + 1] === "'") {
        i++; // escaped '' inside a string literal — not the closing quote
        continue;
      }
      if (ch === "'") inString = false;
      continue;
    }
    if (ch === "'") {
      inString = true;
    } else if (ch === '(') {
      depth++;
    } else if (ch === ')') {
      depth--;
      if (depth === 0) tuples++;
    } else if (depth === 0 && ch === ';') {
      break; // end of this statement — a second statement's parens don't count
    }
  }
  return tuples;
}

// Above this many literal rows in one INSERT, it's a table copy, not a
// one-off write — small enough that a genuine "insert these dozen rows the
// user typed" request still goes through untouched, large enough to catch
// any real attempt to retype a table's contents row by row.
const BULK_INSERT_ROW_THRESHOLD = 20;

export type EmitFn = (event: AgentEvent) => void;
export type WaitForApprovalFn = (
  requestId: string,
  toolCallId: string,
  proposal: SqlProposal,
) => Promise<SqlApprovalResponse>;
// Same shape as WaitForApprovalFn, for the proposeTransfer tool — no
// `proposal` argument, since the proposal itself is already fully described
// by the emitted 'transfer-proposal' event (TransferConfig has no equivalent
// of SqlProposal's `sql` text that would need carrying separately).
export type WaitForApprovalTransferFn = (requestId: string, toolCallId: string) => Promise<TransferApprovalResponse>;

export async function runAgentLoop(
  request: AskAgentRequest,
  emit: EmitFn,
  waitForApproval: WaitForApprovalFn,
  waitForApprovalTransfer?: WaitForApprovalTransferFn,
  abortSignal?: AbortSignal,
): Promise<void> {
  const { requestId, sessionId, question, schema, history, lastResult, driver } = request;

  const proposeSql = tool({
    description:
      "Propose a SQL query to run against the connected database. The user must explicitly approve it before it executes. You'll receive the query result and an automatic dataframe baseline as this tool's result once approved, or a denial notice if the user declines.",
    inputSchema: z.object({
      sql: z.string().describe('The SQL statement to run'),
      explanation: z.string().describe('One or two sentences on what this query does and why'),
      target: z
        .enum(['primary', 'secondary'])
        .optional()
        .describe(
          request.secondary
            ? 'Which connection this query runs against. "primary" is Connection A (the schema described first). "secondary" is Connection B — use it only for SQL meant to run on that second connection (e.g. the write half of a migration). Match the SQL dialect to whichever one you pick. Omit to default to "primary".'
            : 'Always omit this — there is only one connection available.',
        ),
    }),
    // No `execute` on purpose — see the file header. This is what makes the
    // tool call a human-in-the-loop pause point.
  });

  // Always defined (never conditionally spread into `tools` below) so the
  // object literal's inferred type stays one stable shape instead of a
  // TOOLS-with-an-optional-key type that TypedToolCall can't narrow cleanly
  // — same reason proposeSql itself is always defined. Availability without
  // a real second connection is gated the same way proposeSql's own
  // `target` field already is: through the description text plus
  // handleTransferCall's own runtime guard below, not by omitting the tool.
  const proposeTransfer = tool({
    description: request.secondary
      ? "Propose copying a table's rows from one connection to the other (Connection A <-> Connection B). The user must explicitly approve it before anything runs, and sees live row-count progress while it's copying. Use this instead of proposeSql to actually move table data between the two connections — proposeSql's INSERT statements don't scale past a handful of rows, this tool batches the whole copy itself."
      : 'Do not call this tool — there is only one connection available, and a transfer needs two.',
    inputSchema: z.object({
      direction: z
        .enum(['a-to-b', 'b-to-a'])
        .describe('Which connection is the source and which is the destination for this copy.'),
      sourceTable: z.string().describe('The table to copy from, in the source connection.'),
      destTable: z
        .string()
        .describe('The table to copy into, in the destination connection. May be the same name or a new one.'),
      createTableIfNotExists: z
        .boolean()
        .describe(
          "Whether to create the destination table (inferring column types from the source table) if it doesn't already exist. If false and the table is missing, the transfer fails instead.",
        ),
      whereClause: z
        .string()
        .optional()
        .describe('Optional raw SQL boolean expression (no leading WHERE) to copy only a subset of rows. Omit to copy the whole table.'),
      explanation: z.string().describe('One or two sentences on what this transfer does and why.'),
    }),
    // No `execute` — same human-in-the-loop pause point as proposeSql.
  });

  const tools = {
    ...createDataframeTools(sessionId),
    ...createChartTools(sessionId),
    ...createTableTools(sessionId),
    proposeSql,
    proposeTransfer,
  };

  type ProposeSqlCall = Extract<TypedToolCall<typeof tools>, { toolName: 'proposeSql' }>;
  const isProposeSqlCall = (call: TypedToolCall<typeof tools>): call is ProposeSqlCall =>
    call.toolName === 'proposeSql';

  type ProposeTransferCall = Extract<TypedToolCall<typeof tools>, { toolName: 'proposeTransfer' }>;
  const isProposeTransferCall = (call: TypedToolCall<typeof tools>): call is ProposeTransferCall =>
    call.toolName === 'proposeTransfer';

  // driver never changes across the propose->approve->continue
  // round-trips of the `for (;;)` loop below, but buildSystemPrompt()
  // interpolates a multi-KB template string — compute it once per request
  // instead of once per loop iteration.
  const systemPrompt = buildSystemPrompt(driver, request.secondary?.driver);

  const messages: ModelMessage[] = [
    {
      role: 'user',
      content: [
        buildSchemaContext(schema, driver, request.secondary),
        buildHistoryContext(history),
        buildLastResultContext(lastResult),
        `User question: ${question}`,
      ]
        .filter((section) => section.length > 0)
        .join('\n\n'),
    },
  ];

  // Resolves one paused proposeSql call: emit the proposal, block on the
  // user's decision, then hand the outcome back to the model as this tool
  // call's result. Extracted from the old inline `for (const pending of
  // pendingCalls)` body unchanged — only the "who drives the loop" plumbing
  // moved to loop.ts.
  const handleSqlCall = async (
    pendingProposal: ProposeSqlCall,
    push: PushToolResult,
  ): Promise<PausableOutcome> => {
    const input = pendingProposal.input;

    // Bounces a hand-rolled table copy (a large literal multi-row INSERT)
    // back to the model before it ever reaches the user — only when a
    // second connection actually exists to copy between (see
    // BULK_INSERT_ROW_THRESHOLD's own comment), so a single-connection
    // conversation's genuine bulk-insert requests are never touched by
    // this. No sql-proposal event is emitted and the user never sees this
    // rejected attempt — it's resolved entirely between this turn and the
    // model, which should retry with proposeTransfer instead.
    if (request.secondary) {
      const bulkRows = countInsertValueTuples(input.sql);
      if (bulkRows > BULK_INSERT_ROW_THRESHOLD) {
        const message = `This INSERT writes ${bulkRows} literal rows — that reads like a table copy, not a one-off write. Use the proposeTransfer tool instead: it copies the table directly (any number of rows) without you having to read and retype its contents. If this really is user-authored data rather than a copy of an existing table, split it into batches of ${BULK_INSERT_ROW_THRESHOLD} rows or fewer per proposeSql call.`;
        push(pendingProposal.toolCallId, 'proposeSql', { type: 'error-text', value: message });
        return 'continue';
      }
    }

    // Never honor 'secondary' unless the request actually carries a
    // secondary connection — guards against a model hallucinating a target
    // that doesn't exist for this conversation.
    const target = input.target === 'secondary' && request.secondary ? 'secondary' : 'primary';
    const proposal: SqlProposal = {
      sql: input.sql,
      explanation: input.explanation,
      readOnly: isReadOnlySql(input.sql),
      target,
    };

    emit({ type: 'sql-proposal', requestId, toolCallId: pendingProposal.toolCallId, ...proposal });

    // Blocks until the renderer sends back an approve/edit/reject decision
    // over ipcMain.on('ai:approveSql', ...) — see src/main/ipc.ts, which
    // supplies this callback.
    const approval = await waitForApproval(requestId, pendingProposal.toolCallId, proposal);

    if (!approval.approved) {
      // Reject stops the turn outright — no further model calls, no
      // follow-up attempt. The rejected SQL stays visible in the editor (now
      // editable again) but the conversation just ends here. See loop.ts's
      // PausableOutcome for why a rejection must end the whole turn and not
      // just this one call.
      emit({ type: 'sql-rejected', requestId, toolCallId: pendingProposal.toolCallId });
      return 'end-turn';
    }

    // By the time this resolves, the renderer has already run the SQL itself
    // (via the same path as a manually-typed query — see handleAcceptSql in
    // App.tsx) and is handing back the outcome. Main never executes SQL for
    // AI proposals itself; this is what lets the SQL sit in the user's real
    // editor between proposal and execution.
    if (approval.error) {
      emit({ type: 'error', requestId, message: approval.error });
      push(pendingProposal.toolCallId, 'proposeSql', { type: 'error-text', value: approval.error });
      return 'continue';
    }

    if (!approval.result) {
      // Should never happen — the renderer always sends `error` or `result`
      // when `approved` is true — but every tool_use MUST get a matching
      // tool_result before the next API call regardless. Guard the invariant
      // explicitly rather than trusting the renderer to uphold it.
      emit({ type: 'error', requestId, message: 'No result or error was reported for this query.' });
      push(pendingProposal.toolCallId, 'proposeSql', {
        type: 'error-text',
        value: 'No result or error was reported for this query.',
      });
      return 'continue';
    }

    const queryResult = approval.result;

    // Per-chat and fixed once the chat exists — read from the stored chat
    // (sessionId is the chat id), not from anything the approval carries.
    if (chatSharesResults(sessionId)) {
      // setDataframeFromQueryResult makes a *separate* copy for the AI — the
      // renderer's own copy (already shown in the results panel) never
      // shares state with this one. Tagged with which connection it actually
      // ran against, so df_list/chart tools can tell a migration's two
      // halves apart.
      const df = setDataframeFromQueryResult(queryResult, sessionId, undefined, proposal.target);
      const baseline = computeBaseline(df, queryResult.truncated);

      emit({
        type: 'sql-executed',
        requestId,
        toolCallId: pendingProposal.toolCallId,
        result: queryResult,
        baseline,
      });

      // DataframeBaseline is plain JSON-serializable data (numbers, strings,
      // booleans, nested arrays/objects) — this cast just tells TS that,
      // since JSONValue can't be inferred from a domain type automatically.
      push(pendingProposal.toolCallId, 'proposeSql', {
        type: 'json',
        value: baseline as unknown as JSONValue,
      });
      return 'continue';
    }

    // Result sharing is off for this chat: clear the sandbox so a frame from an earlier
    // *shared* query can't be read through df_* or chart tools, and tell the
    // model outright that it's in privacy mode — otherwise it discovers the
    // boundary by failing tool calls instead of explaining it to the user.
    // The model already has every real column's type from the schema
    // context, so metadata here is just row/column shape.
    clearDataframe(sessionId);
    const metadata = {
      rowCount: queryResult.rowCount,
      elapsedMs: queryResult.elapsedMs,
      columns: queryResult.columns,
      truncated: queryResult.truncated,
      resultSharing: 'off',
      notice:
        'This chat was started with "Share results with AI" turned OFF. You have received only the row count and column names — no cell values, and no dataframe was built, so df_* and chart tools will fail and must not be called. Tell the user plainly that you cannot see the result values because sharing is off for this chat, and that the setting is chosen when a chat starts: they can start a new chat with sharing on if they want you to analyze the data.',
    };

    emit({
      type: 'sql-executed',
      requestId,
      toolCallId: pendingProposal.toolCallId,
      result: queryResult,
    });

    push(pendingProposal.toolCallId, 'proposeSql', {
      type: 'json',
      value: metadata as unknown as JSONValue,
    });
    return 'continue';
  };

  // Resolves one paused proposeTransfer call. Unlike handleSqlCall, main
  // runs the whole batched copy itself the moment it's approved (see
  // main/db/transfer/engine.ts) instead of waiting on the renderer to hand
  // back a result — a transfer isn't a single statement the renderer's own
  // execute() can run in one shot, and its live progress needs to keep
  // streaming into the chat while it's mid-copy.
  const handleTransferCall = async (
    pendingProposal: ProposeTransferCall,
    push: PushToolResult,
  ): Promise<PausableOutcome> => {
    const input = pendingProposal.input;

    // Guaranteed non-null in practice — proposeTransfer only ever exists in
    // `tools` when request.secondary is set (see its definition above) — but
    // guarded explicitly anyway, same defensive posture as handleSqlCall's
    // target check.
    if (!request.secondary) {
      const message = 'No Connection B is designated for this conversation.';
      emit({ type: 'error', requestId, message });
      push(pendingProposal.toolCallId, 'proposeTransfer', { type: 'error-text', value: message });
      return 'continue';
    }

    const config: TransferConfig =
      input.direction === 'a-to-b'
        ? {
            sourceConnectionId: request.connectionId,
            sourceTable: input.sourceTable,
            destConnectionId: request.secondary.connectionId,
            destTable: input.destTable,
            createTableIfNotExists: input.createTableIfNotExists,
            whereClause: input.whereClause,
          }
        : {
            sourceConnectionId: request.secondary.connectionId,
            sourceTable: input.sourceTable,
            destConnectionId: request.connectionId,
            destTable: input.destTable,
            createTableIfNotExists: input.createTableIfNotExists,
            whereClause: input.whereClause,
          };

    emit({
      type: 'transfer-proposal',
      requestId,
      toolCallId: pendingProposal.toolCallId,
      explanation: input.explanation,
      ...config,
    });

    // Blocks until the renderer sends back an approve/reject decision over
    // ipcMain.on('ai:approveTransfer', ...) — see src/main/ipc.ts.
    const approval = waitForApprovalTransfer
      ? await waitForApprovalTransfer(requestId, pendingProposal.toolCallId)
      : { requestId, toolCallId: pendingProposal.toolCallId, approved: false };

    if (!approval.approved) {
      // Same as a rejected SQL proposal — stops the turn outright rather
      // than trying something else (see loop.ts's PausableOutcome).
      emit({ type: 'transfer-rejected', requestId, toolCallId: pendingProposal.toolCallId });
      return 'end-turn';
    }

    const outcome = await new Promise<
      { ok: true; rowsCopied: number; elapsedMs: number } | { ok: false; message: string }
    >((resolve) => {
      void runTransfer(pendingProposal.toolCallId, config, (transferEvent) => {
        switch (transferEvent.type) {
          case 'progress':
            emit({
              type: 'transfer-progress',
              requestId,
              toolCallId: pendingProposal.toolCallId,
              rowsCopied: transferEvent.rowsCopied,
              totalRows: transferEvent.totalRows,
            });
            break;
          case 'done':
            resolve({ ok: true, rowsCopied: transferEvent.rowsCopied, elapsedMs: transferEvent.elapsedMs });
            break;
          case 'error':
            resolve({ ok: false, message: transferEvent.message });
            break;
          case 'canceled':
            resolve({ ok: false, message: 'The transfer was canceled.' });
            break;
          // 'started'/'table-created' carry nothing this loop needs to relay
          // to the model beyond what the terminal event already will.
          default:
            break;
        }
      });
    });

    if (!outcome.ok) {
      emit({ type: 'error', requestId, message: outcome.message });
      push(pendingProposal.toolCallId, 'proposeTransfer', { type: 'error-text', value: outcome.message });
      return 'continue';
    }

    emit({
      type: 'transfer-done',
      requestId,
      toolCallId: pendingProposal.toolCallId,
      rowsCopied: outcome.rowsCopied,
      elapsedMs: outcome.elapsedMs,
    });

    push(pendingProposal.toolCallId, 'proposeTransfer', {
      type: 'json',
      value: { rowsCopied: outcome.rowsCopied, elapsedMs: outcome.elapsedMs } as unknown as JSONValue,
    });
    return 'continue';
  };

  try {
    const outcome = await runModelLoop({
      systemPrompt,
      tools,
      messages,
      abortSignal,

      // Every text/tool-call/tool-result chunk — from auto-executed df_*
      // tools AND the paused proposeSql call — streams to the renderer as it
      // happens. This is what makes "every tool call visible in real time"
      // true, not just true for the final summary. Book mode deliberately
      // does the opposite with this same hook.
      onChunk: (chunk) => {
        switch (chunk.type) {
          case 'text-delta':
            emit({ type: 'text-delta', requestId, text: chunk.text });
            break;
          case 'tool-call':
            emit({
              type: 'tool-call',
              requestId,
              toolCallId: chunk.toolCallId,
              toolName: chunk.toolName,
              input: chunk.input,
            });
            break;
          case 'tool-result':
            emit({
              type: 'tool-result',
              requestId,
              toolCallId: chunk.toolCallId,
              toolName: chunk.toolName,
              output: chunk.output,
            });
            // Chart tools return a small model-facing summary from `execute`
            // (see chartTools.ts's file header) but stash the full-
            // resolution ChartSpec separately — pull it back out here, once,
            // purely for the renderer's chart-ready event. Never goes into
            // `messages`, so it never re-enters the model's own context.
            if (chartToolNames.has(chunk.toolName)) {
              const chart = takeLastChartSpec(sessionId, chunk.toolCallId);
              if (chart) {
                emit({ type: 'chart-ready', requestId, toolCallId: chunk.toolCallId, chart });
              }
            }
            // Same handoff as chart tools, one line up: the table tool's
            // `execute` result is a small summary the model sees; the full
            // TableSpec is stashed separately and only ever reaches the
            // renderer, never re-entering the model's own context.
            if (tableToolNames.has(chunk.toolName)) {
              const table = takeLastTableSpec(sessionId, chunk.toolCallId);
              if (table) {
                emit({ type: 'table-ready', requestId, toolCallId: chunk.toolCallId, table });
              }
            }
            break;
          default:
            break;
        }
      },

      onError: (message) => emit({ type: 'error', requestId, message }),

      isPausable: (call) => isProposeSqlCall(call) || isProposeTransferCall(call),

      onPausableCall: async (call, push) => {
        if (isProposeSqlCall(call)) return handleSqlCall(call, push);
        if (isProposeTransferCall(call)) return handleTransferCall(call, push);
        return 'continue';
      },
    });

    // The provider has no API key configured. Not a startup failure — it
    // surfaces here, in the chat window, the first time the user asks
    // something.
    if (!outcome.ok) {
      emit({ type: 'error', requestId, message: outcome.message });
    }
  } finally {
    emit({ type: 'done', requestId });
  }
}
