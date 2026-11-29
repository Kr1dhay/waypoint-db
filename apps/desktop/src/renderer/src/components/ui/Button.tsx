// Buttons. One component with variants so every action in the app shares the
// same height, radius, focus ring and disabled state.
import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { SpinnerIcon } from '../icons';
import { Tooltip } from './Tooltip';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'ai';
export type ButtonSize = 'sm' | 'md';

const VARIANT: Record<ButtonVariant, string> = {
  primary: 'bg-accent text-on-accent hover:brightness-110 border border-transparent',
  secondary: 'bg-surface text-text border border-border hover:bg-surface-hi',
  ghost: 'bg-transparent text-text-dim border border-transparent hover:bg-surface hover:text-text',
  danger: 'bg-err text-on-accent hover:brightness-110 border border-transparent',
  ai: 'bg-ai text-on-accent hover:brightness-110 border border-transparent',
};

const SIZE: Record<ButtonSize, string> = {
  sm: 'h-6 px-2 text-xs gap-1 rounded',
  md: 'h-7 px-3 text-sm gap-1.5 rounded-md',
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: ReactNode;
  loading?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'secondary', size = 'md', icon, loading = false, className = '', children, disabled, type, ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type ?? 'button'}
      disabled={disabled || loading}
      className={`inline-flex items-center justify-center font-medium whitespace-nowrap cursor-pointer select-none
        transition-[background-color,filter,color] duration-100
        disabled:opacity-45 disabled:cursor-not-allowed disabled:hover:brightness-100
        ${VARIANT[variant]} ${SIZE[size]} ${className}`}
      {...rest}
    >
      {loading ? <SpinnerIcon className="ico-sm animate-spin" /> : icon}
      {children}
    </button>
  );
});

export interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
  // Required: an icon-only button is otherwise invisible to screen readers.
  label: string;
  icon: ReactNode;
  active?: boolean;
  size?: 'sm' | 'md';
  tooltip?: boolean;
  shortcut?: string;
}

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { label, icon, active = false, size = 'md', tooltip = true, shortcut, className = '', type, ...rest },
  ref,
) {
  const button = (
    <button
      ref={ref}
      type={type ?? 'button'}
      aria-label={label}
      aria-pressed={active || undefined}
      className={`inline-grid place-items-center rounded-md cursor-pointer border-0 bg-transparent
        transition-colors duration-100 disabled:opacity-40 disabled:cursor-not-allowed
        ${size === 'sm' ? 'w-6 h-6' : 'w-7 h-7'}
        ${active ? 'text-accent bg-accent/12' : 'text-text-dim hover:text-text hover:bg-surface'} ${className}`}
      {...rest}
    >
      {icon}
    </button>
  );
  return tooltip ? (
    <Tooltip content={label} shortcut={shortcut}>
      {button}
    </Tooltip>
  ) : (
    button
  );
});
