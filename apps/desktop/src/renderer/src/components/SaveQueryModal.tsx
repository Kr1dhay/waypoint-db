import { useEffect, useState } from 'react';
import ModalShell from './ModalShell';
import { Button } from './ui/Button';

interface SaveQueryModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (name: string) => void;
  // Writes the raw SQL text to a real file on disk via a native save
  // dialog — distinct from onSave above, which keeps a named copy in the
  // app's own saved-queries list, not a file. No name field needed here:
  // the chosen file path is the name.
  onSaveToFile: () => void;
}

// Deliberately minimal — one field — so it doesn't need NewConnectionModal's
// full driver-branching form logic, just its overlay shell/label-input
// layout convention.
function SaveQueryModal({ isOpen, onClose, onSave, onSaveToFile }: SaveQueryModalProps) {
  const [name, setName] = useState('');

  useEffect(() => {
    if (isOpen) setName('');
  }, [isOpen]);

  const commit = () => {
    const trimmed = name.trim();
    if (!trimmed) return;
    onSave(trimmed);
    onClose();
  };

  return (
    <ModalShell isOpen={isOpen} onClose={onClose}>
      <div
        className="bg-bg-elevated border border-border rounded-lg p-5 w-[360px] flex flex-col gap-3.5"
        onClick={(e) => e.stopPropagation()}
      >
        <h3 className="m-0 text-sm font-semibold">Save Query</h3>

        <div className="flex flex-col gap-1">
          <label className="text-xs text-text-dim">Name</label>
          <input
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && commit()}
            placeholder="e.g. Top customers by revenue"
            className="bg-bg-inset border border-border rounded px-2.5 py-1.5 text-text font-ui text-xs outline-none focus:border-accent-dim"
          />
        </div>

        <div className="flex items-center justify-between gap-2 mt-1">
          <Button variant="ghost" title="Write this query's SQL to a .sql file on disk instead" onClick={onSaveToFile}>
            Save to file…
          </Button>
          <div className="flex gap-2">
            <Button onClick={onClose}>Cancel</Button>
            <Button variant="primary" onClick={commit} disabled={!name.trim()}>
              Save
            </Button>
          </div>
        </div>
      </div>
    </ModalShell>
  );
}

export default SaveQueryModal;
