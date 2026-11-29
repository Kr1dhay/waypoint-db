// App-wide preferences persisted by main (see src/main/appSettings.ts).
export type ThemePreference = 'system' | 'light' | 'dark';

export interface AppSettings {
  theme: ThemePreference;
  // When true, SQL the AI proposes that is verified read-only runs without an
  // approval click (safety notebooks). When false, every statement waits.
  autoRunReadOnly: boolean;
  pythonSetupSeen: boolean;
}

export const DEFAULT_APP_SETTINGS: AppSettings = {
  theme: 'system',
  autoRunReadOnly: true,
  pythonSetupSeen: false,
};

/** Pushed to the renderer for errors nothing else caught, shown as a toast. */
export interface MainErrorReport {
  message: string;
}
