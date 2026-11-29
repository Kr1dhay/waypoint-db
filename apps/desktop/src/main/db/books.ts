// Persists safety books across restarts — mirrors savedQueries.ts's
// JSON-file-in-userData pattern, minus encryption: SQL text and prose aren't
// credentials, so there's nothing here worth encrypting at rest.
//
// What is deliberately NOT persisted: the Polars frames a book's cells
// produced, and the model message history behind its thread. Both are
// in-memory (src/main/ai/dataframe.ts and src/main/ai/book/session.ts), so a
// reloaded book comes back with its cells intact but nothing in scope —
// which is exactly the state Run all exists to resolve.
import { readFile, writeFile } from 'node:fs/promises';
import { isMissingFileError, quarantineCorruptFile, writeJsonAtomic } from '../fsAtomic';
import { join } from 'node:path';
import type { Book, BookCell, BookKind, BookThreadPart, PersistedBookSession } from '../../shared/book-types';
import { allowsCellKind } from '../../shared/bookProfiles';
import { userDataPath } from '../appPaths';

let books: PersistedBookSession[] = [];

// Null outside Electron — see ../appPaths.ts. The in-memory `books` array
// above stays authoritative either way, so a headless run (the notebook-mode
// eval suite) gets a fully working book store that simply never persists.
function booksFilePath(): string | null {
  const dir = userDataPath();
  return dir === null ? null : join(dir, 'books.json');
}

// Written once, immediately before the first save that follows the migration
// below. That migration strips Python cells out of books that predate book
// kinds, and stripping is not reversible — this is the copy a user can go
// back to if a cell they wanted went with it.
function backupFilePath(): string | null {
  const dir = userDataPath();
  return dir === null ? null : join(dir, 'books.pre-kind-backup.json');
}

// Writes are debounced rather than immediate: a single agent turn patches
// cells dozens of times as tool calls stream in, and every other store in
// this app rewrites its whole file per mutation. Coalescing them keeps that
// from turning one question into fifty full-file writes.
const PERSIST_DEBOUNCE_MS = 400;
let persistTimer: NodeJS.Timeout | null = null;
let persistInFlight: Promise<void> = Promise.resolve();

async function writeBooksFile(): Promise<void> {
  const path = booksFilePath();
  if (path === null) return;
  await writeJsonAtomic(path, books);
}

function schedulePersist(): void {
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    persistTimer = null;
    // Chained rather than fired in parallel so two flushes can't interleave
    // mid-write and leave a torn file.
    persistInFlight = persistInFlight.then(writeBooksFile).catch(() => {
      // Disk failures shouldn't kill an agent turn — the in-memory book is
      // still correct and the next flush will retry the whole file.
    });
  }, PERSIST_DEBOUNCE_MS);
}

// Forces any pending debounced write out immediately. Called before quit so
// a book edited in the last few hundred milliseconds isn't lost.
export async function flushBooks(): Promise<void> {
  if (persistTimer) {
    clearTimeout(persistTimer);
    persistTimer = null;
    persistInFlight = persistInFlight.then(writeBooksFile);
  }
  await persistInFlight;
}

function touch(session: PersistedBookSession): PersistedBookSession {
  return { ...session, updatedAt: new Date().toISOString() };
}

export function listBooks(): PersistedBookSession[] {
  return books;
}

export function getBook(id: string): PersistedBookSession | undefined {
  return books.find((b) => b.id === id);
}

export function createBook(id: string, title: string, kind: BookKind): PersistedBookSession {
  const now = new Date().toISOString();
  const session: PersistedBookSession = {
    id,
    title,
    kind,
    book: { id: `book_${Date.now()}_${process.pid}`, cells: [] },
    thread: [],
    createdAt: now,
    updatedAt: now,
    connectionId: null,
  };
  // Newest first, matching the chat rail's expected order.
  books = [session, ...books];
  schedulePersist();
  return session;
}

// Inserts a book session imported from a portable `.book` file (see
// main/db/bookFiles.ts). Takes a fully-formed PersistedBookSession — the
// caller is responsible for giving it a fresh id/timestamps so it can't
// collide with (or silently overwrite) an existing book.
export function insertImportedBook(session: PersistedBookSession): void {
  books = [session, ...books];
  schedulePersist();
}

export function renameBook(id: string, title: string): void {
  books = books.map((b) => (b.id === id ? touch({ ...b, title }) : b));
  schedulePersist();
}

// null un-designates whatever connection the book was bound to — App.tsx
// then falls back to the app's globally active connection for that book.
export function bindBookConnection(id: string, connectionId: string | null): void {
  books = books.map((b) => (b.id === id ? touch({ ...b, connectionId }) : b));
  schedulePersist();
}

export function deleteBook(id: string): void {
  books = books.filter((b) => b.id !== id);
  schedulePersist();
}

export function saveThread(id: string, thread: BookThreadPart[]): void {
  books = books.map((b) => (b.id === id ? touch({ ...b, thread }) : b));
  schedulePersist();
}

export function saveCells(id: string, cells: BookCell[]): void {
  books = books.map((b) => (b.id === id ? touch({ ...b, book: { ...b.book, cells } }) : b));
  schedulePersist();
}

export function getCells(id: string): BookCell[] {
  return getBook(id)?.book.cells ?? [];
}

// Appends a cell and returns the updated list, so callers can emit the same
// array they just persisted rather than re-reading it.
export function appendCell(id: string, cell: BookCell, afterCellId?: string): BookCell[] {
  const current = getCells(id);
  const at = afterCellId ? current.findIndex((c) => c.id === afterCellId) : -1;
  const cells = at === -1 ? [...current, cell] : [...current.slice(0, at + 1), cell, ...current.slice(at + 1)];
  saveCells(id, cells);
  return cells;
}

