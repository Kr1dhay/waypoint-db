import { useEffect, useMemo, useRef } from 'react';
import { Markdown } from '../Markdown';
import { LightningIcon } from '../icons';
import type { BookCell, BookSession, BookThreadPart, TraceCall } from '../../lib/agentMode';
import { cellNumber } from '../../lib/agentMode';
import { pickToolLabel } from '../../lib/toolLabels';

interface AgentThreadProps {
  session: BookSession;
  cells: BookCell[];
  // Whether *this* session's own turn is still in progress — see
  // AgentChat.tsx's busySessionId comparison. Only calls belonging to the
  // still-open turn (from the most recent 'ask' onward) get the "still
  // going" phrasing; older, already-finished turns always show 'done'
  // regardless.
  turnActive: boolean;
  onRevealCell: (cellId: string) => void;
}

// The chat is a summary of what the agent did; the scriptbook holds the
// actual work. Tool calls therefore render as one-line rows that point at the
// cell they produced rather than dumping arguments and output inline the way
// normal mode's ToolCallChip does.
function AgentThread({ session, cells, turnActive, onRevealCell }: AgentThreadProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);

  // Follow new output while the user is at the bottom; don't yank them back
  // if they've scrolled up to read.
  useEffect(() => {
    const el = scrollRef.current;
    if (el && stickToBottom.current) el.scrollTop = el.scrollHeight;
  }, [session.thread, turnActive]);

  if (session.thread.length === 0) {
    return (
      <div className="flex min-h-0 flex-1 flex-col justify-center overflow-y-auto px-6 py-8">
        <p className="m-0 text-sm font-medium text-text">Ask anything about your data</p>
        <p className="mt-1 mb-0 text-xs leading-relaxed text-text-faint">
          The AI writes the steps into the notebook on the right, so every answer can be checked and re-run.
        </p>
      </div>
    );
  }

  // Every part from the latest question onward belongs to the turn that's
  // still open (if any) — a call resolving individually doesn't mean the
  // turn is done, more calls (or a final reply) may still be coming, so it
  // shouldn't read as finished yet. Parts before that last question are
  // always from an already-completed turn.
  let lastAskIndex = -1;
  session.thread.forEach((part, i) => {
    if (part.type === 'ask') lastAskIndex = i;
  });

  return (
    <div
      ref={scrollRef}
      onScroll={(e) => {
        const el = e.currentTarget;
        stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
      }}
      className="flex-1 min-h-0 overflow-y-auto px-5 py-5 flex flex-col gap-4 items-start"
    >
      {session.thread.map((part, i) => (
        <div key={i} className="w-full max-w-[560px]">
          <ThreadPart part={part} cells={cells} pending={turnActive && i >= lastAskIndex} onRevealCell={onRevealCell} />
        </div>
      ))}
      {/* Shown from the instant a question is sent (useAgentMode's dispatch
          marks the notebook running before the request even reaches main)
          until the turn's 'done' — so there's never a silent gap while the
          model is thinking or between tool calls. Same dots as the chat
          panel (AgentPanel.tsx); reduced-motion handled in app.css. */}
      {turnActive && (
        <div className="flex items-center gap-1 h-3.5 pl-0.5" role="status" aria-label="Thinking">
          <span className="agent-thinking-dot" />
          <span className="agent-thinking-dot" />
          <span className="agent-thinking-dot" />
        </div>
      )}
    </div>
  );
}

function ThreadPart({
  part,
  cells,
  pending,
  onRevealCell,
}: {
  part: BookThreadPart;
  cells: BookCell[];
  pending: boolean;
  onRevealCell: (cellId: string) => void;
}) {
  switch (part.type) {
    case 'ask':
      return (
        <div className="ml-auto w-fit max-w-[90%] rounded-lg bg-surface-hi px-3 py-2 text-sm leading-relaxed text-text whitespace-pre-wrap">
          {part.text}
        </div>
      );

    case 'trace':
      return (
        <div className="text-xs text-text-faint leading-[1.9]">
          {part.lines.map((line, i) => (
            <div key={i}>
              {line.label} <span className="text-text-dim">{line.value}</span>
            </div>
          ))}
        </div>
      );

    case 'say':
      return (
        <Markdown className="text-text">{part.text}</Markdown>
      );

    case 'calls':
      return <CallsGroup calls={part.calls} cells={cells} pending={pending} onRevealCell={onRevealCell} />;

    case 'error':
      return (
        <div className="text-sm text-err border border-err/35 bg-err/8 rounded-md px-3 py-2">
          {part.message}
        </div>
      );

    default:
      return null;
  }
}

