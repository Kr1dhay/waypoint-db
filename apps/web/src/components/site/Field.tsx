import type {
  InputHTMLAttributes,
  ReactNode,
  SelectHTMLAttributes,
  TextareaHTMLAttributes,
} from "react";

/**
 * Form field primitives. The handoff wireframes fields as bordered rectangles with mono
 * captions — that mono is wireframe shorthand for "label goes here", not a type spec, so
 * real labels are sans and the mono is dropped.
 *
 * Every field gets a real <label>; errors are wired with aria-describedby and
 * aria-invalid so they are announced rather than only seen.
 */

const controlClasses =
  "w-full rounded-field border bg-raised px-3.5 py-2.5 text-[15px] text-ink transition-colors duration-150 placeholder:text-faint";

function borderFor(invalid: boolean) {
  return invalid
    ? "border-err/60 focus:border-err"
    : "border-ink/16 focus:border-ink/45";
}

export function FieldShell({
  id,
  label,
  error,
  hint,
  children,
  className = "",
}: {
  id: string;
  label: string;
  error?: string;
  hint?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={className}>
      <label htmlFor={id} className="mb-1.5 block text-[13px] text-body">
        {label}
      </label>
      {children}
      {error ? (
        <p id={`${id}-error`} className="mt-1.5 text-[12.5px] text-err">
          {error}
        </p>
      ) : hint ? (
        <p id={`${id}-hint`} className="mt-1.5 text-[12.5px] text-faint">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

type BaseProps = { id: string; label: string; error?: string; hint?: ReactNode; wrapperClassName?: string };

export function TextField({
  id,
  label,
  error,
  hint,
  wrapperClassName,
  ...rest
}: BaseProps & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <FieldShell id={id} label={label} error={error} hint={hint} className={wrapperClassName}>
      <input
        {...rest}
        id={id}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : hint ? `${id}-hint` : undefined}
        className={`${controlClasses} ${borderFor(Boolean(error))}`}
      />
    </FieldShell>
  );
}

export function SelectField({
  id,
  label,
  error,
  hint,
  wrapperClassName,
  children,
  ...rest
}: BaseProps & SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <FieldShell id={id} label={label} error={error} hint={hint} className={wrapperClassName}>
      <select
        {...rest}
        id={id}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : hint ? `${id}-hint` : undefined}
        className={`${controlClasses} ${borderFor(Boolean(error))} cursor-pointer appearance-none bg-[length:9px] bg-[right_14px_center] bg-no-repeat pr-10 bg-[url('data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 6" fill="none" stroke="%238d8d85" stroke-width="1.4" stroke-linecap="round"><path d="M1 1l4 4 4-4"/></svg>')]`}
      >
        {children}
      </select>
    </FieldShell>
  );
}

export function TextareaField({
  id,
  label,
  error,
  hint,
  wrapperClassName,
  ...rest
}: BaseProps & TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <FieldShell id={id} label={label} error={error} hint={hint} className={wrapperClassName}>
      <textarea
        {...rest}
        id={id}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : hint ? `${id}-hint` : undefined}
        className={`${controlClasses} ${borderFor(Boolean(error))} min-h-[112px] resize-y leading-[1.55]`}
      />
    </FieldShell>
  );
}
