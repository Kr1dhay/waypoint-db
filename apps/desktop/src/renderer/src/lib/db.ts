// src/renderer/src/lib/db.ts — the ONLY place that talks to the main
// process for DB operations, via the window.api bridge exposed in
// src/preload/index.ts. This replaces @tauri-apps/api's `invoke` calls
// one-for-one; the AI conversation itself (streaming, tool calls, SQL
// approval) is handled separately in App.tsx via window.api.ai, since it
// isn't a simple request/response the way these are.
import type {
  Chat,
  ConnectionConfig,
  ConnectionInput,
  DriverId,
  QueryResult,
  SavedConnection,
  SavedQuery,
  SchemaSnapshot,
  TransferConfig,
} from './types';
import type { ChatMessage } from './ui';

export const buildConnectionUrl = window.api.buildConnectionUrl;

export async function listConnections(): Promise<SavedConnection[]> {
  return window.api.db.listConnections();
}

export async function testConnection(values: ConnectionInput): Promise<void> {
  const url = buildConnectionUrl(values);
  return window.api.db.testConnection(url, values.sshTunnel);
}

export async function saveConnection(
  name: string,
  url: string,
  sshTunnel: ConnectionInput['sshTunnel'],
): Promise<SavedConnection> {
  return window.api.db.saveConnection(name, url, sshTunnel);
}

export async function connectToDb(id: string): Promise<void> {
  return window.api.db.connectToDb(id);
}

export async function disconnectFromDb(id: string): Promise<void> {
  return window.api.db.disconnect(id);
}

export async function deleteConnection(id: string): Promise<void> {
  return window.api.db.deleteConnection(id);
}

export async function getConnectionForEdit(id: string): Promise<ConnectionInput | null> {
  return window.api.db.getConnectionForEdit(id);
}

export async function updateConnection(
  id: string,
  values: ConnectionInput,
  trustNewHostKey = false,
): Promise<SavedConnection> {
  const url = buildConnectionUrl(values);
  return window.api.db.updateConnection(id, values.name, url, values.sshTunnel, trustNewHostKey);
}

export async function runQuery(connectionId: string, sql: string, queryId: string): Promise<QueryResult> {
  return window.api.db.runQuery(connectionId, sql, queryId);
}

export function cancelQuery(queryId: string): void {
  window.api.db.cancelQuery(queryId);
}

export async function getSchema(connectionId: string): Promise<SchemaSnapshot> {
  return window.api.db.getSchema(connectionId);
}

export async function beginTransaction(connectionId: string): Promise<void> {
  return window.api.db.beginTransaction(connectionId);
}

export async function commitTransaction(connectionId: string): Promise<void> {
  return window.api.db.commitTransaction(connectionId);
}

export async function rollbackTransaction(connectionId: string): Promise<void> {
  return window.api.db.rollbackTransaction(connectionId);
}

export async function exportCsv(result: QueryResult): Promise<{ canceled: boolean; filePath?: string }> {
  return window.api.db.exportCsv(result);
}

export async function startTransfer(config: TransferConfig): Promise<{ transferId: string }> {
  return window.api.db.startTransfer(config);
}

export function cancelTransfer(transferId: string): void {
  window.api.db.cancelTransfer(transferId);
}

export async function listSavedQueries(): Promise<SavedQuery[]> {
  return window.api.queries.list();
}

export async function saveQuery(name: string, sql: string, driver: DriverId | null): Promise<SavedQuery> {
  return window.api.queries.save(name, sql, driver);
}

export async function deleteSavedQuery(id: string): Promise<void> {
  return window.api.queries.delete(id);
}

export async function saveQueryToFile(sql: string): Promise<{ canceled: boolean; filePath?: string }> {
  return window.api.queries.saveToFile(sql);
}

export async function listChats(): Promise<Chat[]> {
  return window.api.chats.list();
}

export async function createChat(id: string, shareResultsWithAi: boolean): Promise<Chat> {
  return window.api.chats.create(id, shareResultsWithAi);
}

export async function renameChat(id: string, title: string): Promise<void> {
  return window.api.chats.rename(id, title);
}

export async function deleteChat(id: string): Promise<void> {
  return window.api.chats.delete(id);
}

export async function saveChatMessages(id: string, messages: ChatMessage[]): Promise<void> {
  return window.api.chats.saveMessages(id, messages);
}

// Legacy — kept for StatusBar shim compatibility
export type { ConnectionConfig };
