import { useEffect, useMemo, useRef, useState } from 'react';
// The `core` build takes a pre-registered `echarts` instance as a prop
// instead of doing its own `import * as echarts from 'echarts'` internally
// (which is what the plain default export does) — see echartsTheme.ts's
// comment for why that matters for bundle size.
import ReactECharts from 'echarts-for-react/esm/core';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  SparkleIcon,
  PlusIcon,
  CheckIcon,
  CloseIcon,
  LightningIcon,
  SendIcon,
  CopyIcon,
  ImageIcon,
  TableViewIcon,
  ChatsIcon,
  EditIcon,
  TrashIcon,
} from './icons';
import type { ActiveAiModel, Chat } from '../lib/types';
import { AI_PROVIDER_LABEL } from '../lib/types';
import type { ChatMessage, ChatPart } from '../lib/ui';
import { buildEChartsOption } from '../lib/chartOptions';
import { chartTheme, echarts } from '../lib/echartsTheme';
import { useResolvedDark } from '../lib/useTheme';
import { csvEscape } from '../../../shared/csv';
import { pickToolLabel } from '../lib/toolLabels';
import { useCopyFlash } from '../lib/useCopyFlash';
import { useChartCopyActions } from '../lib/useChartCopyActions';
import ConfirmDialog from './ConfirmDialog';
import { Markdown } from './Markdown';
import { CodeEditor } from './CodeEditor';
import SqlApprovalBar from './agent/SqlApprovalBar';
import { Button, IconButton } from './ui/Button';
import { Tooltip } from './ui/Tooltip';
import { KeyIcon, StopIcon } from './icons';
import type { DeleteConfirmationType, SuppressedDeleteConfirmations } from '../lib/useDeleteConfirmations';

interface AgentPanelProps {
  // Global chat list + which one is currently shown — chats are independent
  // of the query tab strip (see App.tsx's chats/activeChatId state); this
  // panel just renders whichever one is active and offers a history popover
  // to switch/rename/delete among the rest.
  chats: Chat[];
  activeChatId: string | null;
  messages: ChatMessage[];
  thinking: boolean;
  // Sending while the chat is already busy (see App.tsx's sendOrQueue) still
  // lands here — the message is appended to `messages` immediately, under
  // whatever the agent is currently saying, and just has its actual
  // dispatch deferred until the in-flight turn finishes. This panel doesn't
  // need to know that happened; it always just hands the question off.
  onSend: (question: string) => void;
  // The human-in-the-loop gate the whole redesign is built around: the AI
  // never runs SQL on its own. The proposed SQL is auto-inserted into the
  // editor the moment it arrives — see App.tsx's auto-insert effect — so
  // this is a single decision: Accept runs exactly that statement; Reject
  // stops the turn outright, leaving the SQL in place, unrun.
  onAcceptSql: (toolCallId: string) => void;
  onRejectSql: (toolCallId: string) => void;
  // Same human-in-the-loop shape as onAcceptSql/onRejectSql, for the
  // proposeTransfer tool's card below — unlike SQL, accept doesn't run
  // anything client-side; main runs the whole batched copy itself and
  // streams progress back into this same card (see App.tsx's
  // handleAcceptTransfer).
  onAcceptTransfer: (toolCallId: string) => void;
  onRejectTransfer: (toolCallId: string) => void;
  onNewChat: () => void;
  // The active chat's "Share results with AI" setting (Chat.shareResultsWithAi).
  // Editable only while the chat is an unsent draft; once its first message
  // creates the chat it's locked, and changing it means starting a new chat.
  shareResultsWithAi: boolean;
  shareResultsLocked: boolean;
  onToggleShareResultsWithAi: () => void;
  // Stop the active chat's in-flight AI turn.
  onStop: () => void;
  onOpenAiSettings: () => void;
  onSelectChat: (id: string) => void;
  onRenameChat: (id: string, title: string) => void;
  onDeleteChat: (id: string) => void;
  suppressedDeleteConfirmations: SuppressedDeleteConfirmations;
  onSetDeleteConfirmationSuppressed: (type: DeleteConfirmationType, suppressed: boolean) => void;
}

