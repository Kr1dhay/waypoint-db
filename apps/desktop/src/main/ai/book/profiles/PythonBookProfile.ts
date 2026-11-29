// The python book: code cells and notes. Nothing else, and nothing runs.
//
// Its four answers to the policy questions in ./BookProfile.ts:
//
//  1. Tools — write_python and write_markdown. That is the whole vocabulary.
//     No SQL tool, no dataframe tools (there are no frames), no chart tools.
//  2. Pausing — both of them. Neither has an `execute`, because both do
//     their entire work by writing a cell.
//  3. Approval — none, and none is needed. A safety book gates non-SELECT
//     SQL because approving it runs it; here nothing the agent does has any
//     effect beyond text landing in a cell.
//  4. Emission — nothing to fold. No tool here auto-executes, so
//     onToolResult never has a result to turn into a cell.
//
// The rule that shapes all of it: the agent writes Python and never runs it.
// There is no execution path in this file, in tools/pythonTools.ts, or
// anywhere in main. Only the user clicking Run on a cell executes anything
// (see PythonCell.tsx -> main/notebook/kernelClient.ts), and the result comes
// back through books:recordCellResult rather than through the agent loop.
import { randomUUID } from 'node:crypto';
import type { TextStreamPart, ToolSet, TypedToolCall } from 'ai';
import type { BookCell, BookComposerMode, BookKind, PythonCell } from '../../../../shared/book-types';
import { getCells } from '../../../db/books';
import type { PausableOutcome, PushToolResult } from '../../loop';
import type { PromptMode } from '../../prompts';
import { writeMarkdown } from '../tools/sharedBookTools';
import { pausablePythonToolNames, writePython } from '../tools/pythonTools';
import { BookProfile, type BookTurnContext, type OpenCall } from './BookProfile';
import { resolveWriteMarkdownFor } from './SafetyBookProfile';
import { firstLine, traceCall } from './trace';

// How much of a cell's output to put in the book-state note. The agent needs
// enough to see what failed, not the whole run — a cell that printed a large
// frame would otherwise flood the context on every subsequent turn.
const OUTPUT_TAIL_CHARS = 400;

export class PythonBookProfile extends BookProfile {
  readonly kind: BookKind = 'python';
  readonly pausableToolNames = pausablePythonToolNames;

  buildTools(_ctx: BookTurnContext, mode: BookComposerMode): ToolSet {
    // Ask mode gets no tools at all. A safety book's ask mode keeps the
    // read-only df_* tools because it has frames to inspect; a python book
    // has none — its cells' outputs reach the model through the book-state
    // note instead, so there is nothing left for a tool to do.
    if (mode === 'ask') return {};

    return { write_python: writePython, write_markdown: writeMarkdown };
  }

  readonly promptMode: PromptMode = 'book-python';

  // Nothing here auto-executes, so no tool call ever needs a cell created
  // ahead of its result — the resolvers create the cells themselves.
  cellForToolCall(): BookCell | null {
    return null;
  }

  // Every tool in this profile is pausable, so a tool-result chunk for one
  // of them never reaches here. Kept as a no-op rather than a throw: the AI
  // SDK is free to emit chunks this profile doesn't model, and an
  // unrecognised one should not end a turn.
  onToolResult(
    _chunk: Extract<TextStreamPart<ToolSet>, { type: 'tool-result' }>,
    _open: OpenCall | undefined,
    _ctx: BookTurnContext,
  ): void {}

  async resolvePausableCall(
    call: TypedToolCall<ToolSet>,
    push: PushToolResult,
    ctx: BookTurnContext,
  ): Promise<PausableOutcome> {
    switch (call.toolName) {
      case 'write_python':
        return this.resolveWritePython(call, push, ctx);
      case 'write_markdown':
        return resolveWriteMarkdownFor(call, push, ctx);
      default:
        return 'continue';
    }
  }

