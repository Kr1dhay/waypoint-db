import { useEffect, useMemo, useRef, useState } from 'react';
import * as Popover from '@radix-ui/react-popover';
import { useVirtualizer } from '@tanstack/react-virtual';
import { ExportIcon, FilterIcon, SortAscIcon, SortDescIcon, TrashIcon } from './icons';
import ConfirmDialog from './ConfirmDialog';
import { useToast } from './ui/Toast';
import { Spinner } from './ui/misc';
import { Button, IconButton } from './ui/Button';

function RunningIndicator() {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const start = Date.now();
    const id = setInterval(() => setElapsed(Date.now() - start), 100);
    return () => clearInterval(id);
  }, []);
  return (
    <div className="flex items-center gap-2 px-4 py-5 text-xs text-text-dim" role="status">
      <Spinner />
      Running query… <span className="tabular text-text-faint">{(elapsed / 1000).toFixed(1)}s</span>
    </div>
  );
}
import type { CellValue, QueryResult, SchemaSnapshot } from '../lib/types';
import type { QueryHistoryEntry, QueryState, ResultsTab, SavedQuery } from '../lib/ui';
import type { DeleteConfirmationType, SuppressedDeleteConfirmations } from '../lib/useDeleteConfirmations';

interface ResultsPanelProps {
  state: QueryState;
  // Only used to resolve real primary-key column names for the PK badge
  // below — schema-wide, not attributed to which table(s) a given result
  // actually came from (a joined result could show the badge on a column
  // that's a PK in some other table but not in this result set). Still
  // strictly more correct than the hardcoded col === 'id' check this
  // replaces, which was simply wrong for every non-`id`-named PK.
  schema: SchemaSnapshot | null;
  activeTab: ResultsTab;
  history: QueryHistoryEntry[];
  onTabChange: (tab: ResultsTab) => void;
  onExport: (result: QueryResult) => void;
  height: number;
  // Loads a past history entry's or saved query's SQL back into the active
  // tab's editor — same click-to-reuse behavior for both lists.
  onLoadHistoryEntry: (sql: string) => void;
  savedQueries: SavedQuery[];
  onLoadSavedQuery: (query: SavedQuery) => void;
  onDeleteSavedQuery: (id: string) => void;
  suppressedDeleteConfirmations: SuppressedDeleteConfirmations;
  onSetDeleteConfirmationSuppressed: (type: DeleteConfirmationType, suppressed: boolean) => void;
}

function isNumeric(value: CellValue): value is number {
  return typeof value === 'number';
}

// ── Column sort/filter (view-only — never touches state.result itself; see
// the reset effect in ResultsTable, which re-derives from a fresh `result`
// reference every run rather than carrying stale filters across queries) ──

type SortDirection = 'asc' | 'desc';
type SortState = { column: string; direction: SortDirection } | null;

type FilterOperator =
  | 'contains' | 'not_contains'
  | 'equals' | 'not_equals'
  | 'starts_with' | 'ends_with'
  | 'gt' | 'gte' | 'lt' | 'lte'
  | 'is_empty' | 'is_not_empty';

interface ColumnFilter {
  operator: FilterOperator;
  value: string;
}

const TEXT_OPERATORS: FilterOperator[] = [
  'contains', 'not_contains', 'equals', 'not_equals', 'starts_with', 'ends_with', 'is_empty', 'is_not_empty',
];
const NUMERIC_ONLY_OPERATORS: FilterOperator[] = ['gt', 'gte', 'lt', 'lte'];

const OPERATOR_LABELS: Record<FilterOperator, string> = {
  contains: 'Contains',
  not_contains: 'Does not contain',
  equals: 'Equals',
  not_equals: 'Not equals',
  starts_with: 'Starts with',
  ends_with: 'Ends with',
  gt: 'Greater than',
  gte: 'Greater or equal',
  lt: 'Less than',
  lte: 'Less or equal',
  is_empty: 'Is empty',
  is_not_empty: 'Is not empty',
};

const NEEDS_VALUE: Record<FilterOperator, boolean> = {
  contains: true, not_contains: true,
  equals: true, not_equals: true,
  starts_with: true, ends_with: true,
  gt: true, gte: true, lt: true, lte: true,
  is_empty: false, is_not_empty: false,
};

