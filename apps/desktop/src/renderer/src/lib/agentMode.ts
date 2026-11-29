// Agent mode's renderer-side view of the book contract.
//
// The types used to be defined here, back when nothing in agent mode crossed
// IPC. They live in shared/book-types.ts now because main builds every one
// of them — this module re-exports them so component imports stay pointed at
// `lib/agentMode` — and adds the one thing that is genuinely renderer-only:
// the reducer that folds a stream of BookAgentEvents into session state.
export type {
  Book,
  BookCell,
  BookComposerMode,
  BookContextUsage,
  BookKind,
  BookSession,
  BookThreadPart,
  ChartCell,
  DataframeRef,
  FramePreview,
  MarkdownCell,
  PythonCell,
  PythonCellStatus,
  SqlCell,
  SqlCellStatus,
  ToolCell,
  ToolCellStatus,
  TraceCall,
} from '../../../shared/book-types';
export { bookFileName, cellNumber, frameLabel, previewSummary } from '../../../shared/book-types';

import type { BookAgentEvent, BookCell, BookSession, BookThreadPart } from '../../../shared/book-types';

/**
 * Folds one streamed event into a session. Pure — returns a new session (or
 * the same one, when the event is for a different session) so React state
 * updates stay predictable.
 *
 * Kept separate from useAgentMode so the "what does this event mean" logic
 * isn't tangled up with the "which session is active" logic.
 */
export function applyBookEvent(session: BookSession, event: BookAgentEvent): BookSession {
  if (event.sessionId !== session.id) return session;

  switch (event.type) {
    case 'text-delta':
      return { ...session, thread: appendText(session.thread, event.text) };

    case 'thread-part':
      return { ...session, thread: appendPart(session.thread, event.part) };

    case 'cell-added': {
      const cells = session.book.cells;
      const at = event.afterCellId ? cells.findIndex((c) => c.id === event.afterCellId) : -1;
      return withCells(
        session,
        at === -1 ? [...cells, event.cell] : [...cells.slice(0, at + 1), event.cell, ...cells.slice(at + 1)],
      );
    }

    case 'cells-reordered': {
      const byId = new Map(session.book.cells.map((c) => [c.id, c]));
      const ordered = event.cellIds.map((id) => byId.get(id)).filter((c): c is BookCell => Boolean(c));
      return withCells(session, ordered);
    }

    case 'cell-updated': {
      // Main expresses a deletion as a patch clearing the id, so the
      // renderer has one code path for "this cell changed" — see
      // BookWriter.remove in main/ai/book/bookWriter.ts.
      if ('id' in event.patch && event.patch.id === '') {
        return withCells(
          session,
          session.book.cells.filter((c) => c.id !== event.cellId),
        );
      }
      return withCells(
        session,
        session.book.cells.map((c) => (c.id === event.cellId ? ({ ...c, ...event.patch } as BookCell) : c)),
      );
    }

    case 'frames-changed':
      return { ...session, book: { ...session.book, frames: event.frames } };

    case 'approval-required':
      // The cell already carries status 'awaiting-approval' from the
      // cell-added event that preceded this — nothing further to fold in.
      // The event exists so the UI can scroll to the cell and draw attention
      // to it, which useAgentMode handles outside the reducer.
      return session;

    case 'usage':
      return { ...session, context: event.context };

    case 'title':
      return { ...session, title: event.title };

    case 'error':
      return { ...session, thread: appendPart(session.thread, { type: 'error', message: event.message }) };


    case 'done':
      return session;
  }
}

function withCells(session: BookSession, cells: BookCell[]): BookSession {
  return { ...session, book: { ...session.book, cells } };
}

// Streamed prose lands in the trailing 'say' part rather than creating one
// part per delta.
function appendText(thread: BookThreadPart[], text: string): BookThreadPart[] {
  const last = thread[thread.length - 1];
  if (last?.type === 'say') {
    return [...thread.slice(0, -1), { type: 'say', text: last.text + text }];
  }
  return [...thread, { type: 'say', text }];
}

// Consecutive tool rows merge into one group — that's how the stacked rows
// read in the design, and main persists them the same way, so a reloaded
// thread looks identical to a live one.
function appendPart(thread: BookThreadPart[], part: BookThreadPart): BookThreadPart[] {
  const last = thread[thread.length - 1];
  if (part.type === 'calls' && last?.type === 'calls') {
    return [...thread.slice(0, -1), { type: 'calls', calls: [...last.calls, ...part.calls] }];
  }
  return [...thread, part];
}
