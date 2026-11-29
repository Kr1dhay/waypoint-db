// Export/import a book as a portable `.book` JSON file, via
// dialog.showSaveDialog + writeFile / dialog.showOpenDialog + readFile. This
// is the concrete "share with other users" mechanism: send the exported file
// (Slack, email,
// a shared drive) and the recipient imports it into their own copy of the
// app — no server, no accounts, just a portable document.
//
// A `.book` file can arrive from someone else entirely, so it's validated
// with zod before touching app state rather than trusted as well-formed
// JSON — mirrors the same caution main/db/books.ts's initBooksFromDisk
// applies to books.json itself.
import { dialog, type BrowserWindow } from 'electron';
import { readFile, writeFile } from 'node:fs/promises';
import { z } from 'zod';
import { bookFileName, type PersistedBookSession } from '../../shared/book-types';
import { allowsCellKind } from '../../shared/bookProfiles';

const cellValueSchema = z.union([z.string(), z.number(), z.boolean(), z.null()]);

const framePreviewSchema = z.object({
  columns: z.array(z.string()),
  rows: z.array(z.array(cellValueSchema)),
  totalRows: z.number(),
  totalCols: z.number(),
  moreColumns: z.boolean(),
  truncated: z.boolean(),
});

const dataframeRefSchema = z.object({
  name: z.string(),
  rows: z.number(),
  cols: z.number(),
  columns: z.array(z.string()).default([]),
  fresh: z.boolean().optional(),
});

const chartSpecSchema = z.object({
  chartType: z.enum(['line', 'bar', 'scatter', 'histogram', 'pie']),
  title: z.string(),
  xLabel: z.string(),
  yLabel: z.string(),
  series: z.array(
    z.object({ name: z.string(), data: z.array(z.object({ x: z.union([z.string(), z.number()]), y: z.number() })) }),
  ),
  truncated: z.boolean().optional(),
  totalPoints: z.number().optional(),
});

const cellBase = { id: z.string(), stale: z.boolean().optional() };

const markdownCellSchema = z.object({
  ...cellBase,
  kind: z.literal('markdown'),
  author: z.enum(['agent', 'user']),
  source: z.string(),
});

const sqlCellSchema = z.object({
  ...cellBase,
  kind: z.literal('sql'),
  author: z.enum(['agent', 'user']),
  sql: z.string(),
  frameName: z.string(),
  sourceLabel: z.string(),
  status: z.enum(['awaiting-approval', 'running', 'ok', 'error', 'rejected']),
  readOnly: z.boolean(),
  approvalRequired: z.boolean().optional(),
  elapsedMs: z.number().optional(),
  preview: framePreviewSchema.optional(),
  emits: dataframeRefSchema.optional(),
  error: z.string().optional(),
});

const toolCellSchema = z.object({
  ...cellBase,
  kind: z.literal('tool'),
  // Defaulted: tool cells predate op blocks being user-addable, so a `.book`
  // written before that has no author field. Everything in one is the
  // agent's work, which is exactly what the default says.
  author: z.enum(['agent', 'user']).default('agent'),
  toolName: z.string(),
  input: z.record(z.string(), z.unknown()),
  inputs: z.array(z.string()),
  status: z.enum(['idle', 'running', 'ok', 'error']),
  preview: framePreviewSchema.optional(),
  emits: dataframeRefSchema.optional(),
  error: z.string().optional(),
});

const chartCellSchema = z.object({
  ...cellBase,
  kind: z.literal('chart'),
  author: z.enum(['agent', 'user']).default('agent'),
  toolName: z.string(),
  // Optional since a user-added chart block has no spec until it is
  // configured and run.
  chart: chartSpecSchema.optional(),
  caption: z.string(),
  sourceFrame: z.string(),
  input: z.record(z.string(), z.unknown()),
  status: z.enum(['idle', 'running', 'ok', 'error']),
  error: z.string().optional(),
});

const pythonCellSchema = z.object({
  ...cellBase,
  kind: z.literal('python'),
  author: z.enum(['agent', 'user']),
  code: z.string(),
  status: z.enum(['idle', 'running', 'ok', 'error']),
  stdout: z.string().optional(),
  stderr: z.string().optional(),
  textResult: z.string().optional(),
  images: z.array(z.string()).optional(),
  error: z.object({ ename: z.string(), evalue: z.string(), traceback: z.array(z.string()) }).optional(),
  executionCount: z.number().optional(),
});

