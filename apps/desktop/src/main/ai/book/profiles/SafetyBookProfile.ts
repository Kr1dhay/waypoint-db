// The safety book: SQL, named Polars operations, charts, notes. No code.
//
// Its four answers to the policy questions in ./BookProfile.ts:
//
//  1. Tools — run_sql, the derive_* frame operations, write_markdown and
//     update_cell, alongside the shared read-only df_* and chart tools.
//     Notably absent: anything that writes or runs code.
//  2. Pausing — run_sql, write_markdown and update_cell have no `execute`.
//  3. Approval — a verified read-only statement auto-runs inside a
//     read-only transaction (when enabled and enforceable); anything else
//     waits for the user. See ../sqlExec.ts.
//  4. Emission — derive calls become tool cells, chart calls become chart
//     cells, df_* inspection calls become a trace row and nothing more.
//
// All of this was inline in bookAgent.ts before books split by kind; it is
// moved here unchanged so the orchestrator can stop knowing which kind of
// book it is running.
import { randomUUID } from 'node:crypto';
import type { JSONValue, TextStreamPart, ToolSet, TypedToolCall } from 'ai';
import type {
  BookCell,
  BookComposerMode,
  BookKind,
  ChartCell,
  MarkdownCell,
  SqlCell,
  ToolCell,
} from '../../../../shared/book-types';
import { getCells } from '../../../db/books';
import { autoRunVerdict, executeSqlCell } from '../sqlExec';
import { chartToolNames, createChartTools, takeLastChartSpec } from '../../chartTools';
import {
  buildFramePreview,
  getDataframe,
  listDataframeNames,
} from '../../dataframe';
import type { PausableOutcome, PushToolResult } from '../../loop';
import { createDataframeTools } from '../../tools';
import type { PromptMode } from '../../prompts';
import { createBookTools, deriveToolNames, pausableSafetyToolNames, runSql } from '../tools/safetyTools';
import { BookProfile, type BookTurnContext, type OpenCall } from './BookProfile';
import { opFrameInputs, opSummary } from '../../../../shared/opCatalog';
import { firstLine, traceCall } from './trace';

export class SafetyBookProfile extends BookProfile {
  readonly kind: BookKind = 'safety';
  readonly pausableToolNames = pausableSafetyToolNames;

  buildTools(ctx: BookTurnContext, mode: BookComposerMode): ToolSet {
    // Ask mode's whole surface is the read-only df_* inspection tools — no
    // run_sql, no derive_*/write_markdown/update_cell, no charts. Giving the
    // model a smaller tool set (rather than the full set plus a prompt
    // asking it to behave) is what actually enforces the restriction: it
    // can't call a tool it was never given.
    if (mode === 'ask') return { ...createDataframeTools(ctx.sessionId) };

    return {
      ...createDataframeTools(ctx.sessionId),
      ...createChartTools(ctx.sessionId),
      ...createBookTools(ctx.sessionId),
      run_sql: runSql,
    };
  }

  readonly promptMode: PromptMode = 'book-safety';

  // Only frame-producing tools get a cell. A read-only df_* inspection call
  // is the agent looking around, not a step of the dashboard — it earns a
  // trace row in the chat and nothing more, which is what keeps the book a
  // dashboard instead of a transcript.
  cellForToolCall(toolName: string, input: Record<string, unknown>): BookCell | null {
    if (!deriveToolNames.has(toolName)) return null;
    return {
      id: randomUUID(),
      kind: 'tool',
      author: 'agent',
      toolName,
      input,
      inputs: opFrameInputs(toolName, input),
      status: 'running',
    } satisfies ToolCell;
  }

