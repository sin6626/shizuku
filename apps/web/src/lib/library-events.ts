const LIBRARY_MUTATED_EVENT = 'shizuku:library-mutated';

/**
 * Notifies any mounted live background library route (e.g. behind modal lightbox)
 * to refresh media & collection state after an admin mutation.
 */
export function dispatchLibraryMutated(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(LIBRARY_MUTATED_EVENT));
  }
}

export function subscribeLibraryMutated(listener: () => void): () => void {
  if (typeof window === 'undefined') {
    return () => undefined;
  }
  window.addEventListener(LIBRARY_MUTATED_EVENT, listener);
  return () => window.removeEventListener(LIBRARY_MUTATED_EVENT, listener);
}
