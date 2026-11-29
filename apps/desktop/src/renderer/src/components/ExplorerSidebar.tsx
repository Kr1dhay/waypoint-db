import { useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  RefreshIcon,
  ChevronRightIcon,
  TableIcon,
  ViewIcon,
  ErdIcon,
  PlusIcon,
  TrashIcon,
  EditIcon,
  DisconnectIcon,
  SearchIcon,
  TransferIcon,
  PlayIcon,
} from './icons';
import { IconButton } from './ui/Button';
import ConfirmDialog from './ConfirmDialog';
import type { ColumnMeta, SavedConnection, SchemaSnapshot, TableMeta } from '../lib/types';
import type { DeleteConfirmationType, SuppressedDeleteConfirmations } from '../lib/useDeleteConfirmations';

interface ExplorerSidebarProps {
  savedConnections: SavedConnection[];
  activeConnectionId: string | null;
  // Every connectionId currently open (pooled) in ANY tab, not just the one
  // being displayed — lets each row show its true open/closed state
  // independent of which tab happens to be visually active. Replaces the
  // old single `connected: boolean`, which only ever reflected the
  // displayed tab's connection.
  openConnectionIds: Set<string>;
  // The one connection explicitly designated "Connection B" for cross-db AI
  // work (see App.tsx's handleDesignateSecondary) — null when unset.
  secondaryConnectionId: string | null;
  // Set when the last attempt to open/designate a connection was blocked
  // (2-connection cap, or picking the same connection as both A and B) —
  // there's no toast system in this app, so this renders as a small inline
  // banner instead.
  connectionError: string | null;
  schema: SchemaSnapshot | null;
  loading: boolean;
  error: string | null;
  selectedTable: string | null;
  onNewConnection: () => void;
  onConnectToDb: (id: string) => void;
  onEditConnection: (id: string) => void;
  onDeleteConnection: (id: string) => void;
  onDisconnect: (id: string) => void;
  // Pass null to un-designate whatever's currently Connection B.
  onDesignateSecondary: (id: string | null) => void;
  onOpenTable: (name: string) => void;
  // Opens TransferModal pre-filled with this table as the source — see
  // App.tsx's transferModal state.
  onTransferTable: (name: string) => void;
  // Opens a new query tab with a dialect-correct "first 100 rows" query and
  // runs it (App.tsx's handleSelectTop).
  onSelectTop: (table: TableMeta) => void;
  onRefresh: () => void;
  suppressedDeleteConfirmations: SuppressedDeleteConfirmations;
  onSetDeleteConfirmationSuppressed: (type: DeleteConfirmationType, suppressed: boolean) => void;
}

// Row actions stay out of the way until the row is hovered, and appear for
// keyboard users as soon as they're focused.
const ROW_ACTION = 'shrink-0 opacity-0 group-hover:opacity-100 focus-visible:opacity-100';

// The schema tree is virtualized: a 300-table schema with a few tables
// expanded is thousands of rows. Every row kind has a fixed height, so the
// virtualizer's sizes are exact and nothing needs measuring.
const ROW_HEIGHT = { section: 26, table: 28, column: 20, empty: 44 } as const;

type TreeRow =
  | { kind: 'section'; key: string; label: string }
  | { kind: 'empty'; key: string; label: string }
  | { kind: 'table'; key: string; table: TableMeta; isView: boolean; expanded: boolean }
  | { kind: 'column'; key: string; column: ColumnMeta };

