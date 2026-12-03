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
  /** Height one spread aims for, usually one screen. */
  readonly target: number;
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
  const { gap, target, minWidth, maxColumns } = options;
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
    const largest = Math.max(
      ...columns.flatMap((col, c) => col.map((i) => widths[c]! ** 2 / ratioOf(items[i]!))),
    );
    const shape = columns.map((col) => col.length).join('');

    let cost = 3 * Math.abs(Math.log(height / target));
    cost += sum(widths.map((w) => Math.max(0, minWidth - w) / 40));
    // One picture leads each spread; the same shape twice in a row reads as a grid.
    cost += Math.abs(largest / (width * height) - 0.38) * 1.6;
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
  const { gap, target, maxItems, single = false } = options;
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
    const height = left <= 2 && index === 0 ? Math.min(best.height, target * 0.86) : best.height;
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

/** Public wall parameters for a container width; phones get two columns, everything else up to five. */
export function spreadOptionsFor(width: number, viewportHeight: number): SpreadOptions {
  if (width < 700) {
    return { gap: 4, target: 560, minWidth: 150, maxItems: 5, maxColumns: 2 };
  }
  return {
    gap: 6,
    target: Math.max(520, Math.min(820, viewportHeight - 80)),
    minWidth: 190,
    maxItems: 8,
    maxColumns: 5,
  };
}

export interface RowOptions {
  readonly gap: number;
  /** Preferred row height; real rows stay as close to it as full rows allow. */
  readonly rowHeight: number;
  /** Room kept under every row for a caption. */
  readonly caption?: number;
  /** How many items precede these in the whole feed, to keep page boundaries stable. */
  readonly offset?: number;
}

const MAX_PER_ROW = 16;

/** Reading-order rows that always fill the width. Breaks are chosen so row heights stay near `rowHeight`. */
export function computeRows<T extends AspectItem>(
  items: readonly T[],
  width: number,
  options: RowOptions,
): GalleryLayout<T> {
  const { gap, rowHeight, caption = 0, offset = 0 } = options;
  const tiles: PlacedTile<T>[] = [];
  let y = 0;

  let start = 0;
  while (start < items.length && width > 0) {
    const end = Math.min(items.length, start + FEED_PAGE_SIZE - ((offset + start) % FEED_PAGE_SIZE));
    const page = items.slice(start, end);
    const prefix = [0];
    for (const item of page) {
      prefix.push(prefix[prefix.length - 1]! + ratioOf(item));
    }
    const fullHeight = (from: number, to: number) =>
      (width - gap * (to - from - 1)) / (prefix[to]! - prefix[from]!);

    const best = [0];
    const cut = [0];
    for (let to = 1; to <= page.length; to += 1) {
      best[to] = Number.POSITIVE_INFINITY;
      for (let from = Math.max(0, to - MAX_PER_ROW); from < to; from += 1) {
        const height = fullHeight(from, to);
        const cost =
          height <= 0 ? 1e6 : best[from]! + Math.log(height / rowHeight) ** 2 + 0.02;
        if (cost < best[to]!) {
          best[to] = cost;
          cut[to] = from;
        }
      }
    }

    const rows: Array<readonly [number, number]> = [];
    for (let to = page.length; to > 0; to = cut[to]!) {
      rows.unshift([cut[to]!, to]);
    }
    for (const [from, to] of rows) {
      // A row either fills the width or is clearly short; stopping just before the edge looks like a mistake.
      const full = fullHeight(from, to);
      const height = full <= rowHeight * 1.8 ? full : rowHeight * 1.25;
      let x = 0;
      for (let i = from; i < to; i += 1) {
        const item = page[i]!;
        const w = ratioOf(item) * height;
        tiles.push({ item, x, y, w, h: height });
        x += w + gap;
      }
      y += height + gap + caption;
    }
    start = end;
  }

  return { tiles, height: Math.max(0, y - gap) };
}
