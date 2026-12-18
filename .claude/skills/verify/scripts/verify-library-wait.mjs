import path from 'node:path';

import { setViewport } from './verify-public-wall.mjs';

const LIGHT = { name: 'prefers-color-scheme', value: 'light' };
const REDUCE = { name: 'prefers-reduced-motion', value: 'reduce' };

/**
 * Holds the library's answers back by the given times (ms; `media` only for its first page, `again` for a search) and
 * records every frame what the wait shows: whether the drop is shown and how strongly, how many have fallen, where the
 * line stands, whether a bead is drawn and how far the line bends, the top bar's hairline, and whether the sign-in is
 * still being checked.
 */
const slowLibrary = ({ me = 0, media = 0, again = 0, watchMs = 9000 }) => `(() => {
  const real = window.fetch.bind(window);
  const after = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  window.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input.url;
    if (/\\/api\\/v1\\/auth\\/me/.test(url)) await after(${me});
    if (/\\/api\\/v1\\/media\\?/.test(url) && !/[?&]cursor=/.test(url)) await after(/[?&]q=/.test(url) ? ${again} : ${media});
    return real(input, init);
  };
  window.__wait = [];
  const t0 = performance.now();
  const tick = () => {
    const wait = document.querySelector('[data-testid="library-drop-wait"]');
    const line = wait?.querySelector('.sz-drop-line');
    const box = line?.getBoundingClientRect();
    const ys = line ? [...line.querySelector('.sz-drop-rest').getAttribute('d').matchAll(/[ML]\\S+ (\\S+)/g)].map((m) => Number(m[1])) : [];
    const bar = document.querySelector('[data-testid="library-loading-bar"]');
    window.__wait.push({
      t: Math.round(performance.now() - t0),
      mounted: Boolean(wait),
      shown: wait?.dataset.shown === 'true',
      opacity: wait ? Number(getComputedStyle(wait).opacity) : 0,
      drops: Number(line?.dataset.drops ?? 0),
      moving: line?.dataset.state === 'moving',
      at: box ? Math.round(box.left) + ',' + Math.round(box.top) : null,
      beads: line ? line.querySelectorAll('.sz-drop-bead').length : 0,
      dip: ys.length ? Math.max(...ys) - 40.5 : 0,
      tint: line ? Math.max(0, ...[...line.querySelectorAll('.sz-drop-tint')].map((el) => Number(el.style.opacity || 0))) : 0,
      bar: bar ? Number(getComputedStyle(bar).opacity) : 0,
      auth: document.querySelector('[data-testid="library-layout"]')?.dataset.auth ?? null,
      tiles: document.querySelectorAll('[data-testid^="media-tile-"]').length,
    });
    if (performance.now() - t0 < ${watchMs}) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
})();`;

/** What the recorded frames say about the wait, counted from the frame the shell first stood up. */
function read(frames) {
  const start = frames.find((f) => f.mounted)?.t ?? 0;
  const shown = frames.filter((f) => f.shown);
  const firstShown = shown[0]?.t ?? null;
  const arrived = frames.find((f) => f.tiles > 0)?.t ?? null;
  // When each drop began: the frame its count went up
  const dropAt = frames.filter((f, i) => i > 0 && f.drops > frames[i - 1].drops).map((f) => f.t);
  const whileShown = frames.filter((f) => f.t >= (firstShown ?? Infinity) && (arrived === null || f.t < arrived));
  return {
    start,
    showedAfter: firstShown === null ? null : firstShown - start,
    arrivedAfter: arrived === null ? null : arrived - start,
    seen: Math.max(0, ...frames.map((f) => f.opacity)),
    drops: Math.max(0, ...frames.map((f) => f.drops)),
    gaps: dropAt.slice(1).map((t, i) => t - dropAt[i]),
    places: [...new Set(frames.filter((f) => f.opacity > 0).map((f) => f.at))],
    // Shown without a break from the first frame it showed until the pictures came
    unbroken: whileShown.every((f) => f.shown),
    auths: [...new Set(whileShown.map((f) => f.auth))],
    beads: Math.max(0, ...frames.map((f) => f.beads)),
    deepest: Math.round(Math.max(0, ...frames.map((f) => f.dip)) * 100) / 100,
    tint: Math.max(0, ...frames.map((f) => f.tint)),
    bar: Math.max(0, ...frames.map((f) => f.bar)),
    // Gone within a fade's length of the pictures coming, and a drop already falling is let finish under it
    goneAfter: arrived === null ? null : (frames.find((f) => f.t > arrived && f.opacity === 0)?.t ?? Infinity) - arrived,
    lastMovingAfter: arrived === null ? null : Math.max(0, ...frames.filter((f) => f.moving).map((f) => f.t)) - arrived,
    end: frames.at(-1),
  };
}

/** The ways the library can be slow, and what the wait must do in each. */
const SCENARIOS = [
  // Quicker than 200ms in all: nothing flashes
  { name: 'instant', slow: { me: 20, media: 30, watchMs: 2500 } },
  // A normal first page: one drop, then the pictures
  { name: 'normal', slow: { media: 1300, watchMs: 4500 }, shots: true },
  // A slow network: the sign-in check and the first page both slow; a drop every two seconds, in one place throughout
  { name: 'slow', slow: { me: 1500, media: 3800, watchMs: 8500 } },
  // Reduced motion: the line only takes the blue
  { name: 'reduced', slow: { media: 3200, watchMs: 6000 }, reduced: true },
];

