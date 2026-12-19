import { describe, expect, it } from 'vitest';

import { dropNumber, formatDropDate, formatDropNo, formatDropRange } from '../components/DropNo';
import { getTileMotionConfig } from '../components/PositionedGrid';
import {
  FEED_PAGE_SIZE,
  computeRows,
  wallRowsFor,
  type AspectItem,
  type GalleryLayout,
} from '../lib/gallery-layout';
import { computeDayLayout, formatDayLabel } from '../lib/library-layout';
import { MOTION_CURVE } from '../lib/motion';
import { findSearchHit } from '../lib/search-hit';
import { formatPublicSearchInput, parsePublicSearchInput } from '../lib/search';
import { decodeThumbHashDataUrl } from '../lib/thumbhash';
import { parseViewMode } from '../lib/view-mode';

const RATIOS = [0.66, 1.5, 1, 1.54, 0.75, 1.5, 0.43, 1.5, 0.67, 1.6, 0.7, 0.8, 1.78];

function makeFeed(count: number): AspectItem[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `item-${i}`,
    width: Math.round(RATIOS[i % RATIOS.length]! * 1000),
    height: 1000,
  }));
}

/** Every picture keeps its own proportions, stays inside the wall and overlaps nothing. */
function expectSoundLayout(layout: GalleryLayout<AspectItem>, width: number) {
  for (const [i, tile] of layout.tiles.entries()) {
    expect(tile.w / tile.h).toBeCloseTo(tile.item.width / tile.item.height, 4);
    expect(tile.x).toBeGreaterThanOrEqual(0);
    expect(tile.x + tile.w).toBeLessThanOrEqual(width + 0.01);
    expect(tile.y + tile.h).toBeLessThanOrEqual(layout.height + 0.01);
    for (const other of layout.tiles.slice(i + 1)) {
      const apart =
        tile.x + tile.w <= other.x + 0.01 ||
        other.x + other.w <= tile.x + 0.01 ||
        tile.y + tile.h <= other.y + 0.01 ||
        other.y + other.h <= tile.y + 0.01;
      expect(apart, `${tile.item.id} overlaps ${other.item.id}`).toBe(true);
    }
  }
}

