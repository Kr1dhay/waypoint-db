import { useState } from 'react';
import AgentThread from './AgentThread';
import { ExportIcon, KeyIcon, SendIcon, StopIcon } from '../icons';
import { Button, IconButton } from '../ui/Button';
import { SegmentedControl } from '../ui/Field';
import { Tooltip } from '../ui/Tooltip';
import type { BookCell, BookComposerMode, BookSession } from '../../lib/agentMode';
import { AI_PROVIDER_LABEL, type ActiveAiModel } from '../../lib/types';

function formatTokens(n: number): string {
  return n >= 1000 ? `${Math.round(n / 1000)}k` : String(n);
}

interface AgentChatProps {
  session: BookSession;
  cells: BookCell[];
  busy: boolean;
  busySessionId: string | null;
  model: ActiveAiModel | null;
  canAsk: boolean;
  // Why asking is unavailable, shown in the composer.
  cannotAskReason?: string;
  // Kept in useAgentMode (per notebook) so it survives remounts.
  draft: string;
  onDraftChange: (text: string) => void;
  onRevealCell: (cellId: string) => void;
  onSend: (question: string, mode: BookComposerMode) => void;
  onStop: () => void;
  onClearContext: () => void;
  onCompactContext: () => void;
  onExport: () => void;
  onOpenAiSettings: () => void;
}

function AgentChat({
  session,
  cells,
  busy,
  busySessionId,
  model,
  canAsk,
  cannotAskReason,
  draft,
  onDraftChange,
  onRevealCell,
  onSend,
  onStop,
  onClearContext,
  onCompactContext,
  onExport,
  onOpenAiSettings,
}: AgentChatProps) {
  const [composerMode, setComposerMode] = useState<BookComposerMode>('agent');
  const [contextBusy, setContextBusy] = useState(false);

  const noKey = model !== null && !model.configured;
  const { used, limit } = session.context;
  const pct = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0;
  const canSend = draft.trim().length > 0 && canAsk && !noKey;

  const send = (): void => {
    if (!canSend) return;
    onSend(draft.trim(), composerMode);
    onDraftChange('');
  };

  const runContextAction = async (action: () => void | Promise<void>): Promise<void> => {
    setContextBusy(true);
    try {
      await action();
    } finally {
      setContextBusy(false);
    }
  };

  return (
    <section className="flex h-full min-h-0 min-w-0 flex-col border-r border-border-sub bg-bg-elevated">
      <header className="flex h-11 shrink-0 items-center gap-2 border-b border-border-sub px-4">
        <h1 className="m-0 min-w-0 flex-1 truncate text-sm font-semibold" title={session.title}>
          {session.title}
        </h1>
        <IconButton
          size="sm"
          label="Export notebook as a .book file"
          icon={<ExportIcon className="ico-sm" />}
          onClick={onExport}
        />
      </header>

      <AgentThread session={session} cells={cells} turnActive={busySessionId === session.id} onRevealCell={onRevealCell} />

      {noKey ? (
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
        <div className="m-3 shrink-0 rounded-lg border border-border bg-bg focus-within:border-accent/60 transition-colors">
          <textarea
            className="block w-full resize-none border-0 bg-transparent px-3 pt-2.5 text-sm leading-relaxed text-text outline-none placeholder:text-text-faint disabled:opacity-60"
            rows={3}
            aria-label="Message"
            placeholder={
              !canAsk
                ? cannotAskReason ?? 'Bind a database to start'
                : busy
                  ? 'Working on it. New questions will be queued…'
                  : composerMode === 'agent'
                    ? 'Ask a question. The AI will build cells to answer it.'
                    : 'Ask about what’s already in the notebook…'
            }
            value={draft}
            disabled={!canAsk}
            onChange={(e) => onDraftChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                send();
              }
            }}
          />
          <div className="flex items-center gap-2 px-2 pb-2">
            <Tooltip content={composerMode === 'agent' ? 'Agent builds cells' : 'Ask answers without changing the notebook'}>
              <span>
                <SegmentedControl<BookComposerMode>
                  ariaLabel="Mode"
                  value={composerMode}
                  onChange={setComposerMode}
                  options={[
                    { value: 'agent', label: 'Agent' },
                    { value: 'ask', label: 'Ask' },
                  ]}
                />
              </span>
            </Tooltip>
            <button
              type="button"
              onClick={onOpenAiSettings}
              className="min-w-0 truncate rounded-md border-0 bg-transparent px-1.5 py-1 text-xs text-text-faint hover:bg-surface hover:text-text cursor-pointer"
              title="Change model in Settings → AI" aria-label="Change model in Settings → AI"
            >
              {model ? `${AI_PROVIDER_LABEL[model.providerId]} · ${model.label}` : '…'}
            </button>
            <div className="ml-auto flex items-center gap-1.5">
              {busy && (
                <Button size="sm" variant="ghost" icon={<StopIcon className="ico-sm" />} onClick={onStop}>
                  Stop
                </Button>
              )}
              <IconButton
                label={busy ? 'Queue question' : 'Send'}
                shortcut="Enter"
                icon={<SendIcon className="ico-sm" />}
                disabled={!canSend}
                onClick={send}
                className={canSend ? '!bg-accent !text-on-accent hover:brightness-110' : ''}
              />
            </div>
          </div>
        </div>
      )}

      <div className="flex shrink-0 items-center gap-2 border-t border-border-sub px-4 py-1.5 text-2xs text-text-faint">
        <Tooltip content="How much of the model's memory this conversation uses">
          <span className="tabular">
            Context {formatTokens(used)} / {formatTokens(limit)}
          </span>
        </Tooltip>
        <span className="h-[3px] w-16 overflow-hidden rounded-sm bg-surface-hi">
          <i className={`block h-full ${pct > 85 ? 'bg-warn' : 'bg-accent'}`} style={{ width: `${pct}%` }} />
        </span>
        <span className="ml-auto flex items-center gap-1">
          <button
            type="button"
            className="rounded px-1.5 py-0.5 border-0 bg-transparent text-text-faint hover:bg-surface hover:text-text disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
            disabled={busy || contextBusy || used === 0}
            title="Summarise the conversation to free up context. Cells are untouched." aria-label="Summarise the conversation to free up context. Cells are untouched."
            onClick={() => void runContextAction(onCompactContext)}
          >
            {contextBusy ? 'Compacting…' : 'Compact'}
          </button>
          <button
            type="button"
            className="rounded px-1.5 py-0.5 border-0 bg-transparent text-text-faint hover:bg-surface hover:text-text disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
            disabled={busy || contextBusy}
            title="Start a fresh conversation. Cells are untouched." aria-label="Start a fresh conversation. Cells are untouched."
            onClick={() => void runContextAction(onClearContext)}
          >
            Clear chat
          </button>
        </span>
      </div>
    </section>
  );
}

export default AgentChat;
