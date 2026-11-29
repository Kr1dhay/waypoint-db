import { useEffect, useState } from 'react';
import CellShell from './CellShell';
import { Markdown } from '../../Markdown';
import type { MarkdownCell as MarkdownCellType } from '../../../lib/agentMode';

interface MarkdownCellProps {
  cell: MarkdownCellType;
  index: number;
  onEdit: (source: string) => void;
  onDelete: () => void;
}

function MarkdownCell({ cell, index, onEdit, onDelete }: MarkdownCellProps) {
  // A brand-new empty cell opens straight into edit mode.
  const [editing, setEditing] = useState(cell.source.length === 0);
  const [draft, setDraft] = useState(cell.source);
  useEffect(() => {
    if (!editing) setDraft(cell.source);
  }, [cell.source, editing]);

  const commit = (): void => {
    setEditing(false);
    if (draft !== cell.source) onEdit(draft);
  };

  return (
    <CellShell index={index} kind="markdown" kindLabel="Note" by={cell.author} stale={cell.stale} onDelete={onDelete}>
      {editing ? (
        <textarea
          autoFocus
          rows={Math.max(4, draft.split('\n').length + 1)}
          className="block w-full resize-y border-0 bg-bg-inset px-3.5 py-2.5 font-mono text-xs leading-relaxed text-text outline-none"
          placeholder="Write in Markdown: # headings, **bold**, lists, `code`, tables…"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              setDraft(cell.source);
              setEditing(false);
            }
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey || e.shiftKey)) {
              e.preventDefault();
              commit();
            }
          }}
        />
      ) : (
        <div
          role="button"
          tabIndex={0}
          className="cursor-text px-3.5 py-2.5 hover:bg-surface/40 focus-visible:bg-surface/40"
          title="Click to edit"
          onClick={() => setEditing(true)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              setEditing(true);
            }
          }}
        >
          {cell.source.trim().length === 0 ? (
            <span className="text-sm italic text-text-faint">Empty note. Click to write.</span>
          ) : (
            <Markdown>{cell.source}</Markdown>
          )}
        </div>
      )}
    </CellShell>
  );
}

export default MarkdownCell;