// A single df_* (or other) tool call, rendered as a compact, expandable
// line — this is what makes "every tool call visible in real time" true:
// each one lands here the instant its 'tool-call'/'tool-result' event
// arrives, not just in a post-hoc summary. The raw tool name/payload stays
// available on expand for debugging, but the collapsed summary only ever
// shows one of the vague friendly labels — never the raw tool name. The
// choice is randomized per tool call but memoized on toolCallId so it
// doesn't change caption mid-flight when 'running' flips to 'done'.
function ToolCallChip({ part }: { part: Extract<ChatPart, { type: 'tool' }> }) {
  const label = useMemo(
    () => pickToolLabel(part.toolName),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [part.toolCallId, part.toolName],
  );
  return (
    <details className="rounded-md border border-border-sub bg-bg-inset px-2 py-1.5 open:pb-2" title={part.toolName}>
      <summary className="flex items-center gap-1.5 cursor-pointer text-xs text-text-dim select-none">
        <LightningIcon className="ico-sm w-2.75 h-2.75 text-ai" />
        <span>{part.status === 'running' ? label.running : label.done}</span>
      </summary>
      <div className="mt-1.5 space-y-1 font-mono text-2xs leading-snug text-text-faint">
        {part.input !== undefined && (
          <div className="break-all">
            <span className="text-text-dim">input </span>
            {JSON.stringify(part.input)}
          </div>
        )}
        {part.output !== undefined && (
          <div className="break-all">
            <span className="text-text-dim">output </span>
            {JSON.stringify(part.output)}
          </div>
        )}
      </div>
    </details>
  );
}

function SqlProposalCard({
  part,
  onAccept,
  onReject,
}: {
  part: Extract<ChatPart, { type: 'sql-proposal' }>;
  onAccept: () => void;
  onReject: () => void;
}) {
  const pending = part.status === 'pending';
  const statusText =
    part.status === 'rejected'
      ? 'Declined. Left in the editor, not run.'
      : part.status === 'blocked'
        ? `${part.blockedReason} Left in the editor, not run.`
        : part.status === 'executed' && part.result
          ? `Ran · ${part.result.rowCount.toLocaleString()} row(s) · ${part.result.elapsedMs.toLocaleString()} ms`
          : null;

  return (
    <div className={`overflow-hidden rounded-lg border bg-bg ${pending ? 'border-ai/50' : 'border-border-sub'}`}>
      <div className="flex items-center gap-2 border-b border-border-sub px-3 py-1.5">
        <span className="flex-1 text-xs font-medium text-text-dim">
          {pending ? 'Proposed query · also placed in the editor' : 'Proposed query'}
        </span>
        {part.target === 'secondary' && (
          <span className="text-xs text-secondary" title="Runs against Connection B">
            Connection B
          </span>
        )}
      </div>
      {part.explanation && <div className="px-3 pt-2 text-sm text-text-dim">{part.explanation}</div>}
      <div className="bg-bg-inset/60 mt-1">
        <CodeEditor language="sql" value={part.sql} readOnly />
      </div>
      {statusText && (
        <div className={`px-3 py-1.5 text-xs ${part.status === 'blocked' ? 'text-err' : 'text-text-faint'}`}>{statusText}</div>
      )}
      {pending && (
        <SqlApprovalBar
          readOnly={part.readOnly}
          reason={part.readOnly ? 'Read-only. Runs in the editor tab.' : 'This could change data. Check it carefully.'}
          onApprove={onAccept}
          onReject={onReject}
        />
      )}
    </div>
  );
}