  onToolResult(
    chunk: Extract<TextStreamPart<ToolSet>, { type: 'tool-result' }>,
    open: OpenCall | undefined,
    ctx: BookTurnContext,
  ): void {
    const output = chunk.output as Record<string, unknown> | undefined;
    const failed = Boolean(output && typeof output.error === 'string');

    if (open?.cell && open.cell.kind === 'tool') {
      if (failed) {
        ctx.writer.patch(open.cell.id, { status: 'error', error: String(output?.error) });
      } else {
        const outputName = String(open.input.outputName ?? '');
        const emits = outputName
          ? {
              name: outputName,
              rows: Number(output?.rows ?? 0),
              cols: Number(output?.cols ?? 0),
              // The tool result carries the new frame's columns; falling back
              // to [] rather than guessing keeps a block's column dropdowns
              // empty instead of stale.
              columns: (output?.columns as string[] | undefined) ?? [],
              fresh: true,
            }
          : undefined;
        ctx.writer.patch(open.cell.id, {
          status: 'ok',
          emits,
          preview: outputName ? previewOf(ctx.sessionId, outputName) : undefined,
          error: undefined,
          stale: false,
        });
        ctx.writer.framesChanged(outputName || undefined);
      }
      traceCall(ctx.writer, chunk.toolName, opSummary(chunk.toolName, open.input), open.cell.id, !failed);
      return;
    }

    // Chart tools stash the full-resolution spec rather than returning it
    // (see chartTools.ts's header) — pull it back out here, once, and turn
    // it into a cell. It never enters `messages`, so it never re-enters the
    // model's context, and it never becomes a chat part, so the chat stays
    // prose-only.
    if (chartToolNames.has(chunk.toolName)) {
      const chart = takeLastChartSpec(ctx.sessionId, chunk.toolCallId);
      if (!chart) {
        // A failed chart still shows up in the chat trace, with its error.
        traceCall(ctx.writer, chunk.toolName, opSummary(chunk.toolName, open?.input ?? {}), '', false);
        return;
      }
      {
        const input = open?.input ?? {};
        const cell: ChartCell = {
          id: randomUUID(),
          kind: 'chart',
          author: 'agent',
          toolName: chunk.toolName,
          chart,
          caption: chart.title,
          sourceFrame: String(input.frame ?? currentFrameName(ctx.sessionId)),
          input,
          status: failed ? 'error' : 'ok',
        };
        ctx.writer.addCell(cell);
        traceCall(ctx.writer, chunk.toolName, opSummary(chunk.toolName, input), cell.id, !failed);
      }
      return;
    }

    // A read-only inspection call: chat trace row only, no cell, so there's
    // no cell id to jump to.
    traceCall(ctx.writer, chunk.toolName, summariseInspection(open?.input ?? {}), '', !failed);
  }

  async resolvePausableCall(
    call: TypedToolCall<ToolSet>,
    push: PushToolResult,
    ctx: BookTurnContext,
  ): Promise<PausableOutcome> {
    switch (call.toolName) {
      case 'run_sql':
        return this.resolveRunSql(call, push, ctx);
      case 'write_markdown':
        return this.resolveWriteMarkdown(call, push, ctx);
      case 'update_cell':
        return this.resolveUpdateCell(call, push, ctx);
      default:
        return 'continue';
    }
  }

  describeCell(cell: BookCell): string {
    switch (cell.kind) {
      case 'markdown':
        return `markdown — "${firstLine(cell.source)}"`;
      case 'sql':
        return `sql (${cell.status}) → ${cell.frameName}${cell.error ? ` — error: ${cell.error}` : ''}`;
      case 'tool':
        return `${cell.toolName} (${cell.status}) — ${opSummary(cell.toolName, cell.input)}`;
      case 'chart':
        return `${cell.toolName} — "${cell.caption}" from ${cell.sourceFrame}`;
      default:
        // A safety book cannot hold a python cell — BookWriter refuses one.
        // Reachable only for a legacy cell that predates the split.
        return `${cell.kind} cell`;
    }
  }

  // --- SQL execution -----------------------------------------------------

