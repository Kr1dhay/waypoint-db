// General app preferences that main has to know about, as opposed to purely
// visual ones that live in renderer localStorage:
//   - theme: drives nativeTheme, so window chrome and the pre-paint background
//     match before React has loaded.
//   - autoRunReadOnly: a safety policy that main enforces when the AI proposes
//     SQL. It can't live in the renderer, which could be bypassed.
//   - pythonSetupSeen: whether the Python notebook setup guide was dismissed.
import { join } from 'node:path';
import { nativeTheme } from 'electron';
import { z } from 'zod';
import { DEFAULT_APP_SETTINGS, type AppSettings } from '../shared/appSettings';
import { userDataPath } from './appPaths';
import { readJsonStore, serialJsonWriter } from './fsAtomic';

const schema = z.object({
  theme: z.enum(['system', 'light', 'dark']).default(DEFAULT_APP_SETTINGS.theme),
  autoRunReadOnly: z.boolean().default(DEFAULT_APP_SETTINGS.autoRunReadOnly),
  pythonSetupSeen: z.boolean().default(DEFAULT_APP_SETTINGS.pythonSetupSeen),
});

let settings: AppSettings = { ...DEFAULT_APP_SETTINGS };
const listeners = new Set<(s: AppSettings) => void>();

function filePath(): string | null {
  const dir = userDataPath();
  return dir === null ? null : join(dir, 'app-settings.json');
}

const write = serialJsonWriter(filePath);

function applyTheme(): void {
  nativeTheme.themeSource = settings.theme;
}

export async function initAppSettingsFromDisk(): Promise<void> {
  const path = filePath();
  if (path !== null) {
    await readJsonStore(path, (raw) => {
      settings = schema.parse(raw);
    });
  }
  applyTheme();
}

export function getAppSettings(): AppSettings {
  return settings;
}

export async function updateAppSettings(patch: unknown): Promise<AppSettings> {
  const parsed = schema.partial().strict().parse(patch);
  settings = { ...settings, ...parsed };
  applyTheme();
  await write(settings);
  for (const listener of listeners) listener(settings);
  return settings;
}

export function onAppSettingsChanged(listener: (s: AppSettings) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export async function resetAppSettings(): Promise<void> {
  settings = { ...DEFAULT_APP_SETTINGS };
  applyTheme();
  await write(settings);
  for (const listener of listeners) listener(settings);
}
