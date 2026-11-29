// Shared contract for the table/data transfer feature (main/db/transfer/) —
// moving a table's rows from one saved connection to another, same or
// different driver. Two entry points share this exact shape: the dedicated
// "Transfer" UI (ExplorerSidebar's per-table action -> TransferModal) and the
// AI's `proposeTransfer` tool (main/ai/agent.ts) — both end up calling
// main/db/transfer/engine.ts's runTransfer with a TransferConfig, so neither
// path can drift from the other's behavior.
export interface TransferConfig {
  sourceConnectionId: string;
  sourceTable: string;
  destConnectionId: string;
  // Defaults to sourceTable in the UI, but always explicit here — the engine
  // never assumes the names match.
  destTable: string;
  // If the destination table doesn't already exist, generate and run a
  // CREATE TABLE from the source table's column types (mapped through
  // main/db/transfer/typeMapping.ts) before copying any rows. If false and
  // the table is missing, the transfer fails fast with a clear error instead
  // of inserting into nothing.
  createTableIfNotExists: boolean;
  // Raw SQL boolean expression, no leading "WHERE" — applied to both the
  // source row count and the paged copy. Undefined/empty copies the whole
  // table.
  whereClause?: string;
}

// Streamed progress, keyed by transferId — one immutable id per run, minted
// by whichever side starts the transfer (ipc.ts for the dedicated UI path,
// agent.ts for the AI path). Mirrors the shape (if not the transport) of
// AgentEvent/BookAgentEvent: a small tagged union pushed live as the copy
// progresses, not just a final result.
export type TransferEvent =
  | { type: 'started'; transferId: string; totalRows: number | null }
  | { type: 'table-created'; transferId: string; ddl: string }
  | { type: 'progress'; transferId: string; rowsCopied: number; totalRows: number | null }
  | { type: 'done'; transferId: string; rowsCopied: number; elapsedMs: number }
  | { type: 'error'; transferId: string; message: string }
  | { type: 'canceled'; transferId: string };