function SavedConnectionRow({
  conn,
  isActive,
  isSecondary,
  open,
  onSelect,
  onEdit,
  onDelete,
  onDisconnect,
  onToggleSecondary,
}: {
  conn: SavedConnection;
  isActive: boolean;
  isSecondary: boolean;
  open: boolean;
  onSelect: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onDisconnect: () => void;
  onToggleSecondary: () => void;
}) {
  return (
    <div
      role="button"
      tabIndex={0}
      aria-current={isActive ? 'true' : undefined}
      className={`group mx-2 mb-0.5 py-1.5 px-2 rounded-md flex items-center gap-2 cursor-pointer
        ${isSecondary ? 'bg-secondary/12' : isActive ? 'bg-accent/12' : 'hover:bg-surface'}`}
      onClick={onSelect}
      onKeyDown={(e) => {
        if (e.key === 'Enter') onSelect();
      }}
    >
      <span
        className={`w-2 h-2 rounded-full shrink-0 ${open ? 'bg-ok' : 'bg-text-faint'}`}
        title={open ? 'Connected' : 'Not connected'}
      />
      <div className="min-w-0 flex-1">
        <div className={`text-sm truncate ${isActive ? 'text-text font-medium' : 'text-text-dim'}`}>{conn.name}</div>
        <div className="text-2xs text-text-faint truncate" title={conn.host}>{conn.driver} · {conn.host}</div>
      </div>
      <button
        type="button"
        aria-pressed={isSecondary}
        aria-label={isSecondary ? 'Unset as Connection B' : 'Designate as Connection B'}
        className={`text-xs font-semibold px-1 py-0.5 rounded shrink-0 grid place-items-center border
                  ${isSecondary
                    ? 'opacity-100 text-secondary border-secondary/40 bg-secondary/10'
                    : 'opacity-0 text-text-faint border-transparent group-hover:opacity-100 focus-visible:opacity-100 hover:text-secondary hover:bg-secondary/10 hover:border-secondary/30'
                  }`}
        title={isSecondary ? 'Unset as Connection B' : 'Designate as Connection B'}
        onClick={(e) => {
          e.stopPropagation();
          onToggleSecondary();
        }}
      >
        B
      </button>
      {open && (
        <IconButton
          size="sm"
          label="Disconnect"
          icon={<DisconnectIcon className="ico-sm" />}
          className={`${ROW_ACTION} hover:text-warn!`}
          onClick={(e) => {
            e.stopPropagation();
            onDisconnect();
          }}
        />
      )}
      <IconButton
        size="sm"
        label="Edit connection"
        icon={<EditIcon className="ico-sm" />}
        className={ROW_ACTION}
        onClick={(e) => {
          e.stopPropagation();
          onEdit();
        }}
      />
      <IconButton
        size="sm"
        label="Delete connection"
        icon={<TrashIcon className="ico-sm" />}
        className={`${ROW_ACTION} hover:text-err!`}
        onClick={(e) => {
          e.stopPropagation();
          onDelete();
        }}
      />
      <ChevronRightIcon className="ico-sm text-text-faint shrink-0" />
    </div>
  );
}

function TableRow({
  table,
  isView,
  selected,
  expanded,
  onToggle,
  onOpenErd,
  onSelectTop,
  onTransfer,
}: {
  table: TableMeta;
  isView: boolean;
  selected: boolean;
  expanded: boolean;
  onToggle: () => void;
  onOpenErd: () => void;
  onSelectTop: () => void;
  onTransfer: () => void;
}) {
  return (
    <div
      role="treeitem"
      aria-expanded={expanded}
      aria-selected={selected}
      tabIndex={0}
      title="Double-click to preview the first 100 rows"
      className={`group flex items-center gap-1.5 h-full pr-1.5 pl-3.5 cursor-pointer whitespace-nowrap select-none hover:bg-surface hover:text-text
        ${selected ? 'bg-accent/14 text-text shadow-[inset_2px_0_0_var(--color-accent)]' : 'text-text-dim'}`}
      onClick={onToggle}
      onDoubleClick={onSelectTop}
      onKeyDown={(e) => {
        if (e.key === 'Enter') onSelectTop();
        else if (e.key === ' ' || e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
          e.preventDefault();
          if ((e.key === 'ArrowRight') !== expanded || e.key === ' ') onToggle();
        }
      }}
    >
      <ChevronRightIcon className={`ico-sm shrink-0 text-text-faint transition-transform ${expanded ? 'rotate-90' : ''}`} />
      {isView ? <ViewIcon className="ico-sm shrink-0" /> : <TableIcon className="ico-sm shrink-0" />}
      <span className="text-xs min-w-0 flex-1 overflow-hidden text-ellipsis">{table.name}</span>
      <IconButton
        size="sm"
        label="Select top 100"
        icon={<PlayIcon className="ico-sm" />}
        className={ROW_ACTION}
        onClick={(e) => {
          e.stopPropagation();
          onSelectTop();
        }}
      />
      <IconButton
        size="sm"
        label="Transfer to another connection"
        icon={<TransferIcon className="ico-sm" />}
        className={ROW_ACTION}
        onClick={(e) => {
          e.stopPropagation();
          onTransfer();
        }}
      />
      <IconButton
        size="sm"
        label="Open ERD"
        icon={<ErdIcon className="ico-sm" />}
        className={ROW_ACTION}
        onClick={(e) => {
          e.stopPropagation();
          onOpenErd();
        }}
      />
    </div>
  );
}