function TransferProposalCard({
  part,
  onAccept,
  onReject,
}: {
  part: Extract<ChatPart, { type: 'transfer-proposal' }>;
  onAccept: () => void;
  onReject: () => void;
}) {
  const pending = part.status === 'pending';
  const running = part.status === 'running';

  const headerLabel =
    pending ? 'Proposed transfer — needs your decision'
    : part.status === 'rejected' ? 'Proposed transfer — rejected'
    : running ? 'Transfer in progress…'
    : 'Proposed transfer';

  const progressPct =
    running && part.totalRows ? Math.min(100, ((part.rowsCopied ?? 0) / Math.max(part.totalRows, 1)) * 100) : null;

  return (
    <div className="mt-2 border border-secondary/40 rounded-md overflow-hidden bg-bg-inset">
      <div className="flex items-center gap-2 px-2.5 py-1 bg-secondary/10 border-b border-secondary/30">
        <span className="micro text-secondary flex-1">{headerLabel}</span>
        {part.createTableIfNotExists && <span className="text-xs text-text-faint">May create the table</span>}
      </div>

      {part.explanation && <div className="px-3 pt-2 text-xs text-text-dim">{part.explanation}</div>}

      <div className="px-3 py-2 font-mono text-xs leading-[1.55]">
        {part.sourceTable} <span className="text-text-faint">→</span> {part.destTable}
        {part.whereClause && <div className="text-text-faint mt-0.5">WHERE {part.whereClause}</div>}
      </div>

      {part.status === 'rejected' && (
        <div className="px-3 pb-2 text-xs text-text-faint">Declined — nothing was copied.</div>
      )}

      {running && (
        <div className="px-3 pb-2">
          <div className="h-1.5 rounded-full bg-bg-elevated overflow-hidden">
            <div
              className="h-full bg-secondary transition-[width]"
              style={{ width: progressPct !== null ? `${progressPct}%` : '100%' }}
            />
          </div>
          <p className="m-0 mt-1 text-xs text-text-faint">
            {(part.rowsCopied ?? 0).toLocaleString()}
            {part.totalRows !== null && part.totalRows !== undefined ? ` / ${part.totalRows.toLocaleString()}` : ''} rows
            copied…
          </p>
        </div>
      )}

      {part.status === 'done' && (
        <div className="px-3 pb-2 text-xs text-text-faint">Copied {(part.rowsCopied ?? 0).toLocaleString()} row(s).</div>
      )}

      {pending && (
        <div className="flex gap-2 px-2.5 py-2 border-t border-border-sub">
          <button
            className="flex-1 flex items-center justify-center gap-1.5 p-1.5 rounded text-xs font-medium cursor-pointer border border-border bg-surface text-text-dim hover:text-text hover:border-accent-dim"
            onClick={onReject}
          >
            <CloseIcon className="ico-sm w-3 h-3" />
            Reject
          </button>
          <button
            className="flex-1 flex items-center justify-center gap-1.5 p-1.5 rounded text-xs font-semibold cursor-pointer bg-secondary text-on-accent border border-secondary enabled:hover:brightness-[1.08]"
            onClick={onAccept}
          >
            <CheckIcon className="ico-sm w-3 h-3" />
            Accept
          </button>
        </div>
      )}
    </div>
  );
}

// Renders a ChartSpec (src/shared/agent-types.ts) via ECharts. Copy-as-image
// reads the chart straight off its own canvas (getDataURL) rather than
// screenshotting the window, so it's exact regardless of what's layered
// around it; copy-as-data is the underlying points, for pasting into a
// spreadsheet. Both are just alternate views of the same ChartSpec — nothing
// here depends on which of the five chart tools produced it.

function ChartCard({ part }: { part: Extract<ChatPart, { type: 'chart' }> }) {
  const chartRef = useRef<InstanceType<typeof ReactECharts> | null>(null);
  const chartThemeName = chartTheme(useResolvedDark()).name;
  const [showTable, setShowTable] = useState(false);
  const { chart } = part;
  const { copyStatus, copyImage, copyData } = useChartCopyActions(chart, chartRef);
  // Without this, an unrelated state change in this same component (e.g.
  // copyStatus flipping to 'copied' after a copy click) rebuilds the whole
  // ECharts option object even though `chart` itself hasn't changed.
  const chartOption = useMemo(() => buildEChartsOption(chart), [chart]);

  return (
    <div className="mt-2 border border-ai-dim rounded-md overflow-hidden bg-bg-inset">
      <div className="flex items-center gap-2 px-2.5 py-1 bg-ai/9 border-b border-ai-dim">
        <span className="micro text-ai flex-1">{chart.title}</span>
        <button
          className="text-text-faint cursor-pointer bg-transparent border-0 p-0.5 hover:text-text"
          title={showTable ? 'Show chart' : 'Show data'}
          onClick={() => setShowTable((v) => !v)}
        >
          <TableViewIcon className="ico-sm w-3 h-3" />
        </button>
        <button
          className="text-text-faint cursor-pointer bg-transparent border-0 p-0.5 hover:text-text"
          title="Copy image" aria-label="Copy image"
          onClick={copyImage}
        >
          <ImageIcon className="ico-sm w-3 h-3" />
        </button>
        <button
          className="text-text-faint cursor-pointer bg-transparent border-0 p-0.5 hover:text-text"
          title="Copy data" aria-label="Copy data"
          onClick={copyData}
        >
          <CopyIcon className="ico-sm w-3 h-3" />
        </button>
        {copyStatus === 'copied' && <span className="text-2xs text-ok">Copied</span>}
      </div>

      {showTable ? (
        <div className="max-h-60 overflow-auto px-3 py-2 font-mono text-2xs leading-snug text-text-dim">
          {chart.series.map((s) => (
            <div key={s.name} className="mb-2 last:mb-0">
              {chart.series.length > 1 && <div className="text-text-faint mb-0.5">{s.name}</div>}
              {s.data.map((p, i) => (
                <div key={i} className="flex gap-3">
                  <span className="text-text-faint">{p.x}</span>
                  <span>{p.y}</span>
                </div>
              ))}
            </div>
          ))}
        </div>
      ) : (
        <ReactECharts
          ref={chartRef}
          echarts={echarts}
          theme={chartThemeName}
          option={chartOption}
          style={{ height: 240, width: '100%' }}
          opts={{ renderer: 'canvas' }}
        />
      )}

      {chart.truncated && (
        <div className="px-3 pb-2 text-2xs text-text-faint border-t border-border-sub pt-1.5">
          Showing a sample — {chart.totalPoints?.toLocaleString()} total points, capped for display.
        </div>
      )}
    </div>
  );
}

