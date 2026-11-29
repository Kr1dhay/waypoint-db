import { useEffect, useRef, useState } from 'react';
import { useToast } from './ui/Toast';
import { IconButton } from './ui/Button';
import { cleanIpcError } from '../lib/errors';
import SqlEditor from './SqlEditor';
import ErdView from './ErdView';
import ResultsPanel from './ResultsPanel';
import SaveQueryModal from './SaveQueryModal';
import { exportCsv, saveQueryToFile } from '../lib/db';
import { FileIcon, ErdIcon, CloseIcon, PlusIcon } from './icons';
import type { SchemaSnapshot, QueryResult } from '../lib/types';
import type { QueryHistoryEntry, QueryState, ResultsTab, QueryTab, SavedQuery } from '../lib/ui';
import type { DriverId } from '../../../shared/driver';
import type { DeleteConfirmationType, SuppressedDeleteConfirmations } from '../lib/useDeleteConfirmations';

interface CenterColumnProps {
  tabs: QueryTab[];
  // The one connection designated "Connection B" (see App.tsx's
  // secondaryConnectionId) — any tab bound to it gets a small orange dot in
  // the tab strip, since otherwise there's no per-tab way to tell which
  // connection a tab is on. null when no secondary is designated.
  secondaryConnectionId: string | null;
  activeQueryId: string;
  onSelectQueryTab: (tabId: string) => void;
  onRenameQueryTab: (tabId: string, title: string) => void;
  onNewQuery: () => void;
  onCloseQueryTab: (tabId: string) => void;
  onReorderQueryTabs: (nextOrder: QueryTab[]) => void;

  sql: string;
  onSqlChange: (value: string) => void;
  onRun: (sqlOverride?: string) => void;
  onCancel: () => void;
  running: boolean;
  onCursorChange: (pos: { line: number; col: number }) => void;
  driver: DriverId | null;
  dark: boolean;
  safetyMode: boolean;
  onToggleSafetyMode: () => void;
  onSaveQuery: (name: string, sql: string) => void;

  schema: SchemaSnapshot | null;

  showPanel: boolean;
  resultsState: QueryState;
  resultsTab: ResultsTab;
  history: QueryHistoryEntry[];
  onResultsTab: (tab: ResultsTab) => void;
  onLoadHistoryEntry: (sql: string) => void;
  savedQueries: SavedQuery[];
  onLoadSavedQuery: (query: SavedQuery) => void;
  onDeleteSavedQuery: (id: string) => void;
  suppressedDeleteConfirmations: SuppressedDeleteConfirmations;
  onSetDeleteConfirmationSuppressed: (type: DeleteConfirmationType, suppressed: boolean) => void;
}


function TabIcon({ kind }: { kind: QueryTab['kind'] }) {
  if (kind === 'erd') return <ErdIcon className="ico-sm text-ai" />;
  return <FileIcon className="ico-sm text-accent" />;
}

const DEFAULT_RESULTS_HEIGHT = 240;
const MIN_RESULTS_HEIGHT = 120;
const MIN_EDITOR_HEIGHT = 160;
const DRAG_THRESHOLD_PX = 4;

