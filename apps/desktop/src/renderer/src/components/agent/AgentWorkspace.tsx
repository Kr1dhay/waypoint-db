import { useState } from 'react';
import AgentRail from './AgentRail';
import NewBookPicker from './NewBookPicker';
import AgentChat from './AgentChat';
import Scriptbook from './Scriptbook';
import { AgentModeIcon } from '../icons';
import type { AgentModeState } from '../../lib/useAgentMode';
import type { SavedConnection } from '../../lib/types';
import type { ActiveAiModel } from '../../lib/types';
import type { BookComposerMode } from '../../lib/agentMode';
import type { DeleteConfirmationType, SuppressedDeleteConfirmations } from '../../lib/useDeleteConfirmations';

interface AgentWorkspaceProps extends AgentModeState {
  savedConnections: SavedConnection[];
  pythonSetupSeen: boolean;
  onPythonSetupSeen: () => void;
  onOpenAiSettings: () => void;
  activeConnectionId: string | null;
  connected: boolean;
  model: ActiveAiModel | null;
  // Forwarded straight to AgentRail's own `showConnections` prop — see its
  // comment for why only that section hides, not the whole rail.
  showConnections: boolean;
  onConnectToDb: (id: string) => void;
  onDeleteConnection: (id: string) => void;
  onNewConnection: () => void;
  // Asks a question against the currently connected database. Owned by
  // App.tsx because that's where the schema snapshot and driver live.
  onAsk: (question: string, mode: BookComposerMode) => void;
  suppressedDeleteConfirmations: SuppressedDeleteConfirmations;
  onSetDeleteConfirmationSuppressed: (type: DeleteConfirmationType, suppressed: boolean) => void;
}

