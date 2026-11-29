// Choosing a notebook kind. The kind decides the AI's tools and which cells
// the notebook can hold, and it's fixed for the notebook's life, so the
// choice is made up front with a clear description of each.
import { PlusIcon, PythonBookIcon, SafetyBookIcon } from '../icons';
import { BOOK_PROFILES } from '../../../../shared/bookProfiles';
import type { BookKind } from '../../lib/agentMode';
import { Menu } from '../ui/Menu';
import { Button } from '../ui/Button';

const KINDS: BookKind[] = ['safety', 'python'];

const DETAIL: Record<BookKind, string> = {
  safety: 'Queries, transforms and charts. No code runs, and anything that could write needs your approval.',
  python: 'The AI writes Python you run yourself, in a local Jupyter kernel. Needs Python installed.',
};

function KindIcon({ kind, className }: { kind: BookKind; className?: string }) {
  return kind === 'python' ? (
    <PythonBookIcon className={className ?? 'ico-sm text-warn'} />
  ) : (
    <SafetyBookIcon className={className ?? 'ico-sm text-accent'} />
  );
}

interface NewBookPickerProps {
  onCreate: (kind: BookKind) => void;
  variant: 'rail' | 'empty';
}

function NewBookPicker({ onCreate, variant }: NewBookPickerProps) {
  if (variant === 'empty') {
    return (
      <div className="grid w-full grid-cols-2 gap-3">
        {KINDS.map((kind) => (
          <button
            key={kind}
            type="button"
            className="flex flex-col items-start gap-2 rounded-lg border border-border bg-bg-elevated p-4 text-left transition-colors hover:border-accent/60 cursor-pointer"
            onClick={() => onCreate(kind)}
          >
            <KindIcon kind={kind} className={`ico ${kind === 'python' ? 'text-warn' : 'text-accent'}`} />
            <span className="text-sm font-semibold text-text">{BOOK_PROFILES[kind].label} notebook</span>
            <span className="text-xs leading-relaxed text-text-faint">{DETAIL[kind]}</span>
          </button>
        ))}
      </div>
    );
  }

  return (
    <Menu
      trigger={
        <Button size="sm" variant="secondary" icon={<PlusIcon className="ico-sm" />} className="mt-2 w-full">
          New notebook
        </Button>
      }
      sections={[
        {
          items: KINDS.map((kind) => ({
            label: `${BOOK_PROFILES[kind].label} notebook`,
            icon: <KindIcon kind={kind} />,
            onSelect: () => onCreate(kind),
          })),
        },
      ]}
    />
  );
}

export default NewBookPicker;
