import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useToast } from './components/ui/Toast';
import { cleanIpcError } from './lib/errors';
import TitleBar from './components/TitleBar';
import ActivityBar from './components/ActivityBar';
import RightActivityBar from './components/RightActivityBar';
import ExplorerSidebar from './components/ExplorerSidebar';
import CenterColumn from './components/CenterColumn';
import AgentPanel from './components/AgentPanel';
import AgentWorkspace from './components/agent/AgentWorkspace';
import { useAgentMode } from './lib/useAgentMode';
import type { BookComposerMode } from './lib/agentMode';
import StatusBar from './components/StatusBar';
import NewConnectionModal from './components/NewConnectionModal';
import TransferModal from './components/TransferModal';
import SettingsModal, { type SettingsSection } from './components/SettingsModal';
import CommandPalette, { type CommandItem } from './components/CommandPalette';
import {
  PythonBookIcon,
  SafetyBookIcon,
  AgentModeIcon,
  AppearanceIcon,
  ChatsIcon,
  DatabaseIcon,
  ExportIcon,
  InsertIcon,
  LockIcon,
  MoonIcon,
  PanelBottomIcon,
  PanelLeftIcon,
  PanelRightIcon,
  PlusIcon,
  RefreshIcon,
  SettingsIcon,
  SparkleIcon,
  SunIcon,
  TableIcon,
  TerminalIcon,
  VerifiedIcon,
  ViewIcon,
} from './components/icons';
import { takeLegacyThemePreference, useResolvedDark } from './lib/useTheme';
import { useAppSettings } from './lib/useAppSettings';
import type { ThemePreference } from '../../shared/appSettings';
import { selectTopSql } from '../../shared/selectTop';
import { useSchemaSharing } from './lib/useSchemaSharing';
import { useDeleteConfirmations } from './lib/useDeleteConfirmations';
import { usePanelLayout } from './lib/usePanelLayout';
import { useTableTransfer } from './lib/useTableTransfer';
import { useConnections, MAX_OPEN_CONNECTIONS } from './lib/useConnections';
import { runQuery, cancelQuery, listSavedQueries, saveQuery, deleteSavedQuery, listChats, createChat, renameChat, deleteChat, saveChatMessages } from './lib/db';
import { splitSqlStatements } from './lib/sqlStatements';
import { isDangerousSql } from './lib/sqlSafety';
import type { Chat, ChatTurn, ConnectionConfig, LastQueryResultSummary, QueryResult, TableMeta } from './lib/types';
import { AI_PROVIDER_LABEL } from './lib/types';
import type { ActiveAiModel } from './lib/types';
import type { AgentEvent } from '../../shared/agent-types';
import type { AppMode, ChatMessage, ChatPart, QueryState, ResultsTab, QueryTab, QueryHistoryEntry, SavedQuery } from './lib/ui';

const createQueryTab = (
  id: string,
  title: string,
  sql: string,
  dirty: boolean,
  connectionId: string | null = null,
): QueryTab => ({
  id,
  kind: 'sql',
  title,
  sql,
  dirty,
  connectionId,
});

// SQL tabs (title + text) survive restarts, per device, in localStorage.
// Connections aren't restored: reopening a database is the user's choice.
const TABS_KEY = 'waypoint:query-tabs';