  // The agent's whole view of what the user has actually run. A python
  // book's cells are only meaningful together with their output — "did it
  // work?" is the question every follow-up turn is really asking — so the
  // status and a tail of stdout or the error go into the book-state note.
  describeCell(cell: BookCell): string {
    if (cell.kind === 'markdown') return `markdown — "${firstLine(cell.source)}"`;
    if (cell.kind !== 'python') return `${cell.kind} cell`;

    const head = `python (${cell.status}) — "${firstLine(cell.code)}"`;
    if (cell.status === 'error' && cell.error) {
      return `${head}\n      error: ${cell.error.ename}: ${cell.error.evalue}`;
    }
    if (cell.status === 'ok') {
      const out = [cell.textResult, cell.stdout].filter(Boolean).join('\n').trim();
      if (out.length > 0) return `${head}\n      output: ${tail(out)}`;
      if (cell.images?.length) return `${head}\n      output: ${cell.images.length} figure(s)`;
    }
    if (cell.status === 'idle') return `${head} — not run yet`;
    return head;
  }

  private async resolveWritePython(
    call: TypedToolCall<ToolSet>,
    push: PushToolResult,
    ctx: BookTurnContext,
  ): Promise<PausableOutcome> {
    const input = call.input as { code: string; replaceCellId?: string; includeDbConnection?: boolean };
    const existing = input.replaceCellId
      ? getCells(ctx.sessionId).find((c) => c.id === input.replaceCellId && c.kind === 'python')
      : undefined;

    // Nothing runs during the agent's turn, not even the hidden DB connect.
    // `conn` is injected into the kernel the first time the user clicks Run
    // on a cell that references it (see notebook:runCell in ../../../ipc.ts),
    // so main never executes anything the user didn't start. Here we only
    // tell the model whether `conn` will be available.
    if (input.replaceCellId && !existing) {
      push(call.toolCallId, call.toolName, {
        type: 'error-text',
        value: `No python cell with id ${input.replaceCellId} exists. Omit replaceCellId to add a new cell.`,
      });
      return 'continue';
    }

    const code = input.code;
    let dbConnectionNote: string | undefined;
    if (input.includeDbConnection || /\bconn\b/.test(input.code)) {
      dbConnectionNote = ctx.connectionId
        ? 'A live database connection named `conn` will be available when the user runs this cell.'
        : 'No database is bound to this notebook, so `conn` will not exist. Ask the user to bind one.';
    }

    // Never executed here or anywhere in main. The cell always lands (or
    // returns) in 'idle': the code is new or changed, so any previous run's
    // output no longer describes it.
    if (existing) {
      ctx.writer.patch(existing.id, {
        code,
        status: 'idle',
        stdout: undefined,
        stderr: undefined,
        textResult: undefined,
        images: undefined,
        error: undefined,
        executionCount: undefined,
        stale: false,
      } as Partial<PythonCell>);
      traceCall(ctx.writer, 'write_python', 'updated code cell', existing.id, true);
      push(call.toolCallId, call.toolName, {
        type: 'json',
        value: { cellId: existing.id, replaced: true, ...(dbConnectionNote ? { dbConnectionNote } : {}) },
      });
      return 'continue';
    }

    const cell: PythonCell = {
      id: randomUUID(),
      kind: 'python',
      author: 'agent',
      code,
      status: 'idle',
    };
    ctx.writer.addCell(cell);
    traceCall(ctx.writer, 'write_python', firstLine(code), cell.id, true);
    push(call.toolCallId, call.toolName, {
      type: 'json',
      value: { cellId: cell.id, replaced: false, ...(dbConnectionNote ? { dbConnectionNote } : {}) },
    });
    return 'continue';
  }
}

// The end of the output, not the start: a traceback's useful line is its
// last, and a long print's interesting part is usually what it finished on.
function tail(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > OUTPUT_TAIL_CHARS ? `…${flat.slice(-OUTPUT_TAIL_CHARS)}` : flat;
}
