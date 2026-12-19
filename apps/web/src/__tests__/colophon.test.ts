import { describe, expect, it } from 'vitest';

import { dateSpan, rulerMarks, sampleEvenly } from '../lib/colophon';

const day = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h).getTime();

describe('the wall’s last page', () => {
  it('keeps a strip that fits whole, and samples a long one evenly from its first frame to its last', () => {
    const wall = Array.from({ length: 17 }, (_, i) => i);
    expect(sampleEvenly(wall, 60)).toBe(wall);
    const sampled = sampleEvenly(Array.from({ length: 500 }, (_, i) => i), 23);
    expect(sampled).toHaveLength(23);
    expect(sampled[0]).toBe(0);
    expect(sampled.at(-1)).toBe(499);
    const steps = sampled.slice(1).map((n, i) => n - sampled[i]!);
    expect(Math.max(...steps) - Math.min(...steps)).toBeLessThanOrEqual(1);
    expect(sampleEvenly(wall, 1)).toEqual([0]);
  });

  it('puts one tick on the ruler for each day a picture was kept, and a longer one where a month begins', () => {
    const marks = rulerMarks([day(2026, 12, 17), day(2026, 11, 28), day(2026, 12, 17, 20), day(2026, 12, 2)]);
    expect(marks.first).toBe(day(2026, 11, 28));
    expect(marks.last).toBe(day(2026, 12, 17, 20));
    // Three days, oldest at the left end and newest at the right; two pictures on the 17th make one tick
    expect(marks.days).toHaveLength(3);
    expect(marks.days[0]).toBe(0);
    expect(marks.days.at(-1)).toBe(1);
    expect(marks.days[1]).toBeCloseTo(4 / 19, 5);
    expect(marks.months).toEqual([{ at: expect.closeTo(3 / 19, 5) as number, label: '12 月' }]);
  });

  it('names a month only where it clears both ends, and only the years once the span is long', () => {
    // 12.01 lies a day into a 3-day span, too near the start to be named
    expect(rulerMarks([day(2026, 11, 30), day(2026, 12, 3)]).months).toEqual([{ at: 1 / 3, label: '12 月' }]);
    expect(rulerMarks([day(2026, 11, 30), day(2026, 12, 20)]).months[0]!.label).toBeNull();
    const long = rulerMarks([day(2025, 3, 1), day(2027, 3, 1)]);
    expect(long.months).toHaveLength(24);
    expect(long.months.filter((month) => month.label !== null).map((month) => month.label)).toEqual(['2026']);
  });

  it('puts a wall kept in one day at the start of the ruler', () => {
    const marks = rulerMarks([day(2026, 12, 17), day(2026, 12, 17, 18)]);
    expect(marks.days).toEqual([0]);
    expect(marks.months).toEqual([]);
  });

  it('writes the days once for one day, the year once within a year, and both years across them', () => {
    expect(dateSpan('2026.12.19', '2026.12.19')).toBe('2026.12.19');
    expect(dateSpan('2026.12.04', '2026.12.19')).toBe('2026.12.04 — 12.19');
    expect(dateSpan('2026.11.28', '2026.12.19')).toBe('2026.11.28 — 12.19');
    expect(dateSpan('2025.12.30', '2026.01.02')).toBe('2025.12.30 — 2026.01.02');
  });
});
