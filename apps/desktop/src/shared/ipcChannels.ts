// Single source of truth for every IPC channel name, shared between
// src/main/ipc.ts (the ipcMain side) and src/preload/index.ts (the
// ipcRenderer side). Both used to hand-type the same string literals
// independently — nothing enforced they stayed in sync, so a typo or rename
// on one side would compile fine and fail silently at runtime instead of
// failing to compile.
export const IPC_CHANNELS = {
  app: {
    getSettings: 'app:getSettings',
    updateSettings: 'app:updateSettings',
    settingsChanged: 'app:settingsChanged',
    // Push: an error nothing else caught in main (shown as a toast).
    error: 'app:error',
    // Opens an http(s) link in the OS browser (allowlisted scheme only).
    openExternal: 'app:openExternal',
    // Settings → Privacy: wipe every local store, key and connection.
    deleteAllData: 'app:deleteAllData',
    getInfo: 'app:getInfo',
    // Push: a native menu item was chosen (see main/menu.ts).
    menuCommand: 'app:menuCommand',
  },
  db: {
    listConnections: 'db:listConnections',
    testConnection: 'db:testConnection',
    saveConnection: 'db:saveConnection',
    connectToDb: 'db:connectToDb',
    disconnect: 'db:disconnect',
    deleteConnection: 'db:deleteConnection',
    getConnectionForEdit: 'db:getConnectionForEdit',
    updateConnection: 'db:updateConnection',
    runQuery: 'db:runQuery',
    // Fire-and-forget, same shape as ai:approveSql — db:runQuery is a
    // pending invoke() the whole time a query runs, so canceling it has to
    // travel over its own channel rather than a second message on that one.
    cancelQuery: 'db:cancelQuery',
    getSchema: 'db:getSchema',
    beginTransaction: 'db:beginTransaction',
    commitTransaction: 'db:commitTransaction',
    rollbackTransaction: 'db:rollbackTransaction',
    exportCsv: 'db:exportCsv',
    pickSqliteFile: 'db:pickSqliteFile',
    pickJsonKeyFile: 'db:pickJsonKeyFile',
    // Table/data transfer between two saved connections (see
    // src/main/db/transfer/engine.ts). startTransfer kicks the batched copy
    // off in main and returns a transferId immediately, same shape as
    // ai:ask — progress streams in separately over transferEvent rather than
    // as the invoke's return value, since a transfer can run for a while.
    startTransfer: 'db:startTransfer',
    cancelTransfer: 'db:cancelTransfer',
    transferEvent: 'db:transferEvent',
  },
  ai: {
    ask: 'ai:ask',
    // Fire-and-forget: the chat's Stop button. Aborts the stream and rejects
    // any approval still pending for that request.
    cancel: 'ai:cancel',
    approveSql: 'ai:approveSql',
    // Fire-and-forget, same shape as ai:approveSql — answers a pending
    // 'transfer-proposal' event with the user's approve/reject decision. See
    // the proposeTransfer tool in main/ai/agent.ts.
    approveTransfer: 'ai:approveTransfer',
    endSession: 'ai:endSession',
    event: 'agent:event',
    getActiveModel: 'ai:getActiveModel',
    // Settings → AI. Keys go in and never come back out: getSettings returns
    // only hasKey + the last four characters.
    getSettings: 'ai:getSettings',
    setProvider: 'ai:setProvider',
    setModel: 'ai:setModel',
    setKey: 'ai:setKey',
    clearKey: 'ai:clearKey',
    testKey: 'ai:testKey',
    listModels: 'ai:listModels',
    // Push: fired after any settings change so every panel showing the
    // active model refreshes without polling.
    settingsChanged: 'ai:settingsChanged',
  },
  queries: {
    list: 'queries:list',
    save: 'queries:save',
    delete: 'queries:delete',
    saveToFile: 'queries:saveToFile',
  },
  chats: {
    list: 'chats:list',
    create: 'chats:create',
    rename: 'chats:rename',
    delete: 'chats:delete',
    saveMessages: 'chats:saveMessages',
  },
  // Safety books (agent mode). Deliberately a separate namespace from `ai`
  // rather than a mode flag on ai:ask: the two loops have different rules
  // (SELECT auto-runs here, main executes the SQL itself, tool calls become
  // cells instead of chat parts), and a shared channel would have to carry a
  // discriminator into every payload to keep them apart.
  books: {
    list: 'books:list',
    create: 'books:create',
    rename: 'books:rename',
    delete: 'books:delete',
    bindConnection: 'books:bindConnection',
    export: 'books:export',
    import: 'books:import',
    ask: 'books:ask',
    cancel: 'books:cancel',
    approveCell: 'books:approveCell',
    addCell: 'books:addCell',
    updateCell: 'books:updateCell',
    // Records a cell's own execution result — e.g. a Python cell's Run
    // output. Deliberately separate from updateCell: that channel means "the
    // user hand-edited this cell's source" and marks it (and everything
    // downstream) stale, which would be exactly backwards for a patch that
    // IS the result of running the cell.
    recordCellResult: 'books:recordCellResult',
    deleteCell: 'books:deleteCell',
    moveCell: 'books:moveCell',
    // The user editing an op block's operands. Separate from updateCell
    // because that channel patches a cell's *source* (SQL text, markdown,
    // Python) while this one patches the validated arguments of a named
    // operation — different shape, and the block has to stay replayable
    // through the same applyDerive/rebuildChartSpec path the agent's call
    // took. Like updateCell it never runs anything: it marks the cell and
    // everything downstream stale and waits for a deliberate Run.
    updateCellInput: 'books:updateCellInput',
    // Runs one op cell — the Run button on a Polars or chart block.
    runCell: 'books:runCell',
    runAll: 'books:runAll',
    compact: 'books:compact',
    clear: 'books:clear',
    endSession: 'books:endSession',
    event: 'book:event',
  },
  clipboard: {
    writeImage: 'clipboard:writeImage',
  },
  python: {
    detect: 'python:detect',
    pickInterpreter: 'python:pickInterpreter',
    // Whether the detected interpreter has the Python package a given
    // driver's write_python `includeDbConnection` snippet needs (see
    // ai/book/pythonDbConnection.ts) — checked live so Settings can show
    // this before the user ever hits a ModuleNotFoundError in a cell.
    checkDbPackage: 'python:checkDbPackage',
  },
  // Local Jupyter kernel lifecycle for Python notebooks: one kernel per
  // notebook, keyed by the notebook id (main/notebook/sessions.ts).
  notebook: {
    startSession: 'notebook:startSession',
    runCell: 'notebook:runCell',
    interrupt: 'notebook:interrupt',
    restart: 'notebook:restart',
    endSession: 'notebook:endSession',
  },
} as const;
