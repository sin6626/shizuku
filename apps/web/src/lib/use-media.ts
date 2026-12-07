import { useCallback, useSyncExternalStore } from 'react';

/** Whether a media query matches, kept in step with the window. */
export function useMedia(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const list = window.matchMedia(query);
      list.addEventListener('change', onChange);
      return () => list.removeEventListener('change', onChange);
    },
    [query],
  );
  return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches);
}

/** Phones: where menus become bottom sheets. */
export const PHONE_QUERY = '(max-width: 767px)';
