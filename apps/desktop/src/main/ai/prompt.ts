// Chat mode's prompt assembly.
//
// The system prompt itself no longer lives here: its wording moved to
// ./prompts/content/ (base/*, modes/chat/agent/*, dialect/*) and is composed
// by ./prompts/render.ts, the same pipeline both book kinds use. What is left
// in this file is the part that was never prose — rendering the schema,
// history and last-result *data* into text for the user message.
//
// buildSystemPrompt is kept as a named wrapper rather than having callers
// reach for composePrompt directly, so ../ai/agent.ts's call site is unchanged
// and "the chat prompt" stays one greppable thing.
import { DIALECT_LABEL, type DriverId } from '../../shared/driver';
import type { PythonStatus } from '../../shared/python';
import type { ChatTurn, LastQueryResultSummary, SchemaSnapshot } from '../../shared/types';
import { composePrompt } from './prompts';

export function buildSystemPrompt(
  driver: DriverId,
  secondaryDriver?: DriverId,
  pythonStatus?: PythonStatus,
): string {
  return composePrompt({ mode: 'chat', driver, secondaryDriver, pythonStatus });
}

function pushTableLines(lines: string[], table: SchemaSnapshot['tables'][number], label: string): void {
  lines.push(`${label} ${table.name}:`);
  for (const col of table.columns) {
    const flags = [
      col.isPrimaryKey ? 'PK' : null,
      col.isForeignKey && col.references
        ? `FK -> ${col.references.table}.${col.references.column}`
        : null,
      col.nullable ? 'nullable' : 'not null',
    ]
      .filter(Boolean)
      .join(', ');
    lines.push(`  - ${col.name}: ${col.dataType} (${flags})`);
  }
  lines.push('');
}

function renderSchemaLines(schema: SchemaSnapshot): string[] {
  const lines: string[] = [`Database: ${schema.schema}`, ''];
  for (const table of schema.tables) {
    pushTableLines(lines, table, 'Table');
  }
  // Views are query-able the same as tables (just not writable) — worth
  // listing separately so the model knows which of these are which without
  // guessing from naming conventions.
  for (const view of schema.views) {
    pushTableLines(lines, view, 'View');
  }
  return lines;
}

// `schema` is absent when the user has the "Share schema with AI" toggle
// off — the model gets no table/column names at all, this turn or any
// future turn while it stays off (see buildSystemPromptFor's note on this).
// `secondary` is only present when the user has designated a second, live
// connection ("Connection B") — see AskAgentRequest.secondary. With neither,
// this returns exactly the single unlabeled schema block it always has, so
// existing single-connection chats see no change. With `secondary`, both
// schemas are rendered in clearly labeled blocks so the model can't conflate
// a table name that happens to exist in both (e.g. migrating `orders` from
// MySQL to MariaDB, where both connections may well have an `orders` table).
export function buildSchemaContext(
  schema: SchemaSnapshot | undefined,
  driver: DriverId,
  secondary?: { driver: DriverId; schema: SchemaSnapshot },
): string {
  if (!schema) {
    return 'No database schema has been shared for this conversation — the user has schema sharing turned off.';
  }
  if (!secondary) return renderSchemaLines(schema).join('\n');

  return [
    `=== Connection A (${DIALECT_LABEL[driver]}) schema ===`,
    ...renderSchemaLines(schema),
    `=== Connection B (${DIALECT_LABEL[secondary.driver]}) schema ===`,
    ...renderSchemaLines(secondary.schema),
  ].join('\n');
}

export function buildHistoryContext(history: ChatTurn[]): string {
  if (history.length === 0) return '';
  const lines = ['Recent conversation history (most recent last):', ''];
  for (const turn of history) {
    lines.push(`User: ${turn.question}`);
    lines.push(`Assistant: ${turn.text}`);
    if (turn.sql) lines.push(`SQL run: ${turn.sql}`);
    if (turn.result) {
      lines.push(
        `Result: ${turn.result.rowCount} row(s), columns [${turn.result.columns.join(', ')}], ${turn.result.elapsedMs}ms`,
      );
    }
    lines.push('');
  }
  return lines.join('\n');
}

export function buildLastResultContext(lastResult?: LastQueryResultSummary): string {
  if (!lastResult) return '';
  return `The most recent query in this session returned ${lastResult.rowCount} row(s) with columns [${lastResult.columns.join(', ')}] in ${lastResult.elapsedMs}ms.`;
}
