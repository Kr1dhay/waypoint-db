// The book-mode orchestrator: the second caller of runModelLoop (../loop.ts).
//
// This file used to be both the orchestrator AND the safety book's entire
// policy — 615 lines of SQL execution, approval handling and cell-building
// inline. Books now come in kinds, and that policy lives in
// ./profiles/*BookProfile.ts. What is left here is only what every kind
// shares:
//
//  - assembling the turn's context (schema on the first turn, a description
//    of the book on later ones, the stale-cell note)
//  - pumping runModelLoop and routing its chunks
//  - tracking in-flight tool calls so a result can find its cell
//  - usage accounting and the closing flush
//
// Every question that differs by kind is asked of the profile. The result is
// that adding a third kind of book means adding a profile, not editing this
// file — and, more importantly, that the two existing kinds cannot drift
// apart in how they are driven.
//
// The four ways book mode still differs from normal chat mode (../agent.ts):
//  1. Tool set — kind-specific, and never includes proposeNotebook.
//  2. Execution — main runs the SQL itself via db/query.ts's runQuery,
//     rather than handing it to the renderer. A book always builds the
//     dataframe (there is no share-with-AI toggle here: the frames *are* the
//     product), so there's nothing for the renderer to decide.
//  3. Approval — decided by the profile. A safety book runs SELECT-shaped
//     statements on sight and stops for anything else; a python book has
//     nothing to approve because nothing it does executes.
//  4. Emission — tool calls do NOT stream into the chat as content. Ones
//     that change the book become cells; all of them get a one-line trace
//     row in the chat pointing at the cell they produced. No chart or table
//     ever reaches a chat message.
import type { TextStreamPart, ToolSet } from 'ai';
import type { AskBookRequest, BookApprovalResponse, BookCell } from '../../../shared/book-types';
import { bookProfileInfo } from '../../../shared/bookProfiles';
import { getBook, getCells } from '../../db/books';
import { runModelLoop, type PushToolResult } from '../loop';
import { buildSchemaContext } from '../prompt';
import { BookWriter, type EmitBookEvent } from './bookWriter';
import { profileFor } from './profiles/registry';
import type { BookTurnContext, OpenCall } from './profiles/BookProfile';
import { appendUserMessage, currentUsage, getMessages, recordUsage } from './session';
import { describeStaleCells } from './runner';

export type WaitForBookApprovalFn = (
  requestId: string,
  toolCallId: string,
  cellId: string,
  sql: string,
) => Promise<BookApprovalResponse>;

// A book turn does more per question than a chat turn — query, derive,
// chart, annotate — so it gets more room before the step cap ends it.
const MAX_STEPS_PER_CALL = 16;