// Agent mode's shell: chats+connections rail, chat thread, book. It fills
// everything right of the activity bar — this is a whole-UI swap, not a panel.
function AgentWorkspace({
  sessions,
  activeSession,
  activeSessionId,
  busy,
  busySessionId,
  runningSessionIds,
  pendingApprovalCellId,
  draft,
  setDraft,
  selectSession,
  newSession,
  renameSession,
  deleteSession,
  bindConnection,
  exportSession,
  importSession,
  clearContext,
  compactContext,
  stop,
  runAll,
  moveCell,
  approveCell,
  rejectCell,
  addCell,
  addOpCell,
  updateCellInput,
  runCell,
  updateCell,
  recordCellResult,
  deleteCell,
  savedConnections,
  activeConnectionId,
  connected,
  model,
  showConnections,
  onConnectToDb,
  onDeleteConnection,
  onNewConnection,
  onAsk,
  pythonSetupSeen,
  onPythonSetupSeen,
  onOpenAiSettings,
  suppressedDeleteConfirmations,
  onSetDeleteConfirmationSuppressed,
}: AgentWorkspaceProps) {
  // Bumped (not just set) so clicking the same trace row twice re-scrolls —
  // Scriptbook's effect keys off identity, and a repeated id wouldn't re-fire.
  const [reveal, setReveal] = useState<{ cellId: string; nonce: number } | null>(null);

  return (
    // The rail gives up width first when the window narrows — the chat and
    // scriptbook both need the room more than the chat list does.
    <div className="grid min-w-0 min-h-0 h-full overflow-hidden grid-cols-[190px_minmax(0,1fr)_minmax(0,1fr)] xl:grid-cols-[236px_minmax(0,1fr)_minmax(0,1fr)]">
      <AgentRail
        sessions={sessions}
        runningSessionIds={runningSessionIds}
        activeSessionId={activeSessionId}
        onSelectSession={selectSession}
        onNewSession={newSession}
        onRenameSession={(id, title) => void renameSession(id, title)}
        onDeleteSession={(id) => void deleteSession(id)}
        onImportSession={() => void importSession()}
        savedConnections={savedConnections}
        activeConnectionId={activeConnectionId}
        connected={connected}
        showConnections={showConnections}
        // Opens the connection (App.tsx's onConnectToDb) and binds it to
        // whichever book is active, so this book keeps using it even if the
        // rest of the app later switches to a different one.
        onConnectToDb={(id) => {
          onConnectToDb(id);
          void bindConnection(id);
        }}
        onDeleteConnection={onDeleteConnection}
        onNewConnection={onNewConnection}
        suppressedDeleteConfirmations={suppressedDeleteConfirmations}
        onSetDeleteConfirmationSuppressed={onSetDeleteConfirmationSuppressed}
      />

      {activeSession ? (
        <>
          <AgentChat
            key={activeSession.id}
            session={activeSession}
            cells={activeSession.book.cells}
            busy={busy}
            busySessionId={busySessionId}
            model={model}
            canAsk={connected}
            cannotAskReason="Pick a database in the left rail to start"
            draft={draft}
            onDraftChange={setDraft}
            onRevealCell={(cellId) => setReveal((prev) => ({ cellId, nonce: (prev?.nonce ?? 0) + 1 }))}
            onSend={onAsk}
            onStop={stop}
            onClearContext={() => void clearContext()}
            onCompactContext={() => void compactContext()}
            onExport={() => void exportSession(activeSession.id)}
            onOpenAiSettings={onOpenAiSettings}
          />
          <Scriptbook
            sessionId={activeSession.id}
            kind={activeSession.kind}
            book={activeSession.book}
            title={activeSession.title}
            reveal={reveal}
            busy={busy}
            pendingApprovalCellId={pendingApprovalCellId}
            boundConnectionName={savedConnections.find((c) => c.id === activeSession.connectionId)?.name ?? null}
            boundDriver={savedConnections.find((c) => c.id === activeSession.connectionId)?.driver ?? null}
            pythonSetupSeen={pythonSetupSeen}
            onPythonSetupSeen={onPythonSetupSeen}
            canRun={connected && Boolean(activeSession.connectionId)}
            onMoveCell={(cellId, delta) => void moveCell(cellId, delta)}
            onApproveCell={approveCell}
            onRejectCell={rejectCell}
            onAddCell={(kind, after) => void addCell(kind, after)}
            onAddOpCell={(toolName, after) => void addOpCell(toolName, after)}
            // Merges the single changed operand into the cell's stored input
            // here, where the cell is in hand, rather than making every
            // control rebuild the whole object.
            onChangeCellInput={(cellId, key, value) => {
              const cell = activeSession.book.cells.find((c) => c.id === cellId);
              if (!cell || (cell.kind !== 'tool' && cell.kind !== 'chart')) return;
              const next = { ...cell.input };
              // An operand cleared to empty is removed, not stored as '' —
              // an optional argument the user blanked should be absent.
              if (value === undefined || value === '') delete next[key];
              else next[key] = value;
              updateCellInput(cellId, next);
            }}
            onRunCell={(cellId, sql) => void runCell(cellId, sql)}
            onEditCell={(cellId, patch) => void updateCell(cellId, patch)}
            onRecordCellResult={(cellId, patch) => void recordCellResult(cellId, patch)}
            onDeleteCell={(cellId) => void deleteCell(cellId)}
            onRunAll={runAll}
          />
        </>
      ) : (
        <div className="col-span-2 grid place-items-center bg-bg px-6">
          <div className="flex w-full max-w-[520px] flex-col items-center gap-2 text-center">
            <AgentModeIcon className="ico text-text-faint" />
            <h2 className="m-0 text-lg font-semibold">Start a notebook</h2>
            <p className="m-0 mb-3 text-sm text-text-faint">
              Ask questions in plain English. The AI builds each answer as cells you can inspect, edit and re-run.
            </p>
            <NewBookPicker variant="empty" onCreate={(kind) => void newSession(kind)} />
          </div>
        </div>
      )}
    </div>
  );
}

export default AgentWorkspace;
