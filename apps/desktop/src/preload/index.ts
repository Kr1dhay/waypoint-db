import { contextBridge, ipcRenderer } from 'electron';
import { buildConnectionUrl } from '../shared/connectionUrl';
import { IPC_CHANNELS } from '../shared/ipcChannels';
import type {
  Chat,
  ChatMessage,
  ConnectionInput,
  QueryResult,
  SavedConnection,
  SavedQuery,
  SchemaSnapshot,
  SshTunnelConfig,
} from '../shared/types';
import type { DriverId } from '../shared/driver';
import type {
  AgentEvent,
  AskAgentRequest,
  PythonCellOutput,
  SqlApprovalResponse,
  TransferApprovalResponse,
} from '../shared/agent-types';
import type { TransferConfig, TransferEvent } from '../shared/transfer-types';
import type {
  AskBookRequest,
  BookAgentEvent,
  BookApprovalResponse,
  BookCell,
  BookContextUsage,
  BookKind,
  BookSession,
  RunAllOutcome,
} from '../shared/book-types';
import type { PythonDbPackageStatus, PythonStatus } from '../shared/python';
import type {
  ActiveAiModel,
  AiListModelsResult,
  AiProviderId,
  AiSettingsView,
  AiTestResult,
} from '../shared/aiModels';
import type { AppSettings, MainErrorReport } from '../shared/appSettings';

