import { useEffect, useState } from 'react';
import { Dialog } from './ui/Dialog';
import { Button } from './ui/Button';

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  // Destructive confirmations get a red button.
  tone?: 'danger' | 'primary';
  // Offer "Don't ask again" (used by the per-type delete confirmations).
  allowDontAskAgain?: boolean;
  onConfirm: (dontAskAgain: boolean) => void;
  onCancel: () => void;
}

function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = 'Delete',
  tone = 'danger',
  allowDontAskAgain = true,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  // Callers render this unconditionally and gate on `open`, so reset the
  // checkbox on every open rather than carrying it to an unrelated delete.
  const [dontAskAgain, setDontAskAgain] = useState(false);
  useEffect(() => {
    if (open) setDontAskAgain(false);
  }, [open]);

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => !next && onCancel()}
      title={title}
      width="w-[380px]"
      footer={
        <>
          {allowDontAskAgain && (
            <label className="mr-auto flex cursor-pointer items-center gap-1.5 text-xs text-text-dim">
              <input type="checkbox" checked={dontAskAgain} onChange={(e) => setDontAskAgain(e.target.checked)} />
              Don't ask again
            </label>
          )}
          <Button variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
          <Button variant={tone} autoFocus onClick={() => onConfirm(dontAskAgain)}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      <p className="m-0 text-sm leading-relaxed text-text-dim">{message}</p>
    </Dialog>
  );
}

export default ConfirmDialog;
