import path from 'node:path';

import { capturePng, recordCheck, setViewport } from './verify-public-wall.mjs';

const LIGHT = { name: 'prefers-color-scheme', value: 'light' };
const REDUCE = { name: 'prefers-reduced-motion', value: 'reduce' };

/** Each way the drop is asked for: at both widths in both themes, and with reduced motion. */
const RUNS = [
  { width: 1440, height: 900, mobile: false, theme: 'light', reduced: false },
  { width: 1440, height: 900, mobile: false, theme: 'dark', reduced: false },
  { width: 390, height: 844, mobile: true, theme: 'light', reduced: false },
  { width: 390, height: 844, mobile: true, theme: 'dark', reduced: false },
  { width: 1440, height: 900, mobile: false, theme: 'light', reduced: true },
  { width: 390, height: 844, mobile: true, theme: 'dark', reduced: true },
];

/** Notes, every 16ms, what the hairline over 汇成一墙 is doing; kept on the page until the next navigation. */
function traceTheLine() {
  const frames = [];
  window.__dropTrace = frames;
  const t0 = performance.now();
  const id = setInterval(() => {
    const host = document.querySelector('[data-testid="colophon-line"]');
    if (frames.length > 1200) {
      clearInterval(id);
    }
    if (!host) {
      return;
    }
    const d = host.querySelector('.sz-colophon-rest').getAttribute('d');
    const control = Number(/Q\S+ (\S+)/.exec(d)?.[1] ?? Number.NaN);
    frames.push({
      t: Math.round(performance.now() - t0),
      state: host.dataset.state,
      drops: Number(host.dataset.drops),
      beads: host.querySelectorAll('.sz-colophon-bead').length,
      dip: Math.round(((control - 40.5) / 2) * 100) / 100,
      tint: Math.max(0, ...[...host.querySelectorAll('.sz-colophon-tint')].map((el) => Number(el.style.opacity || 0))),
      groups: host.querySelectorAll('svg > g').length,
      level: Number(document.querySelector('[data-testid="water-line"]')?.dataset.level ?? 0),
    });
  }, 16);
}

function summarise(frames) {
  const moving = frames.filter((f) => f.state === 'moving');
  const dips = frames.map((f) => f.dip);
  const first = moving[0];
  return {
    frames: frames.length,
    drops: Math.max(0, ...frames.map((f) => f.drops)),
    levelAtStart: first?.level ?? null,
    movingMs: first ? moving.at(-1).t - first.t : 0,
    beadSeen: frames.some((f) => f.beads > 0),
    deepest: Math.max(...dips),
    highest: Math.min(...dips),
    tint: Math.max(...frames.map((f) => f.tint)),
    end: frames.at(-1) ?? null,
  };
}

/** Where the line rests and what colour it is, against the token it must be drawn in. */
function lineAtRest() {
  const host = document.querySelector('[data-testid="colophon-line"]');
  const r = host.getBoundingClientRect();
  const probe = document.createElement('span');
  probe.style.color = 'var(--color-line-strong)';
  document.body.append(probe);
  const want = getComputedStyle(probe).color;
  probe.remove();
  return {
    width: Math.round(r.width),
    height: Math.round(r.height),
    stroke: getComputedStyle(host.querySelector('.sz-colophon-rest')).stroke,
    want,
    straight: host.querySelector('.sz-colophon-rest').getAttribute('d') === 'M76 40.5 Q100 40.50 124 40.5',
  };
}

/**
 * The wall's last page: once every picture is in and the wall has been walked to its very end, so the water under the
 * bar is full, one drop falls into the hairline over 汇成一墙, bends it and spreads past its ends, and the line is
 * level and still again in under two and a half seconds; walking away and back does not drop it again. Under reduced
 * motion nothing falls and nothing bends: the line only takes the blue and gives it back.
 */
export async function runColophonDropChecks({ page, cfg, checks, screenshots, loadWall }) {
  try {
    for (const run of RUNS) {
      const tag = `${run.mobile ? 'mobile-390' : 'desktop-1440'}-${run.theme}`;
      await setViewport(page, run);
      await page.cdp('Emulation.setEmulatedMedia', { features: run.reduced ? [LIGHT, REDUCE] : [LIGHT] });
      await page.evaluate((theme) => localStorage.setItem('shizuku-theme', theme), run.theme);
      const total = await loadWall(traceTheLine);
      await page.waitForFunction(
        () => (window.__dropTrace ?? []).some((f) => f.state === 'moving'),
        undefined,
        { timeout: 6_000 },
      );
      if (!run.reduced) {
        screenshots.push(await capturePng(page, path.join(cfg.evidenceDir, `${tag}-colophon-drop-moving.png`)));
      }
      await page.waitForFunction(
        () => {
          const frames = window.__dropTrace ?? [];
          const started = frames.findIndex((f) => f.state === 'moving');
          return started >= 0 && frames.slice(started).some((f) => f.state === 'still');
        },
        undefined,
        { timeout: 6_000 },
      );
      // Walk back up the wall and down to its end again: the drop is a once-a-visit thing
      await page.evaluate(() => window.scrollBy(0, -600));
      await page.waitForTimeout(300);
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      await page.waitForTimeout(900);
      const seen = summarise(await page.evaluate(() => window.__dropTrace));
      const rest = await page.evaluate(lineAtRest);
      const theme = await page.evaluate(() => document.documentElement.dataset.theme);
      if (!run.reduced) {
        screenshots.push(await capturePng(page, path.join(cfg.evidenceDir, `${tag}-colophon-drop-still.png`)));
      }
      const settled =
        seen.end?.state === 'still' &&
        seen.end.dip === 0 &&
        seen.end.beads === 0 &&
        seen.end.groups === 0 &&
        rest.width === 48 &&
        rest.height === 1 &&
        rest.straight &&
        rest.stroke === rest.want;
      recordCheck(
        checks,
        run.reduced
          ? `${tag}-colophon-line-under-reduced-motion-only-takes-the-blue`
          : `${tag}-colophon-drop-falls-into-the-line-once-and-settles`,
        theme === run.theme &&
          total > 3 &&
          seen.drops === 1 &&
          seen.levelAtStart === 1 &&
          settled &&
          (run.reduced
            ? !seen.beadSeen && seen.deepest === 0 && seen.highest === 0 && seen.tint >= 0.5 && seen.movingMs <= 900
            : seen.beadSeen &&
              seen.deepest >= 1.5 &&
              seen.deepest <= 3 &&
              seen.highest <= -0.3 &&
              seen.tint >= 0.5 &&
              seen.movingMs >= 1_300 &&
              seen.movingMs <= 2_400),
        { theme, total, ...seen, rest },
      );
    }
  } finally {
    await page.cdp('Emulation.setEmulatedMedia', { features: [LIGHT] });
    await page.evaluate(() => localStorage.removeItem('shizuku-theme'));
    await setViewport(page, { width: 1440, height: 900, mobile: false });
  }
}
