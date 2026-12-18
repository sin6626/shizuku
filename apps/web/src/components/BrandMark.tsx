import { useEffect, useRef } from 'react';

import { setWaterLevel } from '../lib/water-level';

/** The name as it is signed: 雫 in the display voice, then shizuku in its Latin italic. */
export function BrandMark() {
  return (
    <span className="sz-wordmark" data-testid="brand-mark">
      <b>雫</b>
      <i>shizuku</i>
    </span>
  );
}

/**
 * The hairline under the top bar holds the page's water: a length of blue that grows as the wall is seen, the share of
 * the page scrolled through (the hall scrolls sideways in itself) times the share of the feed that is on the page. It
 * is full only at the very end, with everything in.
 */
export function WaterLine({ seen }: { readonly seen: number }) {
  const lineRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const line = lineRef.current!;
    let frame = 0;
    const update = () => {
      frame = 0;
      const hall = document.querySelector<HTMLElement>('.sz-hall');
      const reach = Math.min(
        1,
        hall && hall.scrollWidth > hall.clientWidth + 1
          ? (hall.scrollLeft + hall.clientWidth) / hall.scrollWidth
          : (window.scrollY + window.innerHeight) / Math.max(1, document.documentElement.scrollHeight),
      );
      const level = Math.min(1, reach * seen);
      line.style.setProperty('--level', String(level));
      line.dataset.level = level.toFixed(3);
      setWaterLevel(level);
    };
    const ask = () => {
      frame ||= requestAnimationFrame(update);
    };
    update();
    // Capture hears the hall's own sideways scroll as well as the page's
    document.addEventListener('scroll', ask, { passive: true, capture: true });
    window.addEventListener('resize', ask);
    const grows = new ResizeObserver(ask);
    grows.observe(document.body);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('scroll', ask, { capture: true });
      window.removeEventListener('resize', ask);
      grows.disconnect();
      setWaterLevel(0);
    };
  }, [seen]);

  return <span ref={lineRef} className="sz-waterline" data-testid="water-line" aria-hidden="true" />;
}
