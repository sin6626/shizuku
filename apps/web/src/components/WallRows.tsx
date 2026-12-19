import type { PublicMediaDTO } from '@shizuku/shared';
import { animate, useInView } from 'motion/react';
import { useEffect, useLayoutEffect, useMemo, useRef, type ReactNode } from 'react';

import { computeRows, wallRowsFor } from '../lib/gallery-layout';
import { useLightboxVisibility } from '../lib/lightbox-context';
import { useReducedMotionFlag } from '../lib/motion';
import { PositionedGrid, useContentWidth } from './PositionedGrid';
import { WallTile, type WallTileProps } from './WallTile';

export interface GalleryViewProps extends Pick<WallTileProps, 'onActionError' | 'onOpenLightbox'> {
  readonly items: readonly PublicMediaDTO[];
  readonly ariaLabel: string;
  readonly testId?: string;
}

/** How far apart, in seconds, the pictures of one row come in, left to right. */
const POP_STEP_S = 0.09;

/**
 * A picture comes onto the wall once a third of it is in view, the way Sin picked (the In View example of
 * motion-primitives): from 0.8 and a 10px blur up to itself on Motion's own spring, and as it comes it develops from
 * blue and white into colour (its colour layer is held back until then, `print.css`). Under reduced motion it is simply
 * there. A third in view rather than the example's 250px into it, so a row at the foot of a page that cannot scroll
 * further still comes in.
 */
function PopIn({ id, delay, children }: { readonly id: string; readonly delay: number; readonly children: ReactNode }) {
  const reduced = useReducedMotionFlag();
  const ref = useRef<HTMLDivElement>(null);
  const { hiddenMediaId } = useLightboxVisibility();

  // The picture the viewer is showing is already on the wall: the viewer flies back to it at its full size and in
  // colour, so it is settled at once, with nothing to come in afterwards
  useLayoutEffect(() => {
    const el = ref.current;
    if (hiddenMediaId !== id || !el || el.dataset.seen === 'true') {
      return;
    }
    el.style.transition = 'none';
    el.dataset.seen = 'true';
    void el.offsetWidth;
    el.style.removeProperty('transition');
  }, [hiddenMediaId, id]);
  // Imperative, not a motion.div: the wall's AnimatePresence skips every `initial` under it
  const seen = useInView(ref, { once: true, amount: 0.35 });

  // Read once when the picture comes in, so a wall that reflows afterwards never brings a picture in twice
  const wait = useRef(delay);
  wait.current = delay;

  useEffect(() => {
    const el = ref.current;
    if (!seen || !el || el.dataset.seen === 'true') {
      return;
    }
    let pop: ReturnType<typeof animate> | null = null;
    const timer = window.setTimeout(() => {
      // Settled meanwhile for the viewer: nothing left to come in
      if (el.dataset.seen === 'true') {
        return;
      }
      // The spring takes the scale from where the waiting state leaves it; the fade and the blur are a CSS transition
      // (print.css) that ends on no filter at all, so no picture is left as its own layer
      el.style.transform = 'scale(0.8)';
      el.dataset.seen = 'true';
      pop = animate(el, { scale: [0.8, 1] }, { type: 'spring', stiffness: 500, damping: 25 });
    }, wait.current * 1000);
    return () => {
      window.clearTimeout(timer);
      pop?.stop();
    };
  }, [seen]);

  if (reduced) {
    return children;
  }
  return (
    <div ref={ref} className="sz-pop h-full w-full" data-seen="false">
      {children}
    </div>
  );
}

/** A · The wall: uncropped pictures in rows of nearly one height, edge to edge. */
export function WallRows({
  items,
  ariaLabel,
  testId,
  onActionError,
  onOpenLightbox,
}: GalleryViewProps) {
  const [ref, width] = useContentWidth<HTMLDivElement>();
  const layout = useMemo(
    () =>
      computeRows(items, width, wallRowsFor(width, window.innerHeight)),
    [items, width],
  );
  // Each picture's place in its own row, counted from the left
  const inRow = useMemo(() => {
    const seen = new Map<number, number>();
    return new Map(
      layout.tiles.map((tile) => {
        const n = seen.get(tile.y) ?? 0;
        seen.set(tile.y, n + 1);
        return [tile.item.id, n] as const;
      }),
    );
  }, [layout]);

  return (
    <div ref={ref} className="w-full">
      {width > 0 && (
        <PositionedGrid
          layout={layout}
          ariaLabel={ariaLabel}
          testId={testId}
          renderTile={(tile, index) => (
            <PopIn id={tile.item.id} delay={(inRow.get(tile.item.id) ?? 0) * POP_STEP_S}>
              <WallTile
                item={tile.item}
                renderedWidth={tile.w}
                eager={index < 8}
                onActionError={onActionError}
                onOpenLightbox={onOpenLightbox}
              />
            </PopIn>
          )}
        />
      )}
    </div>
  );
}
