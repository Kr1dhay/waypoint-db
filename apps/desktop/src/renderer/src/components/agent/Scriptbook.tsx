// The notebook pane: cells top to bottom, with the frames in scope above.
import { useEffect, useMemo, useRef, useState } from 'react';
import DataframeBar from './DataframeBar';
import MarkdownCell from './cells/MarkdownCell';
import SqlCell from './cells/SqlCell';
import ToolCell from './cells/ToolCell';
import ChartCell from './cells/ChartCell';
import PythonCell from './cells/PythonCell';
import { CellControlsContext } from './cells/CellShell';
import { PythonSetup } from '../settings/PythonSetup';
import ConfirmDialog from '../ConfirmDialog';
import { Button } from '../ui/Button';
import { Menu, type MenuSection } from '../ui/Menu';
import { Badge, EmptyState } from '../ui/misc';
import { useToast } from '../ui/Toast';
import {
  ChartCellIcon,
  CloseIcon,
  DatabaseIcon,
  NotebookIcon,
  PlayIcon,
  PlusIcon,
  PythonBookIcon,
  RestartIcon,
  SafetyBookIcon,
  TerminalIcon,
  ToolCellIcon,
  WarningIcon,
} from '../icons';
import { bookProfileInfo } from '../../../../shared/bookProfiles';
import { CHART_OPS, OP_CATALOG, POLARS_OPS } from '../../../../shared/opCatalog';
import type { DriverId } from '../../../../shared/driver';
import type { RunAllOutcome } from '../../../../shared/book-types';
import type { Book, BookCell, BookKind } from '../../lib/agentMode';
import { cleanIpcError } from '../../lib/errors';

const CONFIRM_DELETE_KEY = 'waypoint:skip-cell-delete-confirm';

interface ScriptbookProps {
  // Also the id of this notebook's Python kernel.
  sessionId: string;
  kind: BookKind;
  book: Book;
  title: string;
  // Set when a call row in the chat is clicked: scroll that cell into view.
  reveal: { cellId: string; nonce: number } | null;
  busy: boolean;
  pendingApprovalCellId: string | null;
  boundConnectionName: string | null;
  boundDriver: DriverId | null;
  pythonSetupSeen: boolean;
  onPythonSetupSeen: () => void;
  onApproveCell: (cellId: string, sql?: string) => void;
  onRejectCell: (cellId: string) => void;
  onAddCell: (cellKind: BookCell['kind'], afterCellId?: string) => void;
  onAddOpCell: (toolName: string, afterCellId?: string) => void;
  onMoveCell: (cellId: string, delta: -1 | 1) => void;
  onChangeCellInput: (cellId: string, key: string, value: unknown) => void;
  onRunCell: (cellId: string, sql?: string) => void;
  onEditCell: (cellId: string, patch: Partial<BookCell>) => void;
  onRecordCellResult: (cellId: string, patch: Partial<BookCell>) => void;
  onDeleteCell: (cellId: string) => void;
  onRunAll: () => Promise<RunAllOutcome | null>;
  canRun: boolean;
}

function cellHasContent(cell: BookCell): boolean {
  switch (cell.kind) {
    case 'markdown':
      return cell.source.trim().length > 0;
    case 'sql':
      return cell.sql.trim().length > 0;
    case 'python':
      return cell.code.trim().length > 0;
    default:
      return Object.keys(cell.input).length > 0;
  }
}

