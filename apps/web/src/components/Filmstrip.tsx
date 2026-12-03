import type { PublicMediaDTO } from '@shizuku/shared';
import { useMemo } from 'react';

import { useContentWidth } from './PositionedGrid';

const GAP = 3;
const EDGE = 14;
const THUMB_HEIGHT = 48;
const ACTIVE_HEIGHT = 60;
/** Thumbnails mounted on each side of the active one; long feeds keep the DOM small. */
const REACH = 36;

function thumbWidth(item: PublicMediaDTO, height: number): number {
  const ratio = item.width / item.height;
  return Math.min(1.5, Math.max(0.62, ratio)) * height;
}

export interface FilmstripProps {
  readonly items: readonly PublicMediaDTO[];
  readonly activeIndex: number;
  readonly onSelect: (index: number) => void;
}

export function Filmstrip({ items, activeIndex, onSelect }: FilmstripProps) {
  const [ref, width] = useContentWidth<HTMLElement>();

  const { slots, total } = useMemo(() => {
    let x = 0;
    const placed = items.map((item, index) => {
      const w = thumbWidth(item, index === activeIndex ? ACTIVE_HEIGHT : THUMB_HEIGHT);
      const slot = { x, w };
      x += w + GAP;
      return slot;
    });
    return { slots: placed, total: x - GAP };
  }, [activeIndex, items]);

  const active = slots[activeIndex];
  // Centre the active picture, but never leave half the strip empty at either end.
  const centre = active ? active.x + active.w / 2 : 0;
  const overflow = total + EDGE * 2 - width;
  const shift =
    overflow <= 0
      ? (width - total) / 2
      : Math.min(EDGE, Math.max(width - EDGE - total, width / 2 - centre));

  return (
    <nav ref={ref} aria-label="图片导览" data-testid="lightbox-filmstrip" className="sz-strip">
      {width > 0 && (
        <div className="sz-strip-run" style={{ transform: `translateX(${shift}px)` }}>
          {items.map((item, index) =>
            Math.abs(index - activeIndex) > REACH ? null : (
              <button
                key={item.id}
                type="button"
                tabIndex={index === activeIndex ? 0 : -1}
                aria-label={item.title ?? `第 ${index + 1} 张`}
                aria-current={index === activeIndex ? 'true' : undefined}
                onClick={() => onSelect(index)}
                className="sz-cyan"
                style={{ left: slots[index]!.x, width: slots[index]!.w }}
              >
                <img
                  src={item.thumbUrl}
                  alt=""
                  draggable={false}
                  className={index === activeIndex ? undefined : 'sz-mono'}
                />
              </button>
            ),
          )}
        </div>
      )}
    </nav>
  );
}