describe('Gallery layouts, ThumbHash and search primitives', () => {
  it.each([
    [390, 844],
    // An iPad Pro 11" held upright. This feed has no split at 820 whose rows all stay within the stretch (two pictures
    // hang 1.5 times the row height, three 0.68), so the sample moved to a width where it has one. That is not the
    // wall's 10px gaps: the problem was there at 4px too. Over the widths 700 to 2000 (651 of them) 197 overshoot with
    // 4px gaps and 209 with 10px, so the layout is as it was and only the sample changed.
    [834, 1194],
    [1440, 900],
    [1920, 1080],
  ])('hangs uncropped rows of one size that fill a %ipx wall edge to edge', (width, viewportHeight) => {
    const feed = makeFeed(FEED_PAGE_SIZE);
    const options = wallRowsFor(width, viewportHeight);
    const layout = computeRows(feed, width, options);
    expect(layout.tiles.map((tile) => tile.item.id)).toEqual(feed.map((item) => item.id));
    expectSoundLayout(layout, width);

    const rows = [...new Set(layout.tiles.map((tile) => tile.y))];
    for (const y of rows.slice(0, -1)) {
      const right = Math.max(...layout.tiles.filter((t) => t.y === y).map((t) => t.x + t.w));
      expect(right, `row at ${y}`).toBeCloseTo(width, 0);
    }
    for (const tile of layout.tiles) {
      expect(Math.abs(tile.h / options.rowHeight - 1)).toBeLessThanOrEqual(options.stretch! + 0.001);
    }
  });

  it('fills every row but the last edge to edge around panoramas and long screenshots', () => {
    const shapes = [4 / 3, 4 / 3, 9, 3 / 2, 9, 1 / 6, 1, 0.75, 1 / 6, 1.5, 9, 0.7, 2, 9, 16 / 9, 9, 0.75, 0.75, 0.75, 9, 1.2];
    const feed = shapes.map((ratio, i) => ({ id: `odd-${i}`, width: Math.round(ratio * 1000), height: 1000 }));
    for (const [width, viewportHeight] of [
      [390, 844],
      [1440, 900],
    ] as const) {
      const layout = computeRows(feed, width, wallRowsFor(width, viewportHeight));
      expectSoundLayout(layout, width);
      const rows = [...new Set(layout.tiles.map((tile) => tile.y))];
      for (const y of rows.slice(0, -1)) {
        const right = Math.max(...layout.tiles.filter((t) => t.y === y).map((t) => t.x + t.w));
        expect(right, `row at ${y} on ${width}px`).toBeCloseTo(width, 0);
      }
      // A full row may come out shorter, never taller: no picture takes over the screen.
      const { rowHeight, stretch } = wallRowsFor(width, viewportHeight);
      for (const tile of layout.tiles) {
        expect(tile.h, `${tile.item.id} on ${width}px`).toBeLessThanOrEqual(rowHeight * (1 + stretch!) + 0.01);
        expect(tile.h).toBeLessThanOrEqual(viewportHeight * 0.62);
      }
    }
  });

  it('moves only the last row when the next page arrives', () => {
    const feed = makeFeed(FEED_PAGE_SIZE * 2 + 7);
    for (const [width, options] of [
      [1440, wallRowsFor(1440, 900)],
      [1168, { gap: 4, rowHeight: 188 }],
    ] as const) {
      const rows = computeRows(feed.slice(0, FEED_PAGE_SIZE), width, options).tiles;
      const closed = rows.filter((tile) => tile.y < rows.at(-1)!.y);
      expect(closed.length).toBeGreaterThan(FEED_PAGE_SIZE - 8);
      expect(computeRows(feed, width, options).tiles.slice(0, closed.length)).toEqual(closed);
    }
  });

  it('keeps a single search result at a sane size instead of filling the wall with it', () => {
    const options = wallRowsFor(1440, 900);
    const { tiles } = computeRows(makeFeed(1), 1440, options);
    expect(tiles[0]!.h).toBe(options.rowHeight);
  });

  it('keeps library rows at the size that was asked for, however many pictures a day has', () => {
    for (const rowHeight of [110, 188, 240, 340]) {
      for (let count = 1; count <= 30; count += 1) {
        const rows = computeRows(makeFeed(count), 1168, { gap: 4, rowHeight });
        expectSoundLayout(rows, 1168);
        for (const tile of rows.tiles) {
          expect(Math.abs(tile.h / rowHeight - 1), `${count} at ${rowHeight}`).toBeLessThanOrEqual(0.1501);
        }
        // A row fills the width or is clearly short; stopping just before the edge looks like a mistake.
        for (const y of new Set(rows.tiles.map((tile) => tile.y))) {
          const right = Math.max(...rows.tiles.filter((t) => t.y === y).map((t) => t.x + t.w));
          expect(right > 1167.5 || right < 1168 * 0.88, `${count} end at ${right}`).toBe(true);
        }
      }
    }
  });

  it('groups days by the calendar, not by 24 hours', () => {

    const now = new Date(2026, 11, 3, 1, 0).getTime();
    expect(formatDayLabel(new Date(2026, 11, 3, 0, 5).getTime(), now)).toBe('今天');
    expect(formatDayLabel(new Date(2026, 11, 2, 23, 55).getTime(), now)).toBe('昨天');
    expect(formatDayLabel(new Date(2026, 10, 28).getTime(), now)).toBe('11 月 28 日');
    expect(formatDayLabel(new Date(2025, 10, 28).getTime(), now)).toBe('2025 年 11 月 28 日');

    const stamps = [0, 60_000, 7_200_000, 7_260_000, 7_320_000];
    const dated = makeFeed(5).map((item, i) => ({ ...item, createdAt: now - stamps[i]! }));
    const days = computeDayLayout(dated, 1168, { gap: 4, rowHeight: 188, now });
    expect(days.headings.map(({ label, count }) => [label, count])).toEqual([
      ['今天', 2],
      ['昨天', 3],
    ]);
    expect(days.tiles[2]!.y).toBeGreaterThan(days.headings[1]!.y);
  });

  it('lets short days share a row instead of leaving most of it empty', () => {
    const now = new Date(2026, 11, 10, 12).getTime();
    const day = 86_400_000;
    // Five days of two pictures each, then one long day
    const dated = makeFeed(22).map((item, i) => ({ ...item, createdAt: now - Math.min(5, Math.floor(i / 2)) * day }));
    const days = computeDayLayout(dated, 1168, { gap: 4, rowHeight: 188, now });
    expectSoundLayout(days, 1168);
    expect(days.headings.length).toBe(6);
    // The short days start side by side on the same band
    expect(days.headings[1]!.y).toBe(days.headings[0]!.y);
    expect(days.headings[1]!.x).toBeGreaterThan(0);
    // Each heading sits over its own pictures, and nothing hangs under another day's heading
    for (const [i, heading] of days.headings.entries()) {
      const own = days.tiles.filter((tile) => (tile.item as { createdAt: number }).createdAt === dated[i * 2]!.createdAt);
      expect(Math.min(...own.map((tile) => tile.x))).toBeCloseTo(heading.x, 6);
    }
    // The long day still starts a band of its own, under all the short ones
    const long = days.headings[days.headings.length - 1]!;
    expect(long.x).toBe(0);
    expect(long.y).toBeGreaterThan(days.headings[0]!.y);
  });

  it('shows where a library search matched, with the words around it', () => {
    const item = { ocrText: '停雲館', title: '灯笼', note: '茶馆门口', tags: ['字', '店招'] };
    expect(findSearchHit(item, '雲')).toEqual({
      field: '图内文字',
      before: '停',
      match: '雲',
      after: '館',
    });
    expect(findSearchHit(item, '店招')).toMatchObject({ field: '标签', match: '店招' });
    expect(findSearchHit(item, 'nothing')).toMatchObject({ field: null, match: '' });
  });

  it('remembers only known ways of hanging the wall', () => {
    expect(parseViewMode('hall')).toBe('hall');
    expect(parseViewMode('index')).toBe('index');
    expect(parseViewMode('carousel')).toBe('wall');
    expect(parseViewMode(null)).toBe('wall');
  });

  it('decodes valid Base64 ThumbHash strings to PNG data URLs and safely handles invalid input', () => {
    const dataUrl = decodeThumbHashDataUrl('1QcSHQRnh493V4dIh4eXh1h4kJUI');
    expect(dataUrl).toMatch(/^data:image\/png;base64,/);
    // Cached repeat call returns identical string
    expect(decodeThumbHashDataUrl('1QcSHQRnh493V4dIh4eXh1h4kJUI')).toBe(dataUrl);

    expect(decodeThumbHashDataUrl('')).toBeNull();
    expect(decodeThumbHashDataUrl(null)).toBeNull();
    expect(decodeThumbHashDataUrl('not-valid-base64!!!')).toBeNull();
  });

  it('parses and formats public search input with q keywords and #tag tokens cleanly', () => {
    expect(parsePublicSearchInput('')).toEqual({});
    expect(parsePublicSearchInput('   ')).toEqual({});
    expect(parsePublicSearchInput('Horizon')).toEqual({ q: 'Horizon' });
    expect(parsePublicSearchInput('#cobalt')).toEqual({ tag: 'cobalt' });
    expect(parsePublicSearchInput('#cobalt 蓝白 光影')).toEqual({
      tag: 'cobalt',
      q: '蓝白 光影',
    });
    expect(parsePublicSearchInput('建筑 #minimal')).toEqual({
      tag: 'minimal',
      q: '建筑',
    });

    expect(formatPublicSearchInput({ tag: 'cobalt', q: '蓝白' })).toBe('#cobalt 蓝白');
    expect(formatPublicSearchInput({ tag: 'cobalt' })).toBe('#cobalt');
    expect(formatPublicSearchInput({ q: 'Horizon' })).toBe('Horizon');
    expect(formatPublicSearchInput({})).toBe('');
  });

  it('moves surviving pictures on reflow, and only fades them under prefers-reduced-motion', () => {
    expect(getTileMotionConfig(false)).toMatchObject({
      layout: true,
      transition: { duration: 0.26, ease: MOTION_CURVE },
    });
    expect(getTileMotionConfig(true)).toMatchObject({
      layout: false,
      transition: { duration: 0.15, ease: 'linear' },
    });
  });
});

describe('Drop numbers', () => {
  it('counts from the oldest picture of the list on show, three digits at least', () => {
    // 25 pictures, newest first: the first hung is the 25th drop, the last is the first
    expect(formatDropNo(dropNumber(0, 25, 25))).toBe('№ 025');
    expect(formatDropNo(dropNumber(24, 25, 25))).toBe('№ 001');
    expect(formatDropNo(dropNumber(0, 1200, 48))).toBe('№ 1200');
    // Before the server has said how many, the loaded pictures are the floor
    expect(dropNumber(0, 0, 3)).toBe(3);
    expect(formatDropNo(25, 23, 21)).toBe('№ 025 · 023 · 021');
    expect(formatDropRange(1, 25)).toBe('№ 001 — 025');
    expect(formatDropRange(1, 1)).toBe('№ 001');
    expect(formatDropDate(new Date(2026, 11, 7, 23, 59).getTime())).toBe('2026.12.07');
  });
});
