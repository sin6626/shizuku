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

export interface SpreadOptions {
  readonly gap: number;
  /** Height one spread aims for. */
  readonly target: number;
  /** No picture should hang taller than this. */
  readonly tallest?: number;
  /** Device pixels per CSS pixel: how sharp a picture has to be to hang large. */
  readonly density?: number;
  readonly minWidth: number;
  readonly maxItems: number;
  readonly maxColumns: number;
  /** Put every item into one spread, whatever the count. */
  readonly single?: boolean;
}

/** Server page size. Layout never crosses it, so appending a page moves nothing already on the wall. */
export const FEED_PAGE_SIZE = 40;

const MAX_STACK = 3;

function ratioOf(item: AspectItem): number {
  return item.width > 0 && item.height > 0 ? item.width / item.height : 1;
}

function sum(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

/**
 * Splits `[start, start + count)` into every ordered set of columns with at most MAX_STACK pictures each.
 * Bit `j - 1` of the mask starts a new column at item `j`.
 */
function columnsFromMask(start: number, count: number, mask: number): number[][] {
  const columns: number[][] = [[start]];
  for (let j = 1; j < count; j += 1) {
    if ((mask >> (j - 1)) & 1) {
      columns.push([start + j]);
    } else {
      columns[columns.length - 1]!.push(start + j);
    }
  }
  return columns;
}

interface Spread {
  readonly cost: number;
  readonly columns: readonly number[][];
  readonly inverse: readonly number[];
  readonly gaps: readonly number[];
  readonly height: number;
  readonly count: number;
  readonly shape: string;
}

/** The best way to hang exactly `count` pictures as one spread, or null when the columns cannot hold them. */
function bestSpread(
  items: readonly AspectItem[],
  start: number,
  count: number,
  width: number,
  options: SpreadOptions,
  previousShape: string,
): Spread | null {
  const { gap, target, tallest = Infinity, density = 0, minWidth, maxColumns } = options;
  let best: Spread | null = null;

  for (let mask = 0; mask < 1 << (count - 1); mask += 1) {
    const columns = columnsFromMask(start, count, mask);
    if (columns.length > maxColumns || columns.some((col) => col.length > MAX_STACK)) {
      continue;
    }
    // Equal column heights: column width = (height - inner gaps) / sum(1 / ratio)
    const inverse = columns.map((col) => sum(col.map((i) => 1 / ratioOf(items[i]!))));
    const gaps = columns.map((col) => (col.length - 1) * gap);
    const height =
      (width - (columns.length - 1) * gap + sum(inverse.map((v, i) => gaps[i]! / v))) /
      sum(inverse.map((v) => 1 / v));
    const widths = inverse.map((v, i) => (height - gaps[i]!) / v);
    const hung = columns.flatMap((col, c) =>
      col.map((i) => ({ item: items[i]!, w: widths[c]!, h: widths[c]! / ratioOf(items[i]!) })),
    );
    const lead = hung.reduce((a, b) => (b.w * b.h > a.w * a.h ? b : a));
    const shape = columns.map((col) => col.length).join('');

    let cost = 3 * Math.abs(Math.log(height / target));
    cost += sum(widths.map((w) => Math.max(0, minWidth - w) / 40));
    // One picture leads each spread; the same shape twice in a row reads as a grid.
    cost += Math.abs((lead.w * lead.h) / (width * height) - 0.38) * 1.6;
    // A picture with too few pixels for that size would look blurred: let another one lead.
    cost += Math.max(0, Math.log((lead.w * density) / lead.item.width)) * 2;
    cost += sum(hung.map((tile) => Math.max(0, tile.h / tallest - 1))) * 8;
    cost += shape === previousShape ? 0.7 : 0;
    cost += count > 1 && columns.every((col) => col.length === 1) ? 0.35 : 0;

    if (!best || cost < best.cost) {
      best = { cost, columns, inverse, gaps, height, count, shape };
    }
  }
  return best;
}

/**
 * Lays pictures out in spreads. Inside a spread all columns share one height, so every outer edge lines up
 * and no picture is cropped.
 */
export function computeSpreads<T extends AspectItem>(
  items: readonly T[],
  width: number,
  options: SpreadOptions,
): GalleryLayout<T> {
  const tiles: PlacedTile<T>[] = [];
  const { gap, target, tallest: alone = target * 0.86, maxItems, single = false } = options;
  let y = 0;
  let index = 0;
  let previousShape = '';

  while (index < items.length && width > 0) {
    const pageEnd = single
      ? items.length
      : Math.min(items.length, (Math.floor(index / FEED_PAGE_SIZE) + 1) * FEED_PAGE_SIZE);
    const left = pageEnd - index;
    const counts = single
      ? [left]
      : Array.from({ length: Math.min(maxItems, left) }, (_, n) => n + 1);

    let best: Spread | null = null;
    let bestScore = Number.POSITIVE_INFINITY;
    for (const count of counts) {
      const spread = bestSpread(items, index, count, width, options, previousShape);
      if (!spread) {
        continue;
      }
      // Near the end of a page, judge a choice together with the spread it leaves behind.
      const rest = left - count;
      const last =
        rest > 0 && rest <= maxItems
          ? bestSpread(items, index + count, rest, width, options, spread.shape)
          : null;
      const score = last ? (spread.cost + last.cost) / 2 : spread.cost;
      if (score < bestScore) {
        best = spread;
        bestScore = score;
      }
    }

    if (!best) {
      // Only reachable when `single` asks for more pictures than the columns hold.
      return computeSpreads(items, width, { ...options, single: false });
    }

    // One or two pictures alone cannot fill a wall at a sane size: they hang from the left edge instead.
    const height = left <= 2 && index === 0 ? Math.min(best.height, alone) : best.height;
    let x = 0;
    for (const [c, column] of best.columns.entries()) {
      const w = (height - best.gaps[c]!) / best.inverse[c]!;
      let top = y;
      for (const i of column) {
        const item = items[i]!;
        const h = w / ratioOf(item);
        tiles.push({ item, x, y: top, w, h });
        top += h + gap;
      }
      x += w + gap;
    }
    y += height + gap;
    index += best.count;
    previousShape = best.shape;
  }

  return { tiles, height: Math.max(0, y - gap) };
}

/** Public wall parameters for a container width; phones get two columns, everything else up to six. */
export function spreadOptionsFor(
  width: number,
  viewportHeight: number,
  density = 1,
): SpreadOptions {
  if (width < 700) {
    return { gap: 4, target: 560, tallest: 560, density, minWidth: 150, maxItems: 5, maxColumns: 2 };
  }
  const tallest = Math.max(420, viewportHeight * 0.6);
  return { gap: 6, target: tallest * 0.96, tallest, density, minWidth: 190, maxItems: 9, maxColumns: 6 };
}

export interface RowOptions {
  readonly gap: number;
  /** The size that was asked for. */
  readonly rowHeight: number;
  /** How far a row may grow or shrink to fill the width, as a share of `rowHeight`. */
  readonly stretch?: number;
  /** Room kept under every row for a caption. */
  readonly caption?: number;
}

/**
 * Reading-order rows of nearly one height. A row that could only fill the width by leaving that height ends early
 * on the right instead. Each row depends on the pictures before and just after it, so a new page or a deleted
 * picture changes nothing further up.
 */
export function computeRows<T extends AspectItem>(
  items: readonly T[],
  width: number,
  options: RowOptions,
): GalleryLayout<T> {
  const { gap, rowHeight, stretch = 0.15, caption = 0 } = options;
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
    if (filled(start, end) < 1 - stretch && end > start + 1) {
      end -= 1;
    }
    // Rather a slightly smaller row than one picture left over on the next.
    if (filled(start, items.length) >= 1 - stretch) {
      end = items.length;
    }
    const scale = filled(start, end);
    const height = rowHeight * (scale > 1 + stretch ? 1 : scale);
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
