import { useEffect, useState } from 'react';
import CellShell, { CellStatus } from './CellShell';
import { CodeEditor } from '../../CodeEditor';
import { Button, IconButton } from '../../ui/Button';
import { ImageIcon, InterruptIcon, PlayIcon } from '../../icons';
import type { PythonCell as PythonCellType } from '../../../lib/agentMode';
import { useFlashValue } from '../../../lib/useCopyFlash';
import { cleanIpcError } from '../../../lib/errors';

interface PythonCellProps {
  cell: PythonCellType;
  index: number;
  // The notebook's kernel id (one kernel per notebook, shared by its cells).
  sessionId: string;
  onEdit: (code: string) => void;
  // Run results. Separate from onEdit because a result must not mark the
  // cell stale.
  onResult: (patch: Partial<PythonCellType>) => void;
  onDelete: () => void;
}

// Pandas DataFrames and other rich reprs come back as HTML. It's rendered in
// a sandboxed iframe with no script permission and no same-origin access, so
// markup from a cell can't run code or touch the app.
function HtmlOutput({ html }: { html: string }) {
  const doc = `<!doctype html><html><head><meta charset="utf-8"><style>
    :root { color-scheme: light dark; }
    body { margin: 0; font: 12px/1.5 'JetBrains Mono', ui-monospace, monospace; color: #888; background: transparent; }
    table { border-collapse: collapse; } th, td { padding: 3px 10px; border-bottom: 1px solid rgba(128,128,128,.25); text-align: right; white-space: nowrap; }
    th { font-weight: 600; } tr:hover td { background: rgba(128,128,128,.08); }
  </style></head><body>${html}</body></html>`;
  return (
    <iframe
      title="Cell output"
      sandbox=""
      srcDoc={doc}
      className="block w-full rounded border border-border-sub bg-bg-inset"
      style={{ height: Math.min(420, 40 + (html.match(/<tr/g)?.length ?? 4) * 24) }}
    />
  );
}

function PythonCell({ cell, index, sessionId, onEdit, onResult, onDelete }: PythonCellProps) {
  const [draft, setDraft] = useState(cell.code);
  const [running, setRunning] = useState(false);
  const { value: copiedImageIdx, flash: flashCopiedImage } = useFlashValue<number>(1200);
  useEffect(() => setDraft(cell.code), [cell.code]);

  const dirty = draft !== cell.code;
  const commit = (): void => {
    if (dirty) onEdit(draft);
  };

  const run = async (): Promise<void> => {
    if (running) return;
    const code = draft;
    if (!code.trim()) return;
    if (dirty) onEdit(code);
    setRunning(true);
    // Clear the previous run's output so it can't be mistaken for this one.
    onResult({
      status: 'running',
      stdout: undefined,
      stderr: undefined,
      textResult: undefined,
      html: undefined,
      images: undefined,
      error: undefined,
      truncated: undefined,
    });
    try {
      const output = await window.api.notebook.runCell(sessionId, code);
      onResult({
        status: output.error ? 'error' : 'ok',
        stdout: output.stdout || undefined,
        stderr: output.stderr || undefined,
        textResult: output.html ? undefined : output.textResult,
        html: output.html,
        images: output.images.length > 0 ? output.images : undefined,
        error: output.error,
        executionCount: output.executionCount,
        truncated: output.truncated,
        stale: false,
      });
    } catch (e) {
      onResult({
        status: 'error',
        error: { ename: 'Error', evalue: cleanIpcError(e), traceback: [] },
        stale: false,
      });
    } finally {
      setRunning(false);
    }
  };

  const interrupt = (): void => {
    void window.api.notebook.interrupt(sessionId).catch(() => {});
  };

  const hasOutput = Boolean(
    cell.stdout || cell.stderr || cell.textResult || cell.html || cell.error || cell.images?.length,
  );

  return (
    <CellShell
      index={index}
      kind="python"
      kindLabel="Python"
      by={cell.author}
      status={
        <CellStatus
          state={running ? 'running' : cell.status}
          detail={cell.executionCount ? `[${cell.executionCount}]` : undefined}
        />
      }
      stale={cell.stale || (dirty && cell.status !== 'idle')}
      onDelete={onDelete}
      actions={
        running ? (
          <IconButton size="sm" label="Interrupt" icon={<InterruptIcon className="ico-sm" />} onClick={interrupt} />
        ) : (
          <Button
            size="sm"
            variant="ghost"
            icon={<PlayIcon className="ico-sm" />}
            disabled={draft.trim().length === 0}
            onClick={() => void run()}
            title="Run (Shift+Enter). Python only runs when you click Run."
          >
            Run
          </Button>
        )
      }
    >
      <div className="bg-bg-inset">
        <CodeEditor
          language="python"
          value={draft}
          onChange={setDraft}
          onBlur={commit}
          onCommit={commit}
          onRun={() => void run()}
          onCancel={() => setDraft(cell.code)}
          placeholder="# Python (Shift+Enter to run)"
          autoFocus={cell.author === 'user' && cell.code.length === 0}
        />
      </div>

      {hasOutput && (
        <div className="flex flex-col gap-2 border-t border-border-sub px-3.5 py-2.5">
          {cell.stdout && (
            <pre className="m-0 max-h-80 overflow-auto whitespace-pre-wrap font-mono text-xs text-text-dim">{cell.stdout}</pre>
          )}
          {cell.html && <HtmlOutput html={cell.html} />}
          {cell.textResult && (
            <pre className="m-0 max-h-80 overflow-auto whitespace-pre-wrap font-mono text-xs text-text">{cell.textResult}</pre>
          )}
          {cell.stderr && (
            <pre className="m-0 max-h-60 overflow-auto whitespace-pre-wrap font-mono text-xs text-warn">{cell.stderr}</pre>
          )}
          {cell.images?.map((image, imgIdx) => (
            <div key={imgIdx} className="group/img relative w-fit max-w-full">
              <img
                src={`data:image/png;base64,${image}`}
                alt={`Cell ${index} figure ${imgIdx + 1}`}
                className="block max-w-full rounded border border-border-sub bg-white"
              />
              <button
                type="button"
                className="absolute right-1.5 top-1.5 flex items-center gap-1 rounded-md border border-border-sub bg-bg-elevated/90 px-1.5 py-1 text-text-faint opacity-0 transition-opacity hover:text-text group-hover/img:opacity-100 cursor-pointer"
                aria-label="Copy image"
                onClick={() => {
                  void window.api.clipboard.writeImage(`data:image/png;base64,${image}`).then(() => flashCopiedImage(imgIdx));
                }}
              >
                <ImageIcon className="ico-sm" />
                {copiedImageIdx === imgIdx && <span className="text-2xs text-ok">Copied</span>}
              </button>
            </div>
          ))}
          {cell.error && (
            <pre className="m-0 max-h-80 overflow-auto whitespace-pre-wrap font-mono text-xs text-err">
              {cell.error.ename}: {cell.error.evalue}
              {cell.error.traceback.length > 0 ? `\n\n${cell.error.traceback.join('\n')}` : ''}
            </pre>
          )}
          {cell.truncated && <p className="m-0 text-2xs text-text-faint">Output was shortened to keep the notebook fast.</p>}
        </div>
      )}
    </CellShell>
  );
}

export default PythonCell;
