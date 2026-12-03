import { computeRows, type AspectItem, type GalleryLayout, type PlacedTile } from './gallery-layout';

export interface DayHeading {
  readonly key: string;
  readonly label: string;
  readonly count: number;
  readonly y: number;
}

export interface DayLayout<T> extends GalleryLayout<T> {
  readonly headings: readonly DayHeading[];
}

const HEADING_HEIGHT = 34;
const DAY_GAP = 22;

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

/** The library reads like a diary: one heading per day, pictures left to right in the order they arrived. */
export function computeDayLayout<T extends AspectItem & { readonly createdAt: number }>(
  items: readonly T[],
  width: number,
  options: { readonly gap: number; readonly rowHeight: number; readonly now: number },
): DayLayout<T> {
  const tiles: PlacedTile<T>[] = [];
  const headings: DayHeading[] = [];
  let y = 0;
  let start = 0;

  while (start < items.length) {
    const label = formatDayLabel(items[start]!.createdAt, options.now);
    let end = start + 1;
    while (end < items.length && formatDayLabel(items[end]!.createdAt, options.now) === label) {
      end += 1;
    }
    headings.push({ key: `${label}-${start}`, label, count: end - start, y });
    const rows = computeRows(items.slice(start, end), width, {
      gap: options.gap,
      rowHeight: options.rowHeight,
      offset: start,
    });
    const top = y + HEADING_HEIGHT;
    tiles.push(...rows.tiles.map((tile) => ({ ...tile, y: tile.y + top })));
    y = top + rows.height + DAY_GAP;
    start = end;
  }
  return { tiles, headings, height: Math.max(0, y - DAY_GAP) };
}
