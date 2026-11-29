import { useState } from 'react';
import ConfirmDialog from '../ConfirmDialog';
import { EditIcon, PlusIcon, PythonBookIcon, SafetyBookIcon, TrashIcon, InsertIcon as UploadIcon } from '../icons';
import { IconButton } from '../ui/Button';
import { Spinner } from '../ui/misc';
import NewBookPicker from './NewBookPicker';
import type { BookKind, BookSession } from '../../lib/agentMode';
import type { SavedConnection } from '../../lib/types';
import type { DeleteConfirmationType, SuppressedDeleteConfirmations } from '../../lib/useDeleteConfirmations';

interface AgentRailProps {
  sessions: BookSession[];
  runningSessionIds: ReadonlySet<string>;
  activeSessionId: string | null;
  onSelectSession: (id: string) => void;
  onNewSession: (kind: BookKind) => void;
  onRenameSession: (id: string, title: string) => void;
  onDeleteSession: (id: string) => void;
  // Opens a file picker for a portable `.book` file (see main/db/bookFiles.ts)
  // — the other half of Export in AgentChat's header, and the actual
  // mechanism behind "share a book with another user."
  onImportSession: () => void;
  savedConnections: SavedConnection[];
  activeConnectionId: string | null;
  connected: boolean;
  onConnectToDb: (id: string) => void;
  onDeleteConnection: (id: string) => void;
  onNewConnection: () => void;
  suppressedDeleteConfirmations: SuppressedDeleteConfirmations;
  onSetDeleteConfirmationSuppressed: (type: DeleteConfirmationType, suppressed: boolean) => void;
  // Driven by ActivityBar's Connections toggle — the same button that hides
  // ExplorerSidebar in SQL mode. Only this section hides; the chat list
  // above already has `flex-1`, so it fills the freed space on its own
  // rather than the whole rail (and the chat list with it) disappearing.
  showConnections: boolean;
}

// Every chat row shows its book underneath it. That's deliberate: the
// binding is 1:1 and permanent, so the pair is the unit you select — you never
// pick a chat and a book separately. Rename/delete mirror AgentPanel.tsx's
// ChatHistoryPopover pattern (inline-edit title, ConfirmDialog-gated delete)
// so book and SQL-mode chat rows behave identically.
function SessionRow({
  session,
  active,
  running,
  onSelect,
  onRename,
  onRequestDelete,
}: {
  session: BookSession;
  active: boolean;
  running: boolean;
  onSelect: () => void;
  onRename: (title: string) => void;
  onRequestDelete: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [editValue, setEditValue] = useState(session.title);

  const commitEdit = () => {
    const title = editValue.trim();
    if (title) onRename(title);
    setEditing(false);
  };

  return (
    <div
      role="button"
      tabIndex={0}
      aria-current={active ? 'true' : undefined}
      className={`group w-full text-left pl-2 pr-1 py-1 rounded-md cursor-pointer
        ${active ? 'bg-surface-hi' : 'hover:bg-surface'}`}
      onClick={editing ? undefined : onSelect}
      onKeyDown={(e) => {
        if (!editing && e.key === 'Enter') onSelect();
      }}
    >
      <div className="flex items-center gap-1.5">
        {running ? (
          <Spinner className="w-3 h-3 text-ai shrink-0" />
        ) : session.kind === 'python' ? (
          <PythonBookIcon className="ico-sm w-3 h-3 shrink-0 text-warn" />
        ) : (
          <SafetyBookIcon className="ico-sm w-3 h-3 shrink-0 text-accent" />
        )}
        {editing ? (
          <input
            autoFocus
            value={editValue}
            onChange={(e) => setEditValue(e.target.value)}
            onClick={(e) => e.stopPropagation()}
            onBlur={commitEdit}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commitEdit();
              if (e.key === 'Escape') setEditing(false);
            }}
            aria-label="Notebook name"
            className="flex-1 min-w-0 bg-bg-inset border border-border-sub rounded px-1 py-0.5 text-sm text-text outline-none focus:border-accent"
          />
        ) : (
          <span className={`flex-1 min-w-0 text-sm truncate ${active ? 'text-text font-medium' : 'text-text-dim'}`}>
            {session.title}
          </span>
        )}
        <span className="flex opacity-0 group-hover:opacity-100 group-focus-within:opacity-100">
          <IconButton
            size="sm"
            label="Rename"
            icon={<EditIcon className="ico-sm w-3 h-3" />}
            onClick={(e) => {
              e.stopPropagation();
              setEditValue(session.title);
              setEditing(true);
            }}
          />
          <IconButton
            size="sm"
            label="Delete"
            className="hover:!text-err"
            icon={<TrashIcon className="ico-sm w-3 h-3" />}
            onClick={(e) => {
              e.stopPropagation();
              onRequestDelete();
            }}
          />
        </span>
      </div>
    </div>
  );
}

