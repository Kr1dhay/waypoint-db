// Small presentational pieces shared across panels.
import type { ReactNode } from 'react';
import { SpinnerIcon } from '../icons';

export type BadgeTone = 'neutral' | 'accent' | 'ai' | 'ok' | 'warn' | 'err';

const BADGE: Record<BadgeTone, string> = {
  neutral: 'text-text-dim bg-surface border-border',
  accent: 'text-accent bg-accent/10 border-accent/30',
  ai: 'text-ai bg-ai/10 border-ai/30',
  ok: 'text-ok bg-ok/10 border-ok/30',
  warn: 'text-warn bg-warn/10 border-warn/35',
  err: 'text-err bg-err/10 border-err/30',
};

export function Badge({ tone = 'neutral', icon, children }: { tone?: BadgeTone; icon?: ReactNode; children: ReactNode }) {
  return (
    <span
      className={`inline-flex items-center gap-1 h-[18px] rounded px-1.5 border text-2xs font-medium whitespace-nowrap ${BADGE[tone]}`}
    >
      {icon}
      {children}
    </span>
  );
}

export function Spinner({ className = '' }: { className?: string }) {
  return <SpinnerIcon className={`ico-sm animate-spin ${className}`} />;
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex h-full min-h-[160px] flex-col items-center justify-center gap-2 px-6 py-8 text-center">
      {icon && <div className="mb-1 grid h-9 w-9 place-items-center rounded-lg bg-surface text-text-faint">{icon}</div>}
      <p className="m-0 text-sm font-medium text-text">{title}</p>
      {description && <p className="m-0 max-w-[300px] text-xs leading-relaxed text-text-faint">{description}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

/** A labelled settings/section block. */
export function Section({
  title,
  description,
  children,
  aside,
}: {
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  aside?: ReactNode;
}) {
  return (
    <section className="flex flex-col gap-3">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h4 className="m-0 text-sm font-semibold text-text">{title}</h4>
          {description && <p className="mt-0.5 mb-0 text-xs leading-relaxed text-text-faint">{description}</p>}
        </div>
        {aside}
      </div>
      {children}
    </section>
  );
}
