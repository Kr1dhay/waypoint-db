// Shared IPC contract between main and renderer. This mirrors
// ai-database/src/lib/types.ts (the Tauri command shapes) so the ported
// renderer components need no changes to their prop types.
import type { DriverId } from './driver';
import type { ChartSpec, TableSpec } from './agent-types';
import type { TransferConfig } from './transfer-types';

export type { DriverId } from './driver';

// A bastion/jump host to tunnel through when the database itself isn't
// directly reachable from this machine (a private subnet, an on-prem
// server behind a firewall) — see main/security/sshTunnel.ts, the only
// place this is actually used. Only offered for TCP-reachable drivers
// (mysql/mariadb/postgres/redshift/mssql/oracle) — sqlite is a local file,
// and Snowflake/Databricks are already internet-reachable SaaS endpoints
// nobody puts behind a bastion.
export interface SshTunnelConfig {
  host: string;
  port: number;
  user: string;
  authMethod: 'password' | 'privateKey';
  // Always present as a (possibly empty) string, matching ConnectionInput's
  // own convention for driver-specific fields that don't all apply at once
  // — only whichever one `authMethod` selects is actually used.
  password: string;
  // Pasted PEM text, not a file path — main process has no reason to read
  // arbitrary files off disk on the renderer's say-so.
  privateKey: string;
  passphrase: string;
  // SHA-256 of the bastion's host key, recorded on first successful connect
  // (trust on first use). Every later connect must present the same key, or
  // it's refused as a possible man-in-the-middle. Set by main only.
  hostKeySha256?: string;
}

// The main-process-only shape — holds the real connection string
// (credentials included). Never crosses IPC to the renderer; persisted to
// disk encrypted (see src/main/security/secretStorage.ts). Everything
// outside src/main/db/ should use SavedConnection (below) instead.
export interface SavedConnectionRecord {
  id: string;
  name: string;
  url: string;
  sshTunnel: SshTunnelConfig | null;
}

// What the renderer actually gets — no credentials, just enough to list and
// select a connection. `host` is a redacted display string (user@host:port/db,
// password stripped) built by redactConnectionUrl in connections.ts. `driver`
// is derived from the real URL once, in main (toPublicConnection in
// connections.ts) — the one exception to "always derive from the URL scheme,
// never store it alongside" (see shared/driver.ts's header): the renderer
// never holds the URL at all post-redaction, so main computes it once and
// hands over the answer instead of the thing the renderer would derive it
// from.
export interface SavedConnection {
  id: string;
  name: string;
  host: string;
  driver: DriverId;
  // Whether this connection tunnels through a bastion host — shown as a
  // small indicator in the connection list. Never the tunnel's own
  // host/credentials; those stay main-process-only like the rest of a
  // SavedConnectionRecord.
  hasSshTunnel: boolean;
}

// An explicitly user-named, persisted query (src/main/db/savedQueries.ts) —
// unlike query run-history, which is capped, per-tab, and in-memory only.
// No credentials involved, so — unlike SavedConnectionRecord/SavedConnection
// above — this is the same shape on both sides of IPC, nothing to redact.
export interface SavedQuery {
  id: string;
  name: string;
  sql: string;
  driver: DriverId | null;
  createdAt: string;
}

export type SslMode = 'disable' | 'require' | 'verify-full';

export interface ConnectionInput {
  driver: DriverId;
  name: string;
  host: string;
  port: number;
  user: string;
  password: string;
  database: string;
  // sqlite only — the local file path. bigquery only — the path to a
  // service-account JSON key file. Empty for every other driver.
  filePath: string;
  // TLS for host/port drivers, written to the URL as ?sslmode=…:
  //   disable      no TLS (local databases)
  //   require      encrypted, server certificate NOT verified (common for
  //                managed hosts whose certs don't chain to a public CA)
  //   verify-full  encrypted and the certificate is verified (safest)
  sslMode: SslMode;
  // snowflake only — account identifier (e.g. "xy12345" or
  // "xy12345.us-east-1"), used in place of host/port. Snowflake has no
  // concept of a port. bigquery only — the GCP project id, same
  // host-slot role.
  account: string;
  // snowflake only — the schema within `database` to connect to.
  schema: string;
  // snowflake only — the virtual warehouse to run queries against. Required
  // by Snowflake to execute any query, but left optional here so the user
  // sees a clear "must select a warehouse" validation error instead of a
  // cryptic driver-level one.
  warehouse: string;
  // snowflake only — the security role to assume for the session. Empty
  // means "use the user's default role".
  role: string;
  // databricks only — the SQL warehouse/cluster HTTP path (e.g.
  // "/sql/1.0/warehouses/abc123def456"), found on the warehouse's
  // Connection Details tab. Databricks has no concept of a port either;
  // `password` doubles as the personal access token for this driver.
  httpPath: string;
  // bigquery only — the dataset's region (e.g. "US", "EU", "us-central1").
  // Nothing else has a concept this maps onto.
  location: string;
  // bigquery only — a pasted service-account (or Workload Identity
  // Federation) credentials JSON blob, as an alternative to `filePath`
  // pointing at one on disk. Real secret material (a private key, for a
  // service account), so it gets the same "never round-tripped back to the
  // renderer, blank means keep the existing one on edit" treatment as
  // `password` — see parseConnectionInput and connections.ts's
  // withExistingCredentialsJson.
  credentialsJson: string;
  // See SshTunnelConfig above. null = connect directly, no tunnel.
  sshTunnel: SshTunnelConfig | null;
}

