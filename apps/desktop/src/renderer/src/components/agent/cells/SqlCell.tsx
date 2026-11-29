import { useEffect, useState } from 'react';
import CellShell, { CellStatus } from './CellShell';
import SqlApprovalBar from '../SqlApprovalBar';
import { CodeEditor } from '../../CodeEditor';
import { Button } from '../../ui/Button';
import { PlayIcon } from '../../icons';
import type { SqlCell as SqlCellType } from '../../../lib/agentMode';
import { frameLabel, previewSummary } from '../../../lib/agentMode';

interface SqlCellProps {
  cell: SqlCellType;
  index: number;
  // The agent is blocked on this cell right now (mid-turn approval).
  awaitingApproval: boolean;
  onApprove: (cellId: string, sql?: string) => void;
  onReject: (cellId: string) => void;
  onEdit: (patch: { sql?: string; frameName?: string }) => void;
  // Runs the cell; `sql` is passed when the editor holds unsaved changes.
  onRun: (sql?: string) => void;
  onDelete: () => void;
  busy: boolean;
}

function statusState(cell: SqlCellType) {
  if (cell.status === 'awaiting-approval') return 'awaiting' as const;
  if (cell.status === 'rejected') return 'rejected' as const;
  return cell.status;
}

function SqlCell({ cell, index, awaitingApproval, onApprove, onReject, onEdit, onRun, onDelete, busy }: SqlCellProps) {
  const needsApproval = cell.status === 'awaiting-approval';
  // The statement on screen: a pending update_cell proposal if there is one.
  const shown = cell.proposedSql ?? cell.sql;
  const [draft, setDraft] = useState(shown);
  const [editingFrame, setEditingFrame] = useState(false);
  const [frameDraft, setFrameDraft] = useState(cell.frameName);

  // Follow changes from main (agent edits, approvals) unless mid-edit.
  useEffect(() => setDraft(shown), [shown]);
  useEffect(() => setFrameDraft(cell.frameName), [cell.frameName]);

  const dirty = draft !== shown;
  const commit = (): void => {
    if (!dirty) return;
    // A pending approval keeps its edit local: it's passed along with the
    // approval rather than saved over the current statement.
    if (needsApproval) return;
    onEdit({ sql: draft });
  };

  const run = (): void => {
    if (needsApproval) {
      onApprove(cell.id, dirty ? draft : undefined);
      return;
    }
    if (dirty) {
      onEdit({ sql: draft });
      onRun(draft);
    } else {
      onRun();
    }
  };

  const saveFrame = (): void => {
    setEditingFrame(false);
    const name = frameDraft.trim();
    if (name && name !== cell.frameName && /^[a-z][a-z0-9_]{0,47}$/.test(name)) onEdit({ frameName: name });
    else setFrameDraft(cell.frameName);
  };

  return (
    <CellShell
      index={index}
      kind="sql"
      kindLabel="SQL"
      by={cell.author}
      status={
        <CellStatus
          state={statusState(cell)}
          detail={cell.elapsedMs !== undefined ? `${cell.elapsedMs.toLocaleString()} ms` : undefined}
        />
      }
      highlighted={awaitingApproval}
      stale={cell.stale}
      onDelete={onDelete}
      actions={
        !needsApproval && (
          <Button
            size="sm"
            variant="ghost"
            icon={<PlayIcon className="ico-sm" />}
            disabled={busy || cell.status === 'running' || draft.trim().length === 0}
            onClick={run}
            title="Run (Shift+Enter)"
          >
            Run
          </Button>
        )
      }
    >
      {cell.proposedSql !== undefined && (
        <div className="px-3.5 pt-2 text-2xs text-text-faint">
          The AI proposed this replacement. The cell keeps its current query unless you approve it.
        </div>
      )}
      <div className="bg-bg-inset">
        <CodeEditor
          language="sql"
          value={draft}
          onChange={setDraft}
          onBlur={commit}
          onCommit={commit}
          onRun={run}
          onCancel={() => setDraft(shown)}
          placeholder="SELECT … (Shift+Enter to run)"
          autoFocus={cell.author === 'user' && cell.sql.length === 0}
        />
      </div>

      {cell.status === 'error' && cell.error && (
        <div className="px-3.5 py-2 text-xs text-err border-t border-border-sub whitespace-pre-wrap break-words">
          {cell.error}
        </div>
      )}

      {cell.preview && (
        <div className="border-t border-border-sub overflow-x-auto">
          <table className="w-full border-collapse font-mono text-xs tabular">
            <thead>
              <tr>
                {cell.preview.columns.map((col) => (
                  <th
                    key={col}
                    className="text-left font-ui font-medium text-text-dim px-3.5 py-1.5 border-b border-border-sub bg-bg whitespace-nowrap"
                  >
                    {col}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {cell.preview.rows.map((row, r) => (
                <tr key={r}>
                  {row.map((value, c) => (
                    <td
                      key={c}
                      className={`px-3.5 py-1 border-b border-border-sub/60 whitespace-nowrap max-w-[320px] truncate
                        ${value === null ? 'text-text-faint italic' : typeof value === 'number' ? 'text-num' : 'text-text-dim'}`}
                    >
                      {value === null ? 'NULL' : String(value)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="flex items-center gap-2 px-3.5 py-1.5 text-xs text-text-faint">
        {cell.preview && <span>{previewSummary(cell.preview)}</span>}
        <span className="ml-auto inline-flex items-center gap-1.5">
          <span>Saves to</span>
          {editingFrame ? (
            <input
              autoFocus
              aria-label="Frame name"
              className="w-36 h-5 rounded border border-accent bg-bg-inset px-1.5 font-mono text-xs text-text outline-none"
              value={frameDraft}
              onChange={(e) => setFrameDraft(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '_'))}
              onBlur={saveFrame}
              onKeyDown={(e) => {
                if (e.key === 'Enter') saveFrame();
                if (e.key === 'Escape') {
                  setFrameDraft(cell.frameName);
                  setEditingFrame(false);
                }
              }}
            />
          ) : (
            <button
              type="button"
              className="rounded border border-accent/30 bg-accent/10 px-1.5 font-mono text-xs text-accent cursor-pointer hover:border-accent"
              title="Rename the frame this cell saves to" aria-label="Rename the frame this cell saves to"
              onClick={() => setEditingFrame(true)}
            >
              {cell.frameName || 'unnamed'}
              {cell.emits ? ` · ${frameLabel(cell.emits)}` : ''}
            </button>
          )}
        </span>
      </div>

      {needsApproval && (
        <SqlApprovalBar
          readOnly={cell.readOnly}
          reason={cell.approvalReason}
          edited={dirty}
          approveLabel="Approve and run"
          busy={cell.status === 'running'}
          onApprove={() => onApprove(cell.id, dirty ? draft : undefined)}
          onReject={awaitingApproval ? () => onReject(cell.id) : undefined}
        />
      )}
    </CellShell>
  );
}

export default SqlCell;
