// Implements export_csv — referenced by the old renderer's CenterColumn.tsx
// (`invoke("export_csv", { result })`) but never actually implemented on the
// Rust side (see the migration plan's "Critical finding" section). Built
// fresh here using Electron's native save dialog + a small CSV serializer.
import { dialog, type BrowserWindow } from 'electron';
import { writeFile } from 'node:fs/promises';
import type { QueryResult } from '../shared/types';

function csvEscape(value: unknown): string {
  if (value === null || value === undefined) return '';
  const str = String(value);
  // RFC 4180: quote any field containing a comma, quote, or newline, and
  // double up embedded quotes.
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function toCsv(result: QueryResult): string {
  const lines = [result.columns.map(csvEscape).join(',')];
  for (const row of result.rows) {
    lines.push(row.map(csvEscape).join(','));
  }
  return lines.join('\r\n');
}

export async function exportCsv(
  result: QueryResult,
  parentWindow?: BrowserWindow,
): Promise<{ canceled: boolean; filePath?: string }> {
  const { canceled, filePath } = await dialog.showSaveDialog(parentWindow as BrowserWindow, {
    title: 'Export query results',
    defaultPath: 'results.csv',
    filters: [{ name: 'CSV', extensions: ['csv'] }],
  });

  if (canceled || !filePath) {
    return { canceled: true };
  }

  await writeFile(filePath, toCsv(result), 'utf-8');
  return { canceled: false, filePath };
}

// Writes the editor's raw SQL text to a file of the user's choosing —
// distinct from the "Save" button's saveQuery (db/savedQueries.ts), which
// keeps a named copy in the app's own list rather than a real file on disk.
export async function exportSqlFile(
  sql: string,
  parentWindow?: BrowserWindow,
): Promise<{ canceled: boolean; filePath?: string }> {
  const { canceled, filePath } = await dialog.showSaveDialog(parentWindow as BrowserWindow, {
    title: 'Save query as file',
    defaultPath: 'query.sql',
    filters: [{ name: 'SQL', extensions: ['sql'] }],
  });

  if (canceled || !filePath) {
    return { canceled: true };
  }

  await writeFile(filePath, sql, 'utf-8');
  return { canceled: false, filePath };
}
