import { useRef, type MouseEvent } from 'react';

import type { RectBox } from './lightbox-math';

/**
 * Opens the lightbox from a tile link. Modified clicks keep their native meaning (new tab, new window).
 * `rectOf` is the picture the lightbox grows out of when it is not the link itself.
 */
export function useTileLink(onOpen: (originRect: RectBox | null) => void, rectOf?: () => Element | null) {
  const ref = useRef<HTMLAnchorElement>(null);
  const onClick = (event: MouseEvent<HTMLAnchorElement>) => {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }
    event.preventDefault();
    // Closing the viewer goes back to this entry. The page must stay where it is, not where the browser left it once.
    window.history.scrollRestoration = 'manual';
    const rect = (rectOf ? rectOf() : ref.current)?.getBoundingClientRect();
    onOpen(
      rect && rect.width > 0
        ? { left: rect.left, top: rect.top, width: rect.width, height: rect.height }
        : null,
    );
  };
  return { ref, onClick };
}
