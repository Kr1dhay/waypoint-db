// Persists a user-chosen Python interpreter override across restarts —
// mirrors src/main/db/savedQueries.ts's JSON-file-in-userData pattern (no
// encryption needed: a filesystem path isn't a credential).
import { readFile } from 'node:fs/promises';
import { writeJsonAtomic } from '../fsAtomic';
import { join } from 'node:path';
import { z } from 'zod';
import { requireUserDataPath, userDataPath } from '../appPaths';

const schema = z.object({
  pythonPath: z.string().trim().min(1).nullable(),
});

type PythonSettings = z.infer<typeof schema>;

let settings: PythonSettings = { pythonPath: null };

// Null outside Electron — see ../appPaths.ts. Reads fall back to "no
// override", which is the same thing a first run sees.
function settingsFilePath(): string | null {
  const dir = userDataPath();
  return dir === null ? null : join(dir, 'python-settings.json');
}

// Called once from src/main/index.ts on startup, before the window opens —
// mirrors initConnectionsFromDisk/initSavedQueriesFromDisk.
export async function initPythonSettingsFromDisk(): Promise<void> {
  try {
    const path = settingsFilePath();
    if (path === null) throw new Error('no userData path');
    const raw = await readFile(path, 'utf-8');
    settings = schema.parse(JSON.parse(raw));
  } catch {
    // No file yet (first run), unreadable, or fails validation — start
    // with no override rather than fail startup.
    settings = { pythonPath: null };
  }
}

export function getPythonPathOverride(): string | null {
  return settings.pythonPath;
}

export async function setPythonPathOverride(pythonPath: string | null): Promise<void> {
  settings = { pythonPath };
  // Unlike the read above, this is only ever reached from an IPC handler, so
  // there genuinely is an Electron app — and a silent no-op would leave the
  // user's chosen interpreter unsaved with no indication why.
  const filePath = join(requireUserDataPath(), 'python-settings.json');
  await writeJsonAtomic(filePath, settings);
}
