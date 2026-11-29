// Validation for everything the renderer can send to change a notebook cell.
//
// The IPC surface used to accept an arbitrary Partial<BookCell> and write it
// straight into the notebook, so a compromised or buggy renderer could forge
// state: mark an unapproved write as 'ok', attach fake results, or change a
// cell's kind. Here each operation accepts only the fields it legitimately
// needs, and main constructs the rest.
import { z } from 'zod';
import type { BookCell, BookKind, ChartCell, MarkdownCell, PythonCell, SqlCell, ToolCell } from '../../../shared/book-types';
import { allowsCellKind } from '../../../shared/bookProfiles';
import { opDefinition } from '../../../shared/opCatalog';
import { frameNameSchema } from './deriveOps';

const id = z.string().min(1).max(100);
const MAX_SOURCE = 200_000;

const newCellSchema = z.discriminatedUnion('kind', [
  z.object({ id, kind: z.literal('markdown') }),
  z.object({ id, kind: z.literal('sql') }),
  z.object({ id, kind: z.literal('python') }),
  z.object({ id, kind: z.literal('tool'), toolName: z.string().min(1).max(64) }),
  z.object({ id, kind: z.literal('chart'), toolName: z.string().min(1).max(64) }),
]);

/** Builds a fresh, empty user cell. Only the id, kind and operation come from the renderer. */
export function buildNewUserCell(raw: unknown, bookKind: BookKind, frameName: string): BookCell {
  const parsed = newCellSchema.parse(raw);
  if (!allowsCellKind(bookKind, parsed.kind)) {
    throw new Error(`A ${bookKind} notebook can't hold ${parsed.kind} cells.`);
  }
  switch (parsed.kind) {
    case 'markdown':
      return { id: parsed.id, kind: 'markdown', author: 'user', source: '' } satisfies MarkdownCell;
    case 'python':
      return { id: parsed.id, kind: 'python', author: 'user', code: '', status: 'idle' } satisfies PythonCell;
    case 'sql':
      return {
        id: parsed.id,
        kind: 'sql',
        author: 'user',
        sql: '',
        frameName,
        sourceLabel: '',
        status: 'idle',
        readOnly: true,
      } satisfies SqlCell;
    case 'tool':
    case 'chart': {
      const def = opDefinition(parsed.toolName);
      if (!def) throw new Error(`Unknown operation "${parsed.toolName}".`);
      if (def.emitsFrame !== (parsed.kind === 'tool')) throw new Error('Operation and cell kind disagree.');
      return parsed.kind === 'tool'
        ? ({ id: parsed.id, kind: 'tool', author: 'user', toolName: parsed.toolName, input: {}, inputs: [], status: 'idle' } satisfies ToolCell)
        : ({
            id: parsed.id,
            kind: 'chart',
            author: 'user',
            toolName: parsed.toolName,
            caption: '',
            sourceFrame: '',
            input: {},
            status: 'idle',
          } satisfies ChartCell);
    }
  }
}

/** A hand-edit of a cell's source text. Never touches status or results. */
export function validateSourcePatch(cell: BookCell, raw: unknown): Partial<BookCell> {
  switch (cell.kind) {
    case 'markdown':
      return z.object({ source: z.string().max(MAX_SOURCE) }).strict().parse(raw);
    case 'python':
      return z.object({ code: z.string().max(MAX_SOURCE) }).strict().parse(raw);
    case 'sql':
      return z
        .object({ sql: z.string().max(MAX_SOURCE).optional(), frameName: frameNameSchema.optional() })
        .strict()
        .parse(raw);
    case 'chart':
      return z.object({ caption: z.string().max(500) }).strict().parse(raw);
    default:
      throw new Error(`${cell.kind} cells can't be edited this way.`);
  }
}

// Python run results, produced in main by notebook:runCell and relayed by the
// renderer for persistence. Capped here too, so books.json stays bounded.
const pythonResultSchema = z
  .object({
    status: z.enum(['idle', 'running', 'ok', 'error']),
    stdout: z.string().max(260_000).optional(),
    stderr: z.string().max(260_000).optional(),
    textResult: z.string().max(60_000).optional(),
    html: z.string().max(420_000).optional(),
    images: z.array(z.string().max(4_200_000)).max(12).optional(),
    error: z
      .object({ ename: z.string().max(500), evalue: z.string().max(20_000), traceback: z.array(z.string().max(20_000)).max(60) })
      .optional(),
    executionCount: z.number().int().nonnegative().optional(),
    truncated: z.boolean().optional(),
    stale: z.boolean().optional(),
  })
  .strict();

export function validatePythonResult(cell: BookCell, raw: unknown): Partial<BookCell> {
  if (cell.kind !== 'python') throw new Error('Only Python cells record run results.');
  return pythonResultSchema.parse(raw);
}

/** Operands of a step or chart. Deep validation happens when it runs (deriveOps). */
export function validateOpInput(cell: BookCell, raw: unknown): Record<string, unknown> {
  if (cell.kind !== 'tool' && cell.kind !== 'chart') throw new Error('Only steps and charts have operands.');
  const input = z.record(z.string(), z.unknown()).parse(raw);
  if (JSON.stringify(input).length > 20_000) throw new Error('Operands are too large.');
  return input;
}
