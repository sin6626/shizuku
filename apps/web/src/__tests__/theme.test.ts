import type { StorageProfilesListResponse } from '@shizuku/shared';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { markAdminUnauthenticated } from '../lib/auth-store';
import { settingsCache } from '../lib/settings-cache';
import {
  THEME_CANVAS,
  THEME_STORAGE_KEY,
  parseThemePreference,
  resolveTheme,
  setThemePreference,
  startThemeSync,
} from '../lib/theme';

const WEB_ROOT = path.resolve(__dirname, '../..');
const read = (file: string) => readFileSync(path.join(WEB_ROOT, file), 'utf8');

/** Just enough of a browser for the theme: storage, the dark query, <html> and its two metas. */
function fakeBrowser(options: { saved?: string | null; systemDark: boolean }) {
  const store = new Map<string, string>();
  if (options.saved != null) {
    store.set(THEME_STORAGE_KEY, options.saved);
  }
  const media = {
    matches: options.systemDark,
    listeners: new Set<() => void>(),
    addEventListener(_type: string, fn: () => void) {
      this.listeners.add(fn);
    },
    removeEventListener(_type: string, fn: () => void) {
      this.listeners.delete(fn);
    },
  };
  const target = new EventTarget();
  const metas = {
    'theme-color': { content: '#ffffff' },
    'color-scheme': { content: 'only light' },
  };
  const meta = (name: 'theme-color' | 'color-scheme') => ({
    get content() {
      return metas[name].content;
    },
    set content(value: string) {
      metas[name].content = value;
    },
    setAttribute(_attr: string, value: string) {
      metas[name].content = value;
    },
  });
  const root = { dataset: {} as Record<string, string>, style: {} as Record<string, string> };
  const localStorage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
  };
  const matchMedia = () => media;
  const document = {
    documentElement: root,
    querySelector: (selector: string) =>
      selector.includes('theme-color') ? meta('theme-color') : meta('color-scheme'),
  };
  vi.stubGlobal('window', {
    localStorage,
    matchMedia,
    addEventListener: target.addEventListener.bind(target),
    removeEventListener: target.removeEventListener.bind(target),
    dispatchEvent: target.dispatchEvent.bind(target),
  });
  vi.stubGlobal('document', document);
  vi.stubGlobal('requestAnimationFrame', (cb: () => void) => {
    cb();
    return 0;
  });
  return { store, media, metas, root, localStorage, matchMedia, document };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('theme: light, dark or the system', () => {
  it('reads only the two explicit choices and resolves the rest by the system', () => {
    expect(parseThemePreference('dark')).toBe('dark');
    expect(parseThemePreference('light')).toBe('light');
    expect(parseThemePreference(null)).toBe('system');
    expect(parseThemePreference('sepia')).toBe('system');
    expect(resolveTheme('system', true)).toBe('dark');
    expect(resolveTheme('system', false)).toBe('light');
    expect(resolveTheme('light', true)).toBe('light');
    expect(resolveTheme('dark', false)).toBe('dark');
  });

  it('saves an explicit choice, forgets it for 「跟随系统」, and repaints <html> and the metas', () => {
    const browser = fakeBrowser({ systemDark: false });
    setThemePreference('dark');
    expect(browser.store.get(THEME_STORAGE_KEY)).toBe('dark');
    expect(browser.root.dataset.theme).toBe('dark');
    expect(browser.root.style.colorScheme).toBe('dark');
    expect(browser.metas['theme-color'].content).toBe(THEME_CANVAS.dark);
    expect(browser.metas['color-scheme'].content).toBe('dark');
    // The one-frame guard that keeps transitions from fading the change in is gone again
    expect(browser.root.dataset.themeSwitching).toBeUndefined();

    setThemePreference('system');
    expect(browser.store.has(THEME_STORAGE_KEY)).toBe(false);
    expect(browser.root.dataset.theme).toBe('light');
    expect(browser.metas['color-scheme'].content).toBe('only light');
  });

  it('follows the system while it is the choice, and ignores it once a theme is picked', () => {
    const browser = fakeBrowser({ systemDark: false });
    const stop = startThemeSync();
    expect(browser.root.dataset.theme).toBe('light');

    browser.media.matches = true;
    browser.media.listeners.forEach((fn) => fn());
    expect(browser.root.dataset.theme).toBe('dark');

    setThemePreference('light');
    browser.media.matches = true;
    browser.media.listeners.forEach((fn) => fn());
    expect(browser.root.dataset.theme).toBe('light');
    stop();
    expect(browser.media.listeners.size).toBe(0);
  });
});