function matchesFilter(value: CellValue, filter: ColumnFilter, columnIsNumeric: boolean): boolean {
  const strVal = value === null ? '' : String(value);
  const needle = filter.value.trim();

  switch (filter.operator) {
    case 'is_empty':
      return value === null || strVal === '';
    case 'is_not_empty':
      return value !== null && strVal !== '';
    case 'contains':
      return value !== null && strVal.toLowerCase().includes(needle.toLowerCase());
    case 'not_contains':
      return value === null || !strVal.toLowerCase().includes(needle.toLowerCase());
    case 'starts_with':
      return value !== null && strVal.toLowerCase().startsWith(needle.toLowerCase());
    case 'ends_with':
      return value !== null && strVal.toLowerCase().endsWith(needle.toLowerCase());
    case 'equals':
      if (columnIsNumeric && needle !== '' && !Number.isNaN(Number(needle))) {
        return value !== null && Number(value) === Number(needle);
      }
      return strVal.toLowerCase() === needle.toLowerCase();
    case 'not_equals':
      if (columnIsNumeric && needle !== '' && !Number.isNaN(Number(needle))) {
        return value === null || Number(value) !== Number(needle);
      }
      return strVal.toLowerCase() !== needle.toLowerCase();
    case 'gt':
      return value !== null && Number(value) > Number(needle);
    case 'gte':
      return value !== null && Number(value) >= Number(needle);
    case 'lt':
      return value !== null && Number(value) < Number(needle);
    case 'lte':
      return value !== null && Number(value) <= Number(needle);
    default:
      return true;
  }
}

// Nulls always sort last, in either direction — flipping them to the top on
// a descending sort is technically consistent but reads as a bug to users.
function compareForSort(a: CellValue, b: CellValue, direction: SortDirection): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  const cmp =
    typeof a === 'number' && typeof b === 'number'
      ? a - b
      : String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });
  return direction === 'asc' ? cmp : -cmp;
}

function FilterPopover({
  column,
  filter,
  columnIsNumeric,
  currentSort,
  onApply,
  onSort,
  onClose,
}: {
  column: string;
  filter: ColumnFilter | undefined;
  columnIsNumeric: boolean;
  currentSort: SortDirection | null;
  onApply: (filter: ColumnFilter | null) => void;
  onSort: (direction: SortDirection) => void;
  onClose: () => void;
}) {
  const [operator, setOperator] = useState<FilterOperator>(filter?.operator ?? 'contains');
  const [value, setValue] = useState(filter?.value ?? '');

  const operators = columnIsNumeric ? [...TEXT_OPERATORS, ...NUMERIC_ONLY_OPERATORS] : TEXT_OPERATORS;
  const needsValue = NEEDS_VALUE[operator];

  const apply = () => {
    if (needsValue && value.trim() === '') return;
    onApply({ operator, value });
    onClose();
  };

  // Portalled: the results grid scrolls (overflow-auto), which used to clip
  // a popover positioned inside the header cell.
  return (
    <Popover.Portal>
      <Popover.Content
        align="start"
        sideOffset={4}
        collisionPadding={8}
        className="z-50 w-52 rounded-md border border-border bg-bg-elevated shadow-popover p-2 flex flex-col gap-1.5 text-text"
        onClick={(e) => e.stopPropagation()}
      >
      <span className="text-2xs text-text-faint truncate">Filter · {column}</span>
      <div className="flex flex-col gap-1">
        <button
          className={`flex items-center gap-1.5 text-xs rounded px-1.5 py-1 border cursor-pointer truncate
            ${currentSort === 'asc' ? 'border-accent-dim text-accent' : 'border-border bg-transparent text-text-faint hover:text-text hover:border-accent-dim'}`}
          onClick={() => { onSort('asc'); onClose(); }}
        >
          <SortAscIcon className="ico-sm shrink-0 w-2.5 h-2.5" />
          <span className="truncate">{columnIsNumeric ? 'Lowest first' : 'A → Z'}</span>
        </button>
        <button
          className={`flex items-center gap-1.5 text-xs rounded px-1.5 py-1 border cursor-pointer truncate
            ${currentSort === 'desc' ? 'border-accent-dim text-accent' : 'border-border bg-transparent text-text-faint hover:text-text hover:border-accent-dim'}`}
          onClick={() => { onSort('desc'); onClose(); }}
        >
          <SortDescIcon className="ico-sm shrink-0 w-2.5 h-2.5" />
          <span className="truncate">{columnIsNumeric ? 'Highest first' : 'Z → A'}</span>
        </button>
      </div>
      <select
        value={operator}
        onChange={(e) => setOperator(e.target.value as FilterOperator)}
        className="bg-bg-inset border border-border rounded px-1.5 py-1 text-xs text-text outline-none focus:border-accent-dim"
      >
        {operators.map((op) => (
          <option key={op} value={op}>{OPERATOR_LABELS[op]}</option>
        ))}
      </select>
      {needsValue && (
        <input
          autoFocus
          type={NUMERIC_ONLY_OPERATORS.includes(operator) ? 'number' : 'text'}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && apply()}
          placeholder="Value"
          className="bg-bg-inset border border-border rounded px-1.5 py-1 text-xs text-text outline-none focus:border-accent-dim placeholder:text-text-faint"
        />
      )}
      <div className="flex gap-1.5 mt-0.5">
        {filter && (
          <Button size="sm" className="flex-1" onClick={() => { onApply(null); onClose(); }}>
            Clear
          </Button>
        )}
        <Button size="sm" variant="primary" className="flex-1" onClick={apply} disabled={needsValue && value.trim() === ''}>
          Apply
        </Button>
      </div>
      </Popover.Content>
    </Popover.Portal>
  );
}