export interface ConnectionConfig {
  id: string;
  name: string;
  host: string;
  port: number;
  database: string;
  driver: DriverId;
  readOnly: boolean;
}

export interface ColumnMeta {
  name: string;
  dataType: string;
  isPrimaryKey: boolean;
  isForeignKey: boolean;
  references?: { table: string; column: string };
  nullable: boolean;
}

export interface TableMeta {
  name: string;
  schema: string;
  columns: ColumnMeta[];
}

export interface SchemaSnapshot {
  schema: string;
  tables: TableMeta[];
  // Views, shown as their own section in the sidebar (Phase 2) — reuses
  // TableMeta since a view has columns the same shape a table does. Every
  // driver's getSchema populates this from the same schema-wide column/FK
  // queries it already runs for tables; no per-view round trips.
  views: TableMeta[];
}

// Reserved for the future index-management/EXPLAIN phase (DriverAdapter's
// optional listIndexes) — not populated by any adapter yet.
export interface IndexMeta {
  name: string;
  table: string;
  columns: string[];
  unique: boolean;
}

export type CellValue = string | number | boolean | null;

export interface QueryResult {
  columns: string[];
  rows: CellValue[][];
  rowCount: number;
  elapsedMs: number;
  // true when the query returned more rows than MAX_RESULT_ROWS
  // (src/main/db/query.ts) and got capped — `rows`/`rowCount` reflect only
  // the capped set, not the query's real total.
  truncated: boolean;
}

// One prior question/answer pair, sent back to the AI so it can resolve
// follow-up questions ("now filter that to last month").
export interface ChatTurn {
  question: string;
  text: string;
  sql: string;
  result?: LastQueryResultSummary;
}

// Shape of the last query result only — never the row data itself.
export interface LastQueryResultSummary {
  rowCount: number;
  elapsedMs: number;
  columns: string[];
}

// One step of an agent message's live timeline, in the order it streamed
// in. This is new — the old app only ever had a flat {text, sql} reply
// (see the migration plan's "Core AI-loop redesign"); the streaming,
// tool-calling, approve-before-run loop needs an ordered sequence of parts
// instead of a single shot.
export type ChatPart =
  | { type: 'text'; text: string }
  | {
      type: 'tool';
      toolCallId: string;
      toolName: string;
      input?: unknown;
      output?: unknown;
      status: 'running' | 'done';
    }
  | {
      type: 'sql-proposal';
      toolCallId: string;
      sql: string;
      explanation: string;
      readOnly: boolean;
      // pending: auto-inserted into the editor (locked, uneditable) the
      // moment this arrives, awaiting Accept/Reject. executed: Accept ran it,
      // `result` is the outcome. rejected: declined — the SQL stays in the
      // editor, now editable, but was never run. blocked: Accept was clicked,
      // but safety mode refused the statement, so it never reached the DB —
      // `blockedReason` carries the message shown to the user.
      status: 'pending' | 'rejected' | 'executed' | 'blocked';
      result?: QueryResult;
      blockedReason?: string;
      // Which connection this proposal runs against — 'secondary' only ever
      // appears when the chat had a designated Connection B at ask-time (see
      // AskAgentRequest.secondary in shared/agent-types.ts).
      target: 'primary' | 'secondary';
    }
  | { type: 'chart'; toolCallId: string; chart: ChartSpec }
  | { type: 'table'; toolCallId: string; table: TableSpec }
  // The AI's proposeTransfer tool call (main/ai/agent.ts), rendered as its
  // own card (TransferProposalCard in AgentPanel.tsx) rather than reusing
  // sql-proposal — a transfer never touches the SQL editor, and its
  // 'running' status carries live row-count progress a single SQL result
  // never needs. pending -> approve/reject; rejected -> declined, nothing
  // ran; running -> main is mid-copy, rowsCopied/totalRows update live as
  // 'transfer-progress' events arrive; done/error are terminal.
  | ({
      type: 'transfer-proposal';
      toolCallId: string;
      explanation: string;
      status: 'pending' | 'rejected' | 'running' | 'done' | 'error';
      rowsCopied?: number;
      totalRows?: number | null;
      errorMessage?: string;
    } & TransferConfig)
  | { type: 'error'; message: string };

export interface ChatMessage {
  id: string;
  role: 'user' | 'agent';
  // User messages: a single line of text. Agent messages: an ordered
  // timeline of parts (text/tool/sql-proposal/error), appended to live as
  // 'agent:event' pushes arrive — see App.tsx's handleAgentEvent.
  text?: string;
  parts?: ChatPart[];
  // Set once this message's SQL is actually run, so it can be replayed to
  // the AI as history context on later turns (see buildChatHistory in
  // App.tsx). Derived from the last executed sql-proposal part.
  sql?: string;
  resultSummary?: LastQueryResultSummary;
}

// A persisted, independent AI conversation (src/main/db/chats.ts) — global,
// not tied to any one query tab. `messages` is the full live transcript,
// overwritten wholesale on every save (see App.tsx's scheduleSave), not
// appended to. No credentials involved, so — like SavedQuery — this is the
// same shape on both sides of IPC, nothing to redact.
export interface Chat {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  messages: ChatMessage[];
  // Whether the AI may see the values of query results run from this chat.
  // Chosen while the chat is still an unsent draft and fixed from its first
  // message on — main reads it straight off this record when an approval
  // comes back (see agent.ts), so a chat can never flip mid-conversation.
  // Absent on chats saved before this existed: treated as off.
  shareResultsWithAi?: boolean;
}
