// Modal dialog on Radix: focus trap, Escape, aria-modal, focus return on close.
import * as RadixDialog from '@radix-ui/react-dialog';
import type { ReactNode } from 'react';
import { CloseIcon } from '../icons';

export interface DialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  // Tailwind width class for the card.
  width?: string;
  // Forms and in-progress work shouldn't vanish on a stray outside click.
  dismissOnOutsideClick?: boolean;
  bodyClassName?: string;
}

export function Dialog({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  width = 'w-[440px]',
  dismissOnOutsideClick = true,
  bodyClassName = 'px-5 py-4',
}: DialogProps) {
  return (
    <RadixDialog.Root open={open} onOpenChange={onOpenChange}>
      <RadixDialog.Portal>
        <RadixDialog.Overlay className="fixed inset-0 z-50 bg-black/50 data-[state=open]:animate-[fade-in_120ms_ease-out]" />
        <RadixDialog.Content
          onPointerDownOutside={dismissOnOutsideClick ? undefined : (e) => e.preventDefault()}
          className={`fixed left-1/2 top-1/2 z-50 -translate-x-1/2 -translate-y-1/2 ${width} max-w-[calc(100vw-32px)]
            max-h-[calc(100vh-64px)] flex flex-col rounded-lg border border-border bg-bg-elevated
            shadow-[var(--shadow-dialog)] outline-none data-[state=open]:animate-[dialog-in_140ms_ease-out]`}
        >
          <div className="flex items-start gap-3 px-5 pt-4 pb-3 border-b border-border-sub">
            <div className="flex-1 min-w-0">
              <RadixDialog.Title className="m-0 text-base font-semibold text-text">{title}</RadixDialog.Title>
              {description ? (
                <RadixDialog.Description className="mt-1 mb-0 text-xs text-text-dim leading-relaxed">
                  {description}
                </RadixDialog.Description>
              ) : (
                <RadixDialog.Description className="sr-only">{title}</RadixDialog.Description>
              )}
            </div>
            <RadixDialog.Close
              aria-label="Close"
              className="-mr-1.5 grid place-items-center w-6 h-6 rounded-md text-text-faint hover:text-text hover:bg-surface cursor-pointer border-0 bg-transparent"
            >
              <CloseIcon className="ico-sm" />
            </RadixDialog.Close>
          </div>
          <div className={`flex-1 min-h-0 overflow-y-auto ${bodyClassName}`}>{children}</div>
          {footer && (
            <div className="flex items-center justify-end gap-2 px-5 py-3 border-t border-border-sub">{footer}</div>
          )}
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}