// Renders a TableSpec (src/shared/agent-types.ts) with the same virtualized
// <table class="rt"> approach the main results grid uses (ResultsPanel.tsx)
// — reused rather than a new table library, so a table of any row count
// renders at the same cost the results grid already proved out, and looks
// like the same app. Read-only: no sort/filter, unlike the results grid —
// this is a snapshot the AI produced, not something to keep querying.
function TableCard({ part }: { part: Extract<ChatPart, { type: 'table' }> }) {
  const { table } = part;
  const { copyStatus, flash } = useCopyFlash();
  const scrollRef = useRef<HTMLDivElement>(null);
  const rowVirtualizer = useVirtualizer({
    count: table.rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 25,
    overscan: 20,
  });
  const virtualRows = rowVirtualizer.getVirtualItems();
  const paddingTop = virtualRows.length > 0 ? virtualRows[0].start : 0;
  const paddingBottom =
    virtualRows.length > 0 ? rowVirtualizer.getTotalSize() - virtualRows[virtualRows.length - 1].end : 0;

  const copyData = async () => {
    const csv = [table.columns.join(','), ...table.rows.map((row) => row.map(csvEscape).join(','))].join('\n');
    await navigator.clipboard.writeText(csv);
    flash();
  };

  return (
    <div className="mt-2 border border-ai-dim rounded-md overflow-hidden bg-bg-inset">
      <div className="flex items-center gap-2 px-2.5 py-1 bg-ai/9 border-b border-ai-dim">
        <span className="micro text-ai flex-1">{table.title}</span>
        <button
          className="text-text-faint cursor-pointer bg-transparent border-0 p-0.5 hover:text-text"
          title="Copy as CSV" aria-label="Copy as CSV"
          onClick={copyData}
        >
          <CopyIcon className="ico-sm w-3 h-3" />
        </button>
        {copyStatus === 'copied' && <span className="text-2xs text-ok">Copied</span>}
      </div>

      <div ref={scrollRef} className="max-h-60 overflow-auto">
        <table className="rt">
          <thead>
            <tr>
              <th className="rn" />
              {table.columns.map((col) => (
                <th key={col}>{col}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {table.rows.length === 0 ? (
              <tr>
                <td className="rn" />
                <td colSpan={table.columns.length} className="text-text-faint italic">
                  0 rows
                </td>
              </tr>
            ) : (
              <>
                {paddingTop > 0 && (
                  <tr aria-hidden>
                    <td colSpan={table.columns.length + 1} style={{ height: paddingTop, padding: 0, border: 0 }} />
                  </tr>
                )}
                {virtualRows.map((virtualRow) => {
                  const row = table.rows[virtualRow.index];
                  return (
                    <tr key={virtualRow.index} data-index={virtualRow.index} ref={rowVirtualizer.measureElement}>
                      <td className="rn">{virtualRow.index + 1}</td>
                      {row.map((cell, c) => (
                        <td key={c} className={typeof cell === 'number' ? 'text-num' : undefined}>
                          {cell === null ? <span className="text-text-faint italic">NULL</span> : String(cell)}
                        </td>
                      ))}
                    </tr>
                  );
                })}
                {paddingBottom > 0 && (
                  <tr aria-hidden>
                    <td colSpan={table.columns.length + 1} style={{ height: paddingBottom, padding: 0, border: 0 }} />
                  </tr>
                )}
              </>
            )}
          </tbody>
        </table>
      </div>

      {table.truncated && (
        <div className="px-3 py-1.5 text-2xs text-text-faint border-t border-border-sub">
          Showing {table.rows.length.toLocaleString()} of {table.totalRows?.toLocaleString()} rows — capped for display.
        </div>
      )}
    </div>
  );
}

function AgentMessage({
  message,
  onAcceptSql,
  onRejectSql,
  onAcceptTransfer,
  onRejectTransfer,
  streaming = false,
}: {
  message: ChatMessage;
  onAcceptSql: (toolCallId: string) => void;
  onRejectSql: (toolCallId: string) => void;
  onAcceptTransfer: (toolCallId: string) => void;
  onRejectTransfer: (toolCallId: string) => void;
  // True only for the single agent message currently being generated — the
  // one header above covers both the streamed-so-far content and the pulse
  // for what's still coming, instead of a second "Agent" block underneath.
  streaming?: boolean;
}) {
  return (
    <div className="max-w-full">
      <div className="flex items-center gap-1.5 mb-1">
        <span className="w-4 h-4 rounded bg-ai/15 text-ai grid place-items-center">
          <SparkleIcon className="w-3 h-3" />
        </span>
        <span className="text-xs font-semibold text-text-dim">AI</span>
      </div>
      <div className="space-y-2">
        {(message.parts ?? []).map((part, i) => {
          switch (part.type) {
            case 'text':
              return part.text ? (
                <Markdown key={i} className="text-text">
                  {part.text}
                </Markdown>
              ) : null;
            case 'tool':
              return <ToolCallChip key={part.toolCallId} part={part} />;
            case 'sql-proposal':
              return (
                <SqlProposalCard
                  key={part.toolCallId}
                  part={part}
                  onAccept={() => onAcceptSql(part.toolCallId)}
                  onReject={() => onRejectSql(part.toolCallId)}
                />
              );
            case 'transfer-proposal':
              return (
                <TransferProposalCard
                  key={part.toolCallId}
                  part={part}
                  onAccept={() => onAcceptTransfer(part.toolCallId)}
                  onReject={() => onRejectTransfer(part.toolCallId)}
                />
              );
            case 'chart':
              return <ChartCard key={part.toolCallId} part={part} />;
            case 'table':
              return <TableCard key={part.toolCallId} part={part} />;
            case 'error':
              return (
                <div key={i} className="rounded-md border border-err/35 bg-err/8 px-3 py-2 text-sm text-err">
                  {part.message}
                </div>
              );
            default:
              return null;
          }
        })}
        {streaming && (
          <div className="flex items-center gap-1 h-3.5 pl-0.5" role="status" aria-label="Thinking">
            <span className="agent-thinking-dot" />
            <span className="agent-thinking-dot" />
            <span className="agent-thinking-dot" />
          </div>
        )}
      </div>
    </div>
  );
}

function timeAgo(iso: string): string {
  const minutes = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

// Chat switcher/history, modeled directly on ResultsPanel.tsx's
// FilterPopover (same outside-click-close + positioning convention) and the
// saved-queries list row (ResultsPanel.tsx's 'saved' tab) for each row's
// click-to-select / hover-reveal-actions shape. No generic Dropdown/Menu
// component exists in this codebase to reuse instead — FilterPopover itself
// isn't shared/generic either, so this follows the same "copy the shape
// inline" precedent rather than introducing one for a single call site.
function ChatHistoryPopover({
  chats,
  activeChatId,
  anchorRef,
  onSelect,
  onRename,
  onDelete,
  onClose,
  suppressedDeleteConfirmations,
  onSetDeleteConfirmationSuppressed,
}: {
  chats: Chat[];
  activeChatId: string | null;
  // The toggle button that opens this popover — excluded from the
  // outside-click check below, otherwise clicking it again to close the
  // popover fires this effect's mousedown handler first (closing it), then
  // the button's own onClick toggle immediately reopens it: net effect,
  // clicking the button while open did nothing, and only a click elsewhere
  // ever closed it.
  anchorRef: React.RefObject<HTMLElement | null>;
  onSelect: (id: string) => void;
  onRename: (id: string, title: string) => void;
  onDelete: (id: string) => void;
  onClose: () => void;
  suppressedDeleteConfirmations: SuppressedDeleteConfirmations;
  onSetDeleteConfirmationSuppressed: (type: DeleteConfirmationType, suppressed: boolean) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editValue, setEditValue] = useState('');
  const [pendingDelete, setPendingDelete] = useState<Chat | null>(null);

  useEffect(() => {
    const handleMouseDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (ref.current?.contains(target)) return;
      if (anchorRef.current?.contains(target)) return;
      onClose();
    };
    document.addEventListener('mousedown', handleMouseDown);
    return () => document.removeEventListener('mousedown', handleMouseDown);
  }, [onClose, anchorRef]);

  const commitEdit = () => {
    const title = editValue.trim();
    if (editingId && title) onRename(editingId, title);
    setEditingId(null);
  };

  return (
    <div
      ref={ref}
      className="absolute top-full right-3 left-3 mt-1 z-20 max-h-96 overflow-y-auto rounded-md border border-border bg-bg-elevated shadow-lg p-2 flex flex-col gap-1.5"
      onClick={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
    >
      <span className="text-2xs text-text-faint truncate px-1">Chat history</span>
      {chats.length === 0 ? (
        <div className="text-text-faint text-xs px-1 py-2">No past chats yet.</div>
      ) : (
        chats.map((chat) => (
          <div
            key={chat.id}
            className={`group rounded-md border px-2.5 py-1.5 cursor-pointer
              ${
                chat.id === activeChatId
                  ? 'bg-accent/14 border-border-sub shadow-[inset_2px_0_0_var(--color-accent)]'
                  : 'border-transparent hover:border-border-sub hover:bg-bg-inset'
              }`}
            title="Click to switch to this chat"
            onClick={() => {
              onSelect(chat.id);
              onClose();
            }}
          >
            <div className="flex items-center justify-between gap-2">
              {editingId === chat.id ? (
                <input
                  autoFocus
                  className="flex-1 min-w-0 bg-transparent border border-ai-dim rounded px-1 text-xs text-text outline-none"
                  value={editValue}
                  onClick={(e) => e.stopPropagation()}
                  onChange={(e) => setEditValue(e.currentTarget.value)}
                  onBlur={commitEdit}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      commitEdit();
                    }
                    if (e.key === 'Escape') setEditingId(null);
                  }}
                />
              ) : (
                <span className="text-xs font-medium text-text truncate">{chat.title}</span>
              )}
              <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 shrink-0">
                <button
                  className="text-text-faint bg-transparent border-0 p-0.5 rounded grid place-items-center hover:text-text hover:bg-accent/10"
                  title="Rename chat" aria-label="Rename chat"
                  onClick={(e) => {
                    e.stopPropagation();
                    setEditingId(chat.id);
                    setEditValue(chat.title);
                  }}
                >
                  <EditIcon className="ico-sm" />
                </button>
                <button
                  className="text-text-faint bg-transparent border-0 p-0.5 rounded grid place-items-center hover:text-err hover:bg-err/10"
                  title="Delete chat" aria-label="Delete chat"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (suppressedDeleteConfirmations.chat) {
                      onDelete(chat.id);
                      return;
                    }
                    setPendingDelete(chat);
                  }}
                >
                  <TrashIcon className="ico-sm" />
                </button>
              </div>
            </div>
            <div className="mt-0.5 tabular text-2xs text-text-faint">{timeAgo(chat.updatedAt)}</div>
          </div>
        ))
      )}

      <ConfirmDialog
        open={pendingDelete !== null}
        title="Delete chat"
        message={`Delete "${pendingDelete?.title ?? ''}"? This can't be undone.`}
        onCancel={() => setPendingDelete(null)}
        onConfirm={(dontAskAgain) => {
          if (dontAskAgain) onSetDeleteConfirmationSuppressed('chat', true);
          if (pendingDelete) onDelete(pendingDelete.id);
          setPendingDelete(null);
        }}
      />
    </div>
  );
}

