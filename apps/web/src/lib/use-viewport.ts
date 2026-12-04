import { useEffect, useState } from 'react';

import type { Viewport } from './lightbox-math';

function readViewport(): Viewport {
  return { width: document.documentElement.clientWidth, height: window.innerHeight };
}

/** Screen size without the scrollbar, known before the first paint. */
export function useViewport(): Viewport {
  const [viewport, setViewport] = useState(readViewport);
  useEffect(() => {
    const sync = () => setViewport(readViewport());
    window.addEventListener('resize', sync);
    return () => window.removeEventListener('resize', sync);
  }, []);
  return viewport;
}
