/** At most this many frames on the wall's last strip of film, however wide the screen. */
export const MAX_FRAMES = 120;

/**
 * `count` of the list, spread evenly from its first to its last, which are always kept. A list that already fits is
 * returned whole.
 */
export function sampleEvenly<T>(list: readonly T[], count: number): readonly T[] {
  if (list.length <= count) {
    return list;
  }
  if (count <= 1) {
    return list.slice(0, Math.max(0, count));
  }
  return Array.from({ length: count }, (_, i) => list[Math.round((i * (list.length - 1)) / (count - 1))]!);
}

export interface RulerMarks {
  /** When the first and the last picture were kept. */
  readonly first: number;
  readonly last: number;
  /** One tick for each day a picture was kept, as a share of the way from the first day to the last. */
  readonly days: readonly number[];
  /** A longer tick where each month begins inside the span; `label` only where it has room to be read. */
  readonly months: readonly { readonly at: number; readonly label: string | null }[];
}

const DAY_MS = 86_400_000;

/**
 * The start of the day `time` falls on, read off the same clock the dates on the page are written with (the Date
 * getters). Building a midnight back from its parts can land on another day where the browser's zone data disagrees
 * with its offset.
 */
const dayStart = (time: number) => {
  const date = new Date(time);
  return time - ((date.getHours() * 60 + date.getMinutes()) * 60 + date.getSeconds()) * 1000 - date.getMilliseconds();
};

/** A month label this close to either end would run into the end's date. */
const LABEL_CLEAR = 0.14;
/** Past this many months in the span, only the years are named. */
const MONTH_LABELS = 6;

/** Where the days a wall was kept fall on its ruler, oldest on the left. */
export function rulerMarks(times: readonly number[]): RulerMarks {
  const first = Math.min(...times);
  const last = Math.max(...times);
  const from = dayStart(first);
  const to = dayStart(last);
  const at = (day: number) => (to === from ? 0 : (day - from) / (to - from));

  // Half a day past the next midnight and back to its start: a step that a daylight-saving hour cannot knock off
  const starts: number[] = [];
  for (let day = dayStart(from + 1.5 * DAY_MS); day <= to; day = dayStart(day + 1.5 * DAY_MS)) {
    if (new Date(day).getDate() === 1) {
      starts.push(day);
    }
  }
  const named = (start: number) => {
    const date = new Date(start);
    if (starts.length <= MONTH_LABELS) {
      return `${date.getMonth() + 1} 月`;
    }
    return date.getMonth() === 0 ? String(date.getFullYear()) : null;
  };

  return {
    first,
    last,
    days: [...new Set(times.map(dayStart))].sort((a, b) => a - b).map(at),
    months: starts.map((start) => {
      const where = at(start);
      return { at: where, label: where > LABEL_CLEAR && where < 1 - LABEL_CLEAR ? named(start) : null };
    }),
  };
}

/**
 * The days a wall was kept, as its last page writes them: one date for a single day, the year once when both ends
 * share it (`2026.12.04 — 12.19`), both years otherwise. Both ends come written as `YYYY.MM.DD`.
 */
export function dateSpan(first: string, last: string): string {
  if (first === last) {
    return first;
  }
  return first.slice(0, 5) === last.slice(0, 5) ? `${first} — ${last.slice(5)}` : `${first} — ${last}`;
}