// Per-chat "Share results with AI" switch. aria-disabled rather than
// disabled once locked: a disabled button gets no pointer events, so the
// tooltip explaining *why* it's locked would never show.
function ShareResultsPill({ shared, locked, onToggle }: { shared: boolean; locked: boolean; onToggle: () => void }) {
  const tip = locked
    ? `Results ${shared ? 'are' : 'aren\u2019t'} shared with the AI in this chat. Start a new chat to change it.`
    : shared
      ? 'The AI will see query result values in this chat. Fixed once you send the first message.'
      : 'The AI will only see row counts and column names in this chat. Fixed once you send the first message.';
  return (
    <Tooltip content={<span className="max-w-[220px]">{tip}</span>} side="top">
      <button
        type="button"
        role="switch"
        aria-checked={shared}
        aria-disabled={locked}
        aria-label="Share results with AI"
        onClick={locked ? undefined : onToggle}
        className={`shrink-0 flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs bg-transparent
          ${shared ? 'text-ok border-ok/35' : 'text-text-faint border-border-sub'}
          ${locked ? 'opacity-70 cursor-default' : 'cursor-pointer hover:bg-surface'}`}
      >
        <span className={`w-1.5 h-1.5 rounded-full ${shared ? 'bg-ok' : 'bg-text-faint'}`} />
        {shared ? 'Sharing results' : 'Results private'}
      </button>
    </Tooltip>
  );
}