// A turn's consecutive tool calls arrive as one 'calls' part (see
// applyBookEvent's appendPart) — rendering each as its own permanent row
// is what used to turn a multi-step turn into a wall of ten stacked lines.
// One call renders directly, same as before; more than one collapses
// behind a single summary line (last call's label + a count), expandable
// to the full list — the same <details>/<summary> disclosure normal-mode
// chat's ToolCallChip uses for the equivalent "don't show everything by
// default" reason.
function CallsGroup({
  calls,
  cells,
  pending,
  onRevealCell,
}: {
  calls: TraceCall[];
  cells: BookCell[];
  pending: boolean;
  onRevealCell: (cellId: string) => void;
}) {
  if (calls.length === 1) {
    return <CallRow call={calls[0]} cells={cells} pending={pending} onRevealCell={onRevealCell} />;
  }

  const last = calls[calls.length - 1];

  return (
    <details className="rounded-md border border-border-sub bg-surface open:pb-1.5">
      <summary className="flex items-center gap-2 cursor-pointer select-none px-2.5 py-1.5">
        <LightningIcon className="ico-sm shrink-0 text-text-faint w-2.75 h-2.75" />
        <CallLabel call={last} pending={pending} />
        <span className="tabular text-xs text-text-faint">+{calls.length - 1} more</span>
      </summary>
      <div className="flex flex-col gap-1 px-1.5">
        {calls.map((call, i) => (
          <CallRow
            key={call.cellId ? call.cellId : `${call.toolName}-${i}`}
            call={call}
            cells={cells}
            pending={pending}
            onRevealCell={onRevealCell}
          />
        ))}
      </div>
    </details>
  );
}

function CallRow({
  call,
  cells,
  pending,
  onRevealCell,
}: {
  call: TraceCall;
  cells: BookCell[];
  pending: boolean;
  onRevealCell: (cellId: string) => void;
}) {
  const n = cellNumber(cells, call.cellId);
  return (
    <button
      className={`w-full flex items-center gap-2 text-left border rounded-md px-2.5 py-1.5 bg-surface cursor-pointer
        hover:border-accent-dim border-l-2 ${call.ok ? 'border-l-accent' : 'border-l-err'} border-border-sub`}
      onClick={() => onRevealCell(call.cellId)}
      title="Show this cell in the notebook"
    >
      <LightningIcon className="ico-sm shrink-0 text-text-faint w-2.75 h-2.75" />
      <CallLabel call={call} pending={pending} />
      <span className="text-xs text-text-faint truncate">{call.summary}</span>
      {n > 0 && (
        <span className="ml-auto shrink-0 tabular text-xs text-text-faint border border-border-sub rounded px-1.5">
          Cell {n}
        </span>
      )}
    </button>
  );
}

// Hides the raw tool name (chartLine, df_filter, derive_join, ...) behind
// the same friendly label pool normal-mode chat's ToolCallChip uses — see
// lib/toolLabels.ts. A call itself has already resolved by the time its row
// exists (no streaming 'running' phase per call — see runBookAgent's
// emission policy), but the *turn* it belongs to might not be: `pending`
// (from AgentThread's lastAskIndex check) says whether more is still
// expected from this turn, so a call that's individually done doesn't
// falsely read as the whole thing being finished. Once the turn's own
// 'done' event lands, pending flips false and every row in it — including
// ones rendered long before that point — switches to the 'done' phrasing.
// The variant itself is still memoized on the call (stable identity) so the
// specific wording doesn't change out from under that flip.
function CallLabel({ call, pending }: { call: TraceCall; pending: boolean }) {
  const label = useMemo(() => pickToolLabel(call.toolName), [call.toolName]);
  return <span className="text-xs font-medium text-ai shrink-0">{pending ? label.running : label.done}</span>;
}

export default AgentThread;
