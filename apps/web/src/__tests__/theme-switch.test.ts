import { afterEach, describe, expect, it, vi } from 'vitest';

import { THEME_STORAGE_KEY, setThemePreference, startThemeSync } from '../lib/theme';
import { fakeBrowser } from './fake-browser';

afterEach(() => {
  vi.unstubAllGlobals();
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('pressing the theme switch', () => {
  it('rises through a view transition: the old theme stays until the browser asks for the new one, and nothing is left after', async () => {
    const browser = fakeBrowser({ systemDark: false, viewTransitions: true });
    setThemePreference('dark');

    expect(browser.transitions).toHaveLength(1);
    // The choice is saved at once, but the page still shows the old theme for the browser to photograph
    expect(browser.store.get(THEME_STORAGE_KEY)).toBe('dark');
    expect(browser.root.dataset.theme).toBeUndefined();
    expect(browser.root.dataset.themeTurn).toBeDefined();
    // Nothing of the new theme shows before the first surface is drawn
    expect(browser.properties.get('--rise')).toMatch(/^polygon\(/);

    browser.transitions[0]!.update();
    expect(browser.root.dataset.theme).toBe('dark');
    expect(browser.metas['theme-color'].content).toBe('#0f1318');
    // The page's own transitions are held off until the rise is over
    expect(browser.root.dataset.themeSwitching).toBeDefined();

    browser.transitions[0]!.finish();
    await settle();
    expect(browser.root.dataset.themeTurn).toBeUndefined();
    expect(browser.root.dataset.themeSwitching).toBeUndefined();
    expect(browser.properties.has('--rise')).toBe(false);
  });

  it('cleans up after a transition that is skipped or fails, and keeps the theme it went to', async () => {
    const browser = fakeBrowser({ systemDark: false, viewTransitions: true });
    setThemePreference('dark');
    browser.transitions[0]!.update();
    browser.transitions[0]!.fail();
    await settle();
    expect(browser.root.dataset.themeTurn).toBeUndefined();
    expect(browser.root.dataset.themeSwitching).toBeUndefined();
    expect(browser.properties.has('--rise')).toBe(false);
    expect(browser.root.dataset.theme).toBe('dark');
  });

  it('applies at once, with no transition, under reduced motion', () => {
    const browser = fakeBrowser({ systemDark: false, viewTransitions: true, reducedMotion: true });
    setThemePreference('dark');
    expect(browser.transitions).toHaveLength(0);
    expect(browser.root.dataset.theme).toBe('dark');
    expect(browser.root.dataset.themeTurn).toBeUndefined();
  });

  it('applies at once in a browser without view transitions', () => {
    const browser = fakeBrowser({ systemDark: false });
    setThemePreference('dark');
    expect(browser.root.dataset.theme).toBe('dark');
    expect(browser.root.dataset.themeTurn).toBeUndefined();
  });

  it('applies at once while a page turn or another rise is under way, so two never fight over the page', () => {
    for (const busy of ['turn', 'themeTurn']) {
      const browser = fakeBrowser({ systemDark: false, viewTransitions: true });
      browser.root.dataset[busy] = '';
      setThemePreference('dark');
      expect(browser.transitions, busy).toHaveLength(0);
      expect(browser.root.dataset.theme, busy).toBe('dark');
    }
  });

  it('applies at once when the choice changes nothing the page shows', () => {
    const browser = fakeBrowser({ systemDark: false, viewTransitions: true });
    browser.root.dataset.theme = 'light';
    setThemePreference('light');
    expect(browser.transitions).toHaveLength(0);
    expect(browser.store.get(THEME_STORAGE_KEY)).toBe('light');
  });
});

describe('the theme following the system and other tabs', () => {
  it('flips at once, never rising, when the system changes under 「跟随系统」', () => {
    const browser = fakeBrowser({ systemDark: false, viewTransitions: true });
    const stop = startThemeSync();
    expect(browser.root.dataset.theme).toBe('light');
    browser.media.matches = true;
    browser.media.listeners.forEach((fn) => fn());
    expect(browser.root.dataset.theme).toBe('dark');
    expect(browser.transitions).toHaveLength(0);
    expect(browser.root.dataset.themeTurn).toBeUndefined();
    stop();
  });

  it('flips at once, never rising, when another tab saves a theme', () => {
    const browser = fakeBrowser({ systemDark: false, viewTransitions: true });
    const stop = startThemeSync();
    browser.otherTabSaves('dark');
    expect(browser.root.dataset.theme).toBe('dark');
    browser.otherTabSaves(null);
    expect(browser.root.dataset.theme).toBe('light');
    expect(browser.transitions).toHaveLength(0);
    stop();
  });
});
