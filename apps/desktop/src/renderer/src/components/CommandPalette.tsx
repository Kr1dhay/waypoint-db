import { useEffect, useMemo, useRef, useState } from 'react';
import type { ComponentType, CSSProperties } from 'react';
import { SearchIcon } from './icons';
import ModalShell from './ModalShell';
import { Kbd } from './ui/Kbd';

export interface CommandItem {
  id: string;
  label: string;
  group: string;
  icon?: ComponentType<{ className?: string; style?: CSSProperties }>;
  // Extra terms matched against, alongside label/group — lets e.g. a theme
  // command match "appearance" or a panel toggle match "sidebar" without
  // cluttering the visible label with every synonym a user might type.
  keywords?: string;
  shortcut?: string;
  run: () => void;
}

interface CommandPaletteProps {
  isOpen: boolean;
  onClose: () => void;
  commands: CommandItem[];
}

function matches(command: CommandItem, query: string): boolean {
  if (!query) return true;
  const haystack = `${command.label} ${command.group} ${command.keywords ?? ''}`.toLowerCase();
  // Every space-separated term must appear somewhere in the haystack (any
  // order) — lets "toggle expl" and "expl toggle" both find "Toggle
  // Explorer" without a real fuzzy-match scorer this app doesn't need yet.
  return query.toLowerCase().trim().split(/\s+/).every((term) => haystack.includes(term));
}

function CommandPalette({ isOpen, onClose, commands }: CommandPaletteProps) {
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isOpen) {
      setQuery('');
      setSelectedIndex(0);
      // Deferred a tick — the input isn't mounted yet on the same render
      // that flips isOpen true.
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [isOpen]);

  const filtered = useMemo(() => commands.filter((c) => matches(c, query)), [commands, query]);

  // Query changed under an existing selection — clamp rather than reset to
  // 0 so backspacing one character doesn't yank the highlight off whatever
  // was already chosen, unless it fell out of the result set entirely.
  useEffect(() => {
    setSelectedIndex((i) => Math.min(i, Math.max(0, filtered.length - 1)));
  }, [filtered.length]);

  // Escape-to-close comes from ModalShell below — this handler only owns the
  // keys specific to a searchable list (arrows/Enter).
  useEffect(() => {
    if (!isOpen) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSelectedIndex((i) => Math.min(i + 1, filtered.length - 1));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSelectedIndex((i) => Math.max(i - 1, 0));
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const command = filtered[selectedIndex];
        if (command) {
          onClose();
          command.run();
        }
      }
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [isOpen, filtered, selectedIndex, onClose]);

  let lastGroup = '';

  return (
    <ModalShell isOpen={isOpen} onClose={onClose} align="top" backdropOpacity={50}>
      <div
        className="bg-bg-elevated border border-border rounded-lg w-[560px] max-w-[90vw] max-h-[60vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 px-3 py-2.5 border-b border-border-sub shrink-0">
          <SearchIcon className="ico-sm text-text-faint" />
          <input
            ref={inputRef}
            className="flex-1 min-w-0 bg-transparent border-0 outline-none text-sm text-text placeholder:text-text-faint"
            placeholder="Search tables, run a command…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <span className="shrink-0">
            <Kbd>Esc</Kbd>
          </span>
        </div>

        <div className="overflow-y-auto py-1.5">
          {filtered.length === 0 && (
            <div className="px-3 py-6 text-center text-xs text-text-faint">No matching commands</div>
          )}
          {filtered.map((command, index) => {
            const showGroupHeader = command.group !== lastGroup;
            lastGroup = command.group;
            const Icon = command.icon;
            return (
              <div key={command.id}>
                {showGroupHeader && (
                  <div className="micro px-3 pt-2 pb-1">
                    {command.group}
                  </div>
                )}
                <button
                  type="button"
                  className={`w-full flex items-center gap-2 px-3 py-1.5 text-left text-xs cursor-pointer border-0
                    ${index === selectedIndex ? 'bg-surface-hi text-text' : 'bg-transparent text-text-dim'}`}
                  onMouseEnter={() => setSelectedIndex(index)}
                  onClick={() => {
                    onClose();
                    command.run();
                  }}
                >
                  {Icon && <Icon className="ico-sm shrink-0" />}
                  <span className="flex-1 truncate">{command.label}</span>
                  {command.shortcut && (
                    <span className="shrink-0">
                      <Kbd>{command.shortcut}</Kbd>
                    </span>
                  )}
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </ModalShell>
  );
}

export default CommandPalette;
