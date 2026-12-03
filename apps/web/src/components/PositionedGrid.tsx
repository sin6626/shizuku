import { AnimatePresence, motion, type Transition } from 'motion/react';
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';

import type { AspectItem, GalleryLayout, PlacedTile } from '../lib/gallery-layout';
import { createPanelTransition, useReducedMotionFlag } from '../lib/motion';

export interface TileMotionConfig {
  readonly layout: boolean;
  readonly transition: Transition;
}

/** Filtering moves surviving pictures to their new place; reduced motion keeps only the fade. */
export function getTileMotionConfig(reducedMotion: boolean): TileMotionConfig {
  const transition = createPanelTransition(reducedMotion);
  return { layout: !reducedMotion, transition };
}

/** Content width of an element, measured before paint and again only when the width itself changes. */
export function useContentWidth<E extends HTMLElement>(): readonly [React.RefObject<E | null>, number] {
  const ref = useRef<E>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) {
      return;
    }
    const sync = () => setWidth(el.clientWidth);
    sync();
    const observer = new ResizeObserver(sync);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, width];
}

export interface PositionedGridProps<T extends AspectItem> {
  readonly layout: GalleryLayout<T>;
  readonly renderTile: (tile: PlacedTile<T>, index: number) => ReactNode;
  readonly ariaLabel: string;
  readonly testId?: string;
}

export function PositionedGrid<T extends AspectItem>({
  layout,
  renderTile,
  ariaLabel,
  testId,
}: PositionedGridProps<T>) {
  const tileMotion = getTileMotionConfig(useReducedMotionFlag());
  // Positions animate when the set of pictures changes, never while the window is being resized.
  const signature = layout.tiles.map((tile) => tile.item.id).join();

  return (
    <section
      aria-label={ariaLabel}
      data-testid={testId}
      className="relative w-full"
      style={{ height: layout.height }}
    >
      <AnimatePresence initial={false}>
        {layout.tiles.map((tile, index) => (
          <motion.div
            key={tile.item.id}
            layout={tileMotion.layout}
            layoutDependency={signature}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={tileMotion.transition}
            data-masonry-item={tile.item.id}
            className="absolute"
            style={{ left: tile.x, top: tile.y, width: tile.w, height: tile.h }}
          >
            {renderTile(tile, index)}
          </motion.div>
        ))}
      </AnimatePresence>
    </section>
  );
}
