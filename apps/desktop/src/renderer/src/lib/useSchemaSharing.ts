// Whether the database schema (table/column/FK names) is sent to the AI as
// context. Renderer-only and localStorage-backed, same reasoning as
// useTheme.ts — main has no reason to know this outside of what's already in
// each ai:ask/books:ask request payload, so this skips IPC entirely.
//
// Defaults to ON: the app was always-share-schema-only until this setting
// existed, so an unset/invalid stored value means "preserve existing
// behavior," not "start opted out." That's the opposite default from the
// neighboring shareResultsWithAi (App.tsx), which defaults OFF — don't copy
// that default here.
import { useCallback, useEffect, useState } from 'react';

const STORAGE_KEY = 'ai-database:share-schema-with-ai';

function readStoredPreference(): boolean {
  return localStorage.getItem(STORAGE_KEY) !== 'false';
}

export interface SchemaSharingState {
  shareSchemaWithAi: boolean;
  setShareSchemaWithAi: (value: boolean) => void;
}

export function useSchemaSharing(): SchemaSharingState {
  const [shareSchemaWithAi, setShareSchemaWithAi] = useState<boolean>(readStoredPreference);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, String(shareSchemaWithAi));
  }, [shareSchemaWithAi]);

  return {
    shareSchemaWithAi,
    setShareSchemaWithAi: useCallback((next: boolean) => setShareSchemaWithAi(next), []),
  };
}