function readStoredTabs(): { tabs: QueryTab[]; activeId: string } {
  const fallback = { tabs: [createQueryTab('query-1', 'query.sql', '', false)], activeId: 'query-1' };
  try {
    const raw = localStorage.getItem(TABS_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as { tabs?: Array<{ id: string; title: string; sql: string }>; activeId?: string };
    const tabs = (parsed.tabs ?? [])
      .filter((t) => typeof t.id === 'string' && typeof t.title === 'string' && typeof t.sql === 'string')
      .slice(0, 30)
      .map((t) => createQueryTab(t.id, t.title, t.sql, false));
    if (tabs.length === 0) return fallback;
    const activeId = tabs.some((t) => t.id === parsed.activeId) ? parsed.activeId! : tabs[0].id;
    return { tabs, activeId };
  } catch {
    return fallback;
  }
}

const createErdTab = (id: string, table: string, connectionId: string | null = null): QueryTab => ({
  id,
  kind: 'erd',
  title: `${table} · ERD`,
  sql: '',
  dirty: false,
  table,
  connectionId,
});

// Only the last few turns — keeps the prompt compact and skips failed
// exchanges (no executed SQL means the agent errored or is still pending,
// not a real answer to recall).
const MAX_HISTORY_TURNS = 5;

function textOf(parts: ChatPart[] | undefined): string {
  return (parts ?? [])
    .filter((p): p is Extract<ChatPart, { type: 'text' }> => p.type === 'text')
    .map((p) => p.text)
    .join(' ')
    .trim();
}

function executedProposalOf(
  parts: ChatPart[] | undefined,
): Extract<ChatPart, { type: 'sql-proposal' }> | undefined {
  return (parts ?? []).find(
    (p): p is Extract<ChatPart, { type: 'sql-proposal' }> => p.type === 'sql-proposal' && p.status === 'executed',
  );
}

const buildChatHistory = (msgs: ChatMessage[]): ChatTurn[] =>
  msgs
    .reduce<ChatTurn[]>((turns, msg, i) => {
      const next = msgs[i + 1];
      if (msg.role !== 'user' || next?.role !== 'agent') return turns;
      const proposal = executedProposalOf(next.parts);
      if (!proposal) return turns; // no query actually ran in that turn — nothing useful to recall
      turns.push({
        question: msg.text ?? '',
        text: textOf(next.parts),
        sql: proposal.sql,
        result: proposal.result
          ? { rowCount: proposal.result.rowCount, elapsedMs: proposal.result.elapsedMs, columns: proposal.result.columns }
          : undefined,
      });
      return turns;
    }, [])
    .slice(-MAX_HISTORY_TURNS);

function App() {
  // Which whole-UI surface is showing. Switching unmounts the other mode's
  // components, but every piece of content lives in App state (query tabs,
  // messages, results, history) or in useAgentMode below — so switching back
  // restores the workspace, losing only local view state like tree expansion
  // and scroll offsets.
  const [mode, setMode] = useState<AppMode>('sql');
  const agentMode = useAgentMode();
  const toast = useToast();
  // Errors from main that nothing else caught surface as a toast.
  useEffect(() => window.api.app.onError((report) => toast.error(report.message)), [toast]);

  // The model every AI request uses, chosen in Settings → AI. Kept live by
  // the ai:settingsChanged push, so a provider/key change shows up at once.
  const [activeAiModel, setActiveAiModel] = useState<ActiveAiModel | null>(null);
  useEffect(() => {
    window.api.ai
      .getActiveModel()
      .then(setActiveAiModel)
      .catch(() => {});
    return window.api.ai.onSettingsChanged((view) => setActiveAiModel(view.active));
  }, []);

  // Explicitly user-named, persisted queries (src/main/db/savedQueries.ts) —
  // app-global, not per-tab: a saved query is reusable from any tab.
  const [savedQueries, setSavedQueries] = useState<SavedQuery[]>([]);
  const [showSettings, setShowSettings] = useState(false);
  // Which section SettingsModal should jump to on this particular open —
  // undefined leaves it wherever it last was (see SettingsModal's own
  // initialSection comment). Only the command palette's per-section entries
  // set this; the gear-icon open in ActivityBar always passes undefined.
  const [settingsInitialSection, setSettingsInitialSection] = useState<SettingsSection | undefined>(undefined);
  const openSettings = useCallback((section?: SettingsSection) => {
    setSettingsInitialSection(section);
    setShowSettings(true);
  }, []);
  const [showCommandPalette, setShowCommandPalette] = useState(false);
  const appSettings = useAppSettings();
  const { update: updateAppSettings, loaded: appSettingsLoaded } = appSettings;
  const setTheme = useCallback(
    (next: ThemePreference) => void updateAppSettings({ theme: next }),
    [updateAppSettings],
  );
  const isDark = useResolvedDark();
  useEffect(() => {
    if (!appSettingsLoaded) return;
    const legacy = takeLegacyThemePreference();
    if (legacy) void updateAppSettings({ theme: legacy });
  }, [appSettingsLoaded, updateAppSettings]);
  const { shareSchemaWithAi, setShareSchemaWithAi } = useSchemaSharing();
  const { suppressedDeleteConfirmations, setDeleteConfirmationSuppressed } = useDeleteConfirmations();

  const {
    showLeft,
    showRight,
    showPanel,
    setShowPanel,
    leftPanelWidth,
    rightPanelWidth,
    setDraggingLeftPanel,
    setDraggingRightPanel,
    toggleExplorer,
    toggleResultsPanel,
    toggleAgentPanel,
  } = usePanelLayout();

  // editor / center
  const [storedTabs] = useState(readStoredTabs);
  const [queryTabs, setQueryTabs] = useState<QueryTab[]>(storedTabs.tabs);
  // activeQueryTabId: the SQL tab bound to the editor — always a 'sql' tab,
  // and stays put even while an ERD tab is the one actually showing (so
  // inserting/running SQL while viewing ERD switches back to the right one).
  // This id also doubles as: (a) the AI dataframe-session id for this tab's
  // chat (src/shared/agent-types.ts's sessionId), and (b) the key into every
  // *ByTab record below — one query tab, one chat, one dataframe session.
  const [activeQueryTabId, setActiveQueryTabId] = useState(storedTabs.activeId);
  // activeTabId: whichever tab (SQL or ERD) is highlighted in the strip —
  // this alone decides what renders in the center column.
  const [activeTabId, setActiveTabId] = useState(storedTabs.activeId);

  // Persist SQL tabs (debounced) so an app restart keeps your work.
  useEffect(() => {
    const id = setTimeout(() => {
      try {
        const tabs = queryTabs.filter((t) => t.kind === 'sql').map(({ id, title, sql }) => ({ id, title, sql }));
        localStorage.setItem(TABS_KEY, JSON.stringify({ tabs, activeId: activeQueryTabId }));
      } catch {
        /* storage unavailable or full */
      }
    }, 500);
    return () => clearTimeout(id);
  }, [queryTabs, activeQueryTabId]);

  const {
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
  } = useConnections(queryTabs, setQueryTabs, activeQueryTabId);

  // Read by SqlEditor to grey out Run (and disable ⌘↵) for statements
  // isDangerousSql flags — DROP/TRUNCATE/ALTER/RENAME and unconditioned
  // DELETE. Editor-only: separate from any AI-proposal-side safety gate.
  // Deliberately app-global, not per-tab — a user-intent toggle, not a fact
  // about any one connection.
  const [safetyMode, setSafetyMode] = useState(true);
  const [cursor, setCursor] = useState({ line: 1, col: 1 });

  // results — per tab, so switching tabs shows that tab's own last result
  // instead of whichever tab most recently ran a query.
  const [queryStateByTab, setQueryStateByTab] = useState<Record<string, QueryState>>({});
  const [resultsTabByTab, setResultsTabByTab] = useState<Record<string, ResultsTab>>({});
  const [queryHistoryByTab, setQueryHistoryByTab] = useState<Record<string, QueryHistoryEntry[]>>({});
  // "Share results with AI" is per chat (Chat.shareResultsWithAi) and fixed
  // once the chat exists. While a chat is still an unsent draft its choice
  // lives here, keyed by draft id; handleSend hands it to createChat on the
  // first message, after which main reads it off the stored chat on every
  // approval (agent.ts). Drafts default to off.
  const [draftShareResultsByChat, setDraftShareResultsByChat] = useState<Record<string, boolean>>({});

  // ai — chats are global, independent of the query tab strip (see
  // src/main/db/chats.ts for persistence). Two chats can each have their own
  // conversation, their own in-flight request, and their own pending SQL
  // proposal running concurrently; nothing here is a single ambient "the
  // current chat" anymore. `chats` holds the list metadata (title,
  // timestamps); `chatByChat` holds each one's live message array — kept
  // separate so streaming updates to one chat's messages don't need to
  // rewrite the whole list's metadata.
  const [chats, setChats] = useState<Chat[]>([]);
  const [activeChatId, setActiveChatId] = useState<string | null>(null);
  const [chatByChat, setChatByChat] = useState<Record<string, ChatMessage[]>>({});
  const [thinkingByChat, setThinkingByChat] = useState<Record<string, boolean>>({});
  // FIFO of questions sent while a chat was already busy (thinking, or
  // mid-turn awaiting a proposal decision — thinkingByChat stays true for
  // both) — see sendOrQueue and the drain effect below. Same idea as
  // Claude/ChatGPT's own "send while it's still responding" queuing:
  // messages don't run concurrently against one chat's session, they just
  // wait their turn.
  const [queuedMessagesByChat, setQueuedMessagesByChat] = useState<Record<string, string[]>>({});
  // The proposal currently sitting in some tab's editor on this chat's
  // behalf, awaiting Accept/Reject. Carries its own `tabId` since a chat
  // isn't pinned to one tab anymore — see homeTabByChat.
  const [pendingProposalByChat, setPendingProposalByChat] = useState<
    Record<string, { toolCallId: string; tabId: string; from: number; to: number; target: 'primary' | 'secondary' } | null>
  >({});
  // Refs (not state) because they're read inside the onAgentEvent listener's
  // closure, which is registered once on mount.
  const activeAgentMessageByChat = useRef<Record<string, string | null>>({});
  // Reverse index: which chat a given in-flight requestId belongs to — this
  // is what lets the one onAgentEvent subscription route each streamed
  // event to the right chat's state, replacing the old single
  // activeRequestId guard.
  const requestIdToChat = useRef<Map<string, string>>(new Map());
  // Guards the auto-insert effect below against acting twice on the same
  // proposal — it re-runs on every chatByChat update (i.e. every streamed
  // token), not just when a new sql-proposal part shows up. Per chat, so two
  // chats' proposals don't stomp on the same guard set.
  const insertedToolCallIdsByChat = useRef<Record<string, Set<string>>>({});
  // Which query tab a chat's proposed SQL runs in, lazily created the first
  // time a proposal is accepted in that chat (see the auto-insert effect
  // below) and reused after that — the AI never executes SQL itself, so a
  // chat that isn't pinned to any tab still needs somewhere to run it.
  const homeTabByChat = useRef<Record<string, string>>({});
  // Debounced disk persistence for chat messages (src/main/db/chats.ts) —
  // one timer per chat, reset on every update, so a fast-streaming response
  // doesn't write to disk on every token. `lastSavedMessagesByChat` tracks
  // which array reference was last (or is about to be) persisted per chat,
  // so this effect can skip chats that didn't actually change and so
  // persistChat's immediate saves don't get redundantly re-saved a moment
  // later by this same debounce.
  const saveDebounceByChat = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const lastSavedMessagesByChat = useRef<Record<string, ChatMessage[]>>({});
  const persistChat = useCallback((chatId: string, messages: ChatMessage[]) => {
    clearTimeout(saveDebounceByChat.current[chatId]);
    delete saveDebounceByChat.current[chatId];
    lastSavedMessagesByChat.current[chatId] = messages;
    void saveChatMessages(chatId, messages);
  }, []);

  // The queryId execute() is currently awaiting a result for, per tab —
  // read by handleCancelQuery to tell main which db:runQuery call to abort.
  // A ref, not state: nothing ever renders off it directly, only `running`
  // (queryStateByTab's status) drives the Cancel button's visibility.
  const runningQueryIdByTab = useRef<Record<string, string>>({});

  // Load persisted saved queries from main on mount.
  useEffect(() => {
    let active = true;
    (async () => {
      const queries = await listSavedQueries();
      if (!active) return;
      setSavedQueries(queries);
    })();
    return () => { active = false; };
  }, []);

  // Load persisted chats from main on mount. If the store is empty, don't
  // create (and immediately persist) a chat here — that's exactly the
  // "history full of empty New chats" this is meant to avoid. Instead, drop
  // straight into an unsaved local draft (see handleNewChat's comment);
  // activeChatId is still never left null once this settles.
  useEffect(() => {
    let active = true;
    (async () => {
      const list = await listChats();
      if (!active) return;
      setChats(list);
      if (list.length > 0) {
        setChatByChat(Object.fromEntries(list.map((c) => [c.id, c.messages])));
        // These arrays just came from disk, unmodified — seed the "last
        // saved" tracker so the debounced persistence effect below doesn't
        // mistake the freshly-loaded reference for a real edit and resave
        // every chat (stamping updatedAt to "now" and corrupting the
        // history panel's relative-time display on every launch).
        for (const c of list) lastSavedMessagesByChat.current[c.id] = c.messages;
        setActiveChatId(list[0].id);
      } else {
        const draftId = crypto.randomUUID();
        setChatByChat({ [draftId]: [] });
        setActiveChatId(draftId);
      }
    })();
    return () => { active = false; };
  }, []);

  // Debounced disk persistence for chatByChat — see saveDebounceByChat's
  // comment above. Runs after every render where some chat's message array
  // actually changed reference (not on unrelated App re-renders).
  useEffect(() => {
    for (const [chatId, msgs] of Object.entries(chatByChat)) {
      if (lastSavedMessagesByChat.current[chatId] === msgs) continue;
      clearTimeout(saveDebounceByChat.current[chatId]);
      saveDebounceByChat.current[chatId] = setTimeout(() => {
        lastSavedMessagesByChat.current[chatId] = msgs;
        void saveChatMessages(chatId, msgs);
      }, 1500);
    }
  }, [chatByChat]);

  // One subscription for the whole app lifetime — every streamed step of
  // the agent loop (text, tool calls, SQL proposals/results) arrives here
  // and gets appended to whichever chat + agent message it belongs to
  // (resolved via requestIdToChat, not a single ambient "active" pointer, so
  // two chats can each be mid-conversation at once).
  useEffect(() => {
    const appendPart = (chatId: string, updater: (parts: ChatPart[]) => ChatPart[]) => {
      const msgId = activeAgentMessageByChat.current[chatId];
      if (!msgId) return;
      setChatByChat((prev) => ({
        ...prev,
        [chatId]: (prev[chatId] ?? []).map((m) => (m.id === msgId ? { ...m, parts: updater(m.parts ?? []) } : m)),
      }));
    };

    const handleAgentEvent = (event: AgentEvent) => {
      const chatId = requestIdToChat.current.get(event.requestId);
      if (!chatId) return;

      switch (event.type) {
        case 'text-delta':
          appendPart(chatId, (parts) => {
            const last = parts[parts.length - 1];
            if (last?.type === 'text') {
              return [...parts.slice(0, -1), { ...last, text: last.text + event.text }];
            }
            return [...parts, { type: 'text', text: event.text }];
          });
          break;

        case 'tool-call':
          appendPart(chatId, (parts) => [
            ...parts,
            { type: 'tool', toolCallId: event.toolCallId, toolName: event.toolName, input: event.input, status: 'running' },
          ]);
          break;

        case 'tool-result':
          appendPart(chatId, (parts) =>
            parts.map((p) =>
              p.type === 'tool' && p.toolCallId === event.toolCallId
                ? { ...p, output: event.output, status: 'done' }
                : p,
            ),
          );
          break;

        case 'sql-proposal':
          appendPart(chatId, (parts) => [
            ...parts,
            {
              type: 'sql-proposal',
              toolCallId: event.toolCallId,
              sql: event.sql,
              explanation: event.explanation,
              readOnly: event.readOnly,
              status: 'pending',
              target: event.target,
            },
          ]);
          break;

        case 'sql-executed':
          // No-op for renderer state: by the time main emits this, the
          // renderer already ran the SQL itself (handleAcceptSql, via the
          // same execute() as a manual query) and updated the chat part/results
          // panel/history synchronously. This event exists for main's own
          // bookkeeping (feeding the tool-result back to the model), not to
          // drive the UI — handling it here too would double-apply the
          // result into queryHistory.
          break;

        case 'sql-rejected':
          appendPart(chatId, (parts) =>
            parts.map((p) =>
              p.type === 'sql-proposal' && p.toolCallId === event.toolCallId ? { ...p, status: 'rejected' } : p,
            ),
          );
          break;

        case 'transfer-proposal':
          appendPart(chatId, (parts) => [
            ...parts,
            {
              type: 'transfer-proposal',
              toolCallId: event.toolCallId,
              sourceConnectionId: event.sourceConnectionId,
              sourceTable: event.sourceTable,
              destConnectionId: event.destConnectionId,
              destTable: event.destTable,
              createTableIfNotExists: event.createTableIfNotExists,
              whereClause: event.whereClause,
              explanation: event.explanation,
              status: 'pending',
            },
          ]);
          break;

        case 'transfer-rejected':
          appendPart(chatId, (parts) =>
            parts.map((p) =>
              p.type === 'transfer-proposal' && p.toolCallId === event.toolCallId ? { ...p, status: 'rejected' } : p,
            ),
          );
          break;

        case 'transfer-progress':
          appendPart(chatId, (parts) =>
            parts.map((p) =>
              p.type === 'transfer-proposal' && p.toolCallId === event.toolCallId
                ? { ...p, status: 'running', rowsCopied: event.rowsCopied, totalRows: event.totalRows }
                : p,
            ),
          );
          break;

        case 'transfer-done':
          appendPart(chatId, (parts) =>
            parts.map((p) =>
              p.type === 'transfer-proposal' && p.toolCallId === event.toolCallId
                ? { ...p, status: 'done', rowsCopied: event.rowsCopied }
                : p,
            ),
          );
          break;

        case 'chart-ready':
          appendPart(chatId, (parts) => [...parts, { type: 'chart', toolCallId: event.toolCallId, chart: event.chart }]);
          break;

        case 'table-ready':
          appendPart(chatId, (parts) => [...parts, { type: 'table', toolCallId: event.toolCallId, table: event.table }]);
          break;

        case 'error':
          appendPart(chatId, (parts) => [...parts, { type: 'error', message: event.message }]);
          break;

        case 'done':
          setThinkingByChat((prev) => ({ ...prev, [chatId]: false }));
          activeAgentMessageByChat.current[chatId] = null;
          requestIdToChat.current.delete(event.requestId);
          // Flush immediately rather than waiting on the debounce — a
          // finished response shouldn't sit unsaved for up to 1.5s. Reads
          // through the updater to get the freshest state without adding
          // chatByChat to this effect's (intentionally empty) deps.
          setChatByChat((prev) => {
            persistChat(chatId, prev[chatId] ?? []);
            return prev;
          });
          break;

        default:
          break;
      }
    };

    return window.api.ai.onAgentEvent(handleAgentEvent);
  }, [persistChat]);

  // Drains queuedMessagesByChat one entry at a time as each chat goes idle.
  // Unlike the mount-only subscription above, this is a normal effect that
  // re-runs on every relevant state change, so it always closes over the
  // current handleSend/chats/etc. — no stale-closure risk from calling a
  // function declared later in this component. Re-triggering is naturally
  // self-limiting: dispatching a queued message flips thinkingByChat back to
  // true (inside handleSend, before its first await), so the next run of
  // this effect sees an empty slice for that chat and does nothing further
  // until that new turn's own 'done' fires.
  useEffect(() => {
    for (const [chatId, queue] of Object.entries(queuedMessagesByChat)) {
      if (queue.length === 0 || thinkingByChat[chatId]) continue;
      const [next, ...rest] = queue;
      setQueuedMessagesByChat((prev) => ({ ...prev, [chatId]: rest }));
      // true: the user bubble for this question is already sitting in
      // chatByChat (sendOrQueue put it there the moment it was sent, so it
      // shows in the transcript right away instead of in a separate pending
      // list) — handleSend shouldn't append a second copy of it.
      void handleSend(next, chatId, true);
    }
    // handleSend is a plain (non-memoized) function redefined every render;
    // this effect re-runs whenever its listed deps change and always calls
    // the current one anyway. Listing it would re-run the effect on every
    // render for no fresher behavior.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queuedMessagesByChat, thinkingByChat]);

  // A cheap-to-recompute signal the auto-insert effect below can depend on
  // instead of the raw chatByChat map — chatByChat changes on every streamed
  // token during a response, but this string only changes when a chat's
  // *last* message becomes an agent message with a pending sql-proposal as
  // its last matching part. The effect's own work (splitSqlStatements,
  // several setState calls) only needs to run when that actually happens,
  // not on every token of unrelated streaming text.
  const pendingProposalSignal = useMemo(
    () =>
      Object.entries(chatByChat)
        .map(([chatId, msgs]) => {
          const last = msgs[msgs.length - 1];
          if (last?.role !== 'agent') return '';
          const proposal = (last.parts ?? []).find(
            (p): p is Extract<ChatPart, { type: 'sql-proposal' }> => p.type === 'sql-proposal' && p.status === 'pending',
          );
          return proposal ? `${chatId}:${proposal.toolCallId}` : '';
        })
        .join('|'),
    [chatByChat],
  );

  // The moment a proposal lands (status 'pending') in ANY chat, resolve that
  // chat's "home" tab (reusing one from a prior proposal, or lazily creating
  // one — the AI never executes SQL itself, so a chat needs somewhere to run
  // it), and drop it straight into that tab's SQL — there's no separate
  // "Insert" step. Checks every chat, not just the active one, since two
  // chats can each have their own agent loop mid-flight; a background chat's
  // proposal still gets inserted without stealing focus away from whatever
  // the user is actively looking at — the tab strip only actually switches
  // for the chat currently shown in the AI panel.
  useEffect(() => {
    for (const [chatId, msgs] of Object.entries(chatByChat)) {
      if (pendingProposalByChat[chatId]) continue; // already tracking another pending proposal

      const lastMessage = msgs[msgs.length - 1];
      if (lastMessage?.role !== 'agent') continue;

      const proposalPart = (lastMessage.parts ?? []).find(
        (p): p is Extract<ChatPart, { type: 'sql-proposal' }> => p.type === 'sql-proposal' && p.status === 'pending',
      );
      if (!proposalPart) continue;

      const inserted = insertedToolCallIdsByChat.current[chatId] ?? new Set<string>();
      if (inserted.has(proposalPart.toolCallId)) continue;
      inserted.add(proposalPart.toolCallId);
      insertedToolCallIdsByChat.current[chatId] = inserted;

      // Reuse this chat's home tab if it still exists; otherwise (first
      // proposal in this chat, or its old home tab was closed independently
      // — see closeQueryTab) create a fresh one, inheriting whatever
      // connection the currently-active tab is bound to, same rule
      // onNewQuery already uses.
      const mappedTabId = homeTabByChat.current[chatId];
      let homeTab = mappedTabId ? queryTabs.find((t) => t.id === mappedTabId) : undefined;
      let nextQueryTabs = queryTabs;
      if (!homeTab) {
        const newTabId = crypto.randomUUID();
        const inheritFrom = queryTabs.find((t) => t.id === activeQueryTabId);
        homeTab = createQueryTab(newTabId, `query${queryTabs.length + 1}.sql`, '', false, inheritFrom?.connectionId ?? null);
        nextQueryTabs = [...queryTabs, homeTab];
        homeTabByChat.current[chatId] = newTabId;
      }

      // splitSqlStatements only recognizes top-level `;` as a boundary, not
      // blank lines — force one onto the existing content so the inserted SQL
      // becomes its own selectable statement (same mechanism SqlEditor already
      // uses to gate Run on multi-statement buffers).
      const trimmedExisting = homeTab.sql.trimEnd();
      const withBoundary =
        trimmedExisting.length === 0 || trimmedExisting.endsWith(';')
          ? trimmedExisting
          : `${trimmedExisting};`;
      const gap = withBoundary.length === 0 ? '' : '\n\n\n';

      // The model doesn't reliably end proposeSql's `sql` string with `;` —
      // normalize it here so inserted SQL always reads as a complete statement
      // and any *next* insertion after this one finds a boundary already in
      // place (same trim-then-conditionally-append-`;` as above).
      const trimmedSql = proposalPart.sql.trimEnd();
      const normalizedSql = trimmedSql.length === 0 || trimmedSql.endsWith(';') ? trimmedSql : `${trimmedSql};`;

      const nextText = `${withBoundary}${gap}${normalizedSql}`;

      const statements = splitSqlStatements(nextText);
      const insertedStatement = statements[statements.length - 1];

      const homeTabId = homeTab.id;
      setQueryTabs(
        nextQueryTabs.map((t) => (t.id === homeTabId ? { ...t, sql: nextText, dirty: true } : t)),
      );
      if (chatId === activeChatId) {
        setActiveQueryTabId(homeTabId);
        setActiveTabId(homeTabId);
      }
      setPendingProposalByChat((prev) => ({
        ...prev,
        [chatId]: {
          toolCallId: proposalPart.toolCallId,
          tabId: homeTabId,
          from: insertedStatement?.from ?? nextText.length,
          to: insertedStatement?.to ?? nextText.length,
          target: proposalPart.target,
        },
      }));
    }
    // Keyed on pendingProposalSignal instead of chatByChat on purpose: the
    // raw map changes on every streamed token (see the comment above it).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingProposalSignal, pendingProposalByChat, queryTabs, activeQueryTabId, activeChatId]);

  // ⌘K on macOS, Ctrl+K elsewhere — the one global shortcut in the app, so
  // it's registered here rather than inside any one panel/modal (which,
  // unlike this, only listen while they're themselves open). Toggles rather
  // than only-opens so the same chord dismisses the palette too.
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setShowCommandPalette((v) => !v);
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, []);

  const { transferModal, transferStatus, openTransferModal, runTransfer, cancelActiveTransfer, closeTransferModal } =
    useTableTransfer(openConnectionCapped, MAX_OPEN_CONNECTIONS);


  // Runs SQL — used for both hand-typed queries (via CenterColumn's Run
  // button) and, now, the AI's proposed SQL once accepted via
  // handleAcceptSql below. Both paths funnel through the same
  // runQuery/QueryResult shape and land in `tabId`'s own results state; the
  // return value is what lets handleAcceptSql forward the outcome back to
  // the paused agent loop.
  const execute = useCallback(
    async (
      connectionId: string | null,
      tabId: string,
      text: string,
    ): Promise<{ ok: true; result: QueryResult } | { ok: false; message: string }> => {
      if (!connectionId) return { ok: false, message: 'No active connection.' };
      const queryId = crypto.randomUUID();
      runningQueryIdByTab.current[tabId] = queryId;
      setShowPanel(true);
      setResultsTabByTab((prev) => ({ ...prev, [tabId]: 'results' }));
      setQueryStateByTab((prev) => ({ ...prev, [tabId]: { status: 'loading' } }));
      try {
        const result = await runQuery(connectionId, text, queryId);
        setQueryStateByTab((prev) => ({ ...prev, [tabId]: { status: 'success', result } }));
        const successEntry: QueryHistoryEntry = {
          id: crypto.randomUUID(),
          text,
          status: 'success',
          rowCount: result.rowCount,
          elapsedMs: result.elapsedMs,
          timestamp: new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }),
        };
        setQueryHistoryByTab((prev) => ({ ...prev, [tabId]: [successEntry, ...(prev[tabId] ?? [])].slice(0, 20) }));
        return { ok: true, result };
      } catch (e) {
        const message = cleanIpcError(e);
        setQueryStateByTab((prev) => ({ ...prev, [tabId]: { status: 'error', message } }));
        setResultsTabByTab((prev) => ({ ...prev, [tabId]: 'messages' }));
        const errorEntry: QueryHistoryEntry = {
          id: crypto.randomUUID(),
          text,
          status: 'error',
          message,
          timestamp: new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }),
        };
        setQueryHistoryByTab((prev) => ({ ...prev, [tabId]: [errorEntry, ...(prev[tabId] ?? [])].slice(0, 20) }));
        return { ok: false, message };
      } finally {
        // Guarded by queryId in case a second execute() on this tab somehow
        // started before this one's cleanup ran — never clear a newer run's
        // in-flight id out from under it.
        if (runningQueryIdByTab.current[tabId] === queryId) delete runningQueryIdByTab.current[tabId];
      }
    },
    [setShowPanel],
  );

  // Cancel button: asks main to abort whichever query is currently running
  // for this tab, if any. Works the same whether the query was hand-typed
  // or is the AI's approved SQL running via handleAcceptSql — both funnel
  // through execute() above, so both register a queryId here the same way.
  const handleCancelQuery = useCallback((tabId: string) => {
    const queryId = runningQueryIdByTab.current[tabId];
    if (queryId) cancelQuery(queryId);
  }, []);

  const handleSqlChange = (value: string) => {
    setQueryTabs((prev) => prev.map((tab) => tab.id === activeQueryTabId ? { ...tab, sql: value, dirty: true } : tab));
  };

  // Shared by "load a history entry" and "load a saved query" — both just
  // drop SQL text into the active tab's editor, same as typing it.
  const loadSqlIntoActiveTab = (sqlText: string) => {
    handleSqlChange(sqlText);
    setActiveTabId(activeQueryTabId);
  };

  const handleSaveQuery = async (name: string, sqlText: string) => {
    // Driver of whichever connection the *editing* tab (not necessarily the
    // visually-displayed one) is bound to — recorded for display only, the
    // query text itself is reusable against any connection.
    const conn = savedConnections.find((c) => c.id === activeQueryTab?.connectionId) ?? null;
    try {
      const saved = await saveQuery(name, sqlText, conn?.driver ?? null);
      setSavedQueries((prev) => [...prev, saved]);
      toast.success(`Saved "${name}".`);
    } catch (e) {
      toast.error(cleanIpcError(e));
    }
  };

  const handleDeleteSavedQuery = async (id: string) => {
    try {
      await deleteSavedQuery(id);
      setSavedQueries((prev) => prev.filter((q) => q.id !== id));
    } catch (e) {
      toast.error(cleanIpcError(e));
    }
  };

  const closeQueryTab = (tabId: string) => {
    const closingIndex = queryTabs.findIndex((tab) => tab.id === tabId);
    if (closingIndex === -1) return;
    let remaining = queryTabs.filter((tab) => tab.id !== tabId);

    // The editor always needs a SQL tab to bind to, even when it's not the
    // one currently showing — backfill one if that was the last of them,
    // inheriting the closed tab's connection for continuity.
    const closedConnectionId = queryTabs[closingIndex].connectionId;
    let fallbackSqlTabId: string | null = null;
    if (!remaining.some((tab) => tab.kind === 'sql')) {
      fallbackSqlTabId = crypto.randomUUID();
      remaining = [...remaining, createQueryTab(fallbackSqlTabId, 'query1.sql', '', false, closedConnectionId)];
    }

    setQueryTabs(remaining);
    if (fallbackSqlTabId || activeQueryTabId === tabId) {
      setActiveQueryTabId(fallbackSqlTabId ?? remaining.find((tab) => tab.kind === 'sql')!.id);
    }
    if (activeTabId === tabId) {
      setActiveTabId(fallbackSqlTabId ?? remaining[Math.max(0, closingIndex - 1)].id);
    }

    // Closing a tab no longer touches any chat's state — chats are global
    // and outlive the tab strip now (see handleDeleteChat for where
    // ai.endSession/dataframe-session teardown happens instead). If this tab
    // was some chat's "home" tab, clear that mapping so its next accepted
    // proposal creates a fresh one instead of resolving to a dead id.
    for (const [chatId, mappedTabId] of Object.entries(homeTabByChat.current)) {
      if (mappedTabId === tabId) delete homeTabByChat.current[chatId];
    }
    setQueryStateByTab((prev) => {
      const next = { ...prev };
      delete next[tabId];
      return next;
    });
    setResultsTabByTab((prev) => {
      const next = { ...prev };
      delete next[tabId];
      return next;
    });
    setQueryHistoryByTab((prev) => {
      const next = { ...prev };
      delete next[tabId];
      return next;
    });
  };

  const openTable = useCallback((name: string) => {
    // Stamped with whichever tab is currently visually active — that's the
    // connection whose schema the sidebar (and thus this table) came from.
    const connectionId = queryTabs.find((tab) => tab.id === activeTabId)?.connectionId ?? null;
    const existingErdTab = queryTabs.find((tab) => tab.kind === 'erd');
    if (existingErdTab) {
      setQueryTabs((prev) =>
        prev.map((tab) =>
          tab.id === existingErdTab.id ? { ...tab, table: name, title: `${name} · ERD`, connectionId } : tab,
        ),
      );
      setActiveTabId(existingErdTab.id);
    } else {
      const newTabId = crypto.randomUUID();
      setQueryTabs((prev) => [...prev, createErdTab(newTabId, name, connectionId)]);
      setActiveTabId(newTabId);
    }
  }, [queryTabs, activeTabId]);

  // toggleExplorer/toggleResultsPanel/toggleAgentPanel come from
  // usePanelLayout above — named there (rather than inlined at each JSX call
  // site) so the command palette can invoke the exact same panel-toggle
  // behavior TitleBar's icons already trigger.
  const handleNewQueryTab = useCallback(() => {
    const newTabId = crypto.randomUUID();
    // Inherits the currently active query tab's connection, if any — one
    // less "connect" click for the common case of opening a second query
    // against the database you're already working in.
    setQueryTabs((prev) => {
      const inheritFrom = prev.find((t) => t.id === activeQueryTabId);
      return [...prev, createQueryTab(newTabId, `query${prev.length + 1}.sql`, '', false, inheritFrom?.connectionId ?? null)];
    });
    setActiveQueryTabId(newTabId);
    setActiveTabId(newTabId);
  }, [activeQueryTabId]);

  // Native menu items (main/menu.ts) arrive as commands.
  useEffect(
    () =>
      window.api.app.onMenuCommand((command) => {
        if (command === 'open-settings') openSettings();
        else if (command === 'about') openSettings('about');
        else if (command === 'open-palette') setShowCommandPalette(true);
        else if (command === 'new-query') handleNewQueryTab();
      }),
    [openSettings, handleNewQueryTab],
  );

  // The AgentPanel composer's actual onSend target (see the JSX below) —
  // handleSend itself assumes the chat is currently idle (it's what starts
  // a turn), so this is the gate in front of it: busy chats get the message
  // queued instead of dispatched immediately, and the drain effect above
  // sends it once the in-flight turn reaches 'done'. `thinkingByChat` stays
  // true for the full lifetime of a turn, including while paused awaiting a
  // SQL proposal decision, so a message sent during that sub-state queues
  // the same way.
  //
  // The queued message still shows up in the transcript immediately (like
  // Claude/ChatGPT) rather than sitting in a separate pending list — it's
  // appended to chatByChat right here, so it renders under whatever the
  // agent is currently saying, in the order it was actually sent. Only the
  // *dispatch* (the actual ai.ask call) is deferred; handleSend is told via
  // its alreadyAppended flag not to add a second copy of this bubble once
  // its turn comes.
  const sendOrQueue = (question: string, chatId: string) => {
    if (thinkingByChat[chatId]) {
      const userMessage: ChatMessage = { id: crypto.randomUUID(), role: 'user', text: question };
      setChatByChat((prev) => {
        const next = [...(prev[chatId] ?? []), userMessage];
        persistChat(chatId, next);
        return { ...prev, [chatId]: next };
      });
      setQueuedMessagesByChat((prev) => ({ ...prev, [chatId]: [...(prev[chatId] ?? []), question] }));
      return;
    }
    void handleSend(question, chatId);
  };

  // Connection/schema context always comes from whichever tab is currently
  // active — not from the chat's own home tab — so a chat's next message
  // reflects wherever the user is actually looking, consistent with
  // displaySchema below. Only chat *identity* (history, session) is
  // decoupled from the tab strip, not its working context.
  //
  // alreadyAppended: true only when called from the drain effect for a
  // message sendOrQueue already pushed into chatByChat as a user bubble the
  // moment it was sent (see sendOrQueue) — skips re-adding a second copy of
  // that same user message here.
  const handleSend = async (question: string, chatId: string, alreadyAppended = false) => {
    const tab = queryTabs.find((t) => t.id === activeQueryTabId);
    const connectionId = tab?.connectionId ?? null;
    const runtime = connectionId ? openConnections[connectionId] : undefined;
    const conn = connectionId ? savedConnections.find((c) => c.id === connectionId) ?? null : null;
    if (!connectionId || !runtime?.schema || !conn) {
      // Never swallow a message silently: say what's missing and keep the
      // question visible so it can be resent.
      const notice: ChatMessage = {
        id: crypto.randomUUID(),
        role: 'agent',
        parts: [
          {
            type: 'error',
            message: !connectionId
              ? 'Connect to a database first. The AI needs a schema to write queries against.'
              : 'The schema is still loading. Try again in a moment.',
          },
        ],
      };
      setChatByChat((prev) => {
        const prior = prev[chatId] ?? [];
        const withQuestion: ChatMessage[] = alreadyAppended
          ? prior
          : [...prior, { id: crypto.randomUUID(), role: 'user', text: question }];
        return { ...prev, [chatId]: [...withQuestion, notice] };
      });
      return;
    }

    // Connection B's schema/driver, if one is designated — lets the agent
    // see both connections at once (see prompt.ts's dual-schema block) and
    // target proposeSql at either (SqlProposal.target). Silently omitted
    // (not an error) if B's schema hasn't finished loading yet — the model
    // just won't be told about it for this one message.
    const secondaryConn = secondaryConnectionId
      ? savedConnections.find((c) => c.id === secondaryConnectionId) ?? null
      : null;
    const secondaryRuntime = secondaryConnectionId ? openConnections[secondaryConnectionId] : undefined;
    const secondary =
      secondaryConnectionId && secondaryConn && secondaryRuntime?.schema
        ? { connectionId: secondaryConnectionId, driver: secondaryConn.driver, schema: secondaryRuntime.schema }
        : undefined;

    // This is the first message ever sent in this chat (see handleNewChat —
    // a fresh chat is a local-only draft, never persisted or added to
    // `chats` until it actually has something worth remembering). Create
    // the real record now, under the same id the draft's already using, so
    // nothing needs remapping — and do it before either persistChat call
    // below, since saveChatMessages on the main side is a no-op against an
    // id it doesn't have a record for yet.
    const existingChat = chats.find((c) => c.id === chatId);
    let chatTitle = existingChat?.title;
    if (!existingChat) {
      const created = await createChat(chatId, draftShareResultsByChat[chatId] ?? false);
      setChats((prev) => [created, ...prev]);
      chatTitle = created.title;
    }

    // Fast, local check before spending a round-trip through the agent loop —
    // the key itself never reaches the renderer, only the active model's
    // configured status does (see src/main/ai/providers/registry.ts). main
    // re-checks this too as a backstop.
    const activeModel = await window.api.ai.getActiveModel();
    if (!activeModel.configured) {
      const errorMessage: ChatMessage = {
        id: crypto.randomUUID(),
        role: 'agent',
        parts: [
          {
            type: 'error',
            message: `No ${AI_PROVIDER_LABEL[activeModel.providerId]} API key is set. Add one in Settings → AI.`,
          },
        ],
      };
      const nextMessages: ChatMessage[] = alreadyAppended
        ? [...(chatByChat[chatId] ?? []), errorMessage]
        : [...(chatByChat[chatId] ?? []), { id: crypto.randomUUID(), role: 'user', text: question }, errorMessage];
      setChatByChat((prev) => ({ ...prev, [chatId]: nextMessages }));
      persistChat(chatId, nextMessages);
      return;
    }

    const priorMessages = chatByChat[chatId] ?? [];
    const history = buildChatHistory(priorMessages);
    const activeQueryState = queryStateByTab[activeQueryTabId];
    const lastResult: LastQueryResultSummary | undefined =
      activeQueryState?.status === 'success'
        ? { rowCount: activeQueryState.result.rowCount, elapsedMs: activeQueryState.result.elapsedMs, columns: activeQueryState.result.columns }
        : undefined;

    const agentMessageId = crypto.randomUUID();
    const nextMessages: ChatMessage[] = alreadyAppended
      ? [...priorMessages, { id: agentMessageId, role: 'agent', parts: [] }]
      : [
          ...priorMessages,
          { id: crypto.randomUUID(), role: 'user', text: question },
          { id: agentMessageId, role: 'agent', parts: [] },
        ];
    setChatByChat((prev) => ({ ...prev, [chatId]: nextMessages }));
    setThinkingByChat((prev) => ({ ...prev, [chatId]: true }));
    persistChat(chatId, nextMessages);

    // First message in a still-untitled chat: derive a cheap client-side
    // title (first ~40 chars) rather than spending a second model call on
    // summarization — see chats.ts's renameChat.
    if (chatTitle === 'New chat') {
      const title = question.length > 40 ? `${question.slice(0, 40).trimEnd()}…` : question;
      setChats((prev) => prev.map((c) => (c.id === chatId ? { ...c, title } : c)));
      void renameChat(chatId, title);
    }

    try {
      const { requestId } = await window.api.ai.ask({
        sessionId: chatId,
        connectionId,
        question,
        schema: shareSchemaWithAi ? runtime.schema : undefined,
        history,
        lastResult,
        driver: conn.driver,
        secondary,
      });
      requestIdToChat.current.set(requestId, chatId);
      activeAgentMessageByChat.current[chatId] = agentMessageId;
    } catch (error) {
      const message = cleanIpcError(error);
      setThinkingByChat((prev) => ({ ...prev, [chatId]: false }));
      setChatByChat((prev) => {
        const next: ChatMessage[] = (prev[chatId] ?? []).map((msg) =>
          msg.id === agentMessageId ? { ...msg, parts: [{ type: 'error', message }] } : msg,
        );
        persistChat(chatId, next);
        return { ...prev, [chatId]: next };
      });
    }
  };

  // The SQL is already sitting in this chat's home tab's editor
  // (auto-inserted the moment the proposal arrived — see the effect above).
  // Accept runs exactly that statement — through the same execute() a
  // manually-typed query uses, so results/history are identical either
  // way — and forwards the outcome to unblock its paused agent loop.
  const handleAcceptSql = async (toolCallId: string, chatId: string) => {
    const requestId = [...requestIdToChat.current.entries()].find(([, c]) => c === chatId)?.[0];
    const pendingProposal = pendingProposalByChat[chatId];
    if (!requestId || !pendingProposal || pendingProposal.toolCallId !== toolCallId) return;
    const tabId = pendingProposal.tabId;
    const tab = queryTabs.find((t) => t.id === tabId);
    if (!tab) return;

    // Re-locate the statement in the *current* tab text — the editor is no
    // longer locked while a proposal is pending, so the user may have
    // edited the buffer since these offsets were recorded; statements[] is
    // re-derived fresh rather than trusting the offsets in isolation, but a
    // sufficiently large edit before the proposal's position can still
    // shift it onto the wrong statement.
    const statements = splitSqlStatements(tab.sql);
    const statement =
      statements.find((s) => s.from === pendingProposal.from) ??
      statements.find((s) => s.from <= pendingProposal.from && s.to >= pendingProposal.from);
    const sqlToRun = statement?.text ?? tab.sql.slice(pendingProposal.from, pendingProposal.to).trim();

    const agentMessageId = activeAgentMessageByChat.current[chatId];

    // Safety mode has to hold on this path too, not just on SqlEditor's Run
    // button — otherwise "ask Claude for it" is a way around the guard the
    // user deliberately switched on. Checked against sqlToRun (the statement
    // actually about to execute), not the originally proposed text, so an
    // edit made in the editor before accepting is what gets classified.
    const blockedReason = safetyMode ? isDangerousSql(sqlToRun) : null;
    if (blockedReason) {
      setChatByChat((prev) => {
        const next: ChatMessage[] = (prev[chatId] ?? []).map((msg) =>
          msg.id === agentMessageId
            ? {
                ...msg,
                parts: (msg.parts ?? []).map((p) =>
                  p.type === 'sql-proposal' && p.toolCallId === toolCallId
                    ? { ...p, status: 'blocked', sql: sqlToRun, blockedReason }
                    : p,
                ),
              }
            : msg,
        );
        persistChat(chatId, next);
        return { ...prev, [chatId]: next };
      });
      // Sent as approved-but-failed rather than a rejection: `approved: false`
      // makes agent.ts break out of the loop (see the `break` on
      // !approval.approved), so Claude would never learn why it was stopped.
      // Returning the reason as an error keeps the turn alive and lets it
      // propose something safety mode will actually allow.
      window.api.ai.approveSql({ requestId, toolCallId, approved: true, error: blockedReason });
      setPendingProposalByChat((prev) => ({ ...prev, [chatId]: null }));
      return;
    }

    // Which physical connection this proposal actually runs against —
    // 'primary' stays tied to the home tab's own connection (unchanged from
    // before this feature existed); 'secondary' runs against the designated
    // Connection B instead, even though the SQL still visually sits in this
    // (primary-bound) tab. If B was disconnected since the proposal arrived,
    // execute() already turns a null connectionId into a clear
    // "No active connection." error — the same path any other execute
    // failure takes, so the agent loop sees it and can react.
    const targetConnectionId = pendingProposal.target === 'secondary' ? secondaryConnectionId : tab.connectionId;
    const outcome = await execute(targetConnectionId, tabId, sqlToRun);

    setChatByChat((prev) => {
      const next: ChatMessage[] = (prev[chatId] ?? []).map((msg) =>
        msg.id === agentMessageId
          ? {
              ...msg,
              parts: (msg.parts ?? []).map((p) =>
                p.type === 'sql-proposal' && p.toolCallId === toolCallId
                  ? outcome.ok
                    ? { ...p, status: 'executed', sql: sqlToRun, result: outcome.result }
                    : { ...p, status: 'executed', sql: sqlToRun }
                  : p,
              ),
            }
          : msg,
      );
      persistChat(chatId, next);
      return { ...prev, [chatId]: next };
    });

    window.api.ai.approveSql(
      outcome.ok
        ? { requestId, toolCallId, approved: true, result: outcome.result }
        : { requestId, toolCallId, approved: true, error: outcome.message },
    );

    setPendingProposalByChat((prev) => ({ ...prev, [chatId]: null }));
  };

  // Reject just stops the turn — the SQL stays in the editor (now editable
  // again) but never runs, and the agent loop ends there instead of trying
  // something else (see the `break` on !approval.approved in agent.ts).
  const handleRejectSql = (toolCallId: string, chatId: string) => {
    const requestId = [...requestIdToChat.current.entries()].find(([, c]) => c === chatId)?.[0];
    if (!requestId) return;
    setPendingProposalByChat((prev) => ({ ...prev, [chatId]: null }));
    window.api.ai.approveSql({ requestId, toolCallId, approved: false });
  };

  // Stop: abort the chat's in-flight turn in main (which also declines any
  // pending proposal) and drop anything queued behind it.
  const handleStopChat = (chatId: string) => {
    const requestId = [...requestIdToChat.current.entries()].find(([, c]) => c === chatId)?.[0];
    setQueuedMessagesByChat((prev) => ({ ...prev, [chatId]: [] }));
    setPendingProposalByChat((prev) => ({ ...prev, [chatId]: null }));
    if (requestId) window.api.ai.cancel(requestId);
  };

  // The proposeTransfer tool's approve/reject — unlike SQL, there's no
  // editor state or `execute()` call here: main runs the whole batched copy
  // itself once approved (see agent.ts's handleTransferCall) and streams its
  // own progress back into this same chat via 'transfer-progress'/
  // 'transfer-done' events, so all this does is unblock the paused loop.
  const handleAcceptTransfer = (toolCallId: string, chatId: string) => {
    const requestId = [...requestIdToChat.current.entries()].find(([, c]) => c === chatId)?.[0];
    if (!requestId) return;
    window.api.ai.approveTransfer({ requestId, toolCallId, approved: true });
  };

  const handleRejectTransfer = (toolCallId: string, chatId: string) => {
    const requestId = [...requestIdToChat.current.entries()].find(([, c]) => c === chatId)?.[0];
    if (!requestId) return;
    window.api.ai.approveTransfer({ requestId, toolCallId, approved: false });
  };

  // Deliberately doesn't call createChat/persist anything — an empty chat
  // nobody's typed into yet has nothing worth remembering. This is a purely
  // local draft; it only becomes a real, persisted chat (and shows up in
  // the history popover) the moment its first message is actually sent —
  // see handleSend's "unpersisted chat" branch below. Clicking New Chat
  // again before that happens just swaps to a fresh draft id; the old
  // never-used one is simply dropped, nothing to clean up since nothing was
  // ever written anywhere for it.
  const handleNewChat = () => {
    const draftId = crypto.randomUUID();
    setChatByChat((prev) => ({ ...prev, [draftId]: [] }));
    setActiveChatId(draftId);
  };

  const handleSelectChat = (chatId: string) => {
    setActiveChatId(chatId);
  };

  const handleRenameChat = async (chatId: string, title: string) => {
    setChats((prev) => prev.map((c) => (c.id === chatId ? { ...c, title } : c)));
    await renameChat(chatId, title).catch((e) => toast.error(cleanIpcError(e)));
  };

  // Deleting a chat is the one place ai:endSession fires now (it used to
  // fire on tab close, back when a chat and a tab were the same thing) —
  // frees that chat's dataframe sandbox (src/main/ai/dataframe.ts). Falls
  // back to another chat, or creates a fresh one if that was the last chat,
  // so activeChatId is never left dangling.
  const handleDeleteChat = async (chatId: string) => {
    // Only bother calling through to main if this chat was ever actually
    // persisted (i.e. it's in `chats` — see handleNewChat/handleSend for
    // why an unsent draft never reaches that list). Deleting a never-
    // created id would just be a silent no-op on the main side anyway, but
    // there's no reason to make the round trip.
    if (chats.some((c) => c.id === chatId)) {
      try {
        await deleteChat(chatId);
      } catch (e) {
        toast.error(cleanIpcError(e));
        return;
      }
    }
    window.api.ai.endSession(chatId);
    clearTimeout(saveDebounceByChat.current[chatId]);
    delete saveDebounceByChat.current[chatId];
    delete lastSavedMessagesByChat.current[chatId];
    delete homeTabByChat.current[chatId];
    delete activeAgentMessageByChat.current[chatId];
    delete insertedToolCallIdsByChat.current[chatId];

    const remaining = chats.filter((c) => c.id !== chatId);
    setChats(remaining);
    setChatByChat((prev) => {
      const next = { ...prev };
      delete next[chatId];
      return next;
    });
    setThinkingByChat((prev) => {
      const next = { ...prev };
      delete next[chatId];
      return next;
    });
    setPendingProposalByChat((prev) => {
      const next = { ...prev };
      delete next[chatId];
      return next;
    });
    setQueuedMessagesByChat((prev) => {
      const next = { ...prev };
      delete next[chatId];
      return next;
    });
    setDraftShareResultsByChat((prev) => {
      const next = { ...prev };
      delete next[chatId];
      return next;
    });

    if (activeChatId !== chatId) return;
    if (remaining.length > 0) {
      setActiveChatId(remaining[0].id);
      return;
    }
    // That was the last chat — drop into a fresh local draft rather than
    // persisting a new empty one, same as handleNewChat.
    const draftId = crypto.randomUUID();
    setChatByChat((prev) => ({ ...prev, [draftId]: [] }));
    setActiveChatId(draftId);
  };

  // The active chat's result-sharing setting: read off the stored chat once
  // it exists (locked), otherwise the draft's still-editable choice.
  const activePersistedChat = activeChatId ? chats.find((c) => c.id === activeChatId) : undefined;
  const activeChatPersisted = activePersistedChat !== undefined;
  const activeChatSharesResults = activePersistedChat
    ? activePersistedChat.shareResultsWithAi === true
    : activeChatId
      ? draftShareResultsByChat[activeChatId] ?? false
      : false;

  // Display-oriented derivations: whichever tab (SQL or ERD) is currently
  // visually active decides what the sidebar/status bar/title bar/ERD show.
  const activeQueryTab = queryTabs.find((tab) => tab.id === activeQueryTabId) ?? null;
  const activeTab = queryTabs.find((tab) => tab.id === activeTabId) ?? null;

  const displayConnectionId = activeTab?.connectionId ?? null;
  const displayRuntime = displayConnectionId ? openConnections[displayConnectionId] : undefined;
  const displaySchema = displayRuntime?.schema ?? null;

  const handleRefresh = useCallback(async () => {
    if (!displayConnectionId) return;
    await loadSchema(displayConnectionId);
  }, [displayConnectionId, loadSchema]);

  // Explorer "Select top 100": a new query tab on the displayed connection
  // with a dialect-correct preview query, run straight away.
  const handleSelectTop = useCallback(
    (table: TableMeta) => {
      const connectionId = displayConnectionId;
      const driver = savedConnections.find((c) => c.id === connectionId)?.driver;
      if (!connectionId || !driver) return;
      const sql = selectTopSql(driver, table, 100);
      const newTabId = crypto.randomUUID();
      setQueryTabs((prev) => [...prev, createQueryTab(newTabId, `${table.name}.sql`, sql, false, connectionId)]);
      setActiveQueryTabId(newTabId);
      setActiveTabId(newTabId);
      void execute(connectionId, newTabId, sql);
    },
    [displayConnectionId, savedConnections, execute],
  );
  const displaySchemaLoading = displayRuntime?.schemaLoading ?? false;
  const displaySchemaError = displayRuntime?.schemaError ?? null;
  const displayConn = savedConnections.find((c) => c.id === displayConnectionId) ?? null;
  const connected = displayConnectionId !== null && openConnections[displayConnectionId] !== undefined;
  const secondaryConn = secondaryConnectionId ? savedConnections.find((c) => c.id === secondaryConnectionId) ?? null : null;

  // Opens TransferModal with `name` pre-filled as the source table, on
  // whichever connection the sidebar's schema tree is currently showing —
  // same "stamped with the visually active tab's connection" rule openTable
  // uses. A no-op if no connection is actually open (shouldn't be reachable
  // — the sidebar's schema tree, and thus this action, only shows once a
  // connection is open). The rest of the transfer flow (run/cancel/close)
  // needs nothing from here — see useTableTransfer.
  const handleTransferTable = (name: string) => {
    if (!displayConnectionId) return;
    openTransferModal(displayConnectionId, name);
  };

  // Shim: StatusBar + TitleBar still expect ConnectionConfig shape.
  // We derive a minimal one from the active SavedConnection.
  const connectionShim: ConnectionConfig | null = displayConn
    ? {
        id: displayConn.id,
        name: displayConn.name,
        host: displayConn.host,
        port: 0,
        database: displaySchema?.schema ?? '',
        driver: displayConn.driver,
        readOnly: false,
      }
    : null;
  // Agent mode runs against whichever connection the active book is bound to
  // (AgentRail's Sources list — see BookSession.connectionId), falling back
  // to the same connection the rest of the app is on for a book that hasn't
  // bound one yet. It reuses db/pool.ts through main rather than opening one
  // of its own. Everything a book turn needs beyond the question lives here,
  // which is why App owns these two handlers rather than useAgentMode.
  const bookConnectionId = agentMode.activeSession?.connectionId ?? displayConnectionId;
  const bookRuntime = bookConnectionId ? openConnections[bookConnectionId] : undefined;
  const bookSchema = bookRuntime?.schema ?? null;
  const bookConn = savedConnections.find((c) => c.id === bookConnectionId) ?? null;
  const bookConnected = bookConnectionId !== null && bookRuntime !== undefined && bookSchema !== null;

  const askBook = (question: string, mode: BookComposerMode): void => {
    if (!bookConnectionId || !bookSchema || !bookConn) return;
    // An unbound notebook adopts the connection it's being asked against, so
    // main (which always uses the notebook's own binding to run anything)
    // and this view agree on which database it is.
    if (agentMode.activeSession && !agentMode.activeSession.connectionId) {
      void agentMode.bindConnection(bookConnectionId);
    }
    void agentMode.ask({
      question,
      schema: shareSchemaWithAi ? bookSchema : undefined,
      driver: bookConn.driver,
      connectionId: bookConnectionId,
      sourceLabel: `${bookConn.driver} · ${bookConn.name}`,
      mode,
    });
  };

  const sql = activeQueryTab?.sql ?? '';
  const selectedTable = activeTab?.kind === 'erd' ? activeTab.table ?? null : null;

  // Stabilized so CenterColumn -> SqlEditor's CodeMirror `extensions` (which
  // depends on this via its runKeymap useMemo) doesn't reconfigure on every
  // unrelated App render — e.g. every streamed token while the AI is
  // answering in the panel next door.
  const onRun = useCallback(
    (sqlOverride?: string) => execute(activeQueryTab?.connectionId ?? null, activeQueryTabId, sqlOverride ?? sql),
    [execute, activeQueryTab?.connectionId, activeQueryTabId, sql],
  );

  // Agent mode keeps the 48px activity rail (it's how you get back) and hands
  // everything right of it to one track.
  //
  // The trailing right-hand track is a single grid column, not two — it
  // holds the AI panel *and* its own toggle rail (RightActivityBar) side by
  // side inside one flex row (see the JSX below). Giving them separate grid
  // tracks meant the rail's screen position depended on whether the panel
  // column was 0 or rightPanelWidth (the panel track shrinking to 0 didn't
  // change the *rail's* track, but the rail nonetheless read as if it moved
  // relative to the panel appearing/disappearing next to it). Merging them
  // means the rail is always the same trailing 48px of the same track, so
  // the toggle button never moves when clicked.
  const rightTrackWidth = showRight ? rightPanelWidth + 48 : 48;
  const bodyStyle = {
    gridTemplateColumns:
      mode === 'agent'
        ? '48px minmax(0, 1fr)'
        : showLeft
          ? `48px ${leftPanelWidth}px minmax(0, 1fr) ${rightTrackWidth}px`
          : `48px 0px minmax(0, 1fr) ${rightTrackWidth}px`,
  } as const;
  const running = queryStateByTab[activeQueryTabId]?.status === 'loading';

  // The command palette's full catalog — assembled here (not inside
  // CommandPalette itself) because every action it runs is one of this
  // component's own handlers/state setters; the palette component stays a
  // dumb, reusable list/search UI with no idea what a "table" or a
  // "scriptbook" is. Recomputed on every render that touches one of its
  // dependencies rather than memoized more aggressively — building ~20-40
  // plain objects is cheap next to everything else App re-renders for.
  const {
    activeSessionId: activeBookId,
    newSession: newBook,
    importSession: importBook,
    exportSession: exportBook,
  } = agentMode;
  const commands = useMemo<CommandItem[]>(() => {
    const items: CommandItem[] = [
      { id: 'theme-system', label: 'Theme: Match system', group: 'Theme', icon: AppearanceIcon, run: () => setTheme('system') },
      { id: 'theme-light', label: 'Theme: Light', group: 'Theme', icon: SunIcon, run: () => setTheme('light') },
      { id: 'theme-dark', label: 'Theme: Dark', group: 'Theme', icon: MoonIcon, run: () => setTheme('dark') },

      { id: 'settings-open', label: 'Open Settings', group: 'Settings', icon: SettingsIcon, run: () => openSettings() },
      {
        id: 'settings-general',
        label: 'Settings: General',
        group: 'Settings',
        icon: AppearanceIcon,
        run: () => openSettings('general'),
      },
      {
        id: 'settings-ai',
        label: 'Settings: AI Provider',
        group: 'Settings',
        icon: SparkleIcon,
        keywords: 'anthropic openai gemini google openrouter claude gpt model api key',
        run: () => openSettings('ai'),
      },
      {
        id: 'settings-python',
        label: 'Settings: Python',
        group: 'Settings',
        icon: TerminalIcon,
        keywords: 'interpreter notebook',
        run: () => openSettings('python'),
      },
      {
        id: 'settings-safety',
        label: 'Settings: Safety',
        group: 'Settings',
        icon: VerifiedIcon,
        keywords: 'auto-run approve read-only write',
        run: () => openSettings('safety'),
      },
      {
        id: 'settings-privacy',
        label: 'Settings: Privacy',
        group: 'Settings',
        icon: VerifiedIcon,
        keywords: 'delete data telemetry schema sharing',
        run: () => openSettings('privacy'),
      },

      {
        id: 'mode-switch',
        label: mode === 'sql' ? 'Switch to Agent Mode' : 'Switch to SQL Mode',
        group: 'View',
        icon: mode === 'sql' ? AgentModeIcon : DatabaseIcon,
        run: () => setMode(mode === 'sql' ? 'agent' : 'sql'),
      },
      {
        id: 'new-connection',
        label: 'New Connection…',
        group: 'Connection',
        icon: PlusIcon,
        run: () => setConnectionModal({ mode: 'create' }),
      },
      ...savedConnections.map(
        (conn): CommandItem => ({
          id: `connect-${conn.id}`,
          label: `Connect: ${conn.name}`,
          group: 'Connection',
          icon: DatabaseIcon,
          keywords: conn.driver,
          run: () => void handleConnectToDb(conn.id),
        }),
      ),
    ];

    // SQL-mode-only workspace actions — Agent mode replaces this whole
    // surface (panels, tabs, safety mode) with the scriptbook UI below.
    if (mode === 'sql') {
      items.push(
        {
          id: 'toggle-explorer',
          label: showLeft ? 'Hide Explorer' : 'Show Explorer',
          group: 'View',
          icon: PanelLeftIcon,
          keywords: 'sidebar tables',
          run: toggleExplorer,
        },
        {
          id: 'toggle-results',
          label: showPanel ? 'Hide Results Panel' : 'Show Results Panel',
          group: 'View',
          icon: PanelBottomIcon,
          run: toggleResultsPanel,
        },
        {
          id: 'toggle-ai-panel',
          label: showRight ? 'Hide AI Panel' : 'Show AI Panel',
          group: 'View',
          icon: PanelRightIcon,
          keywords: 'agent chat assistant',
          run: toggleAgentPanel,
        },
        {
          id: 'new-query-tab',
          label: 'New Query Tab',
          group: 'Query',
          icon: PlusIcon,
          run: handleNewQueryTab,
        },
        {
          id: 'toggle-safety-mode',
          label: safetyMode ? 'Disable Safety Mode' : 'Enable Safety Mode',
          group: 'Query',
          icon: LockIcon,
          keywords: 'dangerous sql drop delete guard',
          run: () => setSafetyMode((v) => !v),
        },
        {
          id: 'refresh-schema',
          label: 'Refresh Schema',
          group: 'Query',
          icon: RefreshIcon,
          run: () => void handleRefresh(),
        },
        {
          id: 'new-chat',
          label: 'New Chat',
          group: 'Query',
          icon: ChatsIcon,
          keywords: 'ai assistant ask',
          run: handleNewChat,
        },
      );

      for (const table of displaySchema?.tables ?? []) {
        items.push({
          id: `table-${table.name}`,
          label: table.name,
          group: 'Tables',
          icon: TableIcon,
          run: () => openTable(table.name),
        });
      }
      for (const view of displaySchema?.views ?? []) {
        items.push({
          id: `view-${view.name}`,
          label: view.name,
          group: 'Views',
          icon: ViewIcon,
          run: () => openTable(view.name),
        });
      }
    }

    // Agent-mode-only scriptbook actions.
    if (mode === 'agent') {
      items.push(
        {
          id: 'book-new',
          label: 'New safety notebook',
          group: 'Notebook',
          icon: SafetyBookIcon,
          run: () => void newBook('safety'),
        },
        {
          id: 'book-new-python',
          label: 'New Python notebook',
          group: 'Notebook',
          icon: PythonBookIcon,
          run: () => void newBook('python'),
        },
        {
          id: 'book-import',
          label: 'Import notebook…',
          group: 'Notebook',
          icon: InsertIcon,
          run: () => void importBook(),
        },
        ...(activeBookId
          ? [
              {
                id: 'book-export',
                label: 'Export current notebook…',
                group: 'Notebook',
                icon: ExportIcon,
                run: () => void exportBook(activeBookId!),
              } satisfies CommandItem,
            ]
          : []),
      );
    }

    return items;
  }, [
    mode,
    setTheme,
    openSettings,
    savedConnections,
    showLeft,
    showPanel,
    showRight,
    safetyMode,
    displaySchema,
    activeBookId,
    newBook,
    importBook,
    exportBook,
    setConnectionModal,
    toggleExplorer,
    toggleResultsPanel,
    toggleAgentPanel,
    handleNewQueryTab,
    handleRefresh,
    handleConnectToDb,
    openTable,
  ]);

  return (
    <div className="h-screen grid grid-rows-[36px_1fr_24px]">
      <TitleBar
        database={(mode === 'agent' ? bookConn?.name : displayConn?.name) ?? 'No database'}
        location={
          mode === 'agent'
            ? agentMode.activeSession?.title ?? 'Notebooks'
            : activeQueryTab?.title ?? 'Query'
        }
        mode={mode}
        showLeft={showLeft}
        showPanel={showPanel}
        showRight={showRight}
        onToggleLeft={toggleExplorer}
        onTogglePanel={toggleResultsPanel}
        onToggleRight={toggleAgentPanel}
        onOpenPalette={() => setShowCommandPalette(true)}
      />

      <div className="grid min-h-0 overflow-hidden" style={bodyStyle}>
        <ActivityBar
          onToggleExplorer={toggleExplorer}
          isExplorerVisible={showLeft}
          mode={mode}
          onSetMode={setMode}
          onOpenSettings={() => openSettings()}
        />

        {mode === 'agent' ? (
          <AgentWorkspace
            {...agentMode}
            savedConnections={savedConnections}
            activeConnectionId={bookConnectionId}
            connected={bookConnected}
            model={activeAiModel}
            showConnections={showLeft}
            onConnectToDb={handleConnectToDb}
            onDeleteConnection={handleDeleteConnection}
            onNewConnection={() => setConnectionModal({ mode: 'create' })}
            onAsk={askBook}
            pythonSetupSeen={appSettings.settings.pythonSetupSeen}
            onPythonSetupSeen={() => void updateAppSettings({ pythonSetupSeen: true })}
            onOpenAiSettings={() => openSettings('ai')}
            suppressedDeleteConfirmations={suppressedDeleteConfirmations}
            onSetDeleteConfirmationSuppressed={setDeleteConfirmationSuppressed}
          />
        ) : (
          <>
            {/* Kept mounted when collapsed rather than unmounted —
                unmounting reset ExplorerSidebar's own `expanded` state
                (which tables are open) every time the panel was toggled.
                (Switching to agent mode does unmount it — that's a deliberate
                whole-UI swap, not a panel toggle.) Collapsing is handled
                purely by bodyStyle's column track going to 0px, with
                overflow-hidden here clipping the content — NOT a `hidden`
                (display:none) class. A display:none item drops out of CSS
                Grid's auto-placement entirely, which shifted every column
                after it one slot to the left (SQL editor landing in the now
                collapsed 0px track, the right panel column swallowing the
                editor's 1fr track) instead of leaving empty space in the
                right-hand track where it belonged. */}
            <div className="relative min-w-0 min-h-0 h-full overflow-hidden">
              <ExplorerSidebar
                savedConnections={savedConnections}
                activeConnectionId={displayConnectionId}
                openConnectionIds={new Set(Object.keys(openConnections))}
                secondaryConnectionId={secondaryConnectionId}
                connectionError={connectionCapError}
                schema={displaySchema}
                loading={displaySchemaLoading}
                error={displaySchemaError}
                selectedTable={selectedTable}
                onNewConnection={() => setConnectionModal({ mode: 'create' })}
                onConnectToDb={handleConnectToDb}
                onEditConnection={handleEditConnection}
                onDeleteConnection={handleDeleteConnection}
                onDisconnect={handleDisconnect}
                onDesignateSecondary={handleDesignateSecondary}
                onOpenTable={openTable}
                onTransferTable={handleTransferTable}
                onSelectTop={handleSelectTop}
                onRefresh={handleRefresh}
                suppressedDeleteConfirmations={suppressedDeleteConfirmations}
                onSetDeleteConfirmationSuppressed={setDeleteConfirmationSuppressed}
              />
              <div
                className="absolute right-0 top-0 bottom-0 w-2 cursor-col-resize bg-transparent hover:bg-accent/30"
                onMouseDown={(event) => {
                  event.preventDefault();
                  setDraggingLeftPanel(true);
                }}
              />
            </div>

            <CenterColumn
              tabs={queryTabs}
              secondaryConnectionId={secondaryConnectionId}
              activeQueryId={activeTabId}
              onSelectQueryTab={(tabId) => {
                setActiveTabId(tabId);
                const tab = queryTabs.find((t) => t.id === tabId);
                if (tab?.kind === 'sql') setActiveQueryTabId(tabId);
              }}
              onRenameQueryTab={(tabId, title) => {
                setQueryTabs((prev) => prev.map((tab) => tab.id === tabId ? { ...tab, title } : tab));
              }}
              onNewQuery={handleNewQueryTab}
              onCloseQueryTab={closeQueryTab}
              onReorderQueryTabs={setQueryTabs}
              sql={sql}
              onSqlChange={handleSqlChange}
              onRun={onRun}
              onCancel={() => handleCancelQuery(activeQueryTabId)}
              running={running}
              onCursorChange={setCursor}
              driver={displayConn?.driver ?? null}
              dark={isDark}
              safetyMode={safetyMode}
              onToggleSafetyMode={() => setSafetyMode((v) => !v)}
              onSaveQuery={handleSaveQuery}
              schema={displaySchema}
              showPanel={showPanel}
              resultsState={queryStateByTab[activeQueryTabId] ?? { status: 'idle' }}
              resultsTab={resultsTabByTab[activeQueryTabId] ?? 'results'}
              history={queryHistoryByTab[activeQueryTabId] ?? []}
              onResultsTab={(tab) => setResultsTabByTab((prev) => ({ ...prev, [activeQueryTabId]: tab }))}
              onLoadHistoryEntry={loadSqlIntoActiveTab}
              savedQueries={savedQueries}
              onLoadSavedQuery={(query) => loadSqlIntoActiveTab(query.sql)}
              onDeleteSavedQuery={handleDeleteSavedQuery}
              suppressedDeleteConfirmations={suppressedDeleteConfirmations}
              onSetDeleteConfirmationSuppressed={setDeleteConfirmationSuppressed}
            />

            {/* One flex row filling the trailing grid track: the panel
                (grows to fill whatever's left of rightTrackWidth) plus
                RightActivityBar (always the same 48px, always last) — see
                bodyStyle's comment above for why these two are one track
                instead of two. */}
            <div className="flex h-full min-w-0 min-h-0 overflow-hidden">
              {/* Kept mounted and hidden via CSS rather than unmounted when
                  collapsed — unmounting discarded AgentPanel's in-progress
                  draft text and re-issued the ai:isConfigured check every
                  reopen. display:none (via `hidden`) drops it out of flex
                  layout entirely, so it claims no width while closed. */}
              <div className={`relative min-w-0 h-full overflow-hidden ${showRight ? 'flex-1' : 'hidden'}`}>
                <AgentPanel
                  chats={chats}
                  activeChatId={activeChatId}
                  messages={activeChatId ? chatByChat[activeChatId] ?? [] : []}
                  thinking={activeChatId ? thinkingByChat[activeChatId] ?? false : false}
                  onSend={(question) => activeChatId && sendOrQueue(question, activeChatId)}
                  onAcceptSql={(toolCallId) => activeChatId && handleAcceptSql(toolCallId, activeChatId)}
                  onRejectSql={(toolCallId) => activeChatId && handleRejectSql(toolCallId, activeChatId)}
                  onAcceptTransfer={(toolCallId) => activeChatId && handleAcceptTransfer(toolCallId, activeChatId)}
                  onRejectTransfer={(toolCallId) => activeChatId && handleRejectTransfer(toolCallId, activeChatId)}
                  onNewChat={handleNewChat}
                  shareResultsWithAi={activeChatSharesResults}
                  shareResultsLocked={activeChatPersisted}
                  onToggleShareResultsWithAi={() =>
                    activeChatId &&
                    !activeChatPersisted &&
                    setDraftShareResultsByChat((prev) => ({ ...prev, [activeChatId]: !(prev[activeChatId] ?? false) }))
                  }
                  onStop={() => activeChatId && handleStopChat(activeChatId)}
                  onOpenAiSettings={() => openSettings('ai')}
                  onSelectChat={handleSelectChat}
                  onRenameChat={handleRenameChat}
                  onDeleteChat={handleDeleteChat}
                  suppressedDeleteConfirmations={suppressedDeleteConfirmations}
                  onSetDeleteConfirmationSuppressed={setDeleteConfirmationSuppressed}
                />
                <div
                  className="absolute left-0 top-0 bottom-0 w-3 cursor-col-resize border-l border-border-sub/40 bg-transparent hover:bg-accent/20 flex items-center justify-center"
                  onMouseDown={(event) => {
                    event.preventDefault();
                    setDraggingRightPanel(true);
                  }}
                >
                  <span className="text-2xs leading-none text-text-faint">⋮⋮</span>
                </div>
              </div>

              <RightActivityBar
                onToggleAgentPanel={toggleAgentPanel}
                isAgentVisible={showRight}
              />
            </div>
          </>
        )}
      </div>

      <StatusBar
        connection={connectionShim}
        connected={connected}
        schema={displaySchema}
        cursor={cursor}
        secondaryConnectionName={secondaryConn?.name ?? null}
      />

      {connectionModal && (
        <NewConnectionModal
          isOpen
          onClose={() => setConnectionModal(null)}
          onSave={
            connectionModal.mode === 'edit'
              ? (values, options) => handleUpdateConnection(connectionModal.id, values, options)
              : handleAddConnection
          }
          editing={connectionModal.mode === 'edit' ? { initialValues: connectionModal.initialValues } : null}
        />
      )}

      <TransferModal
        isOpen={transferModal !== null}
        source={
          transferModal && {
            connectionId: transferModal.sourceConnectionId,
            connectionName: savedConnections.find((c) => c.id === transferModal.sourceConnectionId)?.name ?? '',
            table: transferModal.sourceTable,
          }
        }
        savedConnections={savedConnections}
        openConnectionIds={new Set(Object.keys(openConnections))}
        status={transferStatus}
        onRun={runTransfer}
        onCancel={cancelActiveTransfer}
        onClose={closeTransferModal}
      />

      <SettingsModal
        isOpen={showSettings}
        onClose={() => setShowSettings(false)}
        settings={appSettings.settings}
        onUpdateSettings={(patch) => void updateAppSettings(patch)}
        shareSchemaWithAi={shareSchemaWithAi}
        onSetShareSchemaWithAi={setShareSchemaWithAi}
        suppressedDeleteConfirmations={suppressedDeleteConfirmations}
        onSetDeleteConfirmationSuppressed={setDeleteConfirmationSuppressed}
        activeConnectionDriver={bookConn?.driver ?? null}
        initialSection={settingsInitialSection}
      />

      <CommandPalette isOpen={showCommandPalette} onClose={() => setShowCommandPalette(false)} commands={commands} />
    </div>
  );
}

export default App;
