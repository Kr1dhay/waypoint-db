// Keyboard shortcut chip, plus platform-aware shortcut text: ⌘ on macOS,
// Ctrl elsewhere. Hardcoding "⌘K" is wrong for Windows and Linux users.
import type { ReactNode } from 'react';

export const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

/** "Mod+Enter" → "⌘↵" on macOS, "Ctrl+Enter" elsewhere. */
export function shortcutLabel(spec: string): string {
  const parts = spec.split('+');
  if (IS_MAC) {
    const map: Record<string, string> = { Mod: '⌘', Shift: '⇧', Alt: '⌥', Ctrl: '⌃', Enter: '↵', Backspace: '⌫' };
    return parts.map((p) => map[p] ?? p).join('');
  }
  const map: Record<string, string> = { Mod: 'Ctrl', Enter: 'Enter' };
  return parts.map((p) => map[p] ?? p).join('+');
}

export function Kbd({ children }: { children: ReactNode }) {
  const text = typeof children === 'string' && children.includes('Mod') ? shortcutLabel(children) : children;
  return (
    <kbd className="inline-flex items-center rounded border border-border bg-bg-inset px-1 font-ui text-2xs text-text-faint leading-[1.5]">
      {text}
    </kbd>
  );
}
