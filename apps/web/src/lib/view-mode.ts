import { useCallback, useState } from 'react';

/** How the public wall hangs its pictures: A spreads, B horizontal hall, C title index. */
export type ViewMode = 'wall' | 'hall' | 'index';

export const VIEW_MODES: readonly ViewMode[] = ['wall', 'hall', 'index'];
export const VIEW_MODE_STORAGE_KEY = 'shizuku:view';

export function parseViewMode(raw: string | null | undefined): ViewMode {
  return VIEW_MODES.find((mode) => mode === raw) ?? 'wall';
}

export function readStored(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    // Storage can be blocked (private mode, embedded frame); the choice then lasts for this page only.
    return null;
  }
}

export function writeStored(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // See readStored.
  }
}

export function useViewMode(): readonly [ViewMode, (next: ViewMode) => void] {
  const [mode, setMode] = useState<ViewMode>(() => parseViewMode(readStored(VIEW_MODE_STORAGE_KEY)));
  const choose = useCallback((next: ViewMode) => {
    setMode(next);
    writeStored(VIEW_MODE_STORAGE_KEY, next);
  }, []);
  return [mode, choose];
}

/** A remembered number inside a range, e.g. the library picture size. */
export function useStoredNumber(
  key: string,
  fallback: number,
  min: number,
  max: number,
): readonly [number, (next: number) => void] {
  const [value, setValue] = useState(() => {
    const raw = readStored(key);
    const parsed = raw === null ? Number.NaN : Number(raw);
    return parsed >= min && parsed <= max ? parsed : fallback;
  });
  const update = useCallback(
    (next: number) => {
      setValue(next);
      writeStored(key, String(next));
    },
    [key],
  );
  return [value, update];
}
