// Form controls: text input, select, switch, segmented control, and the
// label+hint wrapper they sit in. Native elements underneath for keyboard and
// screen-reader behaviour for free.
import { forwardRef, useId, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes } from 'react';
import { ChevronDownIcon } from '../icons';

const CONTROL =
  'w-full h-7 rounded-md border border-border bg-bg-inset px-2.5 text-sm text-text placeholder:text-text-faint ' +
  'transition-colors hover:border-surface-hi focus:border-accent focus:outline-none focus-visible:outline-none ' +
  'focus:ring-2 focus:ring-accent/25 disabled:opacity-50';

export function Field({
  label,
  hint,
  error,
  children,
  htmlFor,
}: {
  label?: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  children: ReactNode;
  htmlFor?: string;
}) {
  return (
    <div className="flex flex-col gap-1">
      {label && (
        <label htmlFor={htmlFor} className="text-xs font-medium text-text-dim">
          {label}
        </label>
      )}
      {children}
      {error ? (
        <p className="m-0 text-xs text-err leading-snug">{error}</p>
      ) : hint ? (
        <p className="m-0 text-xs text-text-faint leading-snug">{hint}</p>
      ) : null}
    </div>
  );
}

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement> & { mono?: boolean }>(
  function Input({ className = '', mono = false, ...rest }, ref) {
    return <input ref={ref} className={`${CONTROL} ${mono ? 'font-mono text-xs' : ''} ${className}`} {...rest} />;
  },
);

export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(function Select(
  { className = '', children, ...rest },
  ref,
) {
  return (
    <div className="relative">
      <select ref={ref} className={`${CONTROL} appearance-none pr-7 cursor-pointer ${className}`} {...rest}>
        {children}
      </select>
      <ChevronDownIcon className="ico-sm pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-text-faint" />
    </div>
  );
});

export function Switch({
  checked,
  onChange,
  label,
  description,
  disabled,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: ReactNode;
  description?: ReactNode;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <div className="flex items-start gap-3">
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`relative mt-0.5 h-4 w-7 shrink-0 rounded-full border-0 cursor-pointer transition-colors disabled:opacity-50
          ${checked ? 'bg-accent' : 'bg-surface-hi'}`}
      >
        <span
          className={`absolute top-0.5 left-0.5 h-3 w-3 rounded-full bg-white shadow transition-transform
            ${checked ? 'translate-x-3' : ''}`}
        />
      </button>
      <label htmlFor={id} className="flex flex-col gap-0.5 cursor-pointer">
        <span className="text-sm text-text">{label}</span>
        {description && <span className="text-xs text-text-faint leading-snug">{description}</span>}
      </label>
    </div>
  );
}

export function SegmentedControl<T extends string>({
  value,
  onChange,
  options,
  ariaLabel,
}: {
  value: T;
  onChange: (value: T) => void;
  options: { value: T; label: ReactNode; icon?: ReactNode }[];
  ariaLabel: string;
}) {
  return (
    <div role="radiogroup" aria-label={ariaLabel} className="inline-flex rounded-md border border-border bg-bg-inset p-0.5">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={`flex items-center gap-1.5 h-6 px-2.5 rounded text-xs font-medium cursor-pointer border-0 transition-colors
            ${value === o.value ? 'bg-surface-hi text-text shadow-sm' : 'bg-transparent text-text-dim hover:text-text'}`}
        >
          {o.icon}
          {o.label}
        </button>
      ))}
    </div>
  );
}
