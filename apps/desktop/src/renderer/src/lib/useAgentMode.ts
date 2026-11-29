// Agent mode's state, held in one hook so App.tsx owns it (AgentWorkspace
// unmounts when switching back to SQL mode, and anything kept inside it would
// be lost).
//
// Every handler is backed by main. Cells and the thread persist to
// books.json; frames and the model conversation are main-side runtime state,
// which is why `context` and `book.frames` arrive as events.
//
// Busy state is per notebook: one notebook thinking doesn't block another.
import { useCallback, useEffect, useRef, useState } from 'react';
import { applyBookEvent } from './agentMode';
import type { BookCell, BookComposerMode, BookSession, DataframeRef } from './agentMode';
import type { SchemaSnapshot } from '../../../shared/types';
import type { DriverId } from '../../../shared/driver';
import type { BookKind, RunAllOutcome } from '../../../shared/book-types';
import { bookProfileInfo } from '../../../shared/bookProfiles';
import { opDefinition } from '../../../shared/opCatalog';
import { cleanIpcError } from './errors';

export interface AskBookArgs {
  question: string;
  schema?: SchemaSnapshot;
  driver: DriverId;
  connectionId: string;
  sourceLabel: string;
  mode: BookComposerMode;
}

interface PendingApproval {
  requestId: string;
  toolCallId: string;
  cellId: string;
}

export interface AgentModeState {
  sessions: BookSession[];
  activeSession: BookSession | null;
  activeSessionId: string | null;
  // True while the ACTIVE notebook has a turn (or Run all) in flight.
  busy: boolean;
  // Which notebook `busy` refers to (the active one, or null).
  busySessionId: string | null;
  // Notebooks with a turn in flight, for the rail's activity dots.
  runningSessionIds: ReadonlySet<string>;
  // The active notebook's cell the agent is blocked on, waiting for approval.
  pendingApprovalCellId: string | null;
  draft: string;
  setDraft: (text: string) => void;
  selectSession: (id: string) => void;
  // There is no default kind: the choice decides the tool set.
  newSession: (kind: BookKind) => Promise<void>;
  renameSession: (id: string, title: string) => Promise<void>;
  deleteSession: (id: string) => Promise<void>;
  bindConnection: (connectionId: string | null) => Promise<void>;
  exportSession: (id: string) => Promise<{ canceled: boolean; filePath?: string }>;
  importSession: () => Promise<void>;
  // Sending while the notebook is busy queues the question; it dispatches
  // when the current turn finishes.
  ask: (args: AskBookArgs) => void;
  // Stops the active notebook's turn.
  stop: () => void;
  // Approve or reject an approval-gated SQL cell. `sql` is the statement as
  // the user edited it. Works mid-turn (answers the agent) and outside a
  // turn (runs the cell).
  approveCell: (cellId: string, sql?: string) => void;
  rejectCell: (cellId: string) => void;
  clearContext: () => Promise<void>;
  compactContext: () => Promise<void>;
  // `afterCellId` inserts below that cell instead of at the end.
  addCell: (cellKind: BookCell['kind'], afterCellId?: string) => Promise<void>;
  addOpCell: (toolName: string, afterCellId?: string) => Promise<void>;
  moveCell: (cellId: string, delta: -1 | 1) => Promise<void>;
  updateCellInput: (cellId: string, input: Record<string, unknown>) => void;
  runCell: (cellId: string, sql?: string) => Promise<void>;
  updateCell: (cellId: string, patch: Partial<BookCell>) => Promise<void>;
  recordCellResult: (cellId: string, patch: Partial<BookCell>) => Promise<void>;
  deleteCell: (cellId: string) => Promise<void>;
  runAll: () => Promise<RunAllOutcome | null>;
}

const INPUT_DEBOUNCE_MS = 300;

function nextUntitledTitle(sessions: BookSession[], kind: BookKind): string {
  const base = `Untitled ${bookProfileInfo(kind).label.toLowerCase()} notebook`;
  const used = new Set(sessions.map((s) => s.title));
  if (!used.has(base)) return base;
  for (let n = 2; ; n++) if (!used.has(`${base} ${n}`)) return `${base} ${n}`;
}

