import { createContext, useContext, type ReactNode } from 'react';
import { ArrowDown, ArrowUp } from 'lucide-react';
import { IconButton } from '../../ui/Button';
import { Badge } from '../../ui/misc';
import { TrashIcon } from '../../icons';

// Per-cell controls the notebook provides (move, delete), passed by context
// so each cell kind doesn't have to thread them through its own props.
export interface CellControls {
  onMoveUp?: () => void;
  onMoveDown?: () => void;
  onDelete?: () => void;
}
export const CellControlsContext = createContext<CellControls>({});

interface CellShellProps {
  index: number;
  kind: 'markdown' | 'sql' | 'tool' | 'chart' | 'python';
  kindLabel: string;
  by: string;
  status?: ReactNode;
  // Primary actions shown in the header (Run, Interrupt, …).
  actions?: ReactNode;
  highlighted?: boolean;
  // Edited (or something upstream was) since it last ran, so what's shown
  // no longer matches what's in scope.
  stale?: boolean;
  // Kept for callers that pass it directly; the context's wins when set.
  onDelete?: () => void;
  children: ReactNode;
}

// Colour carries meaning: violet = produced by an AI tool call (steps,
// charts), cobalt = database work (SQL), amber = Python code.
const KIND_TONE: Record<CellShellProps['kind'], 'neutral' | 'accent' | 'ai' | 'warn'> = {
  markdown: 'neutral',
  sql: 'accent',
  tool: 'ai',
  chart: 'ai',
  python: 'warn',
};

function CellShell({ index, kind, kindLabel, by, status, actions, highlighted, stale, onDelete, children }: CellShellProps) {
  const controls = useContext(CellControlsContext);
  const remove = controls.onDelete ?? onDelete;

  return (
    <div
      className={`group rounded-lg border overflow-hidden bg-bg-elevated transition-colors
        ${highlighted ? 'border-accent ring-2 ring-accent/20' : stale ? 'border-warn/45' : 'border-border-sub hover:border-border'}`}
    >
      <div className="flex items-center gap-2 h-8 pl-3 pr-1.5 border-b border-border-sub">
        <span className="tabular text-xs text-text-faint min-w-4" aria-label={`Cell ${index}`}>
          {index}
        </span>
        <Badge tone={KIND_TONE[kind]}>{kindLabel}</Badge>
        {status}
        {stale && (
          <span title="Edited since it last ran. Frames in scope still reflect the old version.">
            <Badge tone="warn">Edited, not re-run</Badge>
          </span>
        )}
        <span className="ml-auto truncate text-2xs text-text-faint">{by === 'agent' ? 'AI' : by === 'user' ? 'You' : by}</span>
        {actions && <div className="flex items-center gap-1">{actions}</div>}
        <div className="flex items-center opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity">
          {controls.onMoveUp && (
            <IconButton size="sm" label="Move cell up" icon={<ArrowUp className="ico-sm" />} onClick={controls.onMoveUp} />
          )}
          {controls.onMoveDown && (
            <IconButton size="sm" label="Move cell down" icon={<ArrowDown className="ico-sm" />} onClick={controls.onMoveDown} />
          )}
          {remove && (
            <IconButton
              size="sm"
              label="Delete cell"
              icon={<TrashIcon className="ico-sm" />}
              className="hover:!text-err"
              onClick={remove}
            />
          )}
        </div>
      </div>
      {children}
    </div>
  );
}

/** Small status line used by every cell kind. */
export function CellStatus({
  state,
  detail,
}: {
  state: 'idle' | 'running' | 'ok' | 'error' | 'awaiting' | 'rejected';
  detail?: string;
}) {
  switch (state) {
    case 'running':
      return <span className="text-xs text-text-dim">Running…</span>;
    case 'error':
      return <Badge tone="err">Failed</Badge>;
    case 'awaiting':
      return <Badge tone="warn">Needs approval</Badge>;
    case 'rejected':
      return <span className="text-xs text-text-faint">Declined, not run</span>;
    case 'ok':
      return (
        <Badge tone="ok">
          Ran{detail ? ` · ${detail}` : ''}
        </Badge>
      );
    default:
      return <span className="text-xs text-text-faint">Not run</span>;
  }
}

export default CellShell;
