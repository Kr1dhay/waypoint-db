// Shell for the app's custom-card modals (transfer, command palette, save
// query). Built on Radix Dialog for a focus trap, Escape, aria-modal and focus
// return. Callers render their own card as the child.
import type { ReactNode } from 'react';
import * as RadixDialog from '@radix-ui/react-dialog';

interface ModalShellProps {
  isOpen: boolean;
  onClose: () => void;
  children: ReactNode;
  // The command palette anchors near the top like a launcher; others center.
  align?: 'center' | 'top';
  backdropOpacity?: 50 | 55;
  // Forms and in-progress work shouldn't vanish on a stray outside click.
  closeOnBackdropClick?: boolean;
  // Accessible name for the dialog.
  label?: string;
}

function ModalShell({
  isOpen,
  onClose,
  children,
  align = 'center',
  closeOnBackdropClick = true,
  label = 'Dialog',
}: ModalShellProps) {
  return (
    <RadixDialog.Root open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <RadixDialog.Portal>
        <RadixDialog.Overlay className="fixed inset-0 z-50 bg-black/50 animate-[fade-in_120ms_ease-out]" />
        <RadixDialog.Content
          aria-describedby={undefined}
          onPointerDownOutside={closeOnBackdropClick ? undefined : (e) => e.preventDefault()}
          className={`fixed left-1/2 z-50 -translate-x-1/2 outline-none max-w-[calc(100vw-32px)] ${
            align === 'top' ? 'top-[15vh]' : 'top-1/2 -translate-y-1/2'
          }`}
        >
          <RadixDialog.Title className="sr-only">{label}</RadixDialog.Title>
          {children}
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}

export default ModalShell;