function Scriptbook({
  sessionId,
  kind,
  book,
  title,
  reveal,
  busy,
  pendingApprovalCellId,
  boundConnectionName,
  boundDriver,
  pythonSetupSeen,
  onPythonSetupSeen,
  onApproveCell,
  onRejectCell,
  onAddCell,
  onAddOpCell,
  onMoveCell,
  onChangeCellInput,
  onRunCell,
  onEditCell,
  onRecordCellResult,
  onDeleteCell,
  onRunAll,
  canRun,
}: ScriptbookProps) {
  const toast = useToast();
  const cellRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const profile = bookProfileInfo(kind);
  const [outcome, setOutcome] = useState<RunAllOutcome | null>(null);
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);
  const [showSetup, setShowSetup] = useState(kind === 'python' && !pythonSetupSeen);
  const [pythonReady, setPythonReady] = useState<boolean | null>(null);

  useEffect(() => setOutcome(null), [sessionId]);
  useEffect(() => {
    if (kind === 'python' && !pythonSetupSeen) setShowSetup(true);
  }, [kind, pythonSetupSeen, sessionId]);
  // Keep the guide open while Python isn't usable, even after it was seen.
  useEffect(() => {
    if (kind === 'python' && pythonReady === false) setShowSetup(true);
  }, [kind, pythonReady]);

  useEffect(() => {
    if (!reveal) return;
    cellRefs.current.get(reveal.cellId)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [reveal]);

  // A cell blocking on approval pulls the viewport to itself.
  useEffect(() => {
    if (!pendingApprovalCellId) return;
    cellRefs.current.get(pendingApprovalCellId)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [pendingApprovalCellId]);

  const requestDelete = (cell: BookCell): void => {
    let skip = false;
    try {
      skip = localStorage.getItem(CONFIRM_DELETE_KEY) === '1';
    } catch {
      /* storage unavailable */
    }
    if (skip || !cellHasContent(cell)) onDeleteCell(cell.id);
    else setPendingDelete(cell.id);
  };

  const runAll = async (): Promise<void> => {
    const result = await onRunAll();
    setOutcome(result);
    if (result?.stoppedAt) {
      cellRefs.current.get(result.stoppedAt.cellId)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } else if (result) {
      toast.success(`Ran ${result.ran} cell${result.ran === 1 ? '' : 's'}.`);
    }
  };

  const restartKernel = async (): Promise<void> => {
    try {
      await window.api.notebook.restart(sessionId);
      toast.show('Python kernel restarted. Variables were cleared.');
    } catch (e) {
      toast.error(cleanIpcError(e));
    }
  };

  const addMenu = (afterCellId?: string): MenuSection[] => {
    const basic: MenuSection = {
      items: profile.userAddableCellKinds.map((k) => ({
        label: k === 'sql' ? 'SQL query' : k === 'python' ? 'Python code' : 'Note',
        icon:
          k === 'sql' ? (
            <DatabaseIcon className="ico-sm" />
          ) : k === 'python' ? (
            <TerminalIcon className="ico-sm" />
          ) : (
            <NotebookIcon className="ico-sm" />
          ),
        onSelect: () => onAddCell(k, afterCellId),
      })),
    };
    const sections = [basic];
    if (profile.allowedCellKinds.includes('tool')) {
      sections.push({
        label: 'Transform a frame',
        items: POLARS_OPS.map((op) => ({
          label: OP_CATALOG[op]?.label ?? op,
          icon: <ToolCellIcon className="ico-sm" />,
          onSelect: () => onAddOpCell(op, afterCellId),
        })),
      });
    }
    if (profile.allowedCellKinds.includes('chart')) {
      sections.push({
        label: 'Chart',
        items: CHART_OPS.map((op) => ({
          label: OP_CATALOG[op]?.label ?? op,
          icon: <ChartCellIcon className="ico-sm" />,
          onSelect: () => onAddOpCell(op, afterCellId),
        })),
      });
    }
    return sections;
  };

  const stoppedCellNumber = useMemo(
    () => (outcome?.stoppedAt ? book.cells.findIndex((c) => c.id === outcome.stoppedAt!.cellId) + 1 : 0),
    [outcome, book.cells],
  );

  const KindIcon = kind === 'python' ? PythonBookIcon : SafetyBookIcon;

  return (
    <section className="flex h-full min-h-0 min-w-0 flex-col bg-bg">
      <header className="flex h-11 shrink-0 items-center gap-2.5 border-b border-border-sub px-4">
        <KindIcon className={`ico-sm shrink-0 ${kind === 'python' ? 'text-warn' : 'text-accent'}`} />
        <h2 className="m-0 min-w-0 truncate text-sm font-semibold text-text" title={title}>
          {title}
        </h2>
        <span title={profile.blurb}>
          <Badge tone={kind === 'python' ? 'warn' : 'accent'}>{profile.label} notebook</Badge>
        </span>
        <span className="hidden min-w-0 truncate text-xs text-text-faint lg:inline">
          {boundConnectionName ? `on ${boundConnectionName}` : 'No database bound'}
        </span>
        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          {kind === 'python' && (
            <>
              <Button size="sm" variant="ghost" onClick={() => setShowSetup((v) => !v)}>
                Python setup
              </Button>
              <Button size="sm" variant="ghost" icon={<RestartIcon className="ico-sm" />} onClick={() => void restartKernel()}>
                Restart kernel
              </Button>
            </>
          )}
          {profile.supportsRunAll && (
            <Button
              size="sm"
              icon={<PlayIcon className="ico-sm" />}
              title={
                canRun
                  ? 'Run every cell in order. Stops at the first error or query that needs approval.'
                  : 'Bind a database to run this notebook'
              }
              disabled={!canRun || busy || book.cells.length === 0}
              onClick={() => void runAll()}
            >
              Run all
            </Button>
          )}
        </div>
      </header>

      {kind === 'safety' && <DataframeBar frames={book.frames} />}

      <div className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto px-4 py-4">
        {kind === 'python' && showSetup && (
          <div className="mb-3 rounded-lg border border-border bg-bg-elevated p-4">
            <div className="mb-3 flex items-start gap-2">
              <TerminalIcon className="ico-sm mt-0.5 text-warn" />
              <div className="flex-1">
                <h3 className="m-0 text-sm font-semibold">Set up Python for this notebook</h3>
              </div>
              <button
                type="button"
                aria-label="Hide Python setup"
                className="grid h-6 w-6 place-items-center rounded-md border-0 bg-transparent text-text-faint hover:bg-surface hover:text-text cursor-pointer"
                onClick={() => {
                  setShowSetup(false);
                  onPythonSetupSeen();
                }}
              >
                <CloseIcon className="ico-sm" />
              </button>
            </div>
            <PythonSetup driver={boundDriver} onReadyChange={setPythonReady} />
          </div>
        )}

        {outcome?.stoppedAt && (
          <div className="mb-3 flex items-start gap-2 rounded-lg border border-warn/35 bg-warn/8 px-3 py-2.5">
            <WarningIcon className="ico-sm mt-px text-warn" />
            <p className="m-0 flex-1 text-sm text-text">
              Run all stopped at cell {stoppedCellNumber}. <span className="text-text-dim">{outcome.stoppedAt.reason}</span>
              {outcome.ran > 0 && <span className="text-text-faint"> {outcome.ran} cell(s) ran before it.</span>}
            </p>
            <button
              type="button"
              aria-label="Dismiss"
              className="border-0 bg-transparent text-text-faint hover:text-text cursor-pointer"
              onClick={() => setOutcome(null)}
            >
              <CloseIcon className="ico-sm" />
            </button>
          </div>
        )}

        {book.cells.length === 0 ? (
          <EmptyState
            icon={<NotebookIcon className="ico" />}
            title="This notebook is empty"
            description={
              kind === 'python'
                ? 'Ask the AI to analyse something and it will write Python cells here for you to run. Or add a cell yourself.'
                : 'Ask the AI a question and it will build queries, transforms and charts here. Or add a cell yourself.'
            }
            action={
              <Menu
                trigger={
                  <Button size="sm" icon={<PlusIcon className="ico-sm" />}>
                    Add a cell
                  </Button>
                }
                sections={addMenu()}
                align="center"
              />
            }
          />
        ) : (
          book.cells.map((cell, i) => (
            <div
              key={cell.id}
              ref={(el) => {
                if (el) cellRefs.current.set(cell.id, el);
                else cellRefs.current.delete(cell.id);
              }}
            >
              <CellControlsContext.Provider
                value={{
                  onMoveUp: i > 0 ? () => onMoveCell(cell.id, -1) : undefined,
                  onMoveDown: i < book.cells.length - 1 ? () => onMoveCell(cell.id, 1) : undefined,
                  onDelete: () => requestDelete(cell),
                }}
              >
                {cell.kind === 'markdown' && (
                  <MarkdownCell
                    cell={cell}
                    index={i + 1}
                    onEdit={(source) => onEditCell(cell.id, { source })}
                    onDelete={() => requestDelete(cell)}
                  />
                )}
                {cell.kind === 'sql' && (
                  <SqlCell
                    cell={cell}
                    index={i + 1}
                    busy={busy}
                    awaitingApproval={pendingApprovalCellId === cell.id}
                    onApprove={onApproveCell}
                    onReject={onRejectCell}
                    onEdit={(patch) => onEditCell(cell.id, patch)}
                    onRun={(sql) => onRunCell(cell.id, sql)}
                    onDelete={() => requestDelete(cell)}
                  />
                )}
                {cell.kind === 'tool' && (
                  <ToolCell
                    cell={cell}
                    index={i + 1}
                    frames={book.frames}
                    busy={busy}
                    onChangeInput={(key, value) => onChangeCellInput(cell.id, key, value)}
                    onRun={() => onRunCell(cell.id)}
                    onDelete={() => requestDelete(cell)}
                  />
                )}
                {cell.kind === 'chart' && (
                  <ChartCell
                    cell={cell}
                    index={i + 1}
                    frames={book.frames}
                    busy={busy}
                    onChangeInput={(key, value) => onChangeCellInput(cell.id, key, value)}
                    onRun={() => onRunCell(cell.id)}
                    onDelete={() => requestDelete(cell)}
                  />
                )}
                {cell.kind === 'python' && (
                  <PythonCell
                    cell={cell}
                    index={i + 1}
                    sessionId={sessionId}
                    onEdit={(code) => onEditCell(cell.id, { code })}
                    onResult={(patch) => onRecordCellResult(cell.id, patch)}
                    onDelete={() => requestDelete(cell)}
                  />
                )}
              </CellControlsContext.Provider>
              {/* Insert-between: a thin row that reveals an add menu on hover. */}
              <div className="group/ins flex h-4 items-center justify-center">
                <Menu
                  trigger={
                    <button
                      type="button"
                      aria-label={`Add a cell after cell ${i + 1}`}
                      className="flex h-4 items-center gap-1 rounded-full border border-border bg-bg-elevated px-2 text-2xs text-text-faint opacity-0 transition-opacity hover:text-text focus:opacity-100 group-hover/ins:opacity-100 cursor-pointer"
                    >
                      <PlusIcon className="h-2.5 w-2.5" /> Add
                    </button>
                  }
                  sections={addMenu(cell.id)}
                  align="center"
                />
              </div>
            </div>
          ))
        )}
      </div>

      {book.cells.length > 0 && (
        <footer className="flex shrink-0 items-center gap-2 border-t border-border-sub px-4 py-2">
          <Menu
            side="top"
            trigger={
              <Button size="sm" variant="ghost" icon={<PlusIcon className="ico-sm" />}>
                Add cell
              </Button>
            }
            sections={addMenu()}
          />
          <span className="ml-auto text-2xs text-text-faint">
            Shift+Enter runs a cell · {book.cells.length} cell{book.cells.length === 1 ? '' : 's'}
          </span>
        </footer>
      )}

      <ConfirmDialog
        open={pendingDelete !== null}
        title="Delete this cell?"
        message="The cell and its output are removed from the notebook."
        confirmLabel="Delete cell"
        onCancel={() => setPendingDelete(null)}
        onConfirm={(dontAskAgain) => {
          if (dontAskAgain) {
            try {
              localStorage.setItem(CONFIRM_DELETE_KEY, '1');
            } catch {
              /* storage unavailable */
            }
          }
          if (pendingDelete) onDeleteCell(pendingDelete);
          setPendingDelete(null);
        }}
      />
    </section>
  );
}

export default Scriptbook;