function AgentPanel({
  chats,
  activeChatId,
  messages,
  thinking,
  onSend,
  onAcceptSql,
  onRejectSql,
  onAcceptTransfer,
  onRejectTransfer,
  onNewChat,
  shareResultsWithAi,
  shareResultsLocked,
  onToggleShareResultsWithAi,
  onStop,
  onOpenAiSettings,
  onSelectChat,
  onRenameChat,
  onDeleteChat,
  suppressedDeleteConfirmations,
  onSetDeleteConfirmationSuppressed,
}: AgentPanelProps) {
  const [historyOpen, setHistoryOpen] = useState(false);
  const historyButtonRef = useRef<HTMLButtonElement>(null);
  const [draft, setDraft] = useState('');
  // null = still checking. Kept live by ai:settingsChanged.
  const [activeModel, setActiveModel] = useState<ActiveAiModel | null>(null);

  useEffect(() => {
    let cancelled = false;
    window.api.ai
      .getActiveModel()
      .then((model) => {
        if (!cancelled) setActiveModel(model);
      })
      .catch(() => {});
    const off = window.api.ai.onSettingsChanged((view) => setActiveModel(view.active));
    return () => {
      cancelled = true;
      off();
    };
  }, []);

  // Follow new output while the user is at the bottom of the thread.
  const threadRef = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);
  useEffect(() => {
    const el = threadRef.current;
    if (el && stickToBottom.current) el.scrollTop = el.scrollHeight;
  }, [messages, thinking]);

  // No longer gated on thinking/awaitingApproval — sending while the chat
  // is busy is exactly what queues a message (see App.tsx's sendOrQueue)
  // instead of dispatching it immediately. This panel doesn't need to know
  // which of those happened; it just always hands the question off.
  const send = () => {
    const q = draft.trim();
    if (!q) return;
    onSend(q);
    setDraft('');
  };

  // The streaming/thinking indicator belongs on the last *agent* message,
  // not just the last message overall — a message sent while busy (see
  // sendOrQueue) lands after the in-progress agent reply in this array, so
  // "last message" alone would incorrectly move the dots onto that queued
  // user bubble instead of leaving them on the reply still being generated.
  const lastAgentMessageIndex = messages.reduce((acc, m, i) => (m.role === 'agent' ? i : acc), -1);

  return (
    <div className="bg-bg-elevated border-l border-border-sub flex flex-col min-w-0 min-h-0 h-full overflow-hidden">

      {/* Header — relative so the history popover below can anchor to the
          panel's own width (left-3/right-3) instead of the button's, which
          is far narrower than the popover and clipped the rest of it
          against the panel's overflow-hidden ancestor in App.tsx. */}
      <div className="relative flex items-center gap-2 px-3 py-2 border-b border-border-sub">
        <span className="flex-1 flex items-center gap-2 text-sm font-semibold">
          <SparkleIcon className="ico-sm text-ai" />
          AI
        </span>
        <IconButton
          ref={historyButtonRef}
          size="sm"
          label="Chat history"
          icon={<ChatsIcon className="ico-sm" />}
          onClick={() => setHistoryOpen((v) => !v)}
        />
        {historyOpen && (
          <ChatHistoryPopover
            chats={chats}
            activeChatId={activeChatId}
            anchorRef={historyButtonRef}
            onSelect={onSelectChat}
            onRename={onRenameChat}
            onDelete={onDeleteChat}
            onClose={() => setHistoryOpen(false)}
            suppressedDeleteConfirmations={suppressedDeleteConfirmations}
            onSetDeleteConfirmationSuppressed={onSetDeleteConfirmationSuppressed}
          />
        )}
        <IconButton size="sm" label="New chat" icon={<PlusIcon className="ico-sm" />} onClick={onNewChat} />
      </div>

      {/* Message thread */}
      <div
        ref={threadRef}
        onScroll={(e) => {
          const el = e.currentTarget;
          stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
        }}
        className="flex-1 min-h-0 overflow-y-auto px-3 pt-3 pb-1 flex flex-col gap-4"
      >
        {messages.length === 0 && (
          <div className="flex-1 flex flex-col items-center justify-center gap-3 text-center px-4">
            <span className="w-8 h-8 rounded-lg bg-ai/15 border border-ai-dim grid place-items-center">
              <SparkleIcon className="ico w-3.75 h-3.75 text-ai" />
            </span>
            <p className="m-0 text-sm font-medium text-text">Ask about your data</p>
            <p className="m-0 text-text-faint text-xs max-w-[240px]">
              Describe what you want to know. The AI proposes a query, and nothing runs until you approve it.
            </p>
          </div>
        )}
        {messages.map((m, i) =>
          m.role === 'user' ? (
            <div
              key={m.id}
              className="self-end max-w-[92%] bg-surface-hi rounded-lg px-3 py-2 text-sm whitespace-pre-wrap"
            >
              {m.text}
            </div>
          ) : (
            <AgentMessage
              key={m.id}
              message={m}
              onAcceptSql={onAcceptSql}
              onRejectSql={onRejectSql}
              onAcceptTransfer={onAcceptTransfer}
              onRejectTransfer={onRejectTransfer}
              streaming={thinking && i === lastAgentMessageIndex}
            />
          ),
        )}
      </div>

      {/* Composer */}
      {activeModel && !activeModel.configured ? (
        <div className="m-3 flex flex-col items-start gap-2 rounded-lg border border-border bg-bg p-3">
          <p className="m-0 text-sm text-text">Connect an AI provider to start.</p>
          <p className="m-0 text-xs text-text-faint">
            Add an API key for Anthropic, OpenAI, Google Gemini or OpenRouter. It stays on this computer.
          </p>
          <Button size="sm" variant="primary" icon={<KeyIcon className="ico-sm" />} onClick={onOpenAiSettings}>
            Add API key
          </Button>
        </div>
      ) : (
        <div className="px-3 pb-3 pt-2">
          <div className="rounded-lg border border-border bg-bg focus-within:border-ai/60 transition-colors">
            <textarea
              rows={3}
              aria-label="Message"
              placeholder={thinking ? 'Working on it. New messages will be queued…' : 'Ask about your data…'}
              value={draft}
              className="block w-full resize-none border-0 outline-none bg-transparent px-3 pt-2.5 text-text text-sm leading-relaxed placeholder:text-text-faint"
              onChange={(e) => setDraft(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  send();
                }
              }}
            />
            <div className="flex items-center gap-2 px-2 pb-2">
              <button
                type="button"
                onClick={onOpenAiSettings}
                className="min-w-0 max-w-[180px] truncate rounded-md border-0 bg-transparent px-1.5 py-1 text-xs text-text-faint hover:bg-surface hover:text-text cursor-pointer"
                title="Change model in Settings → AI" aria-label="Change model in Settings → AI"
              >
                {activeModel ? `${AI_PROVIDER_LABEL[activeModel.providerId]} · ${activeModel.label}` : '…'}
              </button>
              <ShareResultsPill
                shared={shareResultsWithAi}
                locked={shareResultsLocked}
                onToggle={onToggleShareResultsWithAi}
              />
              <div className="ml-auto flex items-center gap-1.5">
                {thinking && (
                  <Button size="sm" variant="ghost" icon={<StopIcon className="ico-sm" />} onClick={onStop}>
                    Stop
                  </Button>
                )}
                <IconButton
                  label={thinking ? 'Queue message' : 'Send'}
                  shortcut="Enter"
                  icon={<SendIcon className="ico-sm" />}
                  disabled={!draft.trim()}
                  onClick={send}
                  className={draft.trim() ? '!bg-ai !text-on-accent hover:brightness-110' : ''}
                />
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default AgentPanel;
