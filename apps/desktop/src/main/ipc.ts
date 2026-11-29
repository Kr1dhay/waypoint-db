// Registers every ipcMain handler the app exposes. This is the Electron
// analogue of Tauri's `.invoke_handler(tauri::generate_handler![...])` in
// the old src-tauri/src/lib.rs — one place that wires up the whole IPC
// surface. The db:* handlers are near-literal ports of one
// `#[tauri::command]` function each; the mysql:// URL string is still built
// in the renderer (see src/renderer/src/lib/db.ts, ported from the original
// buildConnectionUrl) and just passed through, exactly like the Tauri
// commands took a finished `url: String`.
//
// The ai:* handlers are new (see src/main/ai/agent.ts) — they bridge the
// streaming, human-in-the-loop agent loop onto Electron IPC:
//   - 'ai:ask' kicks the loop off and returns immediately with a requestId;
//     it does NOT wait for the conversation to finish.
//   - every step of the loop streams to the renderer as a separate
//     'agent:event' push (not a return value — see webContents.send below).
//   - 'ai:approveSql' is fire-and-forget from the renderer (ipcRenderer.send,
//     not invoke) and resolves whichever pending approval Promise is
//     waiting on that requestId+toolCallId pair inside runAgentLoop.
import { app, BrowserWindow, clipboard, dialog, ipcMain, nativeImage, shell, type IpcMainInvokeEvent } from 'electron';
import { randomUUID } from 'node:crypto';
import {
  connectToDb,
  deleteConnection,
  disconnectFromDb,
  getConnectionForEdit,
  listConnections,
  saveConnection,
  testConnection,
  updateConnection,
} from './db/connections';
import { beginTransaction, commitTransaction, rollbackTransaction } from './db/pool';
import { runQuery } from './db/query';
import { cancelQuery, registerQuery, unregisterQuery } from './db/queryCancellation';
import { getSchema } from './db/schema';
import { runTransfer } from './db/transfer/engine';
import { deleteSavedQuery, listSavedQueries, saveQuery } from './db/savedQueries';
import { createChat, deleteChat, listChats, renameChat, saveChatMessages } from './db/chats';
import {
  bindBookConnection,
  createBook,
  deleteBook,
  getBook,
  insertImportedBook,
  listBooks,
  renameBook,
  saveThread,
  toBook,
} from './db/books';
import { exportBook, importBook } from './db/bookFiles';
import { exportCsv, exportSqlFile } from './export';
import { runAgentLoop } from './ai/agent';
import { runBookAgent } from './ai/book/bookAgent';
import { BookWriter } from './ai/book/bookWriter';
import { markStaleFrom, nextFrameName, runAllCells, runOpCell, runSqlCell } from './ai/book/runner';
import { buildNewUserCell, validateOpInput, validatePythonResult, validateSourcePatch } from './ai/book/cellValidation';
import { getCells } from './db/books';
import { clearConversation, compactConversation, currentUsage, endBookSession } from './ai/book/session';
import { endSession, listDataframeNames } from './ai/dataframe';
import {
  clearApiKey,
  getActiveModel,
  getAiSettingsView,
  getApiKey,
  onAiSettingsChanged,
  setActiveProvider,
  setApiKey,
  setModel,
} from './ai/aiSettings';
import { listProviderModels, testProviderKey } from './ai/providers/remote';
import { getAppSettings, onAppSettingsChanged, updateAppSettings } from './appSettings';
import { deleteAllLocalData } from './privacy';
import { invalidatePythonStatus, resolvePythonStatus, verifyInterpreter } from './python/interpreter';
import { setPythonPathOverride } from './python/settings';
import { checkPythonDbPackage, ensurePythonDbConnection } from './ai/book/pythonDbConnection';
import { endAllSessions, endSession as endKernelSession, ensureSession, getSession, restartSession } from './notebook/sessions';
import { stopKernelGateway } from './notebook/kernelGateway';
import { runCell as runKernelCell, interruptKernel, type CellOutput } from './notebook/kernelClient';
import { IPC_CHANNELS } from '../shared/ipcChannels';
import type { DriverId } from '../shared/driver';
import type { ChatMessage, QueryResult, SshTunnelConfig } from '../shared/types';
import { AI_PROVIDER_IDS, type AiProviderId } from '../shared/aiModels';
import type {
  AgentEvent,
  AskAgentRequest,
  SqlApprovalResponse,
  SqlProposal,
  TransferApprovalResponse,
} from '../shared/agent-types';
import type { TransferConfig } from '../shared/transfer-types';
import type {
  AskBookRequest,
  BookAgentEvent,
  BookApprovalResponse,
  BookCell,
  BookKind,
  BookSession,
  DataframeRef,
  RunAllOutcome,
} from '../shared/book-types';
import { bookProfileInfo } from '../shared/bookProfiles';