function ResultsTable({ result, schema }: { result: QueryResult; schema: SchemaSnapshot | null }) {
  const toast = useToast();
  const [sort, setSort] = useState<SortState>(null);
  const [filters, setFilters] = useState<Record<string, ColumnFilter>>({});
  const [openFilterColumn, setOpenFilterColumn] = useState<string | null>(null);
  const pkColumnNames = useMemo(
    () =>
      new Set(
        schema
          ? [...schema.tables, ...schema.views].flatMap((t) => t.columns.filter((c) => c.isPrimaryKey).map((c) => c.name))
          : [],
      ),
    [schema],
  );
  // A fresh `result` object arrives every run (see execute() in App.tsx) —
  // reset view-only sort/filter state so it doesn't leak across queries with
  // differently-shaped columns.
  const prevResultRef = useRef(result);
  if (prevResultRef.current !== result) {
    prevResultRef.current = result;
    if (sort !== null) setSort(null);
    if (Object.keys(filters).length > 0) setFilters({});
    if (openFilterColumn !== null) setOpenFilterColumn(null);
  }

  const columnIsNumeric = useMemo(() => {
    const map: Record<string, boolean> = {};
    result.columns.forEach((col, i) => {
      map[col] = result.rows.every((row) => row[i] === null || typeof row[i] === 'number');
    });
    return map;
  }, [result]);

  // Indices into result.rows, filtered and sorted. Keying rendered rows by
  // the original index keeps React's row identity stable across sorting and
  // filtering (a positional key would re-use the wrong <tr> for new data).
  const displayRows = useMemo(() => {
    let rows = result.rows.map((_, i) => i);

    const activeFilters = Object.entries(filters).filter(
      ([, f]) => f.operator === 'is_empty' || f.operator === 'is_not_empty' || f.value.trim() !== '',
    );
    if (activeFilters.length > 0) {
      rows = rows.filter((r) =>
        activeFilters.every(([col, filter]) => {
          const idx = result.columns.indexOf(col);
          if (idx === -1) return true;
          return matchesFilter(result.rows[r][idx], filter, columnIsNumeric[col]);
        }),
      );
    }

    if (sort) {
      const idx = result.columns.indexOf(sort.column);
      if (idx !== -1) {
        rows = [...rows].sort((a, b) => compareForSort(result.rows[a][idx], result.rows[b][idx], sort.direction));
      }
    }

    return rows;
  }, [result, filters, sort, columnIsNumeric]);

  const toggleSort = (col: string) => {
    setSort((prev) => {
      if (prev?.column !== col) return { column: col, direction: 'asc' };
      if (prev.direction === 'asc') return { column: col, direction: 'desc' };
      return null;
    });
  };

  const activeFilterCount = Object.keys(filters).length;
  const isFiltered = activeFilterCount > 0 || sort !== null;

  // Rows are virtualized (only what's actually on screen becomes real DOM),
  // so a million-row result renders as fast as a ten-row one — without this,
  // `displayRows.map` below would create one <tr>/<td> set per row and hang
  // or crash the renderer on a large result. estimateSize is a starting
  // guess matched to table.rt's CSS (app.css: 4px+4px td padding + ~11.5px
  // text + 1px border ≈ 25px); measureElement corrects it from the real
  // rendered height so scroll position stays accurate either way.
  const scrollRef = useRef<HTMLDivElement>(null);
  const rowVirtualizer = useVirtualizer({
    count: displayRows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 25,
    getItemKey: (index) => displayRows[index],
    overscan: 20,
  });
  const virtualRows = rowVirtualizer.getVirtualItems();
  const paddingTop = virtualRows.length > 0 ? virtualRows[0].start : 0;
  const paddingBottom =
    virtualRows.length > 0 ? rowVirtualizer.getTotalSize() - virtualRows[virtualRows.length - 1].end : 0;

  return (
    <div className="flex-1 flex flex-col min-h-0">
      {result.truncated && (
        <div className="flex items-center gap-2 px-3 py-1 border-b border-border-sub bg-bg-inset text-xs text-warn">
          Showing the first <b className="font-medium">{result.rowCount.toLocaleString()}</b> rows — the query
          returned more than that. Narrow it with a WHERE/LIMIT clause, or aggregate in SQL, to see the rest.
        </div>
      )}

      {isFiltered && (
        <div className="flex items-center gap-2 px-3 py-1 border-b border-border-sub bg-bg-inset text-xs text-text-faint">
          <span className="tabular">
            Showing <b className="text-text-dim font-medium">{displayRows.length}</b> of {result.rowCount} rows
            {sort && (
              <>
                {' '}· sorted by <span className="text-text-dim">{sort.column}</span>{' '}
                (
                {columnIsNumeric[sort.column]
                  ? sort.direction === 'asc' ? 'lowest→highest' : 'highest→lowest'
                  : sort.direction === 'asc' ? 'A→Z' : 'Z→A'}
                )
              </>
            )}
          </span>
          <Button size="sm" variant="ghost" className="ml-auto" onClick={() => { setSort(null); setFilters({}); }}>
            Clear filters
          </Button>
        </div>
      )}

      <div ref={scrollRef} className="flex-1 overflow-auto">
        <table className="rt">
          <thead>
            <tr>
              <th className="rn" />
              {result.columns.map((col) => {
                const filter = filters[col];
                const sorted = sort?.column === col;
                return (
                  <th key={col} className="relative">
                    <div className="flex items-center gap-1.5">
                      <span
                        className="flex items-center gap-1 cursor-pointer select-none hover:text-text"
                        onClick={() => toggleSort(col)}
                        title="Click to sort"
                      >
                        {col}
                        {pkColumnNames.has(col) && <span className="pk-i">PK</span>}
                        {sorted && (
                          sort!.direction === 'asc'
                            ? <SortAscIcon className="ico-sm w-2.5 h-2.5 text-accent" />
                            : <SortDescIcon className="ico-sm w-2.5 h-2.5 text-accent" />
                        )}
                      </span>
                      <Popover.Root
                        open={openFilterColumn === col}
                        onOpenChange={(open) => setOpenFilterColumn(open ? col : null)}
                      >
                        <Popover.Trigger asChild>
                          <button
                            type="button"
                            className={`ml-auto bg-transparent border-0 p-0 cursor-pointer grid place-items-center hover:text-text
                              ${filter ? 'text-accent' : 'text-text-faint'}`}
                            title={`Filter ${col}`}
                            aria-label={`Filter ${col}`}
                          >
                            <FilterIcon className="ico-sm w-2.75 h-2.75" />
                          </button>
                        </Popover.Trigger>
                    {openFilterColumn === col && (
                      <FilterPopover
                        column={col}
                        filter={filter}
                        columnIsNumeric={columnIsNumeric[col]}
                        currentSort={sort?.column === col ? sort.direction : null}
                        onApply={(next) => {
                          setFilters((prev) => {
                            if (next === null) {
                              const { [col]: _removed, ...rest } = prev;
                              return rest;
                            }
                            return { ...prev, [col]: next };
                          });
                        }}
                        onSort={(direction) => setSort({ column: col, direction })}
                        onClose={() => setOpenFilterColumn(null)}
                      />
                    )}
                      </Popover.Root>
                    </div>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {displayRows.length === 0 ? (
              <tr>
                <td className="rn" />
                <td colSpan={result.columns.length} className="text-text-faint italic">
                  {result.rows.length === 0 ? '0 rows returned' : 'No rows match the current filters'}
                </td>
              </tr>
            ) : (
              <>
                {paddingTop > 0 && (
                  <tr aria-hidden>
                    <td colSpan={result.columns.length + 1} style={{ height: paddingTop, padding: 0, border: 0 }} />
                  </tr>
                )}
                {virtualRows.map((virtualRow) => {
                  const row = result.rows[displayRows[virtualRow.index]];
                  return (
                    <tr key={virtualRow.key} data-index={virtualRow.index} ref={rowVirtualizer.measureElement}>
                      <td className="rn">{virtualRow.index + 1}</td>
                      {row.map((cell, c) => (
                        <td
                          key={c}
                          className={`max-w-[480px] overflow-hidden text-ellipsis ${isNumeric(cell) ? 'text-num text-right' : ''}`}
                          title={cell !== null && String(cell).length > 40 ? String(cell) : undefined}
                          onDoubleClick={() => {
                            void navigator.clipboard.writeText(cell === null ? '' : String(cell));
                            toast.show('Cell value copied.');
                          }}
                        >
                          {cell === null ? <span className="text-text-faint italic">NULL</span> : String(cell)}
                        </td>
                      ))}
                    </tr>
                  );
                })}
                {paddingBottom > 0 && (
                  <tr aria-hidden>
                    <td colSpan={result.columns.length + 1} style={{ height: paddingBottom, padding: 0, border: 0 }} />
                  </tr>
                )}
              </>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function MetaLine({ state,onExport, }: { state: QueryState;
    onExport: (result: QueryResult) => void; }) {
  if (state.status === 'success') {
    return (
      <div className="tabular text-xs text-text-faint flex items-center gap-2">
        <span className="w-1.5 h-1.5 rounded-full bg-ok" aria-hidden />
        <span>
          <b className="text-text-dim font-medium">{state.result.rowCount.toLocaleString()} rows</b> · {state.result.elapsedMs}&nbsp;ms
        </span>
        <IconButton size="sm" label="Export results as CSV" icon={<ExportIcon className="ico-sm" />} onClick={() => onExport(state.result)} />
      </div>
    );
  }
  if (state.status === 'error') {
    return (
      <div className="text-xs text-text-faint flex items-center gap-2">
        <span className="w-1.5 h-1.5 rounded-full bg-err" aria-hidden /> Failed
      </div>
    );
  }
  if (state.status === 'loading') {
    return <div className="text-xs text-text-faint">Running…</div>;
  }
  return null;
}

function PanelTab({
  active,
  badge,
  onClick,
  children,
}: {
  active: boolean;
  badge?: number;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={`px-3 h-8 flex items-center gap-2 cursor-pointer text-xs bg-transparent border-0 transition-colors
        ${active ? 'text-text shadow-[inset_0_-2px_0_var(--color-accent)]' : 'text-text-faint hover:text-text-dim'}`}
    >
      {children}
      {badge !== undefined && (
        <span className="tabular text-2xs bg-surface-hi text-text-dim rounded px-1">{badge.toLocaleString()}</span>
      )}
    </button>
  );
}

function ResultsPanel({
  state,
  schema,
  activeTab,
  history,
  onTabChange,
  onExport,
  height,
  onLoadHistoryEntry,
  savedQueries,
  onLoadSavedQuery,
  onDeleteSavedQuery,
  suppressedDeleteConfirmations,
  onSetDeleteConfirmationSuppressed,
}: ResultsPanelProps) {
  const [pendingDeleteQuery, setPendingDeleteQuery] = useState<SavedQuery | null>(null);
  const rowBadge = state.status === 'success' ? state.result.rowCount : undefined;

  return (
    <div className="isolate border-t border-border bg-bg-elevated flex flex-col" style={{ height }}>
      <div className="flex items-center gap-0.5 px-2 h-8 border-b border-border-sub">
        <div role="tablist" aria-label="Results panel" className="flex items-center gap-0.5 h-full">
          <PanelTab active={activeTab === 'results'} onClick={() => onTabChange('results')} badge={rowBadge}>
            Results
          </PanelTab>
          <PanelTab active={activeTab === 'messages'} onClick={() => onTabChange('messages')}>
            Messages
          </PanelTab>
          <PanelTab active={activeTab === 'history'} onClick={() => onTabChange('history')}>
            History
          </PanelTab>
          <PanelTab
            active={activeTab === 'saved'}
            onClick={() => onTabChange('saved')}
            badge={savedQueries.length > 0 ? savedQueries.length : undefined}
          >
            Saved
          </PanelTab>
        </div>
        <div className="flex-1" />
        <MetaLine state={state} onExport={onExport} />
      </div>

      {activeTab === 'results' && (
        <>
          {state.status === 'idle'    && <div className="px-4 py-5 text-text-faint text-xs">Run a query to see results.</div>}
          {state.status === 'loading' && <RunningIndicator />}
          {state.status === 'error' && (
            <div className="m-3 rounded-md border border-err/30 bg-err/6 px-3 py-2.5" role="alert">
              <p className="m-0 mb-1 text-xs font-medium text-err">Query failed</p>
              <p className="m-0 whitespace-pre-wrap break-words text-xs text-text-dim">{state.message}</p>
            </div>
          )}
          {state.status === 'success' && <ResultsTable result={state.result} schema={schema} />}
        </>
      )}

      {activeTab === 'messages' && (
        <div className={`px-4 py-5 text-xs whitespace-pre-wrap ${state.status === 'error' ? 'text-err' : 'text-text-faint'}`}>
          {state.status === 'error'
            ? state.message
            : state.status === 'success'
              ? `Query OK · ${state.result.rowCount} rows · ${state.result.elapsedMs} ms`
              : 'No messages.'}
        </div>
      )}

      {activeTab === 'history' && (
        <div className="px-4 py-5 flex-1 overflow-auto">
          {history.length === 0 ? (
            <div className="text-text-faint text-xs">No query history yet.</div>
          ) : (
            <div className="space-y-2">
              {history.map((entry) => (
                <div
                  key={entry.id}
                  className="rounded-md border border-border-sub bg-bg-inset px-3 py-2 cursor-pointer hover:border-border"
                  title="Click to load this query into the editor"
                  onClick={() => onLoadHistoryEntry(entry.text)}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className={entry.status === 'success' ? 'text-ok' : 'text-err'}>●</span>
                      <span className="text-xs font-medium text-text">{entry.status === 'success' ? 'Success' : 'Failed'}</span>
                    </div>
                    <span className="text-xs text-text-faint">{entry.timestamp}</span>
                  </div>
                  <div className="mt-1 font-mono text-xs text-text-dim whitespace-pre-wrap break-all">
                    {entry.text}
                  </div>
                  {entry.status === 'success' ? (
                    <div className="mt-1 text-xs text-text-faint">
                      {entry.rowCount} rows · {entry.elapsedMs} ms
                    </div>
                  ) : (
                    entry.message && <div className="mt-1 text-xs text-err">{entry.message}</div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {activeTab === 'saved' && (
        <div className="px-4 py-5 flex-1 overflow-auto">
          {savedQueries.length === 0 ? (
            <div className="text-text-faint text-xs">
              No saved queries yet — use the save button in the editor toolbar to name and keep one.
            </div>
          ) : (
            <div className="space-y-2">
              {savedQueries.map((query) => (
                <div
                  key={query.id}
                  className="group rounded-md border border-border-sub bg-bg-inset px-3 py-2 cursor-pointer hover:border-border"
                  title="Click to load this query into the editor"
                  onClick={() => onLoadSavedQuery(query)}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-text truncate">{query.name}</span>
                    <IconButton
                      size="sm"
                      label="Delete saved query"
                      icon={<TrashIcon className="ico-sm" />}
                      className="shrink-0 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 hover:text-err!"
                      onClick={(e) => {
                        e.stopPropagation();
                        if (suppressedDeleteConfirmations['saved-query']) {
                          onDeleteSavedQuery(query.id);
                          return;
                        }
                        setPendingDeleteQuery(query);
                      }}
                    />
                  </div>
                  <div className="mt-1 font-mono text-xs text-text-dim whitespace-pre-wrap break-all">
                    {query.sql}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <ConfirmDialog
        open={pendingDeleteQuery !== null}
        title="Delete saved query"
        message={`Delete "${pendingDeleteQuery?.name ?? ''}"? This can't be undone.`}
        onCancel={() => setPendingDeleteQuery(null)}
        onConfirm={(dontAskAgain) => {
          if (dontAskAgain) onSetDeleteConfirmationSuppressed('saved-query', true);
          if (pendingDeleteQuery) onDeleteSavedQuery(pendingDeleteQuery.id);
          setPendingDeleteQuery(null);
        }}
      />
    </div>
  );
}

export default ResultsPanel;