describe('theme: the first frame', () => {
  const html = read('index.html');
  const inline = html.match(/<script>([\s\S]*?)<\/script>/)?.[1] ?? '';

  it('decides the theme in <head> exactly as the app does, for every saved choice and system', () => {
    expect(inline).toContain(`'${THEME_STORAGE_KEY}'`);
    const cases: Array<[string | null, boolean]> = [
      [null, false],
      [null, true],
      ['light', true],
      ['dark', false],
      ['garbage', true],
    ];
    for (const [saved, systemDark] of cases) {
      const browser = fakeBrowser({ saved, systemDark });
      new Function('localStorage', 'matchMedia', 'document', inline)(
        browser.localStorage,
        browser.matchMedia,
        browser.document,
      );
      const expected = resolveTheme(parseThemePreference(saved), systemDark);
      expect(browser.root.dataset.theme, `${saved} / system dark ${systemDark}`).toBe(expected);
      expect(browser.root.style.colorScheme).toBe(expected);
      expect(browser.metas['theme-color'].content).toBe(THEME_CANVAS[expected]);
    }
  });

  it('paints the same canvas before the CSS arrives as the tokens paint after', () => {
    const darkCss = read('src/styles/dark.css');
    const indexCss = read('src/index.css');
    expect(html).toContain(`html[data-theme="dark"] { background: ${THEME_CANVAS.dark};`);
    expect(darkCss).toContain(`--color-bg: ${THEME_CANVAS.dark};`);
    expect(indexCss).toContain(`--color-bg: ${THEME_CANVAS.light};`);
  });
});

describe('theme: dark covers every colour', () => {
  it('gives every colour token of the light theme a dark value', () => {
    const indexCss = read('src/index.css');
    const theme = indexCss.slice(indexCss.indexOf('@theme static'), indexCss.indexOf('}', indexCss.indexOf('@theme static')));
    const lightTokens = [...theme.matchAll(/(--color-[a-z0-9-]+):/g)].map((m) => m[1]);
    const darkCss = read('src/styles/dark.css');
    const darkBlock = darkCss.slice(darkCss.indexOf(':root[data-theme="dark"]'), darkCss.indexOf('\n}\n'));
    const missing = lightTokens.filter((token) => !darkBlock.includes(`${token}:`));
    expect(lightTokens.length).toBeGreaterThan(40);
    expect(missing).toEqual([]);
  });

  it('paints no surface white by hand: whites come from tokens, so dark can repaint them', () => {
    const styleDir = path.join(WEB_ROOT, 'src/styles');
    const offenders = readdirSync(styleDir)
      .filter((name) => name !== 'dark.css')
      .flatMap((name) =>
        readFileSync(path.join(styleDir, name), 'utf8')
          .split('\n')
          .map((line, i) => ({ where: `${name}:${i + 1}`, line }))
          .filter(({ line }) => /(background(-color)?:[^;]*|border[^;]*)#fff(fff)?\b/i.test(line)),
      );
    expect(offenders).toEqual([]);
    expect(read('src/App.tsx')).not.toMatch(/bg-\[#fff/i);
  });
});

describe('signing out forgets the settings page too', () => {
  it('clears the cached storage and token answers along with the library cache', () => {
    settingsCache.storage = { items: [] } as unknown as StorageProfilesListResponse;
    settingsCache.tokens = [];
    settingsCache.owner = { name: 'Sin', loginName: 'Sin', customName: null, avatarUrl: null, provider: 'github' };
    markAdminUnauthenticated();
    expect(settingsCache.storage).toBeNull();
    expect(settingsCache.tokens).toBeNull();
    expect(settingsCache.owner).toBeNull();
  });
});