// Mirrors SavedConnectionRow in ExplorerSidebar.tsx — same double-click to
// connect, same hover-delete, so connections behave identically in both modes.
function SourceRow({
  conn,
  isActive,
  connected,
  onDoubleClick,
  onDelete,
}: {
  conn: SavedConnection;
  isActive: boolean;
  connected: boolean;
  onDoubleClick: () => void;
  onDelete: () => void;
}) {
  return (
    <div
      className={`group flex items-center gap-2 pl-2.5 pr-1 py-1 rounded-md cursor-pointer
        ${isActive ? 'bg-accent/12' : 'hover:bg-surface'}`}
      role="button"
      tabIndex={0}
      onClick={onDoubleClick}
      onKeyDown={(e) => {
        if (e.key === 'Enter') onDoubleClick();
      }}
      title={`${conn.host}. Click to use this database in the current notebook.`}
    >
      <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${isActive && connected ? 'bg-ok' : 'bg-text-faint'}`} />
      <span className={`text-sm truncate flex-1 ${isActive ? 'text-text' : 'text-text-dim'}`}>{conn.name}</span>
      <span className="text-2xs text-text-faint shrink-0">{conn.driver}</span>
      <span className="opacity-0 group-hover:opacity-100 group-focus-within:opacity-100">
        <IconButton
          size="sm"
          label="Delete connection"
          className="hover:!text-err"
          icon={<TrashIcon className="ico-sm w-3 h-3" />}
          onClick={(e) => {
            e.stopPropagation();
            onDelete();
          }}
        />
      </span>
    </div>
  );
}

function AgentRail({
  sessions,
  runningSessionIds,
  activeSessionId,
  onSelectSession,
  onNewSession,
  onRenameSession,
  onDeleteSession,
  onImportSession,
  savedConnections,
  activeConnectionId,
  connected,
  onConnectToDb,
  onDeleteConnection,
  onNewConnection,
  suppressedDeleteConfirmations,
  onSetDeleteConfirmationSuppressed,
  showConnections,
}: AgentRailProps) {
  const [pendingDelete, setPendingDelete] = useState<SavedConnection | null>(null);
  const [pendingDeleteSession, setPendingDeleteSession] = useState<BookSession | null>(null);

  return (
    <aside className="bg-bg-elevated border-r border-border-sub flex flex-col min-w-0 min-h-0 h-full overflow-hidden">
      <div className="flex flex-col min-h-0 flex-1 px-2.5 pb-2">
        <div className="flex items-center h-9 px-0.5 shrink-0">
          <span className="micro flex-1">Notebooks</span>
          <IconButton
            size="sm"
            label="Import a .book file"
            icon={<UploadIcon className="ico-sm" />}
            onClick={onImportSession}
          />
        </div>

        {sessions.length === 0 ? (
          <div className="px-1 py-2 text-xs text-text-faint leading-normal">No notebooks yet.</div>
        ) : (
          <div className="flex flex-col gap-1 overflow-y-auto min-h-0">
            {sessions.map((session) => (
              <SessionRow
                key={session.id}
                session={session}
                active={session.id === activeSessionId}
                running={runningSessionIds.has(session.id)}
                onSelect={() => onSelectSession(session.id)}
                onRename={(title) => onRenameSession(session.id, title)}
                onRequestDelete={() => {
                  if (suppressedDeleteConfirmations.chat) {
                    onDeleteSession(session.id);
                    return;
                  }
                  setPendingDeleteSession(session);
                }}
              />
            ))}
          </div>
        )}

        <NewBookPicker variant="rail" onCreate={onNewSession} />
      </div>

      {showConnections && (
        <div className="px-2.5 pb-3 shrink-0 border-t border-border-sub">
          <div className="flex items-center h-9 px-0.5">
            <span className="micro flex-1">Databases</span>
            <IconButton size="sm" label="New connection" icon={<PlusIcon className="ico-sm" />} onClick={onNewConnection} />
          </div>

          {savedConnections.length === 0 ? (
            <div className="px-1 pb-1 text-xs text-text-faint">Add a database connection to begin.</div>
          ) : (
            <div className="flex flex-col gap-0.5 max-h-40 overflow-y-auto">
              {savedConnections.map((conn) => (
                <SourceRow
                  key={conn.id}
                  conn={conn}
                  isActive={conn.id === activeConnectionId}
                  connected={connected}
                  onDoubleClick={() => onConnectToDb(conn.id)}
                  onDelete={() => {
                    if (suppressedDeleteConfirmations.connection) {
                      onDeleteConnection(conn.id);
                      return;
                    }
                    setPendingDelete(conn);
                  }}
                />
              ))}
            </div>
          )}
        </div>
      )}

      <ConfirmDialog
        open={pendingDelete !== null}
        title="Delete connection?"
        message={`"${pendingDelete?.name}" and its saved credentials will be removed from this computer.`}
        confirmLabel="Delete"
        onConfirm={(dontAskAgain) => {
          if (dontAskAgain) onSetDeleteConfirmationSuppressed('connection', true);
          if (pendingDelete) onDeleteConnection(pendingDelete.id);
          setPendingDelete(null);
        }}
        onCancel={() => setPendingDelete(null)}
      />

      <ConfirmDialog
        open={pendingDeleteSession !== null}
        title="Delete notebook?"
        message={`"${pendingDeleteSession?.title}" and its chat will be permanently deleted.`}
        confirmLabel="Delete"
        onConfirm={(dontAskAgain) => {
          if (dontAskAgain) onSetDeleteConfirmationSuppressed('chat', true);
          if (pendingDeleteSession) onDeleteSession(pendingDeleteSession.id);
          setPendingDeleteSession(null);
        }}
        onCancel={() => setPendingDeleteSession(null)}
      />
    </aside>
  );
}

export default AgentRail;
