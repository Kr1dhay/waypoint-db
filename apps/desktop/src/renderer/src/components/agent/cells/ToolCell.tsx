import CellShell, { CellStatus } from './CellShell';
import { Button } from '../../ui/Button';
import OpBlock from './OpBlock';
import { PlayIcon } from '../../icons';
import { isOpComplete, opLabel, opSummary } from '../../../../../shared/opCatalog';
import { frameLabel } from '../../../lib/agentMode';
import type { DataframeRef, ToolCell as ToolCellType } from '../../../lib/agentMode';

// A tool cell is one Polars operation. It used to render the tool's internal
// name and a row of stringified arguments; it now renders as an editable
// block driven by shared/opCatalog.ts — "Polars · left join", with the
// operands as dropdowns over the frames and columns actually in scope.
//
// There is still no code here, because there is still no code: the agent
// cannot write free-form nodejs-polars, and neither can the user. Changing a
// block changes *arguments to a named operation*, which is the same
// guarantee the lock note has always made — the difference is only that the
// user can now make those changes too.
interface ToolCellProps {
  cell: ToolCellType;
  index: number;
  frames: DataframeRef[];
  onChangeInput: (key: string, value: unknown) => void;
  onRun: () => void;
  onDelete: () => void;
  busy: boolean;
}

function ToolCell({ cell, index, frames, onChangeInput, onRun, onDelete, busy }: ToolCellProps) {
  const complete = isOpComplete(cell.toolName, cell.input);

  return (
    <CellShell
      index={index}
      kind="tool"
      kindLabel={opLabel(cell.toolName, cell.input)}
      by={cell.author}
      stale={cell.stale}
      onDelete={onDelete}
      status={<CellStatus state={cell.status} />}
      actions={
        <Button
          size="sm"
          variant="ghost"
          icon={<PlayIcon className="ico-sm" />}
          title={complete ? 'Run this step and rebuild its frame' : 'Fill in every required field first'}
          disabled={!complete || busy || cell.status === 'running'}
          onClick={onRun}
        >
          Run
        </Button>
      }
    >
      <OpBlock
        toolName={cell.toolName}
        input={cell.input}
        frames={frames}
        onChange={onChangeInput}
        disabled={busy || cell.status === 'running'}
      />

      {cell.status === 'error' && cell.error && (
        <div className="px-3.5 pb-2 text-xs text-err">{cell.error}</div>
      )}

      <div className="flex items-center gap-2 px-3.5 pb-2.5 text-xs text-text-faint">
        <span className="truncate">{complete ? opSummary(cell.toolName, cell.input) : 'Choose the inputs above, then run.'}</span>
        {cell.emits && (
          <span className="ml-auto shrink-0 inline-flex items-center gap-1.5 rounded border border-accent/30 bg-accent/10 px-1.5 font-mono text-accent">
            {cell.emits.name} · {frameLabel(cell.emits)}
          </span>
        )}
      </div>
    </CellShell>
  );
}

export default ToolCell;
