// Saved/open DB connection management — shared by both SQL and Agent mode —
// extracted out of App.tsx alongside its sibling hooks. Keyed by
// connectionId, one entry per currently-open connection (not one global
// "the" connection); each QueryTab carries its own `connectionId` (see
// lib/ui.ts) pointing into this map, so two tabs can be bound to two
// different live connections (or the same one) at once.
//
// Takes the query-tab state it needs to stamp a newly-opened connection onto
// (queryTabs/setQueryTabs/activeQueryTabId) as parameters rather than owning
// it — that state belongs to the editor/tab concern, not this one, the same
// way useTableTransfer takes openConnectionCapped as a parameter instead of
// duplicating it.
import { useCallback, useEffect, useState } from 'react';
import { cleanIpcError } from './errors';
import {
  listConnections,
  saveConnection,
  connectToDb,
  disconnectFromDb,
  deleteConnection,
  getConnectionForEdit,
  updateConnection,
  getSchema,
  buildConnectionUrl,
  testConnection,
} from './db';
import { useFlashValue } from './useCopyFlash';
import type { ConnectionInput, SavedConnection, SchemaSnapshot } from './types';
import type { QueryTab } from './ui';

// How many distinct DB connections can be open at once. 2 is the minimum
// this actually needs — one primary (whatever the active tab is bound to)
// plus at most one explicitly designated "Connection B" for the cross-db AI
// flow — but several query tabs each pointed at a different saved
// connection is a completely normal way to use this app, and each one
// needs its own live pool. 5 covers that without going unbounded: no
// connection here is ever auto-disconnected on idle, so an uncapped total
// would just accumulate live pools (and, for SSH-tunneled connections, live
// bastion sessions) for as long as the app stays open.
export const MAX_OPEN_CONNECTIONS = 5;

export interface ConnectionRuntime {
  schema: SchemaSnapshot | null;
  schemaLoading: boolean;
  schemaError: string | null;
}

export interface ConnectionsState {
  savedConnections: SavedConnection[];
  openConnections: Record<string, ConnectionRuntime>;
  secondaryConnectionId: string | null;
  connectionCapError: string | null;
  // null = closed. 'create' = the blank "New Connection" form. 'edit' opens
  // the same form pre-filled from getConnectionForEdit (password always
  // blank — see that function's comment in src/main/db/connections.ts).
  connectionModal: { mode: 'create' } | { mode: 'edit'; id: string; initialValues: ConnectionInput } | null;
  setConnectionModal: (
    modal: { mode: 'create' } | { mode: 'edit'; id: string; initialValues: ConnectionInput } | null,
  ) => void;
  loadSchema: (connectionId: string) => Promise<void>;
  openConnectionCapped: (id: string) => Promise<boolean>;
  handleAddConnection: (values: ConnectionInput) => Promise<void>;
  handleEditConnection: (id: string) => Promise<void>;
  handleUpdateConnection: (id: string, values: ConnectionInput, options?: { trustNewHostKey?: boolean }) => Promise<void>;
  handleConnectToDb: (id: string) => Promise<void>;
  handleDisconnect: (id: string) => Promise<void>;
  handleDeleteConnection: (id: string) => Promise<void>;
  handleDesignateSecondary: (id: string | null) => Promise<void>;
}