export function useAgentMode(): AgentModeState {
  const [sessions, setSessions] = useState<BookSession[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  // sessionId → requestId of its in-flight turn ('' while the invoke that
  // starts it hasn't returned yet).
  const [running, setRunning] = useState<Record<string, string>>({});
  const [pending, setPending] = useState<Record<string, PendingApproval>>({});
  const [queuedAsksBySession, setQueuedAsksBySession] = useState<Record<string, AskBookArgs[]>>({});
  const [draftBySession, setDraftBySession] = useState<Record<string, string>>({});
  const sessionsRef = useRef(sessions);
  sessionsRef.current = sessions;
  const inputTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  const activeSession = sessions.find((s) => s.id === activeSessionId) ?? null;

  const appendError = useCallback((sessionId: string, message: string) => {
    setSessions((prev) =>
      prev.map((s) => (s.id === sessionId ? { ...s, thread: [...s.thread, { type: 'error', message }] } : s)),
    );
  }, []);

  useEffect(() => {
    let cancelled = false;
    window.api.books
      .list()
      .then((loaded) => {
        if (cancelled) return;
        setSessions(loaded);
        setActiveSessionId((current) => current ?? loaded[0]?.id ?? null);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  // Subscribed once. Events carry their sessionId, so a turn keeps streaming
  // into its own notebook even if the user switches away.
  useEffect(() => {
    return window.api.books.onBookEvent((event) => {
      setSessions((prev) => prev.map((s) => applyBookEvent(s, event)));
      if (event.type === 'approval-required') {
        setPending((prev) => ({
          ...prev,
          [event.sessionId]: { requestId: event.requestId, toolCallId: event.toolCallId, cellId: event.cellId },
        }));
      }
      // Matched by notebook, not by requestId: 'done' can arrive before the
      // invoke that started the turn has even returned its requestId.
      if (event.type === 'done' && event.requestId !== 'run-cell' && event.requestId !== 'run-all') {
        setRunning((prev) => {
          if (!(event.sessionId in prev)) return prev;
          const next = { ...prev };
          delete next[event.sessionId];
          return next;
        });
        setPending((prev) => {
          if (!(event.sessionId in prev)) return prev;
          const next = { ...prev };
          delete next[event.sessionId];
          return next;
        });
      }
    });
  }, []);

  useEffect(() => {
    const timers = inputTimers.current;
    return () => timers.forEach((t) => clearTimeout(t));
  }, []);

  const patchSession = useCallback((sessionId: string, fn: (session: BookSession) => BookSession) => {
    setSessions((prev) => prev.map((s) => (s.id === sessionId ? fn(s) : s)));
  }, []);

  const newSession = useCallback(async (kind: BookKind) => {
    try {
      const created = await window.api.books.create(
        crypto.randomUUID(),
        nextUntitledTitle(sessionsRef.current, kind),
        kind,
      );
      if (!created) return;
      setSessions((prev) => [created, ...prev]);
      setActiveSessionId(created.id);
    } catch {
      /* surfaced by main's error toast */
    }
  }, []);

  const deleteSession = useCallback(async (id: string) => {
    await window.api.books.delete(id);
    setSessions((prev) => {
      const remaining = prev.filter((s) => s.id !== id);
      setActiveSessionId((current) => (current === id ? remaining[0]?.id ?? null : current));
      return remaining;
    });
    setDraftBySession((prev) => {
      if (!(id in prev)) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
  }, []);

  const setDraft = useCallback(
    (text: string) => {
      if (!activeSessionId) return;
      setDraftBySession((prev) => ({ ...prev, [activeSessionId]: text }));
    },
    [activeSessionId],
  );

  const renameSession = useCallback(async (id: string, title: string) => {
    const trimmed = title.trim();
    if (!trimmed) return;
    await window.api.books.rename(id, trimmed);
    setSessions((prev) => prev.map((s) => (s.id === id ? { ...s, title: trimmed } : s)));
  }, []);

  const bindConnection = useCallback(
    async (connectionId: string | null) => {
      if (!activeSessionId) return;
      await window.api.books.bindConnection(activeSessionId, connectionId);
      patchSession(activeSessionId, (s) => ({ ...s, connectionId }));
    },
    [activeSessionId, patchSession],
  );

  const exportSession = useCallback((id: string) => window.api.books.export(id), []);

  const importSession = useCallback(async () => {
    try {
      const imported = await window.api.books.import();
      if (!imported) return;
      setSessions((prev) => [imported, ...prev]);
      setActiveSessionId(imported.id);
    } catch {
      /* surfaced by main's error toast */
    }
  }, []);

  const dispatch = useCallback(
    async (sessionId: string, args: AskBookArgs) => {
      setRunning((prev) => ({ ...prev, [sessionId]: '' }));
      try {
        const { requestId } = await window.api.books.ask({ sessionId, ...args });
        // Only record it if the turn hasn't already finished.
        setRunning((prev) => (sessionId in prev ? { ...prev, [sessionId]: requestId } : prev));
      } catch (e) {
        setRunning((prev) => {
          const next = { ...prev };
          delete next[sessionId];
          return next;
        });
        appendError(sessionId, cleanIpcError(e));
      }
    },
    [appendError],
  );

  const ask = useCallback(
    (args: AskBookArgs) => {
      if (!activeSessionId) return;
      const sessionId = activeSessionId;
      // Echoed locally so the question appears instantly; main records its
      // own copy in the persisted thread.
      patchSession(sessionId, (s) => ({ ...s, thread: [...s.thread, { type: 'ask', text: args.question }] }));
      if (sessionId in running) {
        setQueuedAsksBySession((prev) => ({ ...prev, [sessionId]: [...(prev[sessionId] ?? []), args] }));
        return;
      }
      void dispatch(sessionId, args);
    },
    [activeSessionId, running, dispatch, patchSession],
  );

  // Drain each notebook's queue as its own turn finishes.
  useEffect(() => {
    for (const [sessionId, queue] of Object.entries(queuedAsksBySession)) {
      if (queue.length === 0 || sessionId in running) continue;
      const [next, ...rest] = queue;
      setQueuedAsksBySession((prev) => ({ ...prev, [sessionId]: rest }));
      void dispatch(sessionId, next);
    }
  }, [queuedAsksBySession, running, dispatch]);

  const stop = useCallback(() => {
    if (!activeSessionId) return;
    const requestId = running[activeSessionId];
    setQueuedAsksBySession((prev) => ({ ...prev, [activeSessionId]: [] }));
    if (requestId) window.api.books.cancel(requestId);
  }, [activeSessionId, running]);

  const runCell = useCallback(
    async (cellId: string, sql?: string) => {
      if (!activeSessionId) return;
      try {
        await window.api.books.runCell(activeSessionId, cellId, sql !== undefined ? { sql } : undefined);
      } catch (e) {
        appendError(activeSessionId, cleanIpcError(e));
      }
    },
    [activeSessionId, appendError],
  );

  const approveCell = useCallback(
    (cellId: string, sql?: string) => {
      if (!activeSessionId) return;
      const p = pending[activeSessionId];
      if (p && p.cellId === cellId) {
        // Mid-turn: answer the agent, which runs it and continues.
        window.api.books.approveCell({ requestId: p.requestId, toolCallId: p.toolCallId, approved: true, sql });
        setPending((prev) => {
          const next = { ...prev };
          delete next[activeSessionId];
          return next;
        });
        return;
      }
      // Outside a turn (e.g. Run all stopped here): run it now, approved.
      void window.api.books
        .runCell(activeSessionId, cellId, { approve: true, sql })
        .catch((e) => appendError(activeSessionId, cleanIpcError(e)));
    },
    [activeSessionId, pending, appendError],
  );

  const rejectCell = useCallback(
    (cellId: string) => {
      if (!activeSessionId) return;
      const p = pending[activeSessionId];
      if (p && p.cellId === cellId) {
        window.api.books.approveCell({ requestId: p.requestId, toolCallId: p.toolCallId, approved: false });
        setPending((prev) => {
          const next = { ...prev };
          delete next[activeSessionId];
          return next;
        });
      }
    },
    [activeSessionId, pending],
  );

  const clearContext = useCallback(async () => {
    if (!activeSessionId) return;
    const context = await window.api.books.clear(activeSessionId);
    // Clears the conversation only. Cells and frames survive.
    patchSession(activeSessionId, (s) => ({ ...s, thread: [], context }));
  }, [activeSessionId, patchSession]);

  const compactContext = useCallback(async () => {
    if (!activeSessionId) return;
    const context = await window.api.books.compact(activeSessionId);
    patchSession(activeSessionId, (s) => ({ ...s, context }));
  }, [activeSessionId, patchSession]);

  // Main builds the actual cell (and re-checks the kind against the
  // notebook's profile); only the id and kind go over IPC.
  const addCell = useCallback(
    async (cellKind: BookCell['kind'], afterCellId?: string) => {
      if (!activeSessionId || (cellKind !== 'markdown' && cellKind !== 'sql' && cellKind !== 'python')) return;
      await window.api.books.addCell(activeSessionId, { id: crypto.randomUUID(), kind: cellKind }, afterCellId);
    },
    [activeSessionId],
  );

  const addOpCell = useCallback(
    async (toolName: string, afterCellId?: string) => {
      if (!activeSessionId) return;
      const def = opDefinition(toolName);
      if (!def) return;
      await window.api.books.addCell(
        activeSessionId,
        { id: crypto.randomUUID(), kind: def.emitsFrame ? 'tool' : 'chart', toolName },
        afterCellId,
      );
    },
    [activeSessionId],
  );

  const moveCell = useCallback(
    async (cellId: string, delta: -1 | 1) => {
      if (!activeSessionId) return;
      await window.api.books.moveCell(activeSessionId, cellId, delta);
    },
    [activeSessionId],
  );

  // Applied locally at once (so the control stays responsive) and sent to
  // main debounced, instead of a full persist + staleness pass per keystroke.
  const updateCellInput = useCallback(
    (cellId: string, input: Record<string, unknown>) => {
      if (!activeSessionId) return;
      const sessionId = activeSessionId;
      patchSession(sessionId, (session) => ({
        ...session,
        book: {
          ...session.book,
          cells: session.book.cells.map((c) =>
            c.id === cellId && (c.kind === 'tool' || c.kind === 'chart') ? { ...c, input } : c,
          ),
        },
      }));
      const timers = inputTimers.current;
      clearTimeout(timers.get(cellId));
      timers.set(
        cellId,
        setTimeout(() => {
          timers.delete(cellId);
          void window.api.books.updateCellInput(sessionId, cellId, input).catch(() => {});
        }, INPUT_DEBOUNCE_MS),
      );
    },
    [activeSessionId, patchSession],
  );

  const updateCell = useCallback(
    async (cellId: string, patch: Partial<BookCell>) => {
      if (!activeSessionId) return;
      try {
        await window.api.books.updateCell(activeSessionId, cellId, patch);
      } catch (e) {
        appendError(activeSessionId, cleanIpcError(e));
      }
    },
    [activeSessionId, appendError],
  );

  const recordCellResult = useCallback(
    async (cellId: string, patch: Partial<BookCell>) => {
      if (!activeSessionId) return;
      await window.api.books.recordCellResult(activeSessionId, cellId, patch).catch(() => {});
    },
    [activeSessionId],
  );

  const deleteCell = useCallback(
    async (cellId: string) => {
      if (!activeSessionId) return;
      await window.api.books.deleteCell(activeSessionId, cellId);
    },
    [activeSessionId],
  );

  const runAll = useCallback(async () => {
    if (!activeSessionId || activeSessionId in running) return null;
    const sessionId = activeSessionId;
    setRunning((prev) => ({ ...prev, [sessionId]: '' }));
    try {
      return await window.api.books.runAll(sessionId);
    } catch (e) {
      appendError(sessionId, cleanIpcError(e));
      return null;
    } finally {
      // Run all involves no model, so there's no 'done' event to wait for.
      setRunning((prev) => {
        const next = { ...prev };
        delete next[sessionId];
        return next;
      });
    }
  }, [activeSessionId, running, appendError]);

  const busy = activeSessionId !== null && activeSessionId in running;

  return {
    sessions,
    activeSession,
    activeSessionId,
    busy,
    busySessionId: busy ? activeSessionId : null,
    runningSessionIds: new Set(Object.keys(running)),
    pendingApprovalCellId: activeSessionId ? (pending[activeSessionId]?.cellId ?? null) : null,
    draft: activeSessionId ? (draftBySession[activeSessionId] ?? '') : '',
    setDraft,
    selectSession: setActiveSessionId,
    newSession,
    renameSession,
    deleteSession,
    bindConnection,
    exportSession,
    importSession,
    ask,
    stop,
    approveCell,
    rejectCell,
    clearContext,
    compactContext,
    addCell,
    addOpCell,
    moveCell,
    updateCellInput,
    runCell,
    updateCell,
    recordCellResult,
    deleteCell,
    runAll,
  };
}

export type { DataframeRef };
