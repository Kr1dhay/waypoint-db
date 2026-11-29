// Every mutation to a book goes through here, so "persist it" and "tell the
// renderer" can never drift apart. Without this the two would be separate
// calls at ~15 call sites in bookAgent.ts and runner.ts, and forgetting
// either one produces a bug that only shows up after a restart (persisted
// but not shown) or only shows up on the next restart (shown but not
// persisted).
import { appendCell, getBook, moveCell, patchCell, removeCell, saveThread } from '../../db/books';
import { listDataframeNames } from '../dataframe';
import type { BookAgentEvent, BookCell, BookThreadPart, DataframeRef } from '../../../shared/book-types';
import { allowsCellKind } from '../../../shared/bookProfiles';

export type EmitBookEvent = (event: BookAgentEvent) => void;

export class BookWriter {
  // Streamed text arrives as dozens of deltas but is persisted as one 'say'
  // part. Buffered here and committed when something else happens (a tool
  // call, an error, the end of the turn), so the saved thread reads as whole
  // sentences rather than fragments.
  private textBuffer = '';

  constructor(
    private readonly sessionId: string,
    private readonly requestId: string,
    private readonly emit: EmitBookEvent,
  ) {}

  // The one gate on "a book may only contain its own kind of cell". Every
  // route a cell can take into a book — the agent's tools, the user's
  // add-cell buttons via books:addCell, a re-run writing a replacement —
  // comes through here, so guarding this one method covers all of them.
  //
  // Throws rather than dropping silently: a profile handing BookWriter a
  // cell kind its book can't hold is a bug in the profile, and a cell that
  // vanishes without trace is far harder to find than a stack trace.
  addCell(cell: BookCell, afterCellId?: string): void {
    const kind = getBook(this.sessionId)?.kind ?? 'safety';
    if (!allowsCellKind(kind, cell.kind)) {
      throw new Error(`A ${kind} book cannot contain a ${cell.kind} cell.`);
    }
    appendCell(this.sessionId, cell, afterCellId);
    this.emit({ type: 'cell-added', sessionId: this.sessionId, requestId: this.requestId, cell, afterCellId });
  }

  move(cellId: string, delta: -1 | 1): void {
    const cells = moveCell(this.sessionId, cellId, delta);
    if (!cells) return;
    this.emit({
      type: 'cells-reordered',
      sessionId: this.sessionId,
      requestId: this.requestId,
      cellIds: cells.map((c) => c.id),
    });
  }

  patch(cellId: string, patch: Partial<BookCell>): void {
    patchCell(this.sessionId, cellId, patch);
    this.emit({ type: 'cell-updated', sessionId: this.sessionId, requestId: this.requestId, cellId, patch });
  }

  remove(cellId: string): void {
    removeCell(this.sessionId, cellId);
    this.emit({
      type: 'cell-updated',
      sessionId: this.sessionId,
      requestId: this.requestId,
      cellId,
      // A removal is expressed as a patch the renderer recognises rather
      // than a separate event, so the reducer has one code path for "this
      // cell changed" — see applyBookEvent in the renderer.
      patch: { id: '' },
    });
  }

  // The in-scope bar is always derived from what the sandbox actually holds,
  // never accumulated by the renderer — which is what stops it drifting out
  // of sync with the frames the tools can really see.
  framesChanged(freshName?: string): void {
    const frames: DataframeRef[] = listDataframeNames(this.sessionId).map((f) => ({
      name: f.name,
      rows: f.rowCount,
      cols: f.columns.length,
      columns: f.columns,
      fresh: freshName ? f.name === freshName : f.current,
    }));
    this.emit({ type: 'frames-changed', sessionId: this.sessionId, requestId: this.requestId, frames });
  }

  thread(part: BookThreadPart): void {
    this.flushText();
    this.persistThreadPart(part);
    this.emit({ type: 'thread-part', sessionId: this.sessionId, requestId: this.requestId, part });
  }

  // The renderer echoes the user's own question locally the instant it's
  // sent (see useAgentMode.ask), so persisting it here must NOT also emit —
  // emitting would round-trip the same 'ask' part back over IPC and the
  // renderer would append it a second time, showing the question twice.
  recordAsk(text: string): void {
    this.persistThreadPart({ type: 'ask', text });
  }

  text(text: string): void {
    this.textBuffer += text;
    // Deltas are emitted live so the chat types out, but only the assembled
    // whole is persisted — see flushText.
    this.emit({ type: 'text-delta', sessionId: this.sessionId, requestId: this.requestId, text });
  }

  // Commits any buffered prose as a single 'say' part. Idempotent, so
  // callers can flush defensively at the end of a turn without worrying
  // about whether a tool call already did it.
  flushText(): void {
    const text = this.textBuffer.trim();
    this.textBuffer = '';
    if (text.length > 0) this.persistThreadPart({ type: 'say', text });
  }

  error(message: string): void {
    this.emit({ type: 'error', sessionId: this.sessionId, requestId: this.requestId, message });
  }

  // The renderer merges consecutive 'calls' parts into one group (that's how
  // the mockup's stacked tool rows read), so the persisted thread does the
  // same — otherwise a reloaded book would show each call as its own block
  // while a live one shows them grouped.
  private persistThreadPart(part: BookThreadPart): void {
    const existing = getBook(this.sessionId)?.thread ?? [];
    const last = existing[existing.length - 1];

    if (part.type === 'calls' && last?.type === 'calls') {
      saveThread(this.sessionId, [
        ...existing.slice(0, -1),
        { type: 'calls', calls: [...last.calls, ...part.calls] },
      ]);
      return;
    }

    saveThread(this.sessionId, [...existing, part]);
  }
}
