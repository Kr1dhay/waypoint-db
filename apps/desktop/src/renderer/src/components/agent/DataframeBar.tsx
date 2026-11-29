import type { DataframeRef } from '../../lib/agentMode';
import { frameLabel } from '../../lib/agentMode';

// What the agent currently has in memory. Agent mode holds several named
// frames at once and operates across them — the departure from normal mode,
// where src/main/ai/dataframe.ts keeps exactly one unnamed frame that every
// approved query overwrites. Showing them here is what makes "join churned
// with breaches" legible as an instruction.
function DataframeBar({ frames }: { frames: DataframeRef[] }) {
  return (
    <div className="flex items-center gap-2 px-4 py-2 border-b border-border-sub bg-bg-elevated overflow-x-auto">
      <span className="micro shrink-0">In scope</span>

      {frames.length === 0 ? (
        <span className="text-xs text-text-faint">No dataframes in scope. A SQL cell emits the first one.</span>
      ) : (
        <>
          {frames.map((frame) => (
            <div
              key={frame.name}
              className={`flex items-baseline gap-1.5 rounded-md px-2 py-1 shrink-0 border
                ${frame.fresh
                  ? 'border-accent-dim bg-accent/14'
                  : 'border-border-sub bg-surface'}`}
              title={frame.fresh ? 'Emitted by the most recent cell' : undefined}
            >
              <span className="font-mono text-xs font-medium text-accent">{frame.name}</span>
              <span className="tabular text-xs text-text-faint">{frameLabel(frame)}</span>
            </div>
          ))}
          <span className="ml-auto pl-3 tabular text-xs text-text-faint shrink-0">
            {frames.length} frame{frames.length === 1 ? '' : 's'}
          </span>
        </>
      )}
    </div>
  );
}

export default DataframeBar;