const VIEWS = [
  { width: 1440, height: 900, mobile: false, theme: 'light' },
  { width: 1440, height: 900, mobile: false, theme: 'dark' },
  { width: 390, height: 844, mobile: true, theme: 'light' },
  { width: 390, height: 844, mobile: true, theme: 'dark' },
];

/**
 * The library's first wait is one drop in the middle of the main area. Under 200ms nothing shows; past it the drop
 * falls once every two seconds in one place from the sign-in check through to the first page, and fades when the
 * pictures come, letting a falling drop finish; a search over pictures already on screen only tints the top bar's
 * hairline; under reduced motion the line only takes the blue.
 */
export async function runLibraryWaitChecks({ page, cfg, checks, screenshots, helpers }) {
  const { capturePng, recordCheck } = helpers;
  const run = async (slow, { reduced = false } = {}, during) => {
    await page.cdp('Emulation.setEmulatedMedia', { features: reduced ? [LIGHT, REDUCE] : [LIGHT] });
    const { identifier } = await page.cdp('Page.addScriptToEvaluateOnNewDocument', { source: slowLibrary(slow) });
    try {
      await page.goto(`${cfg.webUrl}/library`);
      await during?.();
      await page.waitForFunction(
        (ms) => (window.__wait ?? []).some((f) => f.t >= ms),
        slow.watchMs - 100,
        { timeout: slow.watchMs + 6_000 },
      );
      return read(await page.evaluate(() => window.__wait));
    } finally {
      await page.cdp('Page.removeScriptToEvaluateOnNewDocument', { identifier });
    }
  };

  try {
    for (const view of VIEWS) {
      const tag = `${view.mobile ? 'mobile-390' : 'desktop-1440'}-${view.theme}`;
      await setViewport(page, view);
      await page.evaluate((theme) => localStorage.setItem('shizuku-theme', theme), view.theme);
      for (const scenario of SCENARIOS) {
        // The light desk sees every network; the rest see the normal one, with pictures of it mid-drop and loaded
        if (!(tag === 'desktop-1440-light' || scenario.shots)) {
          continue;
        }
        const seen = await run(
          scenario.slow,
          { reduced: scenario.reduced },
          scenario.shots
            ? async () => {
                await page.waitForFunction(() => (window.__wait ?? []).some((f) => f.drops >= 1), undefined, { timeout: 5_000 });
                await page.waitForTimeout(700);
                screenshots.push(await capturePng(page, path.join(cfg.evidenceDir, `${tag}-library-wait-mid-drop.png`)));
                await page.waitForSelector('[data-testid^="media-tile-"]', { state: 'visible', timeout: 8_000 });
                await page.waitForTimeout(1_200);
                screenshots.push(await capturePng(page, path.join(cfg.evidenceDir, `${tag}-library-wait-loaded.png`)));
              }
            : undefined,
        );
        const settled = seen.end.opacity === 0 && !seen.end.shown && seen.end.tiles > 0 && !seen.end.moving;
        const pass = {
          instant: () => seen.showedAfter === null && seen.seen === 0 && seen.drops === 0 && seen.arrivedAfter !== null,
          normal: () =>
            seen.showedAfter >= 180 &&
            seen.showedAfter <= 320 &&
            seen.drops === 1 &&
            seen.seen === 1 &&
            seen.places.length === 1 &&
            seen.unbroken &&
            seen.beads === 1 &&
            seen.deepest >= 1.5 &&
            seen.goneAfter <= 320 &&
            seen.lastMovingAfter > 0 &&
            settled,
          slow: () =>
            seen.drops >= 2 &&
            seen.gaps.length >= 1 &&
            seen.gaps.every((gap) => gap >= 1_950 && gap <= 2_150) &&
            seen.places.length === 1 &&
            seen.unbroken &&
            seen.auths.includes('checking') &&
            seen.auths.includes('authenticated') &&
            settled,
          reduced: () =>
            seen.showedAfter >= 180 &&
            seen.drops >= 2 &&
            seen.gaps.every((gap) => gap >= 1_350 && gap <= 1_550) &&
            seen.beads === 0 &&
            seen.deepest === 0 &&
            seen.tint >= 0.5 &&
            seen.places.length === 1 &&
            settled,
        }[scenario.name];
        recordCheck(checks, `${tag}-library-wait-${scenario.name}`, pass(), seen);
      }
    }

    // A search over pictures already on screen: no drop, only the top bar's hairline takes the blue until it answers
    await setViewport(page, VIEWS[0]);
    await page.evaluate(() => localStorage.setItem('shizuku-theme', 'light'));
    const again = await run({ again: 1_600, watchMs: 6_000 }, {}, async () => {
      await page.waitForSelector('[data-testid^="media-tile-"]', { state: 'visible', timeout: 8_000 });
      await page.waitForTimeout(400);
      await page.fill('[data-testid="library-search-input"]', 'Cobalt');
      await page.waitForFunction(() => (window.__wait ?? []).at(-1)?.bar > 0.5, undefined, { timeout: 4_000 });
      screenshots.push(await capturePng(page, path.join(cfg.evidenceDir, 'desktop-1440-light-library-search-tints-the-hairline.png')));
    });
    recordCheck(
      checks,
      'desktop-1440-light-library-search-only-tints-the-hairline',
      again.drops === 0 && again.seen === 0 && again.bar >= 0.5 && again.end.bar === 0 && again.end.tiles > 0,
      again,
    );
  } finally {
    await page.cdp('Emulation.setEmulatedMedia', { features: [LIGHT] });
    await page.evaluate(() => localStorage.removeItem('shizuku-theme'));
    await setViewport(page, { width: 1440, height: 900, mobile: false });
  }
}
