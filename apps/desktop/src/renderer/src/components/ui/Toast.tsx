// Transient feedback for actions that otherwise finish silently: export
// saved, query copied, something failed in the background. Bottom-right,
// auto-dismissing, with an optional action (e.g. Undo).
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { CloseIcon, InfoIcon, SuccessIcon, WarningIcon } from '../icons';

export type ToastTone = 'info' | 'success' | 'error';

interface ToastItem {
  id: number;
  tone: ToastTone;
  message: string;
  action?: { label: string; run: () => void };
}

interface ToastApi {
  show: (message: string, opts?: { tone?: ToastTone; action?: ToastItem['action']; durationMs?: number }) => void;
  success: (message: string) => void;
  error: (message: string) => void;
}

const ToastContext = createContext<ToastApi | null>(null);

export function useToast(): ToastApi {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used inside <ToastProvider>');
  return ctx;
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const nextId = useRef(1);
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>());

  const dismiss = useCallback((id: number) => {
    setItems((prev) => prev.filter((t) => t.id !== id));
    clearTimeout(timers.current.get(id));
    timers.current.delete(id);
  }, []);

  const show = useCallback<ToastApi['show']>(
    (message, opts = {}) => {
      const id = nextId.current++;
      const tone = opts.tone ?? 'info';
      setItems((prev) => [...prev.slice(-3), { id, tone, message, action: opts.action }]);
      const duration = opts.durationMs ?? (tone === 'error' ? 7000 : opts.action ? 6000 : 3500);
      timers.current.set(
        id,
        setTimeout(() => dismiss(id), duration),
      );
    },
    [dismiss],
  );

  useEffect(() => {
    const all = timers.current;
    return () => all.forEach((t) => clearTimeout(t));
  }, []);

  const api = useMemo<ToastApi>(
    () => ({
      show,
      success: (m) => show(m, { tone: 'success' }),
      error: (m) => show(m, { tone: 'error' }),
    }),
    [show],
  );

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div
        aria-live="polite"
        className="pointer-events-none fixed bottom-9 right-4 z-[80] flex w-[340px] max-w-[calc(100vw-32px)] flex-col gap-2"
      >
        {items.map((t) => (
          <div
            key={t.id}
            role={t.tone === 'error' ? 'alert' : 'status'}
            className="pointer-events-auto flex items-start gap-2.5 rounded-lg border border-border bg-bg-elevated px-3 py-2.5 shadow-[var(--shadow-popover)] animate-[toast-in_160ms_ease-out]"
          >
            <span className={`mt-px ${t.tone === 'error' ? 'text-err' : t.tone === 'success' ? 'text-ok' : 'text-accent'}`}>
              {t.tone === 'error' ? (
                <WarningIcon className="ico-sm" />
              ) : t.tone === 'success' ? (
                <SuccessIcon className="ico-sm" />
              ) : (
                <InfoIcon className="ico-sm" />
              )}
            </span>
            <p className="m-0 flex-1 text-sm text-text leading-snug break-words">{t.message}</p>
            {t.action && (
              <button
                type="button"
                className="shrink-0 text-xs font-medium text-accent hover:underline cursor-pointer bg-transparent border-0 p-0"
                onClick={() => {
                  t.action?.run();
                  dismiss(t.id);
                }}
              >
                {t.action.label}
              </button>
            )}
            <button
              type="button"
              aria-label="Dismiss"
              className="shrink-0 text-text-faint hover:text-text cursor-pointer bg-transparent border-0 p-0"
              onClick={() => dismiss(t.id)}
            >
              <CloseIcon className="ico-sm" />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}