function ColumnRow({ column, onOpenTable }: { column: ColumnMeta; onOpenTable: (name: string) => void }) {
  return (
    <div className="flex items-center gap-2 h-full px-3 pl-10 text-xs text-text-dim whitespace-nowrap">
      <span className="font-mono text-text min-w-0 overflow-hidden text-ellipsis">{column.name}</span>
      {column.isPrimaryKey && (
        <span className="text-2xs font-semibold px-1 rounded text-warn border border-warn/40">PK</span>
      )}
      {column.isForeignKey && column.references && (
        <button
          type="button"
          className="text-2xs font-semibold px-1 rounded text-accent border border-accent/40 bg-transparent cursor-pointer hover:bg-accent/10"
          title={`Go to ${column.references.table}`}
          aria-label={`Foreign key: go to ${column.references.table}`}
          onClick={(e) => {
            e.stopPropagation();
            onOpenTable(column.references!.table);
          }}
        >
          FK
        </button>
      )}
      <span className="ml-auto shrink-0 font-mono text-text-faint">{column.dataType}</span>
    </div>
  );
}

function matchesSearch(table: TableMeta, query: string): boolean {
  return table.name.toLowerCase().includes(query);
}

function ExplorerSidebar({
  savedConnections,
  activeConnectionId,
  openConnectionIds,
  secondaryConnectionId,
  connectionError,
  schema,
  loading,
  error,
  selectedTable,
  onNewConnection,
  onConnectToDb,
  onEditConnection,
  onDeleteConnection,
  onDisconnect,
  onDesignateSecondary,
  onOpenTable,
  onTransferTable,
  onSelectTop,
  onRefresh,
  suppressedDeleteConfirmations,
  onSetDeleteConfirmationSuppressed,
}: ExplorerSidebarProps) {
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [pendingDelete, setPendingDelete] = useState<SavedConnection | null>(null);
  const [searchQuery, setSearchQuery] = useState('');

  const toggle = (name: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const rows = useMemo<TreeRow[]>(() => {
    if (!schema) return [];
    const out: TreeRow[] = [];
    const tables = schema.tables.filter((t) => matchesSearch(t, normalizedQuery));
    const views = schema.views.filter((v) => matchesSearch(v, normalizedQuery));
    out.push({
      kind: 'section',
      key: 's:summary',
      label: `${schema.schema} · ${schema.tables.length} tables${schema.views.length > 0 ? `, ${schema.views.length} views` : ''}`,
    });
    if (tables.length === 0 && views.length === 0) {
      out.push({
        kind: 'empty',
        key: 'empty',
        label: normalizedQuery ? 'No tables or views match.' : 'No tables found in this schema.',
      });
    }
    const pushTable = (table: TableMeta, isView: boolean) => {
      const prefix = isView ? 'v' : 't';
      const isOpen = expanded.has(table.name);
      out.push({ kind: 'table', key: `${prefix}:${table.name}`, table, isView, expanded: isOpen });
      if (isOpen) {
        for (const column of table.columns) {
          out.push({ kind: 'column', key: `${prefix}:${table.name}:${column.name}`, column });
        }
      }
    };
    for (const table of tables) pushTable(table, false);
    if (views.length > 0) {
      out.push({ kind: 'section', key: 's:views', label: 'Views' });
      for (const view of views) pushTable(view, true);
    }
    return out;
  }, [schema, normalizedQuery, expanded]);

  const treeRef = useRef<HTMLDivElement>(null);
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => treeRef.current,
    estimateSize: (index) => ROW_HEIGHT[rows[index].kind],
    getItemKey: (index) => rows[index].key,
    overscan: 12,
  });

  return (
    <div className="bg-bg-elevated border-r border-border-sub flex flex-col min-w-0 min-h-0 h-full overflow-hidden">

      {/* Connections section — capped to ~4/7 of the sidebar so a long
          connection list can't crowd the schema tree below it out of view;
          past the cap the list scrolls within itself instead. */}
      <div className="px-2.5 pb-1.5 flex flex-col gap-1 shrink-0" style={{ maxHeight: '57%' }}>
        <div className="flex items-center py-2 px-0.5 shrink-0">
          <span className="micro flex-1">Connections</span>
          <IconButton size="sm" label="New connection" icon={<PlusIcon className="ico-sm" />} onClick={onNewConnection} />
        </div>

        {connectionError && (
          <div className="px-2 py-1.5 rounded-md border border-secondary/30 bg-secondary/10 text-secondary text-xs">
            {connectionError}
          </div>
        )}

        {savedConnections.length === 0 ? (
          <div className="px-1 py-3 text-text-faint text-xs">No connections. Click + to add one.</div>
        ) : (
          <div className="overflow-y-auto min-h-0 flex-1">
            {savedConnections.map((conn) => (
              <SavedConnectionRow
                key={conn.id}
                conn={conn}
                isActive={conn.id === activeConnectionId}
                isSecondary={conn.id === secondaryConnectionId}
                open={openConnectionIds.has(conn.id)}
                // Already-active connection: a no-op, not a reconnect —
                // clicking it again shouldn't tear down and reopen a pool
                // that's already the live one.
                onSelect={() => {
                  if (conn.id !== activeConnectionId) onConnectToDb(conn.id);
                }}
                onEdit={() => onEditConnection(conn.id)}
                onDelete={() => {
                  if (suppressedDeleteConfirmations.connection) {
                    onDeleteConnection(conn.id);
                    return;
                  }
                  setPendingDelete(conn);
                }}
                onDisconnect={() => onDisconnect(conn.id)}
                onToggleSecondary={() => onDesignateSecondary(conn.id === secondaryConnectionId ? null : conn.id)}
              />
            ))}
          </div>
        )}
      </div>

      <ConfirmDialog
        open={pendingDelete !== null}
        title="Delete connection"
        message={`Delete "${pendingDelete?.name ?? ''}"? This can't be undone.`}
        onCancel={() => setPendingDelete(null)}
        onConfirm={(dontAskAgain) => {
          if (dontAskAgain) onSetDeleteConfirmationSuppressed('connection', true);
          if (pendingDelete) onDeleteConnection(pendingDelete.id);
          setPendingDelete(null);
        }}
      />

      {/* Schema tree */}
      {activeConnectionId && (
        <>
          <div className="flex items-center gap-2 px-3 pt-2 pb-1.5">
            <span className="micro flex-1">Schema</span>
            <IconButton size="sm" label="Refresh schema" icon={<RefreshIcon className="ico-sm" />} onClick={onRefresh} />
          </div>

          {schema && !loading && !error && (
            <div className="px-3 pb-2 flex items-center gap-1.5 border-b border-border-sub/60">
              <SearchIcon className="ico-sm text-text-faint shrink-0" />
              <input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter tables & views…"
                className="w-full bg-transparent border-0 outline-none text-xs text-text placeholder:text-text-faint py-1"
              />
            </div>
          )}

          <div ref={treeRef} role="tree" aria-label="Schema" className="overflow-y-auto py-1 pb-3 flex-1 min-h-0">
            {loading && <div className="px-3 py-5 text-text-faint text-xs">Loading schema…</div>}

            {!loading && error && (
              <div className="mx-3 my-2 px-2.5 py-2 rounded border border-err/30 bg-err/5">
                <p className="m-0 text-xs text-err whitespace-pre-wrap break-words">{error}</p>
              </div>
            )}

            {!loading && !error && schema && (
              <div className="relative w-full" style={{ height: virtualizer.getTotalSize() }}>
                {virtualizer.getVirtualItems().map((item) => {
                  const row = rows[item.index];
                  return (
                    <div
                      key={item.key}
                      className="absolute left-0 top-0 w-full"
                      style={{ height: item.size, transform: `translateY(${item.start}px)` }}
                    >
                      {row.kind === 'section' && (
                        <div className="flex items-end h-full px-3 pb-0.5">
                          <span className="micro truncate">{row.label}</span>
                        </div>
                      )}
                      {row.kind === 'empty' && <div className="px-3 py-3 text-text-faint text-xs">{row.label}</div>}
                      {row.kind === 'table' && (
                        <TableRow
                          table={row.table}
                          isView={row.isView}
                          selected={row.table.name === selectedTable}
                          expanded={row.expanded}
                          onToggle={() => toggle(row.table.name)}
                          onOpenErd={() => onOpenTable(row.table.name)}
                          onSelectTop={() => onSelectTop(row.table)}
                          onTransfer={() => onTransferTable(row.table.name)}
                        />
                      )}
                      {row.kind === 'column' && <ColumnRow column={row.column} onOpenTable={onOpenTable} />}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}

export default ExplorerSidebar;
