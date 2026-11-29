import { useEffect, useState } from 'react';
import { TransferIcon } from './icons';
import ModalShell from './ModalShell';
import { Button } from './ui/Button';
import type { SavedConnection, TransferConfig } from '../lib/types';

// Mirrors TransferEvent (shared/transfer-types.ts) but collapsed into the
// single "current phase" shape this modal actually renders — App.tsx derives
// it from the raw event stream (db:transferEvent) so this component stays a
// dumb renderer of whatever state it's handed, same as every other modal.
export type TransferRunStatus =
  | { phase: 'idle' }
  | { phase: 'running'; rowsCopied: number; totalRows: number | null }
  | { phase: 'done'; rowsCopied: number; elapsedMs: number }
  | { phase: 'error'; message: string }
  | { phase: 'canceled' };

interface TransferModalProps {
  isOpen: boolean;
  source: { connectionId: string; connectionName: string; table: string } | null;
  savedConnections: SavedConnection[];
  // Every connectionId currently open (pooled) in ANY tab — same set
  // ExplorerSidebar uses for its own green/gray connected dot (see
  // App.tsx's openConnections). The destination picker below only offers
  // connections already in this set: the engine (main/db/transfer/
  // engine.ts) requires both sides already connected, so listing a
  // not-yet-opened connection here would either silently open a new pool
  // the user never asked for, or fail outright — narrowing the list up
  // front avoids both.
  openConnectionIds: Set<string>;
  status: TransferRunStatus;
  onRun: (config: TransferConfig) => void;
  onCancel: () => void;
  onClose: () => void;
}

