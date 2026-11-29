// App-wide preferences owned by main (src/main/appSettings.ts): theme,
// auto-run policy, first-run flags. Read once, then kept fresh by the
// app:settingsChanged push, so every window and component agrees.
import { useCallback, useEffect, useState } from 'react';
import { DEFAULT_APP_SETTINGS, type AppSettings } from '../../../shared/appSettings';

export interface AppSettingsState {
  settings: AppSettings;
  loaded: boolean;
  update: (patch: Partial<AppSettings>) => Promise<void>;
}

export function useAppSettings(): AppSettingsState {
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_APP_SETTINGS);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let cancelled = false;
    window.api.app
      .getSettings()
      .then((s) => {
        if (!cancelled) {
          setSettings(s);
          setLoaded(true);
        }
      })
      .catch(() => setLoaded(true));
    const off = window.api.app.onSettingsChanged(setSettings);
    return () => {
      cancelled = true;
      off();
    };
  }, []);

  const update = useCallback(async (patch: Partial<AppSettings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
    setSettings(await window.api.app.updateSettings(patch));
  }, []);

  return { settings, loaded, update };
}
