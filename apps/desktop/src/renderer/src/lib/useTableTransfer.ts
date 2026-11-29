// The Explorer sidebar's manual "Transfer table" flow (copy a table from one
// connection to another) — extracted out of App.tsx alongside its sibling
// hooks. Deliberately separate from the AI's proposeTransfer accept/reject
// path (App.tsx's handleAcceptTransfer/handleRejectTransfer): those only
// unblock a paused agent loop via requestIdToChat and never touch
// transferModal/transferStatus, so they stay chat-side state, not this hook's.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { TransferRunStatus } from '../components/TransferModal';
import { startTransfer, cancelTransfer } from './db';
import type { TransferConfig } from './types';

export interface TableTransferState {
  transferModal: { sourceConnectionId: string; sourceTable: string } | null;
  transferStatus: TransferRunStatus;
  openTransferModal: (sourceConnectionId: string, sourceTable: string) => void;
  runTransfer: (config: TransferConfig) => Promise<void>;
  cancelActiveTransfer: () => void;
  closeTransferModal: () => void;
}

export function useTableTransfer(
  // Opening the destination connection (if not already open) goes through
  // the same capped helper — and the same 2-connection cap — every other
  // way of opening a connection uses, so this hook takes it (and the cap's
  // display number) as a dependency rather than duplicating that logic.
  openConnectionCapped: (id: string) => Promise<boolean>,
  maxOpenConnections: number,
): TableTransferState {
  // `transferId` tracks whichever run is currently in flight so the
  // db:transferEvent listener below can tell it apart from a stale/previous
  // run; `transferStatus` is what TransferModal actually renders, derived
  // from that same event stream.
  const [transferModal, setTransferModal] = useState<{ sourceConnectionId: string; sourceTable: string } | null>(
    null,
  );
  const [transferStatus, setTransferStatus] = useState<TransferRunStatus>({ phase: 'idle' });
  const activeTransferId = useRef<string | null>(null);

  // Streams db:transferEvent pushes (see main/db/transfer/engine.ts) into
  // TransferModal's status prop — only for whichever transferId is currently
  // tracked in activeTransferId.current, so a stale event from a run the
  // user already closed the modal on (or a second run started since) can't
  // clobber the modal's current state.
  useEffect(() => {
    return window.api.db.onTransferEvent((event) => {
      if (event.transferId !== activeTransferId.current) return;
      switch (event.type) {
        case 'started':
          setTransferStatus({ phase: 'running', rowsCopied: 0, totalRows: event.totalRows });
          break;
        case 'progress':
          setTransferStatus({ phase: 'running', rowsCopied: event.rowsCopied, totalRows: event.totalRows });
          break;
        case 'done':
          setTransferStatus({ phase: 'done', rowsCopied: event.rowsCopied, elapsedMs: event.elapsedMs });
          break;
        case 'error':
          setTransferStatus({ phase: 'error', message: event.message });
          break;
        case 'canceled':
          setTransferStatus({ phase: 'canceled' });
          break;
        // 'table-created' carries only the DDL that ran — nothing this
        // status shape surfaces separately, the row-copy progress that
        // follows says everything the user needs to know.
        default:
          break;
      }
    });
  }, []);

  const openTransferModal = useCallback((sourceConnectionId: string, sourceTable: string) => {
    setTransferStatus({ phase: 'idle' });
    setTransferModal({ sourceConnectionId, sourceTable });
  }, []);

  const runTransfer = useCallback(
    async (config: TransferConfig) => {
      // The engine (main/db/transfer/engine.ts) requires both connections
      // already open — the source always is (it's whatever the sidebar's
      // schema tree came from), but the destination may not be, since
      // TransferModal lets you pick any saved connection, not just an
      // already-open one.
      const opened = await openConnectionCapped(config.destConnectionId);
      if (!opened) {
        setTransferStatus({
          phase: 'error',
          message: `Could not open the destination connection — ${maxOpenConnections} connections can be open at once. Disconnect one first.`,
        });
        return;
      }
      const { transferId } = await startTransfer(config);
      activeTransferId.current = transferId;
      setTransferStatus({ phase: 'running', rowsCopied: 0, totalRows: null });
    },
    [openConnectionCapped, maxOpenConnections],
  );

  const cancelActiveTransfer = useCallback(() => {
    if (activeTransferId.current) cancelTransfer(activeTransferId.current);
  }, []);

  const closeTransferModal = useCallback(() => {
    // A still-running transfer keeps running in main regardless (there's no
    // "abandon" distinct from Cancel) — closing the modal just stops
    // watching it; reopening the Transfer action starts a fresh run rather
    // than reattaching to this one.
    activeTransferId.current = null;
    setTransferModal(null);
    setTransferStatus({ phase: 'idle' });
  }, []);

  return { transferModal, transferStatus, openTransferModal, runTransfer, cancelActiveTransfer, closeTransferModal };
}
