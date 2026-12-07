import { describe, expect, it } from 'vitest';

import { getTileMotionConfig } from '../components/PositionedGrid';
import {
  FEED_PAGE_SIZE,
  computeRows,
  computeSpreads,
  spreadOptionsFor,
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
    [820, 1180],
    [1440, 900],
    [1920, 1080],
  ])('hangs uncropped spreads that fill a %ipx wall edge to edge', (width, viewportHeight) => {
    const feed = makeFeed(FEED_PAGE_SIZE);
    const layout = computeSpreads(feed, width, spreadOptionsFor(width, viewportHeight));
    expect(layout.tiles.map((tile) => tile.item.id)).toEqual(feed.map((item) => item.id));
    expectSoundLayout(layout, width);

    // Every spread starts at the left edge, ends at the right edge and is a sensible height.
    const { tallest } = spreadOptionsFor(width, viewportHeight);
    const tops = layout.tiles.filter((tile) => tile.x === 0).map((tile) => tile.y);
    const rightEdges = layout.tiles.filter((tile) => tile.x + tile.w > width - 0.5);
    expect(tops[0]).toBe(0);
    const covered = rightEdges.reduce((total, tile) => total + tile.h, 0);
    const gaps = (rightEdges.length - 1) * spreadOptionsFor(width, viewportHeight).gap;
    expect(covered + gaps).toBeCloseTo(layout.height, 0);
    expect(Math.max(...layout.tiles.map((tile) => tile.h))).toBeLessThanOrEqual(tallest! * 1.02);
  });

  it.each([3, 5, 9, 17, 23, 37])('aligns the right edge for a wall of %i pictures too', (count) => {
    const layout = computeSpreads(makeFeed(count), 1428, spreadOptionsFor(1428, 900));
    const right = layout.tiles.filter((tile) => tile.x + tile.w > 1427.5);
    const covered = right.reduce((total, tile) => total + tile.h, 0) + (right.length - 1) * 6;
    expect(covered).toBeCloseTo(layout.height, 0);
  });

  it('never moves pictures already on the wall when the next page arrives', () => {
    const feed = makeFeed(FEED_PAGE_SIZE * 2 + 7);
    const options = spreadOptionsFor(1440, 900);
    const firstPage = computeSpreads(feed.slice(0, FEED_PAGE_SIZE), 1440, options);
    const twoPages = computeSpreads(feed.slice(0, FEED_PAGE_SIZE * 2), 1440, options);
    const all = computeSpreads(feed, 1440, options);
    expect(twoPages.tiles.slice(0, FEED_PAGE_SIZE)).toEqual(firstPage.tiles);
    expect(all.tiles.slice(0, FEED_PAGE_SIZE * 2)).toEqual(twoPages.tiles);

    // Library rows: only the last one was still open.
    const rowOptions = { gap: 4, rowHeight: 188 };
    const rows = computeRows(feed.slice(0, FEED_PAGE_SIZE), 1168, rowOptions).tiles;
    const closed = rows.filter((tile) => tile.y < rows.at(-1)!.y);
    expect(closed.length).toBeGreaterThan(FEED_PAGE_SIZE - 8);
    expect(computeRows(feed, 1168, rowOptions).tiles.slice(0, closed.length)).toEqual(closed);
  });

  it('keeps a single search result at a sane size instead of filling the wall with it', () => {
    const options = spreadOptionsFor(1440, 900);
    const { tiles } = computeSpreads(makeFeed(1), 1440, options);
    expect(tiles[0]!.h).toBeLessThanOrEqual(options.tallest!);
  });

  it('lets no picture lead the wall that has too few pixels for it', () => {
    const feed = makeFeed(24).map((item, i) =>
      i % 5 === 1 ? { ...item, width: item.width / 4, height: 250 } : { ...item, width: item.width * 2, height: 2000 },
    );
    const { tiles } = computeSpreads(feed, 1408, spreadOptionsFor(1408, 900, 1));
    const areas = tiles.map((tile) => tile.w * tile.h);
    const largest = tiles.filter((_, i) => areas[i]! > Math.max(...areas) * 0.8);
    expect(largest.every((tile) => tile.item.width >= tile.w)).toBe(true);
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
