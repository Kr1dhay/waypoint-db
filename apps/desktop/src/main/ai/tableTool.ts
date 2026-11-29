// The table tool — renders an arbitrary slice of the AI's current dataframe
// as a TableSpec (src/shared/agent-types.ts), the same rendering-agnostic
// handoff chartTools.ts uses for charts. Auto-executed and read-only, same
// contract as chartTools.ts/tools.ts: only ever reads
// getCurrentDataframe(sessionId), never the user-visible results table, and
// needs no approval.
//
// Unlike the chart tools there's only one shape to produce — "a table" — so
// one tool suffices rather than one per chart type. Its full-resolution
// TableSpec can hold up to MAX_TABLE_ROWS rows, far more than should ever go
// back into the model's own context, so (mirroring chartTools.ts) the tool's
// `execute` return value is a small summary only; the full spec is stashed
// in a per-session slot below and read back out by agent.ts immediately
// after the tool call, purely for the 'table-ready' event to the renderer.
// Keyed by sessionId, not a single module-level value, for the same reason
// as chartTools.ts's stash: two tabs can run agent loops concurrently, and a
// shared slot would let one tab's tool call overwrite another's table data
// before agent.ts reads it back out.
import { tool } from 'ai';
import { z } from 'zod';
import { getDataframe, requireColumn, safeExecute } from './dataframe';
import type { CellValue } from '../../shared/types';
import type { TableSpec } from '../../shared/agent-types';

const MAX_TABLE_ROWS = 1000;

const lastTableSpecs = new Map<string, TableSpec>();

// Read once by agent.ts right after the table tool's tool-result chunk —
// clearing on read means a stale spec can never leak into an unrelated
// later table-ready event for the same session.
export function takeLastTableSpec(sessionId: string, toolCallId: string): TableSpec | null {
  const key = `${sessionId}:${toolCallId}`;
  const spec = lastTableSpecs.get(key) ?? null;
  lastTableSpecs.delete(key);
  return spec;
}

// Polars record values that don't fit CellValue as-is: Date/Datetime
// columns come back as JS Date objects, List/Struct columns as
// arrays/objects — handled the same way the DB driver adapters treat their
// own non-primitive cell values (see e.g. src/main/db/drivers/postgres.ts's
// toCellValue).
function toCellValue(v: unknown): CellValue {
  if (v === null || v === undefined) return null;
  if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return v;
  if (v instanceof Date) return v.toISOString();
  if (typeof v === 'bigint') return v.toString();
  return JSON.stringify(v);
}

export function createTableTools(sessionId: string) {
  const renderTable = tool({
    description:
      'Render the current query result (or a chosen subset of its columns) as a table in the chat. Use this when the user asks to see/view/list the data as a table, or whenever a tabular view communicates the analysis better than prose or a chart — e.g. several rows and columns together, or a wide result a chart would flatten. Not for a single scalar answer.',
    inputSchema: z.object({
      columns: z.array(z.string()).optional().describe('Subset of columns to include, in order. Omit to include every column.'),
      limit: z
        .number()
        .int()
        .min(1)
        .max(MAX_TABLE_ROWS)
        .optional()
        .describe(`Max rows to include (default/cap ${MAX_TABLE_ROWS}). The table can render any size — this only bounds what gets sent over.`),
      title: z.string().optional(),
      frame: z
        .string()
        .optional()
        .describe('Name of the dataframe to render. Omit to use the current one.'),
    }),
    execute: async ({ columns, limit, title, frame }, { toolCallId }) =>
      safeExecute(() => {
        const df = getDataframe(sessionId, frame);
        const selected = columns && columns.length > 0 ? columns : df.columns;
        for (const col of selected) requireColumn(df.columns, col, 'Table');

        const rowCap = limit ?? MAX_TABLE_ROWS;
        const truncated = df.height > rowCap;
        const records = df.select(...selected).head(rowCap).toRecords() as Record<string, unknown>[];
        const rows = records.map((record) => selected.map((col) => toCellValue(record[col])));

        const spec: TableSpec = {
          title: title ?? `${df.height.toLocaleString()} row${df.height === 1 ? '' : 's'}`,
          columns: selected,
          rows,
          truncated: truncated || undefined,
          totalRows: truncated ? df.height : undefined,
        };
        lastTableSpecs.set(`${sessionId}:${toolCallId}`, spec);
        return { title: spec.title, columns: selected, rowCount: rows.length, truncated: truncated || false };
      }),
  });

  return { renderTable };
}

export const tableToolNames = new Set(['renderTable']);