  /**
   * The approval gate shared by run_sql and update_cell. Auto-runs only what
   * sqlExec.autoRunVerdict allows; otherwise asks the user and waits.
   * Returns the approved SQL, or null when the user declined.
   */
  private async gate(
    cell: SqlCell,
    sql: string,
    call: TypedToolCall<ToolSet>,
    ctx: BookTurnContext,
  ): Promise<{ sql: string; approved: boolean } | null> {
    const verdict = autoRunVerdict(sql, ctx.driver);
    if (verdict.autoRun) return { sql, approved: false };

    ctx.writer.patch(cell.id, {
      status: 'awaiting-approval',
      approvalRequired: true,
      approvalReason: verdict.reason,
      readOnly: verdict.readOnly,
    });
    ctx.emit({
      type: 'approval-required',
      sessionId: ctx.sessionId,
      requestId: ctx.requestId,
      cellId: cell.id,
      toolCallId: call.toolCallId,
      sql,
    });
    const approval = await ctx.waitForApproval(ctx.requestId, call.toolCallId, cell.id, sql);
    if (!approval.approved) return null;
    // The user may have edited the statement before approving; what they
    // approved is what runs.
    return { sql: approval.sql?.trim() ? approval.sql : sql, approved: true };
  }

  private async runIntoCell(
    cell: SqlCell,
    gated: { sql: string; approved: boolean },
    frameName: string,
    push: PushToolResult,
    call: TypedToolCall<ToolSet>,
    ctx: BookTurnContext,
  ): Promise<void> {
    const result = await executeSqlCell({
      sessionId: ctx.sessionId,
      connectionId: ctx.connectionId,
      cell,
      sql: gated.sql,
      frameName,
      approved: gated.approved,
      writer: ctx.writer,
    });
    if (result.ok) {
      // The model gets the baseline summary, never the rows. The renderer
      // gets a 5-row preview.
      push(call.toolCallId, call.toolName, {
        type: 'json',
        value: {
          frame: frameName,
          elapsedMs: result.elapsedMs,
          ...(gated.sql !== cell.sql && gated.approved ? { note: 'The user edited the SQL before approving it.' } : {}),
          ...result.baseline,
        } as unknown as JSONValue,
      });
    } else {
      // Fed back so the model can correct the query itself.
      push(call.toolCallId, call.toolName, { type: 'error-text', value: result.error });
    }
  }

  private async resolveRunSql(
    call: TypedToolCall<ToolSet>,
    push: PushToolResult,
    ctx: BookTurnContext,
  ): Promise<PausableOutcome> {
    const input = call.input as { sql: string; frameName: string; explanation: string };
    const verdict = autoRunVerdict(input.sql, ctx.driver);

    const cell: SqlCell = {
      id: randomUUID(),
      kind: 'sql',
      author: 'agent',
      sql: input.sql,
      frameName: input.frameName,
      sourceLabel: ctx.sourceLabel,
      status: verdict.autoRun ? 'running' : 'awaiting-approval',
      readOnly: verdict.readOnly,
      approvalRequired: verdict.autoRun ? undefined : true,
      approvalReason: verdict.autoRun ? undefined : verdict.reason,
    };
    ctx.writer.addCell(cell);
    traceCall(ctx.writer, 'run_sql', `${input.frameName}: ${input.explanation}`, cell.id, true);

    const gated = await this.gate(cell, input.sql, call, ctx);
    if (!gated) {
      ctx.writer.patch(cell.id, { status: 'rejected', approvalRequired: undefined });
      // 'continue', not 'end-turn': declining one statement is a normal
      // answer, and the model should get to respond.
      push(call.toolCallId, call.toolName, {
        type: 'error-text',
        value:
          'The user declined to run this statement. Do not propose it again unless they ask. Continue with read-only analysis or tell them what you would need.',
      });
      return 'continue';
    }
    await this.runIntoCell(cell, gated, input.frameName, push, call, ctx);
    return 'continue';
  }

  private resolveWriteMarkdown(
    call: TypedToolCall<ToolSet>,
    push: PushToolResult,
    ctx: BookTurnContext,
  ): PausableOutcome {
    return resolveWriteMarkdownFor(call, push, ctx);
  }

