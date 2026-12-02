import { AnimatePresence, LayoutGroup, motion, type Transition } from 'motion/react';
import type { ReactNode } from 'react';
import { useEffect, useId, useMemo, useState } from 'react';

import { createPanelTransition, useReducedMotionFlag } from '../lib/motion';

export interface MasonryAspectItem {
  readonly id: string;
  readonly width: number;
  readonly height: number;
}

export type MasonryColumnCount = 2 | 3 | 4 | 5;

const GAP_HEIGHT_WEIGHT = 0.06;

/**
 * Exact DESIGN.md & T09 breakpoint column ladder:
 * >= 1536px: 5 cols (or capped by maxColumns), 1280-1535px: 4, 768-1279px: 3, < 768px: 2.
 */
export function getMasonryColumnCount(
  viewportWidth: number,
  maxColumns: MasonryColumnCount = 5,
): MasonryColumnCount {
  let raw: MasonryColumnCount = 2;
  if (viewportWidth >= 1536) {
    raw = 5;
  } else if (viewportWidth >= 1280) {
    raw = 4;
  } else if (viewportWidth >= 768) {
    raw = 3;
  }
  return Math.min(raw, maxColumns) as MasonryColumnCount;
}

/**
 * Row-major shortest-column distribution using real image aspect ratios (height / width).
 * Appending subsequent cursor pages preserves all earlier item column assignments with 0px shift.
 */
export function distributeMasonryColumns<T extends MasonryAspectItem>(
  items: readonly T[],
  columnCount: number,
): T[][] {
  const safeCols = Math.max(1, Math.trunc(columnCount));
  const columns: T[][] = Array.from({ length: safeCols }, () => []);
  const heights = new Array<number>(safeCols).fill(0);

  for (const item of items) {
    let shortestIndex = 0;
    let shortestHeight = heights[0] ?? 0;

    for (let i = 1; i < safeCols; i += 1) {
      const candidate = heights[i] ?? 0;
      if (candidate < shortestHeight) {
        shortestHeight = candidate;
        shortestIndex = i;
      }
    }

    columns[shortestIndex]!.push(item);
    const ratio = item.width > 0 && item.height > 0 ? item.height / item.width : 1;
    heights[shortestIndex] = shortestHeight + ratio + GAP_HEIGHT_WEIGHT;
  }

  return columns;
}

function readCurrentColumnCount(maxColumns: MasonryColumnCount): MasonryColumnCount {
  if (typeof window === 'undefined') {
    return Math.min(4, maxColumns) as MasonryColumnCount;
  }
  return getMasonryColumnCount(window.innerWidth, maxColumns);
}

function useBreakpointColumnCount(maxColumns: MasonryColumnCount): MasonryColumnCount {
  const [columnCount, setColumnCount] = useState<MasonryColumnCount>(() =>
    readCurrentColumnCount(maxColumns),
  );

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }

    const queries = [
      window.matchMedia('(min-width: 768px)'),
      window.matchMedia('(min-width: 1280px)'),
      window.matchMedia('(min-width: 1536px)'),
    ];

    const sync = () => {
      setColumnCount(readCurrentColumnCount(maxColumns));
    };

    sync();
    for (const mq of queries) {
      mq.addEventListener('change', sync);
    }
    return () => {
      for (const mq of queries) {
        mq.removeEventListener('change', sync);
      }
    };
  }, [maxColumns]);

  return columnCount;
}

export interface MasonryGridProps<T extends MasonryAspectItem> {
  readonly items: readonly T[];
  readonly renderItem: (item: T) => ReactNode;
  readonly maxColumns?: MasonryColumnCount;
  readonly ariaLabel: string;
  readonly testId?: string;
}

export interface MasonryTileMotionConfig {
  readonly layout: 'position' | false;
  readonly layoutId: string | undefined;
  readonly initial: { readonly opacity: number };
  readonly animate: { readonly opacity: number };
  readonly exit: { readonly opacity: number };
  readonly transition: Transition;
}

/**
 * Continuity tile motion configuration for filter/search reflows:
 * - Standard mode: `layout="position"` + `layoutId={itemId}` with desktop 2/3 cubic-bezier(.32,.72,0,1).
 * - Reduced motion: disables positional FLIP reflow and keeps only 150ms opacity fade.
 */
export function getMasonryTileMotionConfig(
  itemId: string,
  reducedMotion: boolean,
): MasonryTileMotionConfig {
  const panelTransition = createPanelTransition(reducedMotion);

  if (reducedMotion) {
    return {
      layout: false,
      layoutId: undefined,
      initial: { opacity: 0 },
      animate: { opacity: 1 },
      exit: { opacity: 0 },
      transition: panelTransition,
    };
  }

  return {
    layout: 'position',
    layoutId: itemId,
    initial: { opacity: 0 },
    animate: { opacity: 1 },
    exit: { opacity: 0 },
    transition: {
      layout: panelTransition,
      opacity: panelTransition,
    },
  };
}

/**
 * Pure-image responsive row-major shortest-column masonry grid.
 * - Filter/search reflows animate continuously via LayoutGroup + motion.div + AnimatePresence popLayout.
 * - Breakpoint column jumps stay strictly static via `key={columnCount}` (zero resize transition).
 */
export function MasonryGrid<T extends MasonryAspectItem>({
  items,
  renderItem,
  maxColumns = 5,
  ariaLabel,
  testId,
}: MasonryGridProps<T>) {
  const groupId = useId();
  const reducedMotion = useReducedMotionFlag();
  const columnCount = useBreakpointColumnCount(maxColumns);
  const columns = useMemo(
    () => distributeMasonryColumns(items, columnCount),
    [items, columnCount],
  );

  return (
    <LayoutGroup key={columnCount} id={`${groupId}-${columnCount}`}>
      <section
        aria-label={ariaLabel}
        data-testid={testId}
        data-masonry-columns={columnCount}
        className="flex w-full items-start gap-3 md:gap-4"
      >
        {columns.map((columnItems, colIndex) => (
          <div
            key={colIndex}
            data-masonry-col={colIndex}
            className="relative flex min-w-0 flex-1 flex-col gap-3 md:gap-4"
          >
            <AnimatePresence mode="popLayout" initial={false}>
              {columnItems.map((item) => {
                const tileMotion = getMasonryTileMotionConfig(item.id, reducedMotion);
                return (
                  <motion.div
                    key={item.id}
                    layout={tileMotion.layout}
                    layoutId={tileMotion.layoutId}
                    initial={tileMotion.initial}
                    animate={tileMotion.animate}
                    exit={tileMotion.exit}
                    transition={tileMotion.transition}
                    data-masonry-item={item.id}
                    className="w-full"
                  >
                    {renderItem(item)}
                  </motion.div>
                );
              })}
            </AnimatePresence>
          </div>
        ))}
      </section>
    </LayoutGroup>
  );
}
