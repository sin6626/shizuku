import { describe, expect, it } from 'vitest';

import {
  distributeMasonryColumns,
  getMasonryColumnCount,
  getMasonryTileMotionConfig,
  type MasonryAspectItem,
} from '../components/MasonryGrid';
import { MOTION_CURVE } from '../lib/motion';
import { formatPublicSearchInput, parsePublicSearchInput } from '../lib/search';
import { decodeThumbHashDataUrl } from '../lib/thumbhash';

describe('T09 MasonryGrid, ThumbHash, and Public Search primitives', () => {
  it('computes exact static breakpoint column counts (2 / 3 / 4 / 5) with optional cap', () => {
    expect(getMasonryColumnCount(390)).toBe(2);
    expect(getMasonryColumnCount(767)).toBe(2);
    expect(getMasonryColumnCount(768)).toBe(3);
    expect(getMasonryColumnCount(1279)).toBe(3);
    expect(getMasonryColumnCount(1280)).toBe(4);
    expect(getMasonryColumnCount(1440)).toBe(4);
    expect(getMasonryColumnCount(1535)).toBe(4);
    expect(getMasonryColumnCount(1536)).toBe(5);
    expect(getMasonryColumnCount(1920)).toBe(5);
    expect(getMasonryColumnCount(1920, 4)).toBe(4);
  });

  it('distributes items row-major into the shortest column and preserves existing positions when appending cursor pages', () => {
    const page1: MasonryAspectItem[] = [
      { id: 'tall', width: 900, height: 1500 },
      { id: 'wide', width: 1600, height: 800 },
      { id: 'square', width: 1000, height: 1000 },
      { id: 'portrait', width: 900, height: 1200 },
      { id: 'fifth', width: 1000, height: 1000 },
    ];

    const colsPage1 = distributeMasonryColumns(page1, 4);
    // First 4 items fill columns 0..3 left-to-right (row-major).
    expect(colsPage1[0]?.[0]?.id).toBe('tall');
    expect(colsPage1[1]?.[0]?.id).toBe('wide');
    expect(colsPage1[2]?.[0]?.id).toBe('square');
    expect(colsPage1[3]?.[0]?.id).toBe('portrait');
    // 5th item lands in column 1 (the shortest column, occupied by the wide landscape item).
    expect(colsPage1[1]?.[1]?.id).toBe('fifth');

    // Appending a second cursor page must NEVER relocate any item from page 1.
    const page2: MasonryAspectItem[] = [
      ...page1,
      { id: 'sixth', width: 1200, height: 900 },
      { id: 'seventh', width: 800, height: 1200 },
      { id: 'eighth', width: 1000, height: 1000 },
    ];
    const colsPage2 = distributeMasonryColumns(page2, 4);

    for (let colIdx = 0; colIdx < 4; colIdx += 1) {
      const beforeIds = colsPage1[colIdx]!.map((item) => item.id);
      const afterPrefixIds = colsPage2[colIdx]!.slice(0, beforeIds.length).map((item) => item.id);
      expect(afterPrefixIds).toEqual(beforeIds);
    }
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

  it('configures Continuity position reflow motion and disables positional FLIP under prefers-reduced-motion', () => {
    const standard = getMasonryTileMotionConfig('01JTESTITEM', false);
    expect(standard.layout).toBe('position');
    expect(standard.layoutId).toBe('01JTESTITEM');
    expect(standard.exit).toEqual({ opacity: 0 });
    expect(standard.transition).toMatchObject({
      layout: { duration: 0.26, ease: MOTION_CURVE },
      opacity: { duration: 0.26, ease: MOTION_CURVE },
    });

    const reduced = getMasonryTileMotionConfig('01JTESTITEM', true);
    expect(reduced.layout).toBe(false);
    expect(reduced.layoutId).toBeUndefined();
    expect(reduced.exit).toEqual({ opacity: 0 });
    expect(reduced.transition).toMatchObject({ duration: 0.15, ease: 'linear' });
  });
});