  private async resolveUpdateCell(
    call: TypedToolCall<ToolSet>,
    push: PushToolResult,
    ctx: BookTurnContext,
  ): Promise<PausableOutcome> {
    const input = call.input as { cellId: string; sql: string; explanation: string };
    const target = getCells(ctx.sessionId).find((c) => c.id === input.cellId);

    if (!target || target.kind !== 'sql') {
      push(call.toolCallId, call.toolName, {
        type: 'error-text',
        value: `No SQL cell with id "${input.cellId}" exists in this notebook. Use the id shown on the cell you mean, or add a new cell instead.`,
      });
      return 'continue';
    }

    traceCall(ctx.writer, 'update_cell', input.explanation, target.id, true);
    // The current statement stays in `sql` until the new one is approved, so
    // a rejection leaves the cell exactly as it was.
    const previous = { status: target.status, approvalRequired: target.approvalRequired };
    ctx.writer.patch(target.id, { proposedSql: input.sql });

    const gated = await this.gate(target, input.sql, call, ctx);
    if (!gated) {
      ctx.writer.patch(target.id, {
        ...previous,
        proposedSql: undefined,
        approvalReason: undefined,
      });
      push(call.toolCallId, call.toolName, {
        type: 'error-text',
        value: 'The user declined the updated statement. The cell still holds its previous SQL.',
      });
      return 'continue';
    }
    await this.runIntoCell(target, gated, target.frameName, push, call, ctx);
    return 'continue';
  }
}

/**
 * write_markdown's resolver. A free function because both profiles use the
 * same tool and must therefore resolve it the same way — the shared tool
 * definition in tools/sharedBookTools.ts would be a half-measure if each
 * kind then handled its result differently.
 */
export function resolveWriteMarkdownFor(
  call: TypedToolCall<ToolSet>,
  push: PushToolResult,
  ctx: BookTurnContext,
): PausableOutcome {
  const input = call.input as { source: string; replaceCellId?: string };
  const existing = input.replaceCellId
    ? getCells(ctx.sessionId).find((c) => c.id === input.replaceCellId && c.kind === 'markdown')
    : undefined;

  if (input.replaceCellId && !existing) {
    push(call.toolCallId, call.toolName, {
      type: 'error-text',
      value: `No markdown cell with id ${input.replaceCellId} exists. Omit replaceCellId to add a new note.`,
    });
    return 'continue';
  }

  if (existing) {
    ctx.writer.patch(existing.id, { source: input.source, stale: false } as Partial<MarkdownCell>);
    traceCall(ctx.writer, 'write_markdown', 'updated note', existing.id, true);
    push(call.toolCallId, call.toolName, { type: 'json', value: { cellId: existing.id, replaced: true } });
    return 'continue';
  }

  const cell: MarkdownCell = {
    id: randomUUID(),
    kind: 'markdown',
    author: 'agent',
    source: input.source,
  };
  ctx.writer.addCell(cell);
  traceCall(ctx.writer, 'write_markdown', firstLine(input.source), cell.id, true);
  push(call.toolCallId, call.toolName, { type: 'json', value: { cellId: cell.id, replaced: false } });
  return 'continue';
}

// --- summary helpers ----------------------------------------------------


function summariseInspection(input: Record<string, unknown>): string {
  const frame = input.frame ? String(input.frame) : 'current frame';
  return input.column ? `${frame} · ${String(input.column)}` : frame;
}




function previewOf(sessionId: string, frameName: string) {
  try {
    return buildFramePreview(getDataframe(sessionId, frameName), false);
  } catch {
    // The frame the tool claimed to write isn't there — the cell still
    // renders, just without a head.
    return undefined;
  }
}

// A chart tool called without an explicit `frame` charted whatever was
// current — the cell has to record which frame that actually was, or Run all
// can't reproduce it later.
function currentFrameName(sessionId: string): string {
  return listDataframeNames(sessionId).find((f) => f.current)?.name ?? '';
}
