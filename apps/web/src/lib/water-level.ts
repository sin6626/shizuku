type Listener = (level: number) => void;

let current = 0;
const listeners = new Set<Listener>();

/** The page's water as the top bar's line last measured it: 0 with nothing seen, 1 at the very end with all of it in. */
export function setWaterLevel(level: number): void {
  if (level === current) {
    return;
  }
  current = level;
  listeners.forEach((listener) => listener(level));
}

/** Hears the level now and every time it changes, until the returned function is called. */
export function onWaterLevel(listener: Listener): () => void {
  listeners.add(listener);
  listener(current);
  return () => {
    listeners.delete(listener);
  };
}
