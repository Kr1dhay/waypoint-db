// Whether "delete X" confirmation dialogs are skipped for a given action
// type, after the user checked "Don't ask me again" once on that dialog (or
// unchecked it directly in Settings). Renderer-only and localStorage-backed,
// same reasoning as useTheme.ts/useSchemaSharing.ts.
//
// One JSON-blob key holding all three types, not three separate keys: the
// Settings modal needs to read and render all three at once, and every
// delete call site plus Settings all need to agree on one shape — a single
// hook instance, owned once by App.tsx (same convention as useTheme /
// useSchemaSharing), is the one place that's guaranteed.
//
// Defaults to false (i.e. dialogs always show) for all three: the app had
// no suppression mechanism until this setting existed, so an unset/invalid
// stored value means "preserve existing behavior" — always confirm — not
// "start suppressed."
import { useCallback, useEffect, useState } from 'react';

export type DeleteConfirmationType = 'connection' | 'chat' | 'saved-query';

const STORAGE_KEY = 'ai-database:suppressed-delete-confirmations';
const TYPES: DeleteConfirmationType[] = ['connection', 'chat', 'saved-query'];

export type SuppressedDeleteConfirmations = Record<DeleteConfirmationType, boolean>;

const DEFAULTS: SuppressedDeleteConfirmations = {
  connection: false,
  chat: false,
  'saved-query': false,
};

function readStored(): SuppressedDeleteConfirmations {
  const raw = localStorage.getItem(STORAGE_KEY);
  if (!raw) return { ...DEFAULTS };
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const result = { ...DEFAULTS };
    for (const type of TYPES) result[type] = parsed[type] === true;
    return result;
  } catch {
    return { ...DEFAULTS };
  }
}

export interface DeleteConfirmationsState {
  suppressedDeleteConfirmations: SuppressedDeleteConfirmations;
  setDeleteConfirmationSuppressed: (type: DeleteConfirmationType, suppressed: boolean) => void;
}

export function useDeleteConfirmations(): DeleteConfirmationsState {
  const [suppressed, setSuppressed] = useState<SuppressedDeleteConfirmations>(readStored);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(suppressed));
  }, [suppressed]);

  const setDeleteConfirmationSuppressed = useCallback((type: DeleteConfirmationType, value: boolean) => {
    setSuppressed((prev) => (prev[type] === value ? prev : { ...prev, [type]: value }));
  }, []);

  return { suppressedDeleteConfirmations: suppressed, setDeleteConfirmationSuppressed };
}
