export interface AspectItem {
  readonly id: string;
  readonly width: number;
  readonly height: number;
}

export interface PlacedTile<T> {
  readonly item: T;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface GalleryLayout<T> {
  readonly tiles: readonly PlacedTile<T>[];
  readonly height: number;
}

/** Server page size. */
export const FEED_PAGE_SIZE = 40;

function ratioOf(item: AspectItem): number {
  return item.width > 0 && item.height > 0 ? item.width / item.height : 1;
}

function sum(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

/**
 * Public wall rows for a container width. Every row is close to one height, so no picture hangs much larger than
 * the others; rows may stretch a little further than the library's (a phone's further still) to reach the right edge.
 * The gap is wide enough for the water behind the wall to show between the pictures.
 */
export function wallRowsFor(width: number, viewportHeight: number): RowOptions {
  if (width < 700) {
    return { gap: 6, rowHeight: 200, stretch: 0.3, fill: true };
  }
  const rowHeight = Math.round(Math.min(360, Math.max(240, viewportHeight * 0.38)));
  return { gap: 10, rowHeight, stretch: 0.2, fill: true };
}

export interface RowOptions {
  readonly gap: number;
  /** The size that was asked for. */
  readonly rowHeight: number;
  /** How far a row may grow or shrink to fill the width, as a share of `rowHeight`. */
  readonly stretch?: number;
  /** Room kept under every row for a caption. */
  readonly caption?: number;
  /**
   * Every row but the last reaches the right edge. A very wide or very tall picture may then make its row shorter
   * than `stretch` allows, never taller; without `fill` such a row ends early instead.
   */
  readonly fill?: boolean;
}

/**
 * Reading-order rows of nearly one height. A row that could only fill the width by leaving that height ends
 * early on the right instead, unless `fill` asks for full rows. Each row depends on the pictures before and just after it, so a new page or a deleted
 * picture changes nothing further up.
 */
export function computeRows<T extends AspectItem>(
  items: readonly T[],
  width: number,
  options: RowOptions,
): GalleryLayout<T> {
  const { gap, rowHeight, stretch = 0.15, caption = 0, fill = false } = options;
  const tiles: PlacedTile<T>[] = [];
  /** How tall items `[from, to)` get when they fill the width, as a share of `rowHeight`. */
  const filled = (from: number, to: number) =>
    (width - gap * (to - from - 1)) / (sum(items.slice(from, to).map(ratioOf)) * rowHeight);
  const off = (from: number, to: number) => Math.abs(Math.log(filled(from, to)));
  let y = 0;
  let start = 0;

  while (start < items.length && width > 0) {
    let end = start + 1;
    while (
      end < items.length &&
      filled(start, end + 1) > 0 &&
      (filled(start, end) > 1 + stretch || off(start, end + 1) < off(start, end))
    ) {
      end += 1;
    }
    if (
      end > start + 1 &&
      (fill
        ? off(start, end - 1) < off(start, end) && filled(start, end - 1) <= 1 + stretch
        : filled(start, end) < 1 - stretch)
    ) {
      end -= 1;
    }
    // Rather a slightly smaller row than one picture left over on the next.
    if (filled(start, items.length) >= 1 - stretch) {
      end = items.length;
    }
    const scale = filled(start, end);
    const short = fill ? end === items.length && scale > 1 : scale > 1 + stretch;
    const height = rowHeight * (short ? 1 : scale);
    let x = 0;
    for (const item of items.slice(start, end)) {
      const w = ratioOf(item) * height;
      tiles.push({ item, x, y, w, h: height });
      x += w + gap;
    }
    y += height + gap + caption;
    start = end;
  }

  return { tiles, height: Math.max(0, y - gap) };
}