const bookCellSchema = z.discriminatedUnion('kind', [
  markdownCellSchema,
  sqlCellSchema,
  toolCellSchema,
  chartCellSchema,
  pythonCellSchema,
]);

const traceCallSchema = z.object({
  toolName: z.string(),
  summary: z.string(),
  cellId: z.string(),
  ok: z.boolean(),
});

const bookThreadPartSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('ask'), text: z.string() }),
  z.object({ type: z.literal('trace'), lines: z.array(z.object({ label: z.string(), value: z.string() })) }),
  z.object({ type: z.literal('say'), text: z.string() }),
  z.object({ type: z.literal('calls'), calls: z.array(traceCallSchema) }),
  z.object({ type: z.literal('error'), message: z.string() }),
]);

const persistedBookSessionSchema = z.object({
  id: z.string(),
  title: z.string(),
  // Defaulted rather than required: a `.book` exported before books had
  // kinds is still a perfectly good safety book, and refusing it would break
  // files users have already shared with each other.
  kind: z.enum(['safety', 'python']).default('safety'),
  createdAt: z.string(),
  updatedAt: z.string(),
  connectionId: z.string().nullable(),
  book: z.object({
    id: z.string(),
    cells: z.array(bookCellSchema),
  }),
  thread: z.array(bookThreadPartSchema),
  // Input is `unknown` on purpose: this parses a file that may have been
  // written by an older build or another user, so what matters is that the
  // *output* is a PersistedBookSession. Pinning the input too would forbid
  // `kind`'s default, which is exactly the compatibility this needs.
}) satisfies z.ZodType<PersistedBookSession, z.ZodTypeDef, unknown>;

export async function exportBook(
  session: PersistedBookSession,
  parentWindow?: BrowserWindow,
): Promise<{ canceled: boolean; filePath?: string }> {
  const options: Electron.SaveDialogOptions = {
    title: 'Export book',
    defaultPath: bookFileName(session.title),
    filters: [{ name: 'Book', extensions: ['book'] }],
  };
  const { canceled, filePath } = parentWindow
    ? await dialog.showSaveDialog(parentWindow, options)
    : await dialog.showSaveDialog(options);

  if (canceled || !filePath) return { canceled: true };

  await writeFile(filePath, JSON.stringify(session, null, 2), 'utf-8');
  return { canceled: false, filePath };
}

// Imported books get a fresh id and a reset connectionId: the exporting
// user's connection id means nothing on the importer's machine (they likely
// don't even have a saved connection with that id), so binding a source is
// left for the importer to do explicitly via AgentRail rather than silently
// pointing at nothing or someone else's connection.
export async function importBook(parentWindow?: BrowserWindow): Promise<PersistedBookSession | null> {
  const options: Electron.OpenDialogOptions = {
    title: 'Import book',
    properties: ['openFile'],
    filters: [{ name: 'Book', extensions: ['book'] }],
  };
  const { canceled, filePaths } = parentWindow
    ? await dialog.showOpenDialog(parentWindow, options)
    : await dialog.showOpenDialog(options);

  if (canceled || !filePaths[0]) return null;

  const raw = await readFile(filePaths[0], 'utf-8');
  const parsed = persistedBookSessionSchema.parse(JSON.parse(raw));
  const now = new Date().toISOString();

  // A `.book` file can arrive from anyone, so the cell/kind agreement is
  // re-checked here rather than assumed: zod validates each cell's *shape*,
  // but nothing in the schema stops a hand-edited file declaring
  // kind: 'safety' and carrying Python cells. Dropping them keeps the
  // invariant BookWriter enforces everywhere else true of imports too.
  const cells = parsed.book.cells.filter((c) => allowsCellKind(parsed.kind, c.kind));

  return {
    ...parsed,
    id: crypto.randomUUID(),
    connectionId: null,
    createdAt: now,
    updatedAt: now,
    book: { ...parsed.book, cells },
  };
}