// Keyed by `${requestId}:${toolCallId}` — one pending approval at a time per
// tool call, resolved by the matching 'ai:approveSql' message.
const pendingApprovals = new Map<string, (response: SqlApprovalResponse) => void>();
// Same pattern for safety books. Separate map because a book approval
// carries a cellId and no result — main runs the SQL there, so the renderer
// only ever sends back the decision.
const pendingBookApprovals = new Map<string, (response: BookApprovalResponse) => void>();
// Same pattern again for the proposeTransfer tool (main/ai/agent.ts) — even
// simpler than the book map, since a transfer approval carries only a
// boolean (main runs the whole batched copy itself either way; see
// TransferApprovalResponse's own comment for why).
const pendingTransferApprovals = new Map<string, (response: TransferApprovalResponse) => void>();

function approvalKey(requestId: string, toolCallId: string): string {
  return `${requestId}:${toolCallId}`;
}

// One per in-flight ai:ask / books:ask, so the Stop button can abort it.
const aiRequestCancels = new Map<string, () => void>();
const bookRequestCancels = new Map<string, () => void>();

function assertProvider(value: unknown): AiProviderId {
  if (typeof value !== 'string' || !(AI_PROVIDER_IDS as readonly string[]).includes(value)) {
    throw new Error('Unknown AI provider.');
  }
  return value as AiProviderId;
}

function requireCell(sessionId: string, cellId: string): BookCell {
  const cell = getCells(sessionId).find((c) => c.id === cellId);
  if (!cell) throw new Error('That cell no longer exists.');
  return cell;
}

function broadcast(channel: string, payload: unknown): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.webContents.isDestroyed()) win.webContents.send(channel, payload);
  }
}

