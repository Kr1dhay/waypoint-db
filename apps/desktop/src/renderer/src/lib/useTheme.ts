// Theme preference (system / light / dark) and the theme actually showing.
//
// The preference is stored by main, which applies it through
// nativeTheme.themeSource. Chromium then reports it as prefers-color-scheme,
// which is what app.css keys off. So switching themes is one IPC call, and
// "system" follows the OS live with no extra code.
//
// `isDark` is for the few things that can't use CSS variables: CodeMirror's
// base theme flag and the ECharts theme name.
import { useEffect, useState } from 'react';
import type { ThemePreference } from '../../../shared/appSettings';

const QUERY = '(prefers-color-scheme: dark)';
const LEGACY_KEY = 'ai-database:theme';

export function useResolvedDark(): boolean {
  const [dark, setDark] = useState(() => window.matchMedia(QUERY).matches);
  useEffect(() => {
    const mql = window.matchMedia(QUERY);
    const onChange = (): void => setDark(mql.matches);
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
  }, []);
  return dark;
}

/**
 * One-time migration from the old localStorage theme (four themes, renderer
 * only) to the main-owned preference. Only an explicit light choice carries
 * over: the old default was dark for everyone, so everyone else gets System.
 */
export function takeLegacyThemePreference(): ThemePreference | null {
  try {
    const legacy = localStorage.getItem(LEGACY_KEY);
    if (legacy === null) return null;
    localStorage.removeItem(LEGACY_KEY);
    return legacy === 'light' || legacy === 'soft-light' ? 'light' : null;
  } catch {
    return null;
  }
}