function TransferModal({
  isOpen,
  source,
  savedConnections,
  openConnectionIds,
  status,
  onRun,
  onCancel,
  onClose,
}: TransferModalProps) {
  const [destConnectionId, setDestConnectionId] = useState('');
  const [destTable, setDestTable] = useState('');
  const [createTableIfNotExists, setCreateTableIfNotExists] = useState(true);
  const [whereClause, setWhereClause] = useState('');

  const availableConnections = savedConnections.filter((c) => openConnectionIds.has(c.id));

  // Re-seed the form every time the modal opens for a (possibly new) source
  // table — defaults to the first *other* already-open connection (a
  // transfer to "somewhere else" is the common case) and the source's own
  // table name.
  useEffect(() => {
    if (!isOpen || !source) return;
    setDestConnectionId(availableConnections.find((c) => c.id !== source.connectionId)?.id ?? source.connectionId);
    setDestTable(source.table);
    setCreateTableIfNotExists(true);
    setWhereClause('');
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only reset when a *new* source table opens, not on every savedConnections/openConnectionIds re-render
  }, [isOpen, source?.connectionId, source?.table]);

  if (!isOpen || !source) return null;

  // True once every open connection is the source itself — nothing else to
  // pick as a destination without first opening another connection.
  const noOtherOpenConnections = availableConnections.every((c) => c.id === source.connectionId);

  const running = status.phase === 'running';
  // A running transfer has no Close button on purpose (only Cancel transfer)
  // — Escape shouldn't offer a way around that; it's a no-op mid-run.
  const handleClose = running ? () => {} : onClose;
  const finished = status.phase === 'done' || status.phase === 'error' || status.phase === 'canceled';
  const sameAsSource = destConnectionId === source.connectionId && destTable.trim() === source.table;
  const isValid = destConnectionId !== '' && destTable.trim().length > 0 && !sameAsSource;

  const handleRun = () => {
    if (!isValid) return;
    onRun({
      sourceConnectionId: source.connectionId,
      sourceTable: source.table,
      destConnectionId,
      destTable: destTable.trim(),
      createTableIfNotExists,
      whereClause: whereClause.trim() || undefined,
    });
  };

  const progressPct =
    status.phase === 'running' && status.totalRows
      ? Math.min(100, (status.rowsCopied / Math.max(status.totalRows, 1)) * 100)
      : null;

  return (
    <ModalShell isOpen={isOpen} onClose={handleClose} closeOnBackdropClick={false}>
      <div className="bg-bg-elevated border border-border rounded-lg p-5 w-[400px] flex flex-col gap-3.5">
        <h3 className="m-0 flex items-center gap-2 text-sm font-semibold">
          <TransferIcon className="ico-sm" />
          Transfer table
        </h3>

        <div className="flex flex-col gap-1">
          <label className="text-xs text-text-dim">Source</label>
          <div className="bg-bg-inset border border-border rounded px-2.5 py-1.5 text-text font-mono text-xs truncate">
            {source.connectionName} · {source.table}
          </div>
        </div>

        <div className="flex flex-col gap-1">
          <label className="text-xs text-text-dim">Destination connection</label>
          <select
            value={destConnectionId}
            onChange={(e) => setDestConnectionId(e.target.value)}
            disabled={running}
            className="bg-bg-inset border border-border rounded px-2.5 py-1.5 text-text font-ui text-xs
                      outline-none focus:border-accent-dim disabled:opacity-60"
          >
            {availableConnections.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
                {c.id === source.connectionId ? ' (same connection)' : ''}
              </option>
            ))}
          </select>
          {noOtherOpenConnections && (
            <p className="m-0 text-xs text-text-faint">
              No other connections are open — connect to one in the sidebar first, or transfer into a new table on
              this same connection.
            </p>
          )}
        </div>

        <div className="flex flex-col gap-1">
          <label className="text-xs text-text-dim">Destination table</label>
          <input
            value={destTable}
            onChange={(e) => setDestTable(e.target.value)}
            disabled={running}
            className="bg-bg-inset border border-border rounded px-2.5 py-1.5 text-text font-mono text-xs
                      outline-none focus:border-accent-dim disabled:opacity-60"
          />
        </div>

        <label className="flex items-center gap-1.5 text-xs text-text-dim cursor-pointer">
          <input
            type="checkbox"
            checked={createTableIfNotExists}
            onChange={(e) => setCreateTableIfNotExists(e.target.checked)}
            disabled={running}
          />
          Create the table if it doesn't already exist
        </label>

        <div className="flex flex-col gap-1">
          <label className="text-xs text-text-dim">WHERE (optional)</label>
          <input
            value={whereClause}
            onChange={(e) => setWhereClause(e.target.value)}
            disabled={running}
            placeholder="e.g. created_at > '2024-01-01' — copies the whole table if left blank"
            className="bg-bg-inset border border-border rounded px-2.5 py-1.5 text-text font-mono text-xs
                      outline-none focus:border-accent-dim disabled:opacity-60"
          />
        </div>

        {sameAsSource && (
          <p className="m-0 text-xs text-err">Destination must be a different connection or table name.</p>
        )}

        {status.phase === 'running' && (
          <div className="flex flex-col gap-1">
            <div className="h-1.5 rounded-full bg-bg-inset overflow-hidden">
              <div
                className="h-full bg-accent transition-[width]"
                style={{ width: progressPct !== null ? `${progressPct}%` : '100%' }}
              />
            </div>
            <p className="m-0 text-xs text-text-faint">
              {status.rowsCopied.toLocaleString()}
              {status.totalRows !== null ? ` / ${status.totalRows.toLocaleString()}` : ''} rows copied…
            </p>
          </div>
        )}

        {status.phase === 'done' && (
          <p className="m-0 text-xs text-ok">
            Copied {status.rowsCopied.toLocaleString()} row(s) in {status.elapsedMs}ms.
          </p>
        )}

        {status.phase === 'error' && (
          <div className="max-h-28 overflow-y-auto rounded border border-err/30 bg-err/5 px-2 py-1.5">
            <p className="m-0 text-xs text-err whitespace-pre-wrap break-words">{status.message}</p>
          </div>
        )}

        {status.phase === 'canceled' && <p className="m-0 text-xs text-text-faint">Transfer canceled.</p>}

        <div className="flex justify-end gap-2 mt-1">
          {running ? (
            <Button onClick={onCancel}>Cancel transfer</Button>
          ) : (
            <>
              <Button onClick={onClose}>{finished ? 'Close' : 'Cancel'}</Button>
              <Button variant="primary" disabled={!isValid} onClick={handleRun}>
                {finished ? 'Run again' : 'Run transfer'}
              </Button>
            </>
          )}
        </div>
      </div>
    </ModalShell>
  );
}

export default TransferModal;