export function registerIpcHandlers(): void {
  // --- app-wide ---
  ipcMain.handle(IPC_CHANNELS.app.getSettings, async () => getAppSettings());
  ipcMain.handle(IPC_CHANNELS.app.updateSettings, async (_event, patch: unknown) => updateAppSettings(patch));
  onAppSettingsChanged((settings) => broadcast(IPC_CHANNELS.app.settingsChanged, settings));
  ipcMain.handle(IPC_CHANNELS.app.openExternal, async (_event, url: unknown) => {
    if (typeof url !== 'string') return;
    let protocol: string;
    try {
      protocol = new URL(url).protocol;
    } catch {
      return;
    }
    if (protocol === 'https:' || protocol === 'http:') await shell.openExternal(url);
  });
  ipcMain.handle(IPC_CHANNELS.app.deleteAllData, async () => {
    await deleteAllLocalData();
    broadcast(IPC_CHANNELS.ai.settingsChanged, getAiSettingsView());
  });
  ipcMain.handle(IPC_CHANNELS.app.getInfo, async () => ({
    version: app.getVersion(),
    platform: process.platform,
    electron: process.versions.electron,
  }));

  ipcMain.handle(IPC_CHANNELS.db.listConnections, async () => listConnections());

  ipcMain.handle(IPC_CHANNELS.db.testConnection, async (_event, url: string, sshTunnel: SshTunnelConfig | null) =>
    testConnection(url, sshTunnel),
  );

  ipcMain.handle(
    IPC_CHANNELS.db.saveConnection,
    async (_event, name: string, url: string, sshTunnel: SshTunnelConfig | null) => saveConnection(name, url, sshTunnel),
  );

  ipcMain.handle(IPC_CHANNELS.db.connectToDb, async (_event, id: string) => connectToDb(id));

  ipcMain.handle(IPC_CHANNELS.db.disconnect, async (_event, id: string) => disconnectFromDb(id));

  ipcMain.handle(IPC_CHANNELS.db.deleteConnection, async (_event, id: string) => deleteConnection(id));

  ipcMain.handle(IPC_CHANNELS.db.getConnectionForEdit, async (_event, id: string) => getConnectionForEdit(id));

  ipcMain.handle(
    IPC_CHANNELS.db.updateConnection,
    async (_event, id: string, name: string, url: string, sshTunnel: SshTunnelConfig | null, trustNewHostKey?: boolean) =>
      updateConnection(id, name, url, sshTunnel, trustNewHostKey === true),
  );

  ipcMain.handle(IPC_CHANNELS.db.runQuery, async (_event, connectionId: string, sql: string, queryId: string) => {
    const signal = registerQuery(queryId);
    try {
      return await runQuery(connectionId, sql, signal);
    } finally {
      unregisterQuery(queryId);
    }
  });

  // Fire-and-forget: aborts whichever db:runQuery call is still pending for
  // this queryId, if any. A no-op if it already finished — the queryId is
  // unregistered in that handler's `finally` above, so a cancel that loses
  // the race just resolves to nothing rather than canceling a later query
  // that happens to reuse the id (queryId is a fresh UUID per run anyway).
  ipcMain.on(IPC_CHANNELS.db.cancelQuery, (_event, queryId: string) => {
    cancelQuery(queryId);
  });

  ipcMain.handle(IPC_CHANNELS.db.getSchema, async (_event, connectionId: string) => getSchema(connectionId));

  // Transaction control end-to-end (main + preload) exists but has no UI
  // entry point yet — same "capability exists, staged for later" situation
  // as db:disconnect (see App.tsx). Not dead code, just not wired up yet.
  ipcMain.handle(IPC_CHANNELS.db.beginTransaction, async (_event, connectionId: string) =>
    beginTransaction(connectionId),
  );

  ipcMain.handle(IPC_CHANNELS.db.commitTransaction, async (_event, connectionId: string) =>
    commitTransaction(connectionId),
  );

  ipcMain.handle(IPC_CHANNELS.db.rollbackTransaction, async (_event, connectionId: string) =>
    rollbackTransaction(connectionId),
  );

  ipcMain.handle(IPC_CHANNELS.db.exportCsv, async (event, result: QueryResult) => {
    const window = BrowserWindow.fromWebContents(event.sender) ?? undefined;
    return exportCsv(result, window);
  });

  // File picker for the "Browse…" button in the SQLite connection form —
  // the renderer has no filesystem access, so choosing a file has to
  // round-trip through main.
  ipcMain.handle(IPC_CHANNELS.db.pickSqliteFile, async (event): Promise<string | null> => {
    const window = BrowserWindow.fromWebContents(event.sender) ?? undefined;
    const options: Electron.OpenDialogOptions = {
      title: 'Choose SQLite database file',
      properties: ['openFile'],
      filters: [{ name: 'SQLite Database', extensions: ['db', 'sqlite', 'sqlite3'] }],
    };
    const { canceled, filePaths } = window
      ? await dialog.showOpenDialog(window, options)
      : await dialog.showOpenDialog(options);
    return canceled ? null : filePaths[0];
  });

  // File picker for BigQuery's "Browse…" button — a GCP service-account
  // JSON key, same round-trip-through-main reasoning as pickSqliteFile.
  ipcMain.handle(IPC_CHANNELS.db.pickJsonKeyFile, async (event): Promise<string | null> => {
    const window = BrowserWindow.fromWebContents(event.sender) ?? undefined;
    const options: Electron.OpenDialogOptions = {
      title: 'Choose service account key file',
      properties: ['openFile'],
      filters: [{ name: 'JSON Key File', extensions: ['json'] }],
    };
    const { canceled, filePaths } = window
      ? await dialog.showOpenDialog(window, options)
      : await dialog.showOpenDialog(options);
    return canceled ? null : filePaths[0];
  });

  // Table/data transfer between two saved connections (src/main/db/
  // transfer/engine.ts) — the dedicated, non-AI path (TransferModal's Run
  // button). Same shape as ai:ask: returns a transferId immediately, then
  // progress streams separately over db:transferEvent rather than as this
  // invoke's return value, since a transfer can run for a while. Reuses
  // queryCancellation's generic (id -> AbortController) registry — it isn't
  // actually query-specific, just named for its first caller.
  ipcMain.handle(IPC_CHANNELS.db.startTransfer, async (event, config: TransferConfig) => {
    const transferId = randomUUID();
    const webContents = event.sender;
    const signal = registerQuery(transferId);

    void runTransfer(transferId, config, (transferEvent) => {
      if (!webContents.isDestroyed()) {
        webContents.send(IPC_CHANNELS.db.transferEvent, transferEvent);
      }
    }, signal).finally(() => unregisterQuery(transferId));

    return { transferId };
  });

  ipcMain.on(IPC_CHANNELS.db.cancelTransfer, (_event, transferId: string) => {
    cancelQuery(transferId);
  });

  // Copies a rendered chart as an image. The renderer can't reach
  // Electron's clipboard directly (contextIsolation + nodeIntegration:
  // false, same as every other capability — see preload/index.ts), so the
  // PNG data URL ECharts already produces via getDataURL() round-trips
  // through here to become a nativeImage.
  ipcMain.handle(IPC_CHANNELS.clipboard.writeImage, (_event, dataUrl: string) => {
    clipboard.writeImage(nativeImage.createFromDataURL(dataUrl));
  });

  ipcMain.handle(
    IPC_CHANNELS.ai.ask,
    async (event: IpcMainInvokeEvent, request: Omit<AskAgentRequest, 'requestId'>) => {
      const requestId = randomUUID();
      const webContents = event.sender;

      const emit = (agentEvent: AgentEvent): void => {
        if (!webContents.isDestroyed()) {
          webContents.send(IPC_CHANNELS.ai.event, agentEvent);
        }
      };

      // If the window closes while a proposal is still pending approval,
      // nothing would otherwise ever resolve that Promise or remove it from
      // pendingApprovals — it'd sit in the map for the rest of the app's
      // lifetime. Clean up every key this request registered as soon as the
      // window goes away.
      const keysForRequest = new Set<string>();
      const abort = new AbortController();

      // Stop: abort the stream, then reject anything still awaiting the
      // user so the loop can unwind instead of hanging on an approval.
      const cancel = (): void => {
        abort.abort();
        for (const key of keysForRequest) {
          const resolve = pendingApprovals.get(key);
          pendingApprovals.delete(key);
          const [, toolCallId] = key.split(':');
          resolve?.({ requestId, toolCallId, approved: false });
        }
        for (const key of transferKeysForRequest) {
          const resolve = pendingTransferApprovals.get(key);
          pendingTransferApprovals.delete(key);
          const [, toolCallId] = key.split(':');
          resolve?.({ requestId, toolCallId, approved: false });
        }
      };
      aiRequestCancels.set(requestId, cancel);
      webContents.once('destroyed', cancel);

      const waitForApproval = (
        reqId: string,
        toolCallId: string,
        _proposal: SqlProposal,
      ): Promise<SqlApprovalResponse> =>
        new Promise((resolve) => {
          const key = approvalKey(reqId, toolCallId);
          keysForRequest.add(key);
          pendingApprovals.set(key, resolve);
        });

      // Same shape as waitForApproval above, for the proposeTransfer tool —
      // a separate Set/map pair since a transfer approval carries only a
      // boolean (see TransferApprovalResponse's own comment).
      const transferKeysForRequest = new Set<string>();
      const waitForApprovalTransfer = (reqId: string, toolCallId: string): Promise<TransferApprovalResponse> =>
        new Promise((resolve) => {
          const key = approvalKey(reqId, toolCallId);
          transferKeysForRequest.add(key);
          pendingTransferApprovals.set(key, resolve);
        });

      // Deliberately not awaited: the handler returns the requestId right
      // away so the renderer can start listening for 'agent:event' pushes.
      // Errors inside the loop are reported as an 'error' event, not a
      // rejected invoke() Promise — by the time anything can go wrong, the
      // renderer has already moved on to streaming mode. The .catch here is
      // a last-resort backstop, not the primary error path: runAgentLoop
      // wraps its own loop body in try/catch/finally, so this only fires if
      // something throws during its setup, before that try block runs —
      // without it, that one edge case would be an unhandled rejection that
      // crashes the whole main process instead of just this request.
      void runAgentLoop({ ...request, requestId }, emit, waitForApproval, waitForApprovalTransfer, abort.signal)
        .catch((err: unknown) => {
          emit({ type: 'error', requestId, message: err instanceof Error ? err.message : String(err) });
        })
        .finally(() => aiRequestCancels.delete(requestId));

      return { requestId };
    },
  );

  ipcMain.on(IPC_CHANNELS.ai.cancel, (_event, requestId: string) => {
    aiRequestCancels.get(requestId)?.();
  });

  ipcMain.on(IPC_CHANNELS.ai.approveSql, (_event, response: SqlApprovalResponse) => {
    const key = approvalKey(response.requestId, response.toolCallId);
    const resolve = pendingApprovals.get(key);
    if (resolve) {
      pendingApprovals.delete(key);
      resolve(response);
    }
  });

  ipcMain.on(IPC_CHANNELS.ai.approveTransfer, (_event, response: TransferApprovalResponse) => {
    const key = approvalKey(response.requestId, response.toolCallId);
    const resolve = pendingTransferApprovals.get(key);
    if (resolve) {
      pendingTransferApprovals.delete(key);
      resolve(response);
    }
  });

  // Fire-and-forget: frees a query tab's dataframe session (named frames +
  // baseline state, see src/main/ai/dataframe.ts) when its tab closes or its
  // chat is reset, instead of letting the session map hold onto them for the
  // rest of the app's lifetime.
  ipcMain.on(IPC_CHANNELS.ai.endSession, (_event, sessionId: string) => {
    endSession(sessionId);
  });

  // The model every AI request uses right now. Powers the composer's model
  // chip and the session card.
  ipcMain.handle(IPC_CHANNELS.ai.getActiveModel, async () => getActiveModel());

  // --- Settings → AI. Keys go in; only hasKey + last four come back out. ---
  ipcMain.handle(IPC_CHANNELS.ai.getSettings, async () => getAiSettingsView());
  ipcMain.handle(IPC_CHANNELS.ai.setProvider, async (_event, provider: unknown) => {
    await setActiveProvider(assertProvider(provider));
    return getAiSettingsView();
  });
  ipcMain.handle(
    IPC_CHANNELS.ai.setModel,
    async (_event, provider: unknown, modelId: unknown, contextWindow: unknown) => {
      if (typeof modelId !== 'string') throw new Error('Model id must be a string.');
      await setModel(assertProvider(provider), modelId, typeof contextWindow === 'number' ? contextWindow : undefined);
      return getAiSettingsView();
    },
  );
  ipcMain.handle(IPC_CHANNELS.ai.setKey, async (_event, provider: unknown, apiKey: unknown) => {
    if (typeof apiKey !== 'string') throw new Error('API key must be a string.');
    await setApiKey(assertProvider(provider), apiKey);
    return getAiSettingsView();
  });
  ipcMain.handle(IPC_CHANNELS.ai.clearKey, async (_event, provider: unknown) => {
    await clearApiKey(assertProvider(provider));
    return getAiSettingsView();
  });
  // `apiKey` is optional: present when testing a key the user just typed,
  // absent to re-test the saved one.
  ipcMain.handle(IPC_CHANNELS.ai.testKey, async (_event, provider: unknown, apiKey?: unknown) => {
    const id = assertProvider(provider);
    const key = typeof apiKey === 'string' && apiKey.trim() ? apiKey.trim() : getApiKey(id);
    if (!key) return { ok: false, message: 'Enter an API key first.' };
    return testProviderKey(id, key);
  });
  ipcMain.handle(IPC_CHANNELS.ai.listModels, async (_event, provider: unknown) => {
    const id = assertProvider(provider);
    const key = getApiKey(id);
    if (!key && id !== 'openrouter') return { ok: false, message: 'Save an API key first.' };
    return listProviderModels(id, key ?? '');
  });
  onAiSettingsChanged(() => broadcast(IPC_CHANNELS.ai.settingsChanged, getAiSettingsView()));

  ipcMain.handle(IPC_CHANNELS.queries.list, async () => listSavedQueries());

  ipcMain.handle(IPC_CHANNELS.queries.save, async (_event, name: string, sql: string, driver: DriverId | null) =>
    saveQuery(name, sql, driver),
  );

  ipcMain.handle(IPC_CHANNELS.queries.delete, async (_event, id: string) => deleteSavedQuery(id));

  ipcMain.handle(IPC_CHANNELS.queries.saveToFile, async (event, sql: string) => {
    const window = BrowserWindow.fromWebContents(event.sender) ?? undefined;
    return exportSqlFile(sql, window);
  });

  ipcMain.handle(IPC_CHANNELS.chats.list, async () => listChats());

  // Strictly boolean: anything else from the renderer is treated as "don't share".
  ipcMain.handle(IPC_CHANNELS.chats.create, async (_event, id: string, shareResultsWithAi: unknown) =>
    createChat(id, shareResultsWithAi === true),
  );

  ipcMain.handle(IPC_CHANNELS.chats.rename, async (_event, id: string, title: string) => renameChat(id, title));

  ipcMain.handle(IPC_CHANNELS.chats.delete, async (_event, id: string) => deleteChat(id));

  ipcMain.handle(IPC_CHANNELS.chats.saveMessages, async (_event, id: string, messages: ChatMessage[]) =>
    saveChatMessages(id, messages),
  );

  // --- safety books ----------------------------------------------------
  //
  // Same three IPC shapes as the ai:* block above (invoke to start, pushes
  // to stream, fire-and-forget to resolve an approval), but a book's frames
  // and conversation live in main, so most of these are plain commands that
  // mutate main-side state and push the result back rather than returning it.

  // The renderer's BookSession needs the frames currently in scope, which are
  // runtime state in the dataframe sandbox rather than anything on disk.
  const hydrate = (sessionId: string): BookSession | null => {
    const persisted = getBook(sessionId);
    if (!persisted) return null;
    const frames: DataframeRef[] = listDataframeNames(sessionId).map((f) => ({
      name: f.name,
      rows: f.rowCount,
      cols: f.columns.length,
      columns: f.columns,
      fresh: f.current,
    }));
    return {
      id: persisted.id,
      title: persisted.title,
      kind: persisted.kind,
      book: toBook(persisted, frames),
      thread: persisted.thread,
      context: currentUsage(sessionId),
      createdAt: persisted.createdAt,
      updatedAt: persisted.updatedAt,
      connectionId: persisted.connectionId,
    };
  };

  const bookEmitter = (event: IpcMainInvokeEvent): ((e: BookAgentEvent) => void) => {
    const webContents = event.sender;
    return (bookEvent) => {
      if (!webContents.isDestroyed()) {
        webContents.send(IPC_CHANNELS.books.event, bookEvent);
      }
    };
  };

  ipcMain.handle(IPC_CHANNELS.books.list, async () =>
    listBooks()
      .map((b) => hydrate(b.id))
      .filter((b): b is BookSession => b !== null),
  );

  ipcMain.handle(IPC_CHANNELS.books.create, async (_event, id: string, title: string, kind: BookKind) => {
    createBook(id, title, kind);
    return hydrate(id);
  });

  ipcMain.handle(IPC_CHANNELS.books.rename, async (_event, id: string, title: string) => renameBook(id, title));

  ipcMain.handle(
    IPC_CHANNELS.books.bindConnection,
    async (_event, id: string, connectionId: string | null) => bindBookConnection(id, connectionId),
  );

  ipcMain.handle(IPC_CHANNELS.books.export, async (event, id: string) => {
    const persisted = getBook(id);
    if (!persisted) return { canceled: true };
    const window = BrowserWindow.fromWebContents(event.sender) ?? undefined;
    return exportBook(persisted, window);
  });

  ipcMain.handle(IPC_CHANNELS.books.import, async (event) => {
    const window = BrowserWindow.fromWebContents(event.sender) ?? undefined;
    const imported = await importBook(window);
    if (!imported) return null;
    insertImportedBook(imported);
    return hydrate(imported.id);
  });

  ipcMain.handle(IPC_CHANNELS.books.delete, async (_event, id: string) => {
    deleteBook(id);
    // A deleted book's frames and conversation would otherwise sit in memory
    // for the rest of the app's lifetime with nothing able to reach them.
    endSession(id);
    endBookSession(id);
    // The notebook's kernel process goes with it.
    void endKernelSession(id);
  });

  ipcMain.handle(
    IPC_CHANNELS.books.ask,
    async (event: IpcMainInvokeEvent, request: Omit<AskBookRequest, 'requestId'>) => {
      const requestId = randomUUID();
      const emit = bookEmitter(event);

      // Same window-closed cleanup as the ai:ask handler: without it, a
      // pending approval's Promise would never resolve and never leave the
      // map.
      const keysForRequest = new Set<string>();
      const abort = new AbortController();
      // Stop button (books:cancel) or window closed: abort the stream and
      // decline anything still waiting so the turn can unwind.
      const cancel = (): void => {
        abort.abort();
        for (const key of keysForRequest) {
          const resolve = pendingBookApprovals.get(key);
          pendingBookApprovals.delete(key);
          const [, toolCallId] = key.split(':');
          resolve?.({ requestId, toolCallId, approved: false });
        }
      };
      bookRequestCancels.set(requestId, cancel);
      event.sender.once('destroyed', cancel);

      const waitForApproval = (
        reqId: string,
        toolCallId: string,
        _cellId: string,
        _sql: string,
      ): Promise<BookApprovalResponse> =>
        new Promise((resolve) => {
          const key = approvalKey(reqId, toolCallId);
          keysForRequest.add(key);
          pendingBookApprovals.set(key, resolve);
        });

      // Not awaited, same as ai:ask — the renderer gets the requestId back
      // immediately and listens for 'book:event' pushes from there.
      void runBookAgent({ ...request, requestId }, emit, waitForApproval, abort.signal)
        .catch((err: unknown) => {
          emit({
            type: 'error',
            sessionId: request.sessionId,
            requestId,
            message: err instanceof Error ? err.message : String(err),
          });
          emit({ type: 'done', sessionId: request.sessionId, requestId });
        })
        .finally(() => bookRequestCancels.delete(requestId));

      return { requestId };
    },
  );

  ipcMain.on(IPC_CHANNELS.books.cancel, (_event, requestId: string) => {
    bookRequestCancels.get(requestId)?.();
  });

  ipcMain.on(IPC_CHANNELS.books.approveCell, (_event, response: BookApprovalResponse) => {
    const key = approvalKey(response.requestId, response.toolCallId);
    const resolve = pendingBookApprovals.get(key);
    if (resolve) {
      pendingBookApprovals.delete(key);
      resolve(response);
    }
  });

  // Every cell-changing channel below validates its payload (see
  // ai/book/cellValidation.ts): the renderer names what it wants, main builds
  // the actual cell state.
  ipcMain.handle(IPC_CHANNELS.books.addCell, async (event, sessionId: string, raw: unknown, afterCellId?: unknown) => {
    const book = getBook(sessionId);
    if (!book) throw new Error('Notebook not found.');
    const cell = buildNewUserCell(raw, book.kind, nextFrameName(sessionId));
    new BookWriter(sessionId, 'user', bookEmitter(event)).addCell(
      cell,
      typeof afterCellId === 'string' ? afterCellId : undefined,
    );
  });

  ipcMain.handle(IPC_CHANNELS.books.moveCell, async (event, sessionId: string, cellId: string, delta: unknown) => {
    if (delta !== -1 && delta !== 1) throw new Error('Cells move one step at a time.');
    new BookWriter(sessionId, 'user', bookEmitter(event)).move(cellId, delta);
  });

  // A hand-edit never re-runs anything — it marks the edited cell and
  // everything downstream of it stale, and the agent is told about it on its
  // next turn (describeStaleCells in ai/book/runner.ts).
  ipcMain.handle(
    IPC_CHANNELS.books.updateCell,
    async (event, sessionId: string, cellId: string, raw: unknown) => {
      const cell = requireCell(sessionId, cellId);
      const writer = new BookWriter(sessionId, 'user', bookEmitter(event));
      writer.patch(cellId, validateSourcePatch(cell, raw));
      return markStaleFrom(sessionId, cellId, writer);
    },
  );

  // A cell recording its own execution result (a Python cell's Run output) —
  // patches and emits like updateCell, but never marks the cell (or anything
  // downstream) stale, since the patch itself IS a fresh run, not a hand-edit
  // invalidating one.
  ipcMain.handle(
    IPC_CHANNELS.books.recordCellResult,
    async (event, sessionId: string, cellId: string, raw: unknown) => {
      const cell = requireCell(sessionId, cellId);
      new BookWriter(sessionId, 'user', bookEmitter(event)).patch(cellId, validatePythonResult(cell, raw));
    },
  );

  ipcMain.handle(IPC_CHANNELS.books.deleteCell, async (event, sessionId: string, cellId: string) => {
    new BookWriter(sessionId, 'user', bookEmitter(event)).remove(cellId);
  });

  // Editing an op block's operands. Mirrors books:updateCell's contract —
  // patch, mark stale, re-run nothing — but for a block's validated
  // arguments rather than its source text.
  ipcMain.handle(
    IPC_CHANNELS.books.updateCellInput,
    async (event, sessionId: string, cellId: string, raw: unknown) => {
      const cell = requireCell(sessionId, cellId);
      const writer = new BookWriter(sessionId, 'user', bookEmitter(event));
      writer.patch(cellId, { input: validateOpInput(cell, raw) } as Partial<BookCell>);
      return markStaleFrom(sessionId, cellId, writer);
    },
  );

  // A cell's Run button. For SQL, `approve` is the user's explicit click on
  // the cell's approval bar; without it only auto-runnable SQL executes.
  // Always runs against the notebook's own bound connection.
  ipcMain.handle(
    IPC_CHANNELS.books.runCell,
    async (event, sessionId: string, cellId: string, options?: { approve?: boolean; sql?: string }) => {
      const writer = new BookWriter(sessionId, 'run-cell', bookEmitter(event));
      const cell = requireCell(sessionId, cellId);
      if (cell.kind === 'sql') {
        const connectionId = getBook(sessionId)?.connectionId;
        if (!connectionId) throw new Error('Bind a database to this notebook first.');
        const sql = typeof options?.sql === 'string' ? options.sql : undefined;
        return runSqlCell(sessionId, connectionId, cellId, options?.approve === true, writer, sql);
      }
      return runOpCell(sessionId, cellId, writer);
    },
  );

  ipcMain.handle(IPC_CHANNELS.books.runAll, async (event, sessionId: string) => {
    // Checked here as well as hidden in the UI. Run all in a python book
    // would mean executing code the user never clicked Run on, which is the
    // one thing this app refuses to do anywhere — that guarantee shouldn't
    // rest on a button being absent.
    const kind = getBook(sessionId)?.kind ?? 'safety';
    if (!bookProfileInfo(kind).supportsRunAll) {
      return {
        ran: 0,
        failed: 0,
        skipped: [{ cellId: '', reason: `Run all is not available in a ${kind} book — run each cell yourself.` }],
      } satisfies RunAllOutcome;
    }
    const connectionId = getBook(sessionId)?.connectionId;
    if (!connectionId) throw new Error('Bind a database to this notebook before running it.');
    return runAllCells(sessionId, connectionId, new BookWriter(sessionId, 'run-all', bookEmitter(event)));
  });

  // Compact and clear act on the conversation only. The book's cells and the
  // frames they produced deliberately survive both — that separation is the
  // whole reason the two panes exist side by side.
  ipcMain.handle(IPC_CHANNELS.books.compact, async (_event, sessionId: string) => {
    const usage = await compactConversation(sessionId);
    return usage ?? currentUsage(sessionId);
  });

  ipcMain.handle(IPC_CHANNELS.books.clear, async (_event, sessionId: string) => {
    clearConversation(sessionId);
    saveThread(sessionId, []);
    return currentUsage(sessionId);
  });

  ipcMain.on(IPC_CHANNELS.books.endSession, (_event, sessionId: string) => {
    // Frees the book's Polars frames. The cells stay on disk, so reopening
    // the book and hitting Run all rebuilds everything — which is why this
    // is safe to do whenever a book is closed.
    endSession(sessionId);
  });

  ipcMain.handle(IPC_CHANNELS.python.detect, async (_event, refresh?: boolean) =>
    resolvePythonStatus({ refresh: refresh === true }),
  );

  // File picker for choosing a specific Python interpreter — mirrors
  // db:pickSqliteFile. Verifies the chosen binary actually runs before
  // persisting it as an override (same "validate before saving" convention
  // as testConnection), rather than trusting an arbitrary file the user
  // clicked on.
  ipcMain.handle(IPC_CHANNELS.python.pickInterpreter, async (event) => {
    const window = BrowserWindow.fromWebContents(event.sender) ?? undefined;
    const options: Electron.OpenDialogOptions = { title: 'Choose Python interpreter', properties: ['openFile'] };
    const { canceled, filePaths } = window
      ? await dialog.showOpenDialog(window, options)
      : await dialog.showOpenDialog(options);
    if (canceled || !filePaths[0]) return null;

    const interpreter = await verifyInterpreter(filePaths[0]);
    if (!interpreter) return null;

    await setPythonPathOverride(filePaths[0]);
    // Kernels and the gateway were started by the old interpreter.
    invalidatePythonStatus();
    await endAllSessions();
    stopKernelGateway();
    return resolvePythonStatus({ refresh: true });
  });

  ipcMain.handle(IPC_CHANNELS.python.checkDbPackage, async (_event, driver: DriverId) => {
    const status = await resolvePythonStatus();
    return status.interpreter ? checkPythonDbPackage(driver, status.interpreter.path) : null;
  });

  // Opens this notebook's kernel (or reuses it). Errors here are the
  // user-facing "Python isn't set up" messages from kernelClient.ts.
  ipcMain.handle(IPC_CHANNELS.notebook.startSession, async (_event, bookId: string) => {
    await ensureSession(bookId);
  });

  ipcMain.handle(
    IPC_CHANNELS.notebook.runCell,
    async (_event, bookId: string, code: string): Promise<CellOutput> => {
      if (typeof code !== 'string') throw new Error('Cell code must be a string.');
      const handle = await ensureSession(bookId);
      // `conn` is injected lazily, the first time a cell that uses it runs
      // (and again if the notebook was rebound to another database). Only
      // ever on a user's Run click, never during an AI turn.
      const connectionId = getBook(bookId)?.connectionId;
      if (/\bconn\b/.test(code)) {
        if (!connectionId) {
          return {
            stdout: '',
            stderr: '',
            images: [],
            executionCount: 0,
            error: {
              ename: 'NoDatabaseBound',
              evalue: 'This cell uses `conn`, but no database is bound to this notebook. Bind one from the notebook header.',
              traceback: [],
            },
          };
        }
        const result = await ensurePythonDbConnection(bookId, connectionId);
        if (!result.ok) {
          return {
            stdout: '',
            stderr: '',
            images: [],
            executionCount: 0,
            error: { ename: 'DatabaseConnectionError', evalue: result.error, traceback: [] },
          };
        }
      }
      return runKernelCell(handle, code);
    },
  );

  ipcMain.handle(IPC_CHANNELS.notebook.interrupt, async (_event, bookId: string) => {
    const handle = getSession(bookId);
    if (handle) await interruptKernel(handle);
  });

  ipcMain.handle(IPC_CHANNELS.notebook.restart, async (_event, bookId: string) => {
    await restartSession(bookId);
  });

  // The notebook was closed: free its kernel process.
  ipcMain.on(IPC_CHANNELS.notebook.endSession, (_event, bookId: string) => {
    void endKernelSession(bookId);
  });
}