function CenterColumn(props: CenterColumnProps) {
  const toast = useToast();
  const {
    tabs, secondaryConnectionId, activeQueryId, onSelectQueryTab, onRenameQueryTab, onNewQuery, onCloseQueryTab, onReorderQueryTabs,
    sql, onSqlChange, onRun, onCancel, running, onCursorChange, driver, dark, safetyMode, onToggleSafetyMode, onSaveQuery,
    schema, showPanel, resultsState, resultsTab, history, onResultsTab,
    onLoadHistoryEntry, savedQueries, onLoadSavedQuery, onDeleteSavedQuery,
    suppressedDeleteConfirmations, onSetDeleteConfirmationSuppressed,
  } = props;
  const activeTab = tabs.find((tab) => tab.id === activeQueryId) ?? null;
  const isErdView = activeTab?.kind === 'erd';
  const [editingTabId, setEditingTabId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState('');
  const [showSaveQueryModal, setShowSaveQueryModal] = useState(false);
  // pendingTabId: armed on mousedown, but not yet a real drag — a plain
  // click never crosses DRAG_THRESHOLD_PX, so it never touches draggedTabId
  // and the tab's visibility/click behavior stays completely normal.
  const [pendingTabId, setPendingTabId] = useState<string | null>(null);
  const [draggedTabId, setDraggedTabId] = useState<string | null>(null);
  // Left edge (viewport px) of the floating dragged-tab clone. `top`/`width`
  // are captured once at drag start in dragMetaRef — top never changes, so
  // the clone can only move horizontally.
  const [dragFloatLeft, setDragFloatLeft] = useState<number | null>(null);
  const dragMetaRef = useRef<{ grabOffsetX: number; width: number; top: number } | null>(null);
  const dragStartRef = useRef<{ x: number; y: number } | null>(null);
  const [resultsPanelHeight, setResultsPanelHeight] = useState(DEFAULT_RESULTS_HEIGHT);
  const [draggingResultsPanel, setDraggingResultsPanel] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const tabsRowRef = useRef<HTMLDivElement>(null);
  // Read inside the drag-tracking effect's handleMouseMove instead of
  // closing over `tabs` directly — otherwise a successful reorder mid-drag
  // (onReorderQueryTabs -> new `tabs` prop) would tear down and re-add the
  // effect's document listeners on every single swap, not just at drag
  // start/end.
  const tabsRef = useRef(tabs);
  tabsRef.current = tabs;

  // Live tab reordering: as the cursor crosses a tab's horizontal midpoint,
  // the dragged tab immediately swaps into that slot — no separate drop step.
  // Alongside that, the floating clone tracks the cursor horizontally, clamped
  // to the tab row's own bounds so it can't leave the tab bar.
  useEffect(() => {
    if (!pendingTabId && !draggedTabId) return;
    const handleMouseMove = (event: MouseEvent) => {
      if (pendingTabId && !draggedTabId) {
        const start = dragStartRef.current;
        if (!start) return;
        if (Math.hypot(event.clientX - start.x, event.clientY - start.y) < DRAG_THRESHOLD_PX) return;

        // Threshold crossed — promote to a real drag now, using the tab's
        // rect at mousedown time so the floating clone starts exactly where
        // the tab visually was, not wherever the cursor has since wandered.
        const container = tabsRowRef.current;
        const el = container?.querySelector<HTMLElement>(`[data-tab-id="${pendingTabId}"]`);
        const rect = el?.getBoundingClientRect();
        if (!rect) return;
        dragMetaRef.current = { grabOffsetX: start.x - rect.left, width: rect.width, top: rect.top };
        setDragFloatLeft(rect.left);
        setDraggedTabId(pendingTabId);
        return;
      }

      if (!draggedTabId) return;
      const container = tabsRowRef.current;
      const meta = dragMetaRef.current;
      if (!container || !meta) return;

      const containerRect = container.getBoundingClientRect();
      setDragFloatLeft(
        Math.min(containerRect.right - meta.width, Math.max(containerRect.left, event.clientX - meta.grabOffsetX)),
      );

      const currentTabs = tabsRef.current;
      const draggedTab = currentTabs.find((tab) => tab.id === draggedTabId);
      if (!draggedTab) return;

      const others = currentTabs.filter((tab) => tab.id !== draggedTabId);
      let newIndex = others.length;
      for (let i = 0; i < others.length; i++) {
        const el = container.querySelector<HTMLElement>(`[data-tab-id="${others[i].id}"]`);
        if (!el) continue;
        const rect = el.getBoundingClientRect();
        if (event.clientX < rect.left + rect.width / 2) {
          newIndex = i;
          break;
        }
      }

      const reordered = [...others.slice(0, newIndex), draggedTab, ...others.slice(newIndex)];
      if (reordered.some((tab, i) => tab.id !== currentTabs[i]?.id)) onReorderQueryTabs(reordered);
    };
    const handleMouseUp = () => {
      setPendingTabId(null);
      setDraggedTabId(null);
      setDragFloatLeft(null);
      dragMetaRef.current = null;
      dragStartRef.current = null;
    };

    document.addEventListener('mousemove', handleMouseMove);
    document.addEventListener('mouseup', handleMouseUp);

    return () => {
      document.removeEventListener('mousemove', handleMouseMove);
      document.removeEventListener('mouseup', handleMouseUp);
    };
  }, [pendingTabId, draggedTabId, onReorderQueryTabs]);

  useEffect(() => {
    if (!draggingResultsPanel) return;
    const handleMouseMove = (event: MouseEvent) => {
      const rect = rootRef.current?.getBoundingClientRect();
      if (!rect) return;
      const maxHeight = Math.max(MIN_RESULTS_HEIGHT, rect.height - MIN_EDITOR_HEIGHT);
      const nextHeight = Math.min(maxHeight, Math.max(MIN_RESULTS_HEIGHT, rect.bottom - event.clientY));
      setResultsPanelHeight(nextHeight);
    };
    const handleMouseUp = () => setDraggingResultsPanel(false);

    document.addEventListener('mousemove', handleMouseMove);
    document.addEventListener('mouseup', handleMouseUp);
    document.body.style.cursor = 'row-resize';

    return () => {
      document.removeEventListener('mousemove', handleMouseMove);
      document.removeEventListener('mouseup', handleMouseUp);
      document.body.style.cursor = '';
    };
  }, [draggingResultsPanel]);

  const tabClass = (active: boolean) =>
    `group flex items-center gap-2 px-3 h-9 border-r border-border-sub cursor-pointer text-xs whitespace-nowrap relative hover:text-text
     ${active ? 'bg-bg-inset text-text tab-active' : 'text-text-dim'}`;

  const commitRename = (tabId: string) => {
    const nextTitle = editingTitle.trim() || 'query.sql';
    onRenameQueryTab(tabId, nextTitle);
    setEditingTabId(null);
    setEditingTitle('');
  };

  return (
    <div ref={rootRef} className="grid grid-rows-[1fr_auto] min-w-0 min-h-0 h-full bg-bg-inset">
      <div className="flex flex-col min-h-0">

        {/* TABS */}
        <div ref={tabsRowRef} className="flex items-stretch bg-bg-elevated border-b border-border-sub">
          {tabs.map((tab) => (
            <div
              key={tab.id}
              data-tab-id={tab.id}
              className={tabClass(activeQueryId === tab.id)}
              style={draggedTabId === tab.id ? { visibility: 'hidden' } : undefined}
              onClick={() => onSelectQueryTab(tab.id)}
              onDoubleClick={() => {
                setEditingTabId(tab.id);
                setEditingTitle(tab.title);
              }}
              onMouseDown={(event) => {
                if (editingTabId === tab.id || event.button !== 0) return;
                dragStartRef.current = { x: event.clientX, y: event.clientY };
                setPendingTabId(tab.id);
              }}
            >
              <TabIcon kind={tab.kind} />
              {secondaryConnectionId !== null && tab.connectionId === secondaryConnectionId && (
                <span className="w-1.5 h-1.5 rounded-full bg-secondary shrink-0" title="Bound to Connection B" />
              )}
              {editingTabId === tab.id ? (
                <input
                  autoFocus
                  className="min-w-0 max-w-24 bg-transparent border border-border-sub rounded px-1 py-0.5 outline-none"
                  value={editingTitle}
                  onClick={(event) => event.stopPropagation()}
                  onMouseDown={(event) => event.stopPropagation()}
                  onChange={(event) => setEditingTitle(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      commitRename(tab.id);
                    }
                    if (event.key === 'Escape') {
                      event.preventDefault();
                      setEditingTabId(null);
                      setEditingTitle('');
                    }
                  }}
                  onBlur={() => commitRename(tab.id)}
                />
              ) : (
                <>
                  <span>{tab.title}</span>
                  <span className="relative w-3.5 h-3.5 grid place-items-center shrink-0">
                    {tab.dirty && (
                      <span className="w-2 h-2 rounded-full bg-text-dim group-hover:hidden" title="Unsaved" />
                    )}
                    <button
                      className="hidden group-hover:grid absolute inset-0 place-items-center rounded text-text-faint hover:bg-surface-hi hover:text-text bg-transparent border-0 cursor-pointer p-0"
                      title="Close tab" aria-label="Close tab"
                      onMouseDown={(event) => event.stopPropagation()}
                      onClick={(event) => {
                        event.stopPropagation();
                        onCloseQueryTab(tab.id);
                      }}
                    >
                      <CloseIcon className="ico-sm w-2.5 h-2.5" />
                    </button>
                  </span>
                </>
              )}
            </div>
          ))}

          {draggedTabId && dragFloatLeft !== null && dragMetaRef.current && (() => {
            const draggedTab = tabs.find((tab) => tab.id === draggedTabId);
            if (!draggedTab) return null;
            const meta = dragMetaRef.current;
            return (
              <div
                className="fixed z-50 flex items-center gap-2 px-3 h-9 bg-bg-inset border border-accent-dim rounded-md shadow-lg text-text pointer-events-none origin-top"
                style={{ left: dragFloatLeft, top: meta.top, width: meta.width, transform: 'scale(1.06)' }}
              >
                <TabIcon kind={draggedTab.kind} />
                <span className="text-xs whitespace-nowrap">{draggedTab.title}</span>
                {draggedTab.dirty && <span className="w-2 h-2 rounded-full bg-text-dim" title="Unsaved" />}
              </div>
            );
          })()}

          <span className="grid place-items-center px-1">
            <IconButton size="sm" label="New query" shortcut="Mod+T" icon={<PlusIcon className="ico-sm" />} onClick={onNewQuery} />
          </span>
          <div className="flex-1 border-b border-border-sub" />
        </div>

        {/* VIEW */}
        {!isErdView ? (
          <SqlEditor
            key={activeQueryId}
            value={sql}
            onChange={onSqlChange}
            onRun={onRun}
            onCancel={onCancel}
            running={running}
            onCursorChange={onCursorChange}
            driver={driver}
            dark={dark}
            safetyMode={safetyMode}
            onToggleSafetyMode={onToggleSafetyMode}
            schema={schema}
            onSaveQuery={() => setShowSaveQueryModal(true)}
          />
        ) : schema && activeTab?.table ? (
          <ErdView schema={schema} focusedTable={activeTab.table} />
        ) : (
          <div className="erd-canvas" />
        )}
      </div>

      {/* Kept mounted and hidden via CSS rather than unmounted when
          collapsed — unmounting reset ResultsTable's own sort/filter state
          on every title-bar toggle, even though the underlying result
          hadn't changed. */}
      <div className={`relative ${showPanel ? '' : 'hidden'}`}>
        <div
          className="absolute left-0 right-0 top-0 h-2 -mt-1 cursor-row-resize bg-transparent hover:bg-accent/30 z-10"
          onMouseDown={(event) => {
            event.preventDefault();
            setDraggingResultsPanel(true);
          }}
        />
        <ResultsPanel
          state={resultsState}
          schema={schema}
          activeTab={resultsTab}
          history={history}
          onTabChange={onResultsTab}
          onExport={(result: QueryResult) => {
            exportCsv(result)
              .then(({ canceled, filePath }) => {
                if (!canceled) toast.success(`Exported ${result.rowCount.toLocaleString()} rows${filePath ? ` to ${filePath.split(/[\\/]/).pop()}` : ''}.`);
              })
              .catch((e) => toast.error(cleanIpcError(e)));
          }}
          onLoadHistoryEntry={onLoadHistoryEntry}
          savedQueries={savedQueries}
          onLoadSavedQuery={onLoadSavedQuery}
          onDeleteSavedQuery={onDeleteSavedQuery}
          suppressedDeleteConfirmations={suppressedDeleteConfirmations}
          onSetDeleteConfirmationSuppressed={onSetDeleteConfirmationSuppressed}
          height={resultsPanelHeight}
        />
      </div>

      <SaveQueryModal
        isOpen={showSaveQueryModal}
        onClose={() => setShowSaveQueryModal(false)}
        onSave={(name) => onSaveQuery(name, sql)}
        onSaveToFile={() => {
          saveQueryToFile(sql)
            .then(({ canceled, filePath }) => {
              if (canceled) return;
              setShowSaveQueryModal(false);
              toast.success(`Saved to ${filePath?.split(/[\\/]/).pop() ?? 'file'}.`);
            })
            .catch((e) => toast.error(cleanIpcError(e)));
        }}
      />
    </div>
  );
}

export default CenterColumn;