export function useConnections(
  queryTabs: QueryTab[],
  setQueryTabs: (updater: (prev: QueryTab[]) => QueryTab[]) => void,
  activeQueryTabId: string,
): ConnectionsState {
  const [savedConnections, setSavedConnections] = useState<SavedConnection[]>([]);
  const [openConnections, setOpenConnections] = useState<Record<string, ConnectionRuntime>>({});
  // The one explicitly-designated "Connection B" for cross-db AI work (see
  // ExplorerSidebar's per-row toggle) — null when unset. Together with
  // whatever the active tab's connection is ("primary", entirely implicit,
  // same as before this existed), this is what the 2-connection cap actually
  // caps: at most one of these plus whatever's open via tabs.
  const [secondaryConnectionId, setSecondaryConnectionId] = useState<string | null>(null);
  // Set when opening a connection is blocked by MAX_OPEN_CONNECTIONS (or a
  // same-connection designation) — there's no toast system in this app, so
  // this is surfaced as a small inline banner in ExplorerSidebar instead.
  // Auto-clears itself a few seconds later rather than sitting there until
  // some unrelated action happens to overwrite it.
  const {
    value: connectionCapError,
    flash: flashConnectionError,
    clear: clearConnectionError,
  } = useFlashValue<string>(5000);
  const [connectionModal, setConnectionModal] = useState<
    { mode: 'create' } | { mode: 'edit'; id: string; initialValues: ConnectionInput } | null
  >(null);

  // Load saved connections from main on mount (no auto-connect)
  useEffect(() => {
    let active = true;
    (async () => {
      const conns = await listConnections();
      if (!active) return;
      setSavedConnections(conns);
    })();
    return () => {
      active = false;
    };
  }, []);

  // Shared by every call site that needs a fresh schema snapshot for one
  // connection (connecting, adding a connection, manual refresh). Errors
  // used to propagate uncaught out of each call site individually, leaving
  // schemaLoading stuck true forever with no visible error — this
  // centralizes the try/catch/finally so that can't happen again.
  const loadSchema = useCallback(async (connectionId: string) => {
    setOpenConnections((prev) => ({
      ...prev,
      [connectionId]: { schema: prev[connectionId]?.schema ?? null, schemaLoading: true, schemaError: null },
    }));
    try {
      const snap = await getSchema(connectionId);
      // If the connection was disconnected while this fetch was in flight,
      // handleDisconnect already deleted this id's entry — writing a fresh
      // one back in here would resurrect it in the UI (a green "connected"
      // dot for a pool that's actually closed) even though nothing
      // reconnected. Bail out rather than overwrite an absence with a value.
      setOpenConnections((prev) =>
        prev[connectionId] === undefined
          ? prev
          : { ...prev, [connectionId]: { schema: snap, schemaLoading: false, schemaError: null } },
      );
    } catch (e) {
      setOpenConnections((prev) =>
        prev[connectionId] === undefined
          ? prev
          : {
              ...prev,
              [connectionId]: { schema: null, schemaLoading: false, schemaError: cleanIpcError(e) },
            },
      );
    }
  }, []);

  // Shared by every place that opens a connection not already open
  // (handleAddConnection, handleConnectToDb, handleDesignateSecondary) — the
  // one point enforcing the 2-connection cap, and the one place that does
  // both halves of "open" (connectToDb's pool + loadSchema's snapshot).
  // Returns false, leaving everything untouched, if opening `id` would push
  // the open count past MAX_OPEN_CONNECTIONS.
  const openConnectionCapped = useCallback(
    async (id: string): Promise<boolean> => {
      if (openConnections[id]) return true;
      if (Object.keys(openConnections).length >= MAX_OPEN_CONNECTIONS) {
        const openNames = Object.keys(openConnections)
          .map((openId) => savedConnections.find((c) => c.id === openId)?.name ?? openId)
          .join(' and ');
        flashConnectionError(`Only ${MAX_OPEN_CONNECTIONS} connections can be open at once — disconnect ${openNames} first.`);
        return false;
      }
      clearConnectionError();
      try {
        await connectToDb(id);
      } catch {
        // One retry before giving up. Every other driver's connectToDb
        // opens a near-instant local pool, so this path has never needed
        // one — but BigQuery's createPool mints a fresh client and runs a
        // real authenticated SELECT 1 as a BigQuery *job* over HTTPS, right
        // after testConnection() already did the exact same round-trip a
        // moment earlier; that's real network+auth latency, not a local
        // socket, so it's meaningfully more prone to a transient hiccup on
        // the first attempt. Without this, that hiccup used to propagate
        // straight out of handleAddConnection uncaught — skipping
        // setConnectionModal(null) and leaving the connection saved but
        // never opened until the user clicked it manually, even though the
        // comment on handleAddConnection already claims a failure past the
        // save point is "recoverable," not a reason to block the modal.
        try {
          await connectToDb(id);
        } catch (e2) {
          flashConnectionError(e2 instanceof Error ? e2.message : String(e2));
          return false;
        }
      }
      await loadSchema(id);
      return true;
    },
    [openConnections, savedConnections, flashConnectionError, clearConnectionError, loadSchema],
  );

  const handleAddConnection = useCallback(
    async (values: ConnectionInput) => {
      const url = buildConnectionUrl(values);
      await testConnection(values);
      const newConn = await saveConnection(values.name, url, values.sshTunnel);
      setSavedConnections((prev) => [...prev, newConn]);

      // Attaches to whichever tab the "New Connection" flow was started
      // from — other tabs' connections are untouched. Skipped if the cap
      // blocks the open; the saved record still exists (harmless, usable
      // later) but no pool opens and no tab is rebound.
      const opened = await openConnectionCapped(newConn.id);
      if (opened) {
        setQueryTabs((prev) => prev.map((t) => (t.id === activeQueryTabId ? { ...t, connectionId: newConn.id } : t)));
      }
      // Close the modal once the connection record itself is saved — a
      // cap-blocked or schema-load failure past this point is a separate,
      // recoverable problem (surfaced via connectionCapError/schemaError),
      // not a reason to reopen "Test & Save".
      setConnectionModal(null);
    },
    [openConnectionCapped, setQueryTabs, activeQueryTabId],
  );

  const handleEditConnection = useCallback(async (id: string) => {
    const initialValues = await getConnectionForEdit(id);
    if (!initialValues) return;
    setConnectionModal({ mode: 'edit', id, initialValues });
  }, []);

  const handleUpdateConnection = useCallback(
    async (id: string, values: ConnectionInput, options?: { trustNewHostKey?: boolean }) => {
      const updated = await updateConnection(id, values, options?.trustNewHostKey === true);
      setSavedConnections((prev) => prev.map((c) => (c.id === id ? updated : c)));
      setConnectionModal(null);
      // Only a connection actually open somewhere needs refreshing — editing
      // a different saved connection shouldn't touch any live session.
      if (openConnections[id]) {
        await connectToDb(id);
        await loadSchema(id);
      }
    },
    [openConnections, loadSchema],
  );

  // Attaches `id` to the currently active query tab only — other tabs keep
  // whatever connection they already had. Connecting to an id another tab
  // already has open just shares that pool (pool.ts's connect() is a no-op
  // if an entry already exists) instead of opening a second one. Subject to
  // the same 2-connection cap as every other way of opening a connection.
  const handleConnectToDb = useCallback(
    async (id: string) => {
      const opened = await openConnectionCapped(id);
      if (!opened) return;
      setQueryTabs((prev) => prev.map((t) => (t.id === activeQueryTabId ? { ...t, connectionId: id } : t)));
    },
    [openConnectionCapped, setQueryTabs, activeQueryTabId],
  );

  // Explicit disconnect — force-closes the pool immediately (pool.ts is NOT
  // refcounted: see its file header) regardless of how many tabs reference
  // this connection, so it must clear every reference to `id` here too —
  // every tab bound to it, AND the Connection B designation if this was it —
  // or the UI would keep showing state for a pool that no longer exists.
  const handleDisconnect = useCallback(
    async (id: string) => {
      await disconnectFromDb(id);
      setOpenConnections((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
      setQueryTabs((prev) => prev.map((t) => (t.connectionId === id ? { ...t, connectionId: null } : t)));
      setSecondaryConnectionId((prev) => (prev === id ? null : prev));
    },
    [setQueryTabs],
  );

  const handleDeleteConnection = useCallback(
    async (id: string) => {
      await deleteConnection(id);
      setSavedConnections((prev) => prev.filter((c) => c.id !== id));
      // Deleting a connection force-closes its pool on the main side
      // regardless of how many tabs referenced it (see
      // removeSavedConnection in src/main/db/pool.ts) — mirror that here so
      // no tab keeps showing a "connected" state for a pool that no longer
      // exists.
      setOpenConnections((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
      setQueryTabs((prev) => prev.map((t) => (t.connectionId === id ? { ...t, connectionId: null } : t)));
      setSecondaryConnectionId((prev) => (prev === id ? null : prev));
    },
    [setQueryTabs],
  );

  // Marks (or, passing null, unmarks) a saved connection as "Connection B" —
  // the one thing that lets the AI see a second schema/dialect at once and
  // target proposed SQL at it (see App.tsx's handleSend `secondary` request
  // field and handleAcceptSql's target resolution). Opens the connection
  // first if it isn't already, through the same capped helper as every
  // other way of opening one.
  const handleDesignateSecondary = useCallback(
    async (id: string | null) => {
      if (id === null) {
        setSecondaryConnectionId(null);
        return;
      }
      const activeConnectionId = queryTabs.find((t) => t.id === activeQueryTabId)?.connectionId ?? null;
      if (id === activeConnectionId) {
        // Designating the connection you're currently working in (A) as B:
        // rather than blocking, swap roles when there's something to swap
        // with — whatever's currently B takes over as the active tab's
        // connection (A), and this one becomes B. Both are already open
        // pools, so it's purely a role swap, no connect/disconnect.
        if (secondaryConnectionId && secondaryConnectionId !== id) {
          const newPrimaryId = secondaryConnectionId;
          setQueryTabs((prev) => prev.map((t) => (t.id === activeQueryTabId ? { ...t, connectionId: newPrimaryId } : t)));
          setSecondaryConnectionId(id);
          return;
        }
        // No B designated yet — there's nothing to swap in as the new A,
        // so this is still a no-op.
        flashConnectionError('Connection B must be a different connection from the one you’re currently working in.');
        return;
      }
      const opened = await openConnectionCapped(id);
      if (opened) setSecondaryConnectionId(id);
    },
    [queryTabs, activeQueryTabId, flashConnectionError, openConnectionCapped, secondaryConnectionId, setQueryTabs],
  );

  return {
    savedConnections,
    openConnections,
    secondaryConnectionId,
    connectionCapError,
    connectionModal,
    setConnectionModal,
    loadSchema,
    openConnectionCapped,
    handleAddConnection,
    handleEditConnection,
    handleUpdateConnection,
    handleConnectToDb,
    handleDisconnect,
    handleDeleteConnection,
    handleDesignateSecondary,
  };
}