/** Moves a cell up (-1) or down (+1). Returns the new order, or null if it can't move. */
export function moveCell(id: string, cellId: string, delta: -1 | 1): BookCell[] | null {
  const cells = [...getCells(id)];
  const from = cells.findIndex((c) => c.id === cellId);
  const to = from + delta;
  if (from === -1 || to < 0 || to >= cells.length) return null;
  [cells[from], cells[to]] = [cells[to], cells[from]];
  saveCells(id, cells);
  return cells;
}

// Merges a partial patch into one cell. The cast is needed because a
// Partial<BookCell> spread over a specific member of the union widens it
// back to the union — every caller patches a cell with fields from its own
// variant, which TypeScript can't verify through an id lookup.
export function patchCell(id: string, cellId: string, patch: Partial<BookCell>): BookCell[] {
  const cells = getCells(id).map((c) => (c.id === cellId ? ({ ...c, ...patch } as BookCell) : c));
  saveCells(id, cells);
  return cells;
}

export function removeCell(id: string, cellId: string): BookCell[] {
  const cells = getCells(id).filter((c) => c.id !== cellId);
  saveCells(id, cells);
  return cells;
}

// The renderer needs the frames list on Book, but frames are runtime state
// held by the dataframe sandbox — this stitches the persisted half together
// with whatever is actually in scope right now.
export function toBook(session: PersistedBookSession, frames: Book['frames']): Book {
  return { ...session.book, frames };
}

// Called once from src/main/index.ts on startup, before the window opens —
// mirrors initSavedQueriesFromDisk in src/main/db/savedQueries.ts.
export async function initBooksFromDisk(): Promise<void> {
  const path = booksFilePath();
  // Only reachable from src/main/index.ts, i.e. only under Electron. A
  // headless caller never invokes this, and starting empty is the right
  // behaviour if one ever does.
  if (path === null) {
    books = [];
    return;
  }

  let raw: string;
  try {
    raw = await readFile(path, 'utf-8');
  } catch (e) {
    // No file yet (first run) — start empty. Anything else (permissions,
    // I/O) moves the file aside so the next save can't destroy it.
    if (!isMissingFileError(e)) await quarantineCorruptFile(path);
    books = [];
    return;
  }

  try {
    const parsed = JSON.parse(raw) as unknown;
    // books.json is user-local state written by whatever version of the app
    // last ran — the persisted shape has changed shape during development
    // (e.g. the session's book field was once named `scriptbook`), so a file
    // from an older build can hydrate into a session with no `cells` array.
    // toBook() would then hand the renderer a book missing `cells`, which
    // crashes the Scriptbook render with no error boundary to catch it —
    // blacking out the whole window. Drop anything that doesn't match the
    // current shape instead of trusting it.
    //
    // connectionId and kind are both newer than the rest of this shape — a
    // file written before they existed simply won't have the field, not an
    // invalid one, so they're defaulted here rather than rejected by
    // isPersistedBookSession.
    const raws = Array.isArray(parsed) ? parsed.filter(isPersistedBookSession) : [];
    const needsMigration = raws.some((b) => b.kind !== 'safety' && b.kind !== 'python');

    books = raws.map(migrate);

    if (needsMigration) {
      // Best-effort, and deliberately before the first save: a failure here
      // must not stop the app opening, but it must not be papered over
      // either, since it's the only copy of what the strip removed.
      await backupOnce(raw);
      schedulePersist();
    }
  } catch {
    // Torn or corrupt file: keep it for recovery instead of overwriting it
    // with an empty list on the next save.
    await quarantineCorruptFile(path);
    books = [];
  }
}

// Brings one on-disk session up to the current shape. Every book that
// predates the `kind` field is a safety book — that was the only kind — and
// a safety book may not hold Python cells, so any it accumulated while the
// two were one hybrid kind are dropped here.
function migrate(session: PersistedBookSession): PersistedBookSession {
  const kind = session.kind === 'python' ? 'python' : 'safety';
  const cells = (session.book.cells ?? []).filter((c) => allowsCellKind(kind, c.kind)).map(settleInterrupted);
  return {
    ...session,
    kind,
    connectionId: session.connectionId ?? null,
    book: { ...session.book, cells },
  };
}

// A cell persisted mid-run (the app quit or crashed while it was running)
// would otherwise show a spinner forever. Nothing is running after a restart.
function settleInterrupted(cell: BookCell): BookCell {
  if (!('status' in cell) || cell.status !== 'running') return cell;
  if (cell.kind === 'sql') {
    return { ...cell, status: 'error', error: "Didn't finish: the app closed while this was running. Run it again." };
  }
  if (cell.kind === 'python' || cell.kind === 'tool') return { ...cell, status: 'idle', stale: true };
  return { ...cell, status: 'error', error: "Didn't finish: the app closed while this was running." } as BookCell;
}

// 'wx' fails rather than truncating when the file already exists, so the
// backup captures the *pre-migration* state once and is never overwritten by
// a later launch that has nothing left to migrate.
async function backupOnce(raw: string): Promise<void> {
  const path = backupFilePath();
  if (path === null) return;
  try {
    await writeFile(path, raw, { encoding: 'utf-8', mode: 0o600, flag: 'wx' });
  } catch {
    // Already backed up, or the disk refused it. Either way the migration
    // itself still stands — this is insurance, not a precondition.
  }
}

function isPersistedBookSession(value: unknown): value is PersistedBookSession {
  const session = value as Partial<PersistedBookSession> | null;
  return Boolean(session) && typeof session === 'object' && Array.isArray(session?.book?.cells);
}