// The renderer runs with contextIsolation on and nodeIntegration off (see
// src/main/index.ts BrowserWindow webPreferences), so it has no Node/Electron
// access by default. contextBridge is the one sanctioned hole through that
// wall: whatever we attach here becomes `window.api` in the renderer,
// structured-cloned across the isolation boundary rather than shared by
// reference. This is the Electron equivalent of what `@tauri-apps/api`'s
// `invoke` gave the old renderer for free — see src/main/ipc.ts for the
// matching ipcMain side of every channel below.
const api = {
  app: {
    getSettings: (): Promise<AppSettings> => ipcRenderer.invoke(IPC_CHANNELS.app.getSettings),
    updateSettings: (patch: Partial<AppSettings>): Promise<AppSettings> =>
      ipcRenderer.invoke(IPC_CHANNELS.app.updateSettings, patch),
    onSettingsChanged: (callback: (settings: AppSettings) => void): (() => void) => {
      const listener = (_event: Electron.IpcRendererEvent, settings: AppSettings): void => callback(settings);
      ipcRenderer.on(IPC_CHANNELS.app.settingsChanged, listener);
      return () => ipcRenderer.removeListener(IPC_CHANNELS.app.settingsChanged, listener);
    },
    onError: (callback: (report: MainErrorReport) => void): (() => void) => {
      const listener = (_event: Electron.IpcRendererEvent, report: MainErrorReport): void => callback(report);
      ipcRenderer.on(IPC_CHANNELS.app.error, listener);
      return () => ipcRenderer.removeListener(IPC_CHANNELS.app.error, listener);
    },
    openExternal: (url: string): Promise<void> => ipcRenderer.invoke(IPC_CHANNELS.app.openExternal, url),
    onMenuCommand: (callback: (command: 'open-settings' | 'open-palette' | 'new-query' | 'about') => void): (() => void) => {
      const listener = (_event: Electron.IpcRendererEvent, command: 'open-settings' | 'open-palette' | 'new-query' | 'about'): void =>
        callback(command);
      ipcRenderer.on(IPC_CHANNELS.app.menuCommand, listener);
      return () => ipcRenderer.removeListener(IPC_CHANNELS.app.menuCommand, listener);
    },
    deleteAllData: (): Promise<void> => ipcRenderer.invoke(IPC_CHANNELS.app.deleteAllData),
    getInfo: (): Promise<{ version: string; platform: string; electron: string }> =>
      ipcRenderer.invoke(IPC_CHANNELS.app.getInfo),
  },
  db: {
    listConnections: (): Promise<SavedConnection[]> => ipcRenderer.invoke(IPC_CHANNELS.db.listConnections),
    testConnection: (url: string, sshTunnel: SshTunnelConfig | null): Promise<void> =>
      ipcRenderer.invoke(IPC_CHANNELS.db.testConnection, url, sshTunnel),
    saveConnection: (name: string, url: string, sshTunnel: SshTunnelConfig | null): Promise<SavedConnection> =>
      ipcRenderer.invoke(IPC_CHANNELS.db.saveConnection, name, url, sshTunnel),
    connectToDb: (id: string): Promise<void> => ipcRenderer.invoke(IPC_CHANNELS.db.connectToDb, id),
    disconnect: (id: string): Promise<void> => ipcRenderer.invoke(IPC_CHANNELS.db.disconnect, id),
    deleteConnection: (id: string): Promise<void> => ipcRenderer.invoke(IPC_CHANNELS.db.deleteConnection, id),
    // Prefills the edit-connection form — password always comes back blank
    // (main never sends a decrypted credential to the renderer); leaving it
    // blank on save keeps the existing password (see updateConnection).
    getConnectionForEdit: (id: string): Promise<ConnectionInput | null> =>
      ipcRenderer.invoke(IPC_CHANNELS.db.getConnectionForEdit, id),
    updateConnection: (
      id: string,
      name: string,
      url: string,
      sshTunnel: SshTunnelConfig | null,
      trustNewHostKey?: boolean,
    ): Promise<SavedConnection> =>
      ipcRenderer.invoke(IPC_CHANNELS.db.updateConnection, id, name, url, sshTunnel, trustNewHostKey),
    runQuery: (connectionId: string, sql: string, queryId: string): Promise<QueryResult> =>
      ipcRenderer.invoke(IPC_CHANNELS.db.runQuery, connectionId, sql, queryId),
    // Fire-and-forget: asks main to abort whichever runQuery call is
    // currently using this queryId, if one still is.
    cancelQuery: (queryId: string): void => {
      ipcRenderer.send(IPC_CHANNELS.db.cancelQuery, queryId);
    },
    getSchema: (connectionId: string): Promise<SchemaSnapshot> =>
      ipcRenderer.invoke(IPC_CHANNELS.db.getSchema, connectionId),
    beginTransaction: (connectionId: string): Promise<void> =>
      ipcRenderer.invoke(IPC_CHANNELS.db.beginTransaction, connectionId),
    commitTransaction: (connectionId: string): Promise<void> =>
      ipcRenderer.invoke(IPC_CHANNELS.db.commitTransaction, connectionId),
    rollbackTransaction: (connectionId: string): Promise<void> =>
      ipcRenderer.invoke(IPC_CHANNELS.db.rollbackTransaction, connectionId),
    exportCsv: (result: QueryResult): Promise<{ canceled: boolean; filePath?: string }> =>
      ipcRenderer.invoke(IPC_CHANNELS.db.exportCsv, result),
    pickSqliteFile: (): Promise<string | null> => ipcRenderer.invoke(IPC_CHANNELS.db.pickSqliteFile),
    pickJsonKeyFile: (): Promise<string | null> => ipcRenderer.invoke(IPC_CHANNELS.db.pickJsonKeyFile),

    // Starts a table/data transfer between two saved connections (see
    // src/main/db/transfer/engine.ts) and returns immediately with a
    // transferId — progress streams in separately via onTransferEvent, not
    // as this invoke's return value, same shape as ai.ask/requestId below.
    startTransfer: (config: TransferConfig): Promise<{ transferId: string }> =>
      ipcRenderer.invoke(IPC_CHANNELS.db.startTransfer, config),
    // Fire-and-forget: asks main to abort whichever transfer is currently
    // using this transferId, if one still is.
    cancelTransfer: (transferId: string): void => {
      ipcRenderer.send(IPC_CHANNELS.db.cancelTransfer, transferId);
    },
    onTransferEvent: (callback: (event: TransferEvent) => void): (() => void) => {
      const listener = (_event: Electron.IpcRendererEvent, transferEvent: TransferEvent): void =>
        callback(transferEvent);
      ipcRenderer.on(IPC_CHANNELS.db.transferEvent, listener);
      return () => ipcRenderer.removeListener(IPC_CHANNELS.db.transferEvent, listener);
    },
  },
  ai: {
    // Starts the agent loop and returns immediately with a requestId — the
    // actual conversation streams in via onAgentEvent, it is not the return
    // value of this call. See src/main/ipc.ts's 'ai:ask' handler.
    ask: (request: Omit<AskAgentRequest, 'requestId'>): Promise<{ requestId: string }> =>
      ipcRenderer.invoke(IPC_CHANNELS.ai.ask, request),

    // Subscribes to every step of the agent loop as it happens (text,
    // tool-call, tool-result, sql-proposal, sql-executed, ...). Returns an
    // unsubscribe function; call it on unmount to avoid leaking listeners
    // across repeated chat sessions.
    onAgentEvent: (callback: (event: AgentEvent) => void): (() => void) => {
      const listener = (_event: Electron.IpcRendererEvent, agentEvent: AgentEvent): void =>
        callback(agentEvent);
      ipcRenderer.on(IPC_CHANNELS.ai.event, listener);
      return () => ipcRenderer.removeListener(IPC_CHANNELS.ai.event, listener);
    },

    // Fire-and-forget: answers a pending 'sql-proposal' event with the
    // user's approve/edit/reject decision.
    approveSql: (response: SqlApprovalResponse): void => {
      ipcRenderer.send(IPC_CHANNELS.ai.approveSql, response);
    },

    // Fire-and-forget: answers a pending 'transfer-proposal' event with the
    // user's approve/reject decision (see the proposeTransfer tool in
    // src/main/ai/agent.ts).
    approveTransfer: (response: TransferApprovalResponse): void => {
      ipcRenderer.send(IPC_CHANNELS.ai.approveTransfer, response);
    },

    // Fire-and-forget: frees a query tab's dataframe session on the main
    // side (see src/main/ai/dataframe.ts) — call when the owning tab closes
    // or its chat is reset.
    endSession: (sessionId: string): void => {
      ipcRenderer.send(IPC_CHANNELS.ai.endSession, sessionId);
    },

    // Fire-and-forget: the Stop button. Aborts the turn in main.
    cancel: (requestId: string): void => {
      ipcRenderer.send(IPC_CHANNELS.ai.cancel, requestId);
    },

    getActiveModel: (): Promise<ActiveAiModel> => ipcRenderer.invoke(IPC_CHANNELS.ai.getActiveModel),

    // Settings → AI. Keys are write-only from here: getSettings returns
    // hasKey + last four characters, never the key.
    getSettings: (): Promise<AiSettingsView> => ipcRenderer.invoke(IPC_CHANNELS.ai.getSettings),
    setProvider: (provider: AiProviderId): Promise<AiSettingsView> =>
      ipcRenderer.invoke(IPC_CHANNELS.ai.setProvider, provider),
    setModel: (provider: AiProviderId, modelId: string, contextWindow?: number): Promise<AiSettingsView> =>
      ipcRenderer.invoke(IPC_CHANNELS.ai.setModel, provider, modelId, contextWindow),
    setKey: (provider: AiProviderId, apiKey: string): Promise<AiSettingsView> =>
      ipcRenderer.invoke(IPC_CHANNELS.ai.setKey, provider, apiKey),
    clearKey: (provider: AiProviderId): Promise<AiSettingsView> =>
      ipcRenderer.invoke(IPC_CHANNELS.ai.clearKey, provider),
    testKey: (provider: AiProviderId, apiKey?: string): Promise<AiTestResult> =>
      ipcRenderer.invoke(IPC_CHANNELS.ai.testKey, provider, apiKey),
    listModels: (provider: AiProviderId): Promise<AiListModelsResult> =>
      ipcRenderer.invoke(IPC_CHANNELS.ai.listModels, provider),
    onSettingsChanged: (callback: (view: AiSettingsView) => void): (() => void) => {
      const listener = (_event: Electron.IpcRendererEvent, view: AiSettingsView): void => callback(view);
      ipcRenderer.on(IPC_CHANNELS.ai.settingsChanged, listener);
      return () => ipcRenderer.removeListener(IPC_CHANNELS.ai.settingsChanged, listener);
    },
  },
  queries: {
    list: (): Promise<SavedQuery[]> => ipcRenderer.invoke(IPC_CHANNELS.queries.list),
    save: (name: string, sql: string, driver: DriverId | null): Promise<SavedQuery> =>
      ipcRenderer.invoke(IPC_CHANNELS.queries.save, name, sql, driver),
    delete: (id: string): Promise<void> => ipcRenderer.invoke(IPC_CHANNELS.queries.delete, id),
    saveToFile: (sql: string): Promise<{ canceled: boolean; filePath?: string }> =>
      ipcRenderer.invoke(IPC_CHANNELS.queries.saveToFile, sql),
  },
  chats: {
    list: (): Promise<Chat[]> => ipcRenderer.invoke(IPC_CHANNELS.chats.list),
    create: (id: string, shareResultsWithAi: boolean): Promise<Chat> =>
      ipcRenderer.invoke(IPC_CHANNELS.chats.create, id, shareResultsWithAi),
    rename: (id: string, title: string): Promise<void> =>
      ipcRenderer.invoke(IPC_CHANNELS.chats.rename, id, title),
    delete: (id: string): Promise<void> => ipcRenderer.invoke(IPC_CHANNELS.chats.delete, id),
    saveMessages: (id: string, messages: ChatMessage[]): Promise<void> =>
      ipcRenderer.invoke(IPC_CHANNELS.chats.saveMessages, id, messages),
  },
  // Safety books (agent mode). Mirrors the ai namespace's three shapes —
  // invoke to start a turn, a push subscription for the stream, and a
  // fire-and-forget approval — but note what is missing: there is no
  // runQuery equivalent here. Book mode executes its own SQL in main, so the
  // renderer never receives a full result, only the head preview carried on
  // each cell (see FramePreview in shared/book-types.ts).
  books: {
    list: (): Promise<BookSession[]> => ipcRenderer.invoke(IPC_CHANNELS.books.list),
    create: (id: string, title: string, kind: BookKind): Promise<BookSession | null> =>
      ipcRenderer.invoke(IPC_CHANNELS.books.create, id, title, kind),
    rename: (id: string, title: string): Promise<void> =>
      ipcRenderer.invoke(IPC_CHANNELS.books.rename, id, title),
    delete: (id: string): Promise<void> => ipcRenderer.invoke(IPC_CHANNELS.books.delete, id),
    // null un-designates whatever connection the book was bound to.
    bindConnection: (id: string, connectionId: string | null): Promise<void> =>
      ipcRenderer.invoke(IPC_CHANNELS.books.bindConnection, id, connectionId),
    // Dialog-based export/import to a portable `.book` JSON file — the
    // sharing mechanism: send the file to a teammate, they import it into
    // their own copy of the app. See main/db/bookFiles.ts.
    export: (id: string): Promise<{ canceled: boolean; filePath?: string }> =>
      ipcRenderer.invoke(IPC_CHANNELS.books.export, id),
    import: (): Promise<BookSession | null> => ipcRenderer.invoke(IPC_CHANNELS.books.import),

    // Starts a book turn and returns immediately with a requestId — the work
    // streams in via onBookEvent, it is not the return value of this call.
    ask: (request: Omit<AskBookRequest, 'requestId'>): Promise<{ requestId: string }> =>
      ipcRenderer.invoke(IPC_CHANNELS.books.ask, request),

    // Subscribes to the book stream: prose deltas, cells appearing and being
    // patched, frames changing, approvals needed. Returns an unsubscribe
    // function; call it on unmount to avoid leaking listeners.
    onBookEvent: (callback: (event: BookAgentEvent) => void): (() => void) => {
      const listener = (_event: Electron.IpcRendererEvent, bookEvent: BookAgentEvent): void =>
        callback(bookEvent);
      ipcRenderer.on(IPC_CHANNELS.books.event, listener);
      return () => ipcRenderer.removeListener(IPC_CHANNELS.books.event, listener);
    },

    // Fire-and-forget: the Stop button for a notebook turn.
    cancel: (requestId: string): void => {
      ipcRenderer.send(IPC_CHANNELS.books.cancel, requestId);
    },

    // Fire-and-forget: answers a pending 'approval-required' event. `sql` is
    // the statement as the user edited it, when they changed it.
    approveCell: (response: BookApprovalResponse): void => {
      ipcRenderer.send(IPC_CHANNELS.books.approveCell, response);
    },

    // Main builds the cell; only its id, kind and (for steps/charts) the
    // operation are taken from here.
    addCell: (sessionId: string, cell: NewCellRequest, afterCellId?: string): Promise<void> =>
      ipcRenderer.invoke(IPC_CHANNELS.books.addCell, sessionId, cell, afterCellId),
    moveCell: (sessionId: string, cellId: string, delta: -1 | 1): Promise<void> =>
      ipcRenderer.invoke(IPC_CHANNELS.books.moveCell, sessionId, cellId, delta),
    // Returns the ids of every cell this edit made stale — the edited one
    // plus everything downstream through the frame graph. Nothing re-runs.
    updateCell: (sessionId: string, cellId: string, patch: Partial<BookCell>): Promise<string[]> =>
      ipcRenderer.invoke(IPC_CHANNELS.books.updateCell, sessionId, cellId, patch),
    // For a cell recording its own execution result (a Python cell's Run
    // output) rather than a user hand-edit — see IPC_CHANNELS.books
    // .recordCellResult's comment for why this can't just be updateCell.
    recordCellResult: (sessionId: string, cellId: string, patch: Partial<BookCell>): Promise<void> =>
      ipcRenderer.invoke(IPC_CHANNELS.books.recordCellResult, sessionId, cellId, patch),
    deleteCell: (sessionId: string, cellId: string): Promise<void> =>
      ipcRenderer.invoke(IPC_CHANNELS.books.deleteCell, sessionId, cellId),
    // Editing an op block's operands. Returns the ids marked stale, same as
    // updateCell — nothing is re-run until the user clicks Run.
    updateCellInput: (
      sessionId: string,
      cellId: string,
      input: Record<string, unknown>,
    ): Promise<string[]> => ipcRenderer.invoke(IPC_CHANNELS.books.updateCellInput, sessionId, cellId, input),
    runCell: (sessionId: string, cellId: string, options?: { approve?: boolean; sql?: string }): Promise<boolean> =>
      ipcRenderer.invoke(IPC_CHANNELS.books.runCell, sessionId, cellId, options),

    runAll: (sessionId: string): Promise<RunAllOutcome> =>
      ipcRenderer.invoke(IPC_CHANNELS.books.runAll, sessionId),

    // Both act on the conversation only — the book's cells and frames
    // deliberately survive.
    compact: (sessionId: string): Promise<BookContextUsage> =>
      ipcRenderer.invoke(IPC_CHANNELS.books.compact, sessionId),
    clear: (sessionId: string): Promise<BookContextUsage> =>
      ipcRenderer.invoke(IPC_CHANNELS.books.clear, sessionId),

    // Fire-and-forget: frees the notebook's frames.
    // Cells stay on disk, so Run all rebuilds everything later.
    endSession: (sessionId: string): void => {
      ipcRenderer.send(IPC_CHANNELS.books.endSession, sessionId);
    },
  },
  // Never bundled: this app only ever spawns whatever local Python is
  // already on the user's machine (see src/main/python/interpreter.ts) —
  // detect() always reports what it resolved rather than guessing silently.
  python: {
    detect: (refresh?: boolean): Promise<PythonStatus> => ipcRenderer.invoke(IPC_CHANNELS.python.detect, refresh),
    // Opens a file picker, verifies the chosen binary actually runs, and —
    // if valid — persists it as the override detect() will report from now
    // on. Returns null if canceled or the chosen file isn't a real
    // interpreter.
    pickInterpreter: (): Promise<PythonStatus | null> => ipcRenderer.invoke(IPC_CHANNELS.python.pickInterpreter),
    // Whether the detected interpreter has the package a driver's
    // write_python `includeDbConnection` snippet needs. null means either
    // no interpreter is detected at all, or that driver needs nothing
    // beyond the stdlib (sqlite) / isn't supported for this feature.
    checkDbPackage: (driver: DriverId): Promise<PythonDbPackageStatus | null> =>
      ipcRenderer.invoke(IPC_CHANNELS.python.checkDbPackage, driver),
  },
  notebook: {
    startSession: (tabId: string): Promise<void> => ipcRenderer.invoke(IPC_CHANNELS.notebook.startSession, tabId),
    runCell: (tabId: string, code: string): Promise<PythonCellOutput> =>
      ipcRenderer.invoke(IPC_CHANNELS.notebook.runCell, tabId, code),
    interrupt: (tabId: string): Promise<void> => ipcRenderer.invoke(IPC_CHANNELS.notebook.interrupt, tabId),
    restart: (bookId: string): Promise<void> => ipcRenderer.invoke(IPC_CHANNELS.notebook.restart, bookId),
    // Fire-and-forget: releases this tab's kernel (refcounted — see
    // src/main/notebook/sessions.ts) when the tab closes.
    endSession: (tabId: string): void => {
      ipcRenderer.send(IPC_CHANNELS.notebook.endSession, tabId);
    },
  },
  // Kept for parity with the old ConnectionInput-driven URL builder in the
  // ported renderer — see src/renderer/src/lib/db.ts. Logic itself lives in
  // shared/connectionUrl.ts so main (parsing an existing URL back into
  // editable fields for the edit-connection form) and this bridge (building
  // one from form input) can't drift out of sync with each other.
  buildConnectionUrl,
  clipboard: {
    writeImage: (dataUrl: string): Promise<void> => ipcRenderer.invoke(IPC_CHANNELS.clipboard.writeImage, dataUrl),
  },
};

export type NewCellRequest =
  | { id: string; kind: 'markdown' | 'sql' | 'python' }
  | { id: string; kind: 'tool' | 'chart'; toolName: string };

export type Api = typeof api;

// contextIsolation is always on (src/main/index.ts), so `api` is the only
// thing the renderer can reach. No raw ipcRenderer, no process.env.
contextBridge.exposeInMainWorld('api', api);
