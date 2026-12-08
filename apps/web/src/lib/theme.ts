import { useSyncExternalStore } from 'react';

/**
 * Light, dark, or whatever the system says. The choice is remembered per browser; the theme is
 * written onto <html> as `data-theme` before the first frame by the inline script in index.html,
 * and kept there by `startThemeSync` once the app runs. Both read the same key and colours.
 */
export type ThemePreference = 'system' | 'light' | 'dark';
export type Theme = 'light' | 'dark';

export const THEME_STORAGE_KEY = 'shizuku-theme';
/** The canvas each theme paints first; index.html and the dark tokens use the same two values. */
export const THEME_CANVAS: Record<Theme, string> = { light: '#ffffff', dark: '#0f1318' };
export const THEME_PREFERENCES: readonly ThemePreference[] = ['system', 'light', 'dark'];

const DARK_QUERY = '(prefers-color-scheme: dark)';
const CHANGE_EVENT = 'shizuku-theme-change';

export function parseThemePreference(raw: string | null): ThemePreference {
  return raw === 'light' || raw === 'dark' ? raw : 'system';
}

export function resolveTheme(preference: ThemePreference, systemDark: boolean): Theme {
  if (preference === 'system') {
    return systemDark ? 'dark' : 'light';
  }
  return preference;
}

export function readThemePreference(): ThemePreference {
  try {
    return parseThemePreference(window.localStorage.getItem(THEME_STORAGE_KEY));
  } catch (err: unknown) {
    // Storage can be off (private mode, blocked cookies); following the system is the honest answer
    console.warn('[theme] could not read the saved theme', err);
    return 'system';
  }
}

function systemIsDark(): boolean {
  return window.matchMedia(DARK_QUERY).matches;
}

export function systemTheme(): Theme {
  return systemIsDark() ? 'dark' : 'light';
}

export function currentTheme(): Theme {
  return resolveTheme(readThemePreference(), systemIsDark());
}

/** Writes the theme onto the page. While it changes, nothing transitions, so it flips in one frame. */
export function applyTheme(theme: Theme, root: HTMLElement = document.documentElement): void {
  if (root.dataset.theme === theme) {
    return;
  }
  root.dataset.themeSwitching = '';
  root.dataset.theme = theme;
  root.style.colorScheme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEME_CANVAS[theme]);
  // `only light` keeps the browser's own auto-darkening off the light theme
  document
    .querySelector('meta[name="color-scheme"]')
    ?.setAttribute('content', theme === 'dark' ? 'dark' : 'only light');
  requestAnimationFrame(() => requestAnimationFrame(() => delete root.dataset.themeSwitching));
}

export function setThemePreference(preference: ThemePreference): void {
  try {
    if (preference === 'system') {
      window.localStorage.removeItem(THEME_STORAGE_KEY);
    } else {
      window.localStorage.setItem(THEME_STORAGE_KEY, preference);
    }
  } catch (err: unknown) {
    console.warn('[theme] could not save the theme; it holds until the page reloads', err);
  }
  applyTheme(resolveTheme(preference, systemIsDark()));
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

/** Follows the system while the choice is 「跟随系统」, and other tabs when they change it. */
export function startThemeSync(): () => void {
  const media = window.matchMedia(DARK_QUERY);
  const sync = () => {
    applyTheme(currentTheme());
    window.dispatchEvent(new Event(CHANGE_EVENT));
  };
  const onStorage = (event: StorageEvent) => {
    if (event.key === THEME_STORAGE_KEY || event.key === null) {
      sync();
    }
  };
  applyTheme(currentTheme());
  media.addEventListener('change', sync);
  window.addEventListener('storage', onStorage);
  return () => {
    media.removeEventListener('change', sync);
    window.removeEventListener('storage', onStorage);
  };
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener(CHANGE_EVENT, onChange);
  return () => window.removeEventListener(CHANGE_EVENT, onChange);
}

/** The saved choice and what it shows right now, kept in step with the system and other tabs. */
export function useTheme(): {
  readonly preference: ThemePreference;
  readonly theme: Theme;
  readonly setPreference: (next: ThemePreference) => void;
} {
  const preference = useSyncExternalStore(subscribe, readThemePreference);
  const theme = useSyncExternalStore(subscribe, currentTheme);
  return { preference, theme, setPreference: setThemePreference };
}
