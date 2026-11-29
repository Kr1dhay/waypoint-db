// The one place `app.getPath('userData')` is read.
//
// Four stores wrote this expression themselves (db/books.ts, db/chats.ts,
// db/connections.ts, db/savedQueries.ts, python/settings.ts). Collapsing them
// here is worth a little on its own, but the reason it exists is the import
// style below.
//
// `import { app } from 'electron'` is a NAMED import from a package that, when
// the process is not Electron, resolves to a CommonJS module exporting a
// single string (the path to the Electron binary). Node rejects that at module
// instantiation — "does not provide an export named 'app'" — before any code
// runs, so a single named import anywhere in the graph makes the whole subtree
// unloadable outside Electron.
//
// A namespace import degrades instead of throwing: `electron.app` is simply
// undefined. That is what lets vitest (and tsx scripts) load main-process
// modules that persist to disk without an Electron runtime — a deliberate,
// documented affordance for running main-process code headlessly.
import * as electron from 'electron';

interface ElectronApp {
  getPath(name: 'userData'): string;
}

/**
 * The user-data directory, or null when this code is not running inside
 * Electron (a headless eval or script).
 *
 * Callers persisting to disk should treat null as "skip the write". Every
 * store that uses it already keeps its authoritative copy in memory and treats
 * a failed write as non-fatal, so a headless run reads and writes real data
 * for the life of the process and simply never lands it on disk.
 */
export function userDataPath(): string | null {
  const app = (electron as { app?: ElectronApp }).app;
  return app ? app.getPath('userData') : null;
}

/** The same, for code that genuinely cannot proceed without a real path. */
export function requireUserDataPath(): string {
  const path = userDataPath();
  if (path === null) {
    throw new Error('userData path is unavailable — this code is not running inside Electron.');
  }
  return path;
}
