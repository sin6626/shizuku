import { vi } from 'vitest';

import { THEME_STORAGE_KEY } from '../lib/theme';

export const VIEW_STORAGE_KEY = 'shizuku:view';

export interface FakeBrowserOptions {
  readonly saved?: string | null;
  readonly systemDark: boolean;
  /** The wall's remembered way of hanging (`shizuku:view`). */
  readonly view?: string | null;
  /** Where the page is. */
  readonly path?: string;
  readonly reducedMotion?: boolean;
  /** Whether the browser has view transitions; each one started waits for the test to run it and to end it. */
  readonly viewTransitions?: boolean;
}

export interface FakeTransition {
  /** The browser has captured the old page and now asks for the new one. */
  update(): void;
  finish(): void;
  fail(): void;
}

/** Just enough of a browser for the theme: storage, the two media queries, <html>, its two metas, and view transitions. */
export function fakeBrowser(options: FakeBrowserOptions) {
  const store = new Map<string, string>();
  if (options.saved != null) {
    store.set(THEME_STORAGE_KEY, options.saved);
  }
  if (options.view != null) {
    store.set(VIEW_STORAGE_KEY, options.view);
  }
  const dark = {
    matches: options.systemDark,
    listeners: new Set<() => void>(),
    addEventListener(_type: string, fn: () => void) {
      this.listeners.add(fn);
    },
    removeEventListener(_type: string, fn: () => void) {
      this.listeners.delete(fn);
    },
  };
  const media = dark;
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
  const properties = new Map<string, string>();
  const root = {
    dataset: {} as Record<string, string>,
    style: {
      colorScheme: '',
      setProperty: (name: string, value: string) => void properties.set(name, value),
      removeProperty: (name: string) => void properties.delete(name),
      getPropertyValue: (name: string) => properties.get(name) ?? '',
    },
  };
  const localStorage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
  };
  const matchMedia = (query: string) => (query.includes('reduced-motion') ? { matches: options.reducedMotion === true } : dark);

  const transitions: FakeTransition[] = [];
  const shape = () => ({
    classList: { add() {} },
    setAttribute() {},
    append() {},
    remove() {},
  });
  const document = {
    documentElement: root,
    body: { append() {} },
    createElementNS: shape,
    getAnimations: () => [],
    querySelector: (selector: string) =>
      selector.includes('theme-color') ? meta('theme-color') : meta('color-scheme'),
    startViewTransition: undefined as undefined | ((update: () => void) => unknown),
  };
  if (options.viewTransitions) {
    document.startViewTransition = vi.fn((update: () => void) => {
      let finish = () => {};
      let fail = (_: unknown) => {};
      const finished = new Promise<void>((resolve, reject) => {
        finish = resolve;
        fail = reject;
      });
      transitions.push({ update, finish, fail: () => fail(new Error('skipped')) });
      return { ready: new Promise<void>(() => {}), finished };
    });
  }
  vi.stubGlobal('window', {
    localStorage,
    matchMedia,
    innerWidth: 1440,
    innerHeight: 900,
    addEventListener: target.addEventListener.bind(target),
    removeEventListener: target.removeEventListener.bind(target),
    dispatchEvent: target.dispatchEvent.bind(target),
  });
  vi.stubGlobal('document', document);
  vi.stubGlobal('location', { pathname: options.path ?? '/' });
  vi.stubGlobal('requestAnimationFrame', (cb: () => void) => {
    cb();
    return 0;
  });
  vi.stubGlobal('cancelAnimationFrame', () => {});
  /** Another tab changes the saved theme. */
  const otherTabSaves = (value: string | null) => {
    if (value === null) {
      store.delete(THEME_STORAGE_KEY);
    } else {
      store.set(THEME_STORAGE_KEY, value);
    }
    window.dispatchEvent(Object.assign(new Event('storage'), { key: THEME_STORAGE_KEY }));
  };
  return { store, media, metas, root, properties, localStorage, matchMedia, document, transitions, otherTabSaves };
}
