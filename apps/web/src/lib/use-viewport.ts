import { useEffect, useState, type RefObject } from 'react';

import type { Viewport } from './lightbox-math';

/**
 * The size of a full-screen element, known before the first paint. Measured on the element itself: once the page
 * behind stops scrolling, the root element no longer reports the room kept for its scrollbar.
 */
export function useViewport(ref: RefObject<HTMLElement | null>): Viewport {
  const [viewport, setViewport] = useState<Viewport>(() => ({
    width: document.documentElement.clientWidth,
    height: window.innerHeight,
  }));
  useEffect(() => {
    const el = ref.current;
    if (!el) {
      return;
    }
    const observer = new ResizeObserver(() =>
      setViewport((was) =>
        was.width === el.clientWidth && was.height === el.clientHeight
          ? was
          : { width: el.clientWidth, height: el.clientHeight },
      ),
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref]);
  return viewport;
}
