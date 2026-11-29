// Persists explicitly user-named queries across restarts — mirrors
// connections.ts's JSON-file-in-userData pattern, minus encryption: SQL
// text isn't a credential, so there's nothing here worth encrypting at rest.
import { app } from 'electron';
import { join } from 'node:path';
import { readJsonStore, serialJsonWriter } from '../fsAtomic';
import type { DriverId } from '../../shared/driver';
import type { SavedQuery } from '../../shared/types';

let savedQueries: SavedQuery[] = [];

function savedQueriesFilePath(): string {
  return join(app.getPath('userData'), 'savedQueries.json');
}

const persistSavedQueries = serialJsonWriter(savedQueriesFilePath);

export async function listSavedQueries(): Promise<SavedQuery[]> {
  return savedQueries;
}

export async function saveQuery(name: string, sqlText: string, driver: DriverId | null): Promise<SavedQuery> {
  const record: SavedQuery = {
    id: `query_${Date.now()}_${process.pid}`,
    name,
    sql: sqlText,
    driver,
    createdAt: new Date().toISOString(),
  };
  savedQueries = [...savedQueries, record];
  await persistSavedQueries(savedQueries);
  return record;
}

export async function deleteSavedQuery(id: string): Promise<void> {
  savedQueries = savedQueries.filter((q) => q.id !== id);
  await persistSavedQueries(savedQueries);
}

// Called once from src/main/index.ts on startup, before the window opens —
// mirrors initConnectionsFromDisk in src/main/db/connections.ts.
export async function initSavedQueriesFromDisk(): Promise<void> {
  savedQueries = [];
  await readJsonStore(savedQueriesFilePath(), (raw) => {
    if (!Array.isArray(raw)) throw new Error('savedQueries.json is not a list');
    savedQueries = raw as SavedQuery[];
  });
}
