import { useEffect, useRef, useState } from 'react';

// A value that appears, then clears itself automatically after a delay —
// shared by every "confirm this landed" transient UI in this app: copy-to-
// clipboard buttons and the connection-cap banner in App.tsx both need
// "show something, then auto-clear a few seconds later" and neither wants
// to hand-roll its own timeout ref bookkeeping.
export function useFlashValue<T>(clearDelayMs: number) {
  const [value, setValue] = useState<T | null>(null);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timeoutRef.current) clearTimeout(timeoutRef.current);
    };
  }, []);

  const flash = (next: T): void => {
    if (timeoutRef.current) clearTimeout(timeoutRef.current);
    setValue(next);
    timeoutRef.current = setTimeout(() => setValue(null), clearDelayMs);
  };

  const clear = (): void => {
    if (timeoutRef.current) clearTimeout(timeoutRef.current);
    timeoutRef.current = null;
    setValue(null);
  };

  return { value, flash, clear };
}

// "Copy → show 'Copied' for 1.2s" — shared by every copy-to-clipboard button
// across chat and book-mode cells (chart image/data, table CSV, ...).
export function useCopyFlash() {
  const { value, flash } = useFlashValue<'copied'>(1200);
  return { copyStatus: value ?? 'idle', flash: () => flash('copied') };
}