export async function runBookAgent(
  request: AskBookRequest,
  emit: EmitBookEvent,
  waitForApproval: WaitForBookApprovalFn,
  abortSignal?: AbortSignal,
): Promise<void> {
  const { requestId, sessionId, question, schema, driver, connectionId, sourceLabel, mode } = request;

  // Read from the persisted book rather than taken off the request: the kind
  // decides which tools exist, so letting the renderer name it would let a
  // book ask for a tool set it isn't entitled to.
  const bookKind = getBook(sessionId)?.kind ?? 'safety';
  const profile = profileFor(bookKind);
  const writer = new BookWriter(sessionId, requestId, emit);

  const ctx: BookTurnContext = {
    sessionId,
    requestId,
    connectionId,
    sourceLabel,
    driver,
    writer,
    emit,
    waitForApproval,
  };

  const tools = profile.buildTools(ctx, mode);

  // Keeps the count the book's footer advertises honest. A mismatch means a
  // tool was added or removed without updating BOOK_PROFILES — surfaced here
  // rather than left to drift into a wrong number on screen. Only checked in
  // agent mode, since ask mode's tool set is a deliberate subset.
  const expectedToolCount = bookProfileInfo(bookKind).agentToolCount;
  if (mode === 'agent' && Object.keys(tools).length !== expectedToolCount) {
    console.warn(
      `${bookKind} books advertise ${expectedToolCount} tools but ${Object.keys(tools).length} were assembled — update shared/bookProfiles.ts.`,
    );
  }

  // The user's question goes into the persistent conversation, which already
  // holds every previous turn's real messages — schema context is only sent
  // on the first turn of a book, since it doesn't change between them and
  // re-sending it each turn is the single biggest avoidable context cost.
  //
  // A python book gets the schema too, despite having no SQL tool: the code
  // it writes needs real table and column names, and the user runs that code
  // against this database.
  const messages = getMessages(sessionId);
  // "First turn" of this conversation, which includes the turn after Clear:
  // the model has lost the schema then too.
  const isFirstTurn = messages.length === 0;
  const staleNote = describeStaleCells(sessionId);
  const hasCells = getCells(sessionId).length > 0;

  appendUserMessage(
    sessionId,
    [
      isFirstTurn ? buildSchemaContext(schema, driver) : '',
      // Always describe existing cells, including right after Clear, so the
      // model never builds as if the notebook were empty.
      !isFirstTurn || hasCells ? describeBookState(sessionId, profile.describeCell.bind(profile)) : '',
      staleNote,
      `User question: ${question}`,
    ]
      .filter((section) => section.length > 0)
      .join('\n\n'),
  );

  writer.recordAsk(question);

  // Tool calls in flight, keyed by toolCallId, so a 'tool-result' chunk can
  // find the cell its 'tool-call' chunk created.
  const openCalls = new Map<string, OpenCall>();

  try {
    const outcome = await runModelLoop({
      systemPrompt: profile.buildSystemPrompt(driver, mode),
      tools,
      messages,
      maxSteps: MAX_STEPS_PER_CALL,
      abortSignal,

      // The emission policy, and the heart of "tool calls shown on the
      // frontend, but not in the chat". Only text reaches the chat as
      // content; what a tool call becomes is the profile's call.
      onChunk: (chunk: TextStreamPart<ToolSet>) => {
        switch (chunk.type) {
          case 'text-delta':
            writer.text(chunk.text);
            break;

          case 'tool-call': {
            const input = (chunk.input ?? {}) as Record<string, unknown>;
            const cell = profile.cellForToolCall(chunk.toolName, input) ?? undefined;
            openCalls.set(chunk.toolCallId, { toolName: chunk.toolName, input, cell });
            if (cell) writer.addCell(cell);
            break;
          }

          case 'tool-result': {
            const open = openCalls.get(chunk.toolCallId);
            openCalls.delete(chunk.toolCallId);
            profile.onToolResult(chunk, open, ctx);
            break;
          }

          default:
            break;
        }
      },

      // thread() both persists and emits the part, so one call shows the
      // error once, live and after reload.
      onError: (message) => writer.thread({ type: 'error', message }),

      isPausable: (call) => profile.pausableToolNames.has(call.toolName),

      onPausableCall: (call, push: PushToolResult) => profile.resolvePausableCall(call, push, ctx),
    });

    if (!outcome.ok) {
      writer.thread({ type: 'error', message: outcome.message });
      return;
    }

    recordUsage(sessionId, outcome.inputTokens);
    emit({ type: 'usage', sessionId, requestId, context: currentUsage(sessionId) });
  } finally {
    // Commits whatever prose the model produced after its last tool call —
    // without this the closing summary streams to the screen but never
    // reaches the persisted thread.
    writer.flushText();
    emit({ type: 'done', sessionId, requestId });
  }
}

// A compact reminder of what the book already contains, sent instead of the
// schema on every turn after the first. Cell ids are included because
// update_cell (and write_python's replaceCellId) need them — that's how the
// model addresses a cell it wants to edit in place rather than duplicate.
//
// What each line says is the profile's call: a safety book describes frames
// and statuses, while a python book also carries a tail of each cell's
// output, since "did it run?" is what its next turn depends on.
function describeBookState(sessionId: string, describeCell: (cell: BookCell) => string): string {
  const cells = getCells(sessionId);
  if (cells.length === 0) return 'The notebook is currently empty.';

  const lines = ['The notebook currently contains:'];
  cells.forEach((cell, i) => {
    lines.push(`  ${i + 1}. [${cell.id}] ${describeCell(cell)}`);
  });
  return lines.join('\n');
}
