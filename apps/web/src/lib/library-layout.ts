import {
  computeRows,
  type AspectItem,
  type GalleryLayout,
  type PlacedTile,
  type RowOptions,
} from './gallery-layout';

export interface DayHeading {
  readonly key: string;
  readonly label: string;
  readonly count: number;
  readonly x: number;
  readonly y: number;
  /** Room the heading may take before the next day starts beside it. */
  readonly width: number;
}

export interface DayLayout<T> extends GalleryLayout<T> {
  readonly headings: readonly DayHeading[];
}

// Kept here rather than exported from gallery-layout, which the home wall owns
function ratioOf(item: AspectItem): number {
  return item.width > 0 && item.height > 0 ? item.width / item.height : 1;
}

const HEADING_HEIGHT = 34;
const DAY_GAP = 22;
/** Between two short days sharing a band. */
const DAY_BESIDE_GAP = 28;
/** A short day keeps at least this much room, so its heading reads in full. */
const MIN_DAY_WIDTH = 132;

/** Calendar day as a running number, read from local date fields so clock changes cannot skew it. */
function calendarDay(date: Date): number {
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000;
}

export function formatDayLabel(epochMs: number, now: number): string {
  const date = new Date(epochMs);
  const today = new Date(now);
  const daysAgo = calendarDay(today) - calendarDay(date);
  if (daysAgo <= 0) {
    return '今天';
  }
  if (daysAgo === 1) {
    return '昨天';
  }
  const day = `${date.getMonth() + 1} 月 ${date.getDate()} 日`;
  return date.getFullYear() === today.getFullYear() ? day : `${date.getFullYear()} 年 ${day}`;
}

/**
 * The library reads like a diary: one heading per day, pictures left to right in the order they arrived. A day too
 * short to fill a row sits beside the days around it instead of leaving the rest of its row empty.
 */
export function computeDayLayout<T extends AspectItem & { readonly createdAt: number }>(
  items: readonly T[],
  width: number,
  options: RowOptions & { readonly now: number },
): DayLayout<T> {
  const { gap, rowHeight, stretch = 0.15 } = options;
  const tiles: PlacedTile<T>[] = [];
  const headings: DayHeading[] = [];
  let y = 0;
  /** Where the next short day may start in the band at `y`; 0 when no band is open. */
  let x = 0;
  let start = 0;

  const closeBand = () => {
    if (x > 0) {
      y += HEADING_HEIGHT + rowHeight + DAY_GAP;
      x = 0;
    }
  };

  while (start < items.length) {
    const label = formatDayLabel(items[start]!.createdAt, options.now);
    let end = start + 1;
    while (end < items.length && formatDayLabel(items[end]!.createdAt, options.now) === label) {
      end += 1;
    }
    const day = items.slice(start, end);
    const key = `${label}-${start}`;
    const natural = day.reduce((sum, item) => sum + ratioOf(item), 0) * rowHeight;
    const span = natural + gap * (day.length - 1);
    const room = Math.max(span, MIN_DAY_WIDTH);

    if (span * (1 + stretch) < width) {
      // Short: one row at the asked height, beside the previous short day if it fits
      const left = x > 0 ? x + DAY_BESIDE_GAP : 0;
      if (left + room > width) {
        closeBand();
      }
      const at = x > 0 ? x + DAY_BESIDE_GAP : 0;
      headings.push({ key, label, count: day.length, x: at, y, width: room });
      let cursor = at;
      for (const item of day) {
        const w = ratioOf(item) * rowHeight;
        tiles.push({ item, x: cursor, y: y + HEADING_HEIGHT, w, h: rowHeight });
        cursor += w + gap;
      }
      x = at + room;
    } else {
      closeBand();
      headings.push({ key, label, count: day.length, x: 0, y, width });
      const rows = computeRows(day, width, options);
      const top = y + HEADING_HEIGHT;
      tiles.push(...rows.tiles.map((tile) => ({ ...tile, y: tile.y + top })));
      y = top + rows.height + DAY_GAP;
    }
    start = end;
  }
  closeBand();
  return { tiles, headings, height: Math.max(0, y - DAY_GAP) };
}
