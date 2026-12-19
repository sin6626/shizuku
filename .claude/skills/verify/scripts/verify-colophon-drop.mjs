import path from 'node:path';

import { capturePng, recordCheck, setViewport } from './verify-public-wall.mjs';

const LIGHT = { name: 'prefers-color-scheme', value: 'light' };
const REDUCE = { name: 'prefers-reduced-motion', value: 'reduce' };

/** Each way the last page is visited: at both widths in both themes, and with reduced motion. */
const RUNS = [
  { width: 1440, height: 900, mobile: false, theme: 'light', reduced: false },
  { width: 1440, height: 900, mobile: false, theme: 'dark', reduced: false },
  { width: 390, height: 844, mobile: true, theme: 'light', reduced: false },
  { width: 390, height: 844, mobile: true, theme: 'dark', reduced: false },
  { width: 1440, height: 900, mobile: false, theme: 'light', reduced: true },
  { width: 390, height: 844, mobile: true, theme: 'dark', reduced: true },
];

/** Notes, every 16ms, what the hairline across the top of the last page is doing; kept until the next navigation. */
function traceTheLine() {
  const frames = [];
  window.__dropTrace = frames;
  const t0 = performance.now();
  const id = setInterval(() => {
    const host = document.querySelector('[data-testid="colophon-line"]');
    if (frames.length > 3000) {
      clearInterval(id);
    }
    if (!host) {
      return;
    }
    const ys = [...host.querySelector('.sz-drop-rest').getAttribute('d').matchAll(/[ML]\S+ (\S+)/g)].map((m) => Number(m[1]));
    const bead = host.querySelector('.sz-drop-bead')?.getBoundingClientRect();
    frames.push({
      t: Math.round(performance.now() - t0),
      state: host.dataset.state,
      drops: Number(host.dataset.drops),
      beads: host.querySelectorAll('.sz-drop-bead').length,
      beadX: bead && bead.width > 0 ? bead.left + bead.width / 2 : null,
      dip: Math.round((Math.max(...ys) - 40.5) * 100) / 100,
      rise: Math.round((Math.min(...ys) - 40.5) * 100) / 100,
      tint: Math.max(0, ...[...host.querySelectorAll('.sz-drop-tint')].map((el) => Number(el.style.opacity || 0))),
      groups: host.querySelectorAll('svg > g').length,
    });
  }, 16);
}

/** What one drop did, from the frames recorded since `since`. */
function summarise(frames, since) {
  const after = frames.filter((f) => f.t >= since);
  const moving = after.filter((f) => f.state === 'moving');
  const xs = after.map((f) => f.beadX).filter((x) => x !== null).sort((a, b) => a - b);
  return {
    frames: after.length,
    drops: Math.max(0, ...after.map((f) => f.drops)),
    movingMs: moving.length > 0 ? moving.at(-1).t - moving[0].t : 0,
    beadSeen: after.some((f) => f.beads > 0),
    beadX: xs.length > 0 ? Math.round(xs[Math.floor(xs.length / 2)]) : null,
    deepest: Math.max(0, ...after.map((f) => f.dip)),
    highest: Math.min(0, ...after.map((f) => f.rise)),
    tint: Math.max(0, ...after.map((f) => f.tint)),
    end: after.at(-1) ?? null,
  };
}

/** One drop that fell where it was asked to and settled back into a level, still line. */
const fellAndSettled = (seen, reduced, wantX) =>
  seen.end?.state === 'still' &&
  seen.end.dip === 0 &&
  seen.end.rise === 0 &&
  seen.end.groups === 0 &&
  (reduced
    ? !seen.beadSeen && seen.deepest === 0 && seen.highest === 0 && seen.tint >= 0.5 && seen.movingMs <= 900
    : seen.beadSeen &&
      Math.abs(seen.beadX - wantX) <= 2 &&
      seen.deepest >= 1.5 &&
      seen.deepest <= 3.2 &&
      seen.highest <= -0.3 &&
      seen.tint >= 0.5 &&
      seen.movingMs >= 1_300 &&
      seen.movingMs <= 2_400);

/** Where the line rests and what colour it is, against the token it must be drawn in. */
function lineAtRest() {
  const host = document.querySelector('[data-testid="colophon-line"]');
  const page = document.querySelector('[data-testid="wall-colophon"]').getBoundingClientRect();
  const r = host.getBoundingClientRect();
  const probe = document.createElement('span');
  probe.style.color = 'var(--color-line-strong)';
  // Read the token where the line is: on the wall's water it is a white one (water.css), elsewhere the page's blue
  document.querySelector('[data-testid="wall-colophon"]').append(probe);
  const want = getComputedStyle(probe).color;
  probe.remove();
  const ys = [...host.querySelector('.sz-drop-rest').getAttribute('d').matchAll(/[ML]\S+ (\S+)/g)].map((m) => Number(m[1]));
  return {
    acrossThePage: Math.abs(r.left - page.left) <= 1 && Math.abs(r.right - page.right) <= 1,
    height: Math.round(r.height),
    stroke: getComputedStyle(host.querySelector('.sz-drop-rest')).stroke,
    want,
    level: ys.length >= 2 && ys.every((y) => y === 40.5),
  };
}

/** Waits until the line has started moving after `since` and is still again. */
async function waitForTheDrop(page, since) {
  await page.waitForFunction(
    (from) => {
      const frames = (window.__dropTrace ?? []).filter((f) => f.t >= from);
      const started = frames.findIndex((f) => f.state === 'moving');
      return started >= 0 && frames.slice(started).some((f) => f.state === 'still');
    },
    since,
    { timeout: 6_000 },
  );
  // A few still frames after it, so the summary ends on a settled line
  await page.waitForTimeout(120);
}

const now = (page) => page.evaluate(() => (window.__dropTrace ?? []).at(-1)?.t ?? 0);

/**
 * Back to the top: the wall (or the hall, sideways) goes all the way back; with motion it glides there over several
 * frames, under reduced motion it is there at once.
 */
async function backToTop(page, reduced) {
  await page.evaluate(() => {
    const hall = document.querySelector('.sz-hall');
    const at = () => (hall ? hall.scrollLeft : window.scrollY);
    window.__climb = { from: at(), positions: [] };
    const started = performance.now();
    const tick = () => {
      window.__climb.positions.push(Math.round(at()));
      if (performance.now() - started < 2500) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await page.click('[data-testid="colophon-back-to-top"]', { label: 'go back to the top of the wall' });
  await page.waitForTimeout(2_600);
  const climb = await page.evaluate(() => window.__climb);
  const after = climb.positions.slice(climb.positions.findIndex((p) => p < climb.from - 0.5));
  const between = new Set(after.filter((p) => p > 0 && p < climb.from - 0.5)).size;
  return {
    from: Math.round(climb.from),
    end: climb.positions.at(-1),
    between,
    ok: climb.from > 200 && climb.positions.at(-1) === 0 && (reduced ? between === 0 : between >= 3),
  };
}

/**
 * The wall's last page is quiet: walking the wall to its end drops nothing. Pressed, the full-width hairline across its
 * top takes a drop where it was pressed, and pressing Fin. drops one over Fin.; each bends the line, spreads its blue
 * and settles in under two and a half seconds. Under reduced motion nothing falls or bends: the line takes the blue
 * once and gives it back. ↑ 回到顶部 takes the visitor back to the top of the wall, gliding unless motion is reduced.
 */
export async function runColophonDropChecks({ page, cfg, checks, screenshots, loadWall }) {
  try {
    for (const run of RUNS) {
      const tag = `${run.mobile ? 'mobile-390' : 'desktop-1440'}-${run.theme}`;
      await setViewport(page, run);
      await page.cdp('Emulation.setEmulatedMedia', { features: run.reduced ? [LIGHT, REDUCE] : [LIGHT] });
      await page.evaluate((theme) => localStorage.setItem('shizuku-theme', theme), run.theme);
      const total = await loadWall(traceTheLine);
      await page.waitForTimeout(1_500);
      const quiet = summarise(await page.evaluate(() => window.__dropTrace), 0);
      if (!run.reduced) {
        screenshots.push(await capturePng(page, path.join(cfg.evidenceDir, `${tag}-colophon-still.png`)));
      }

      // Press the line 30% of the way across
      const edge = await page.evaluate(() => {
        const r = document.querySelector('.sz-colophon-edge').getBoundingClientRect();
        return { x: Math.round(r.left + r.width * 0.3), y: Math.round(r.top + r.height / 2) };
      });
      const lineAt = await now(page);
      await page.mouse.click(edge.x, edge.y, { label: 'press the last page’s hairline' });
      if (!run.reduced) {
        await page.waitForTimeout(720);
        screenshots.push(await capturePng(page, path.join(cfg.evidenceDir, `${tag}-colophon-egg-drop.png`)));
      }
      await waitForTheDrop(page, lineAt);
      const onTheLine = summarise(await page.evaluate(() => window.__dropTrace), lineAt);

      // Press Fin.: the drop falls over its middle
      const title = await page.evaluate(() => {
        const r = document.querySelector('.sz-colophon-title').getBoundingClientRect();
        return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
      });
      const titleAt = await now(page);
      await page.mouse.click(title.x, title.y, { label: 'press Fin.' });
      await waitForTheDrop(page, titleAt);
      const overTheTitle = summarise(await page.evaluate(() => window.__dropTrace), titleAt);
      const rest = await page.evaluate(lineAtRest);
      const theme = await page.evaluate(() => document.documentElement.dataset.theme);
      recordCheck(
        checks,
        run.reduced
          ? `${tag}-colophon-line-under-reduced-motion-only-takes-the-blue`
          : `${tag}-colophon-drop-falls-where-it-is-pressed-and-settles`,
        theme === run.theme &&
          total > 3 &&
          quiet.drops === 0 &&
          quiet.movingMs === 0 &&
          onTheLine.drops === 1 &&
          fellAndSettled(onTheLine, run.reduced, edge.x) &&
          overTheTitle.drops === 2 &&
          fellAndSettled(overTheTitle, run.reduced, title.x) &&
          rest.acrossThePage &&
          rest.height === 1 &&
          rest.level &&
          rest.stroke === rest.want,
        { theme, total, quiet, edge, onTheLine, title, overTheTitle, rest },
      );

      if (run.theme === 'light' || run.reduced) {
        const climb = await backToTop(page, run.reduced);
        recordCheck(checks, `${tag}${run.reduced ? '-reduced' : ''}-colophon-back-to-top`, climb.ok, climb);
      }
    }
  } finally {
    await page.cdp('Emulation.setEmulatedMedia', { features: [LIGHT] });
    await page.evaluate(() => localStorage.removeItem('shizuku-theme'));
    await setViewport(page, { width: 1440, height: 900, mobile: false });
  }
}

/** Answers the wall's first page with `copies` of every public picture, one a day apart, and nothing after it. */
const MANY = (copies) => `(() => {
  const inner = window.fetch;
  window.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input.url;
    if (/\\/api\\/v1\\/public\\/wall(\\?|$)/.test(url) && !/[?&]cursor=/.test(url)) {
      const real = await (await inner('/api/v1/public/wall?limit=39')).json();
      const newest = Math.max(...real.items.map((item) => item.createdAt));
      const items = Array.from({ length: real.items.length * ${copies} }, (_, i) => {
        const item = real.items[i % real.items.length];
        return { ...item, id: item.id + '~' + i, createdAt: newest - i * 86400000 * 1.3 };
      });
      const body = JSON.stringify({ ...real, items, nextCursor: null, total: items.length });
      return new Response(body, { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return inner(input, init);
  };
})();`;

/**
 * A long wall on the index's last page (only the index keeps the strip): the strip takes as many even frames as its
 * width holds (never under 14px), sampled from the whole wall, and never runs past the page's edge, on a desk and on a
 * 390 phone; the ruler runs from the first day to the last and marks the months between.
 */
export async function runManyFramesChecks({ page, cfg, checks, screenshots, loadWall }) {
  const runs = [
    { width: 1440, height: 900, mobile: false, theme: 'light' },
    { width: 390, height: 844, mobile: true, theme: 'dark' },
  ];
  const { identifier } = await page.cdp('Page.addScriptToEvaluateOnNewDocument', { source: MANY(20) });
  try {
    for (const run of runs) {
      const tag = `${run.mobile ? 'mobile-390' : 'desktop-1440'}-${run.theme}`;
      await setViewport(page, run);
      await page.evaluate((theme) => localStorage.setItem('shizuku-theme', theme), run.theme);
      const total = await loadWall(() => {}, 'index');
      await page.waitForTimeout(1_200);
      const strip = await page.evaluate(() => {
        const box = document.querySelector('[data-testid="colophon-strip"]');
        const r = box.getBoundingClientRect();
        const gap = parseFloat(getComputedStyle(box).columnGap);
        const frames = [...box.children].map((el) => el.getBoundingClientRect());
        const widths = frames.map((f) => f.width);
        const ruler = document.querySelector('[data-testid="colophon-ruler"]');
        return {
          frames: frames.length,
          fits: Math.floor((r.width + gap) / (14 + gap)),
          narrowest: Math.min(...widths),
          even: Math.max(...widths) - Math.min(...widths) <= 1,
          inside: frames.every((f) => f.left >= r.left - 0.5 && f.right <= r.right + 0.5) && r.right <= innerWidth,
          overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          days: [...ruler.querySelectorAll(':scope > .sz-no')].map((el) => el.textContent),
          months: ruler.querySelectorAll('i[data-month]').length,
        };
      });
      const want = await page.evaluate(async () => {
        const res = await (await fetch('/api/v1/public/wall')).json();
        const times = res.items.map((item) => item.createdAt);
        const day = (time) => {
          const d = new Date(time);
          return `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`;
        };
        return { count: res.items.length, days: [day(Math.min(...times)), day(Math.max(...times))] };
      });
      screenshots.push(await capturePng(page, path.join(cfg.evidenceDir, `${tag}-colophon-many-frames.png`)));
      recordCheck(
        checks,
        `${tag}-colophon-strip-holds-a-long-wall-within-the-page`,
        total === want.count &&
          want.count > 300 &&
          strip.frames === Math.min(120, strip.fits) &&
          strip.frames < want.count &&
          strip.narrowest >= 13.5 &&
          strip.even &&
          strip.inside &&
          strip.overflow <= 0 &&
          JSON.stringify(strip.days) === JSON.stringify(want.days) &&
          strip.months >= 12,
        { ...strip, want },
      );
    }
  } finally {
    await page.cdp('Page.removeScriptToEvaluateOnNewDocument', { identifier });
    await page.evaluate(() => localStorage.removeItem('shizuku-theme'));
    await setViewport(page, { width: 1440, height: 900, mobile: false });
  }
}

/** Where the hall's horizon line stands and whether the room's own hairline has stepped aside for it. */
function horizonAtRest() {
  const host = document.querySelector('[data-testid="colophon-line"]');
  const r = host.getBoundingClientRect();
  const horizon = window.innerHeight - parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--horizon'));
  const page = document.querySelector('.sz-page[data-view="hall"]');
  const ys = [...host.querySelector('.sz-drop-rest').getAttribute('d').matchAll(/[ML]\S+ (\S+)/g)].map((m) => Number(m[1]));
  return {
    left: Math.round(r.left),
    right: Math.round(r.right),
    pageRight: Math.round(page.getBoundingClientRect().right),
    acrossThePage: Math.abs(r.left - page.getBoundingClientRect().left) <= 1 && Math.abs(r.right - page.getBoundingClientRect().right) <= 1,
    onTheHorizon: Math.abs(r.top - horizon) <= 1,
    plainLineGone: getComputedStyle(page, '::after').content === 'none',
    level: ys.length >= 2 && ys.every((y) => y === 40.5),
  };
}

/**
 * The hall's last page is one more label after the last work. Pressed, its Fin. drops onto the room's horizon right
 * under it (the horizon is the line, and only one is drawn), on a desk and on a phone; then ← 回到开头 walks the hall
 * back to where it starts.
 */
export async function runHallBackToTopCheck({ page, cfg, checks, screenshots, loadWall }) {
  const runs = [
    { width: 1440, height: 900, mobile: false, theme: 'light' },
    { width: 390, height: 844, mobile: true, theme: 'dark' },
  ];
  try {
    for (const run of runs) {
      const tag = `${run.mobile ? 'mobile-390' : 'desktop-1440'}-${run.theme}`;
      await setViewport(page, run);
      await page.evaluate((theme) => localStorage.setItem('shizuku-theme', theme), run.theme);
      await loadWall(traceTheLine, 'hall');
      await page.waitForTimeout(1_000);
      const title = await page.evaluate(() => {
        const r = document.querySelector('.sz-colophon-title').getBoundingClientRect();
        return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
      });
      const at = await now(page);
      await page.mouse.click(title.x, title.y, { label: 'press Fin. at the end of the hall' });
      await page.waitForTimeout(720);
      screenshots.push(await capturePng(page, path.join(cfg.evidenceDir, `${tag}-hall-colophon-drop.png`)));
      await waitForTheDrop(page, at);
      const fell = summarise(await page.evaluate(() => window.__dropTrace), at);
      const rest = await page.evaluate(horizonAtRest);
      recordCheck(
        checks,
        `${tag}-hall-colophon-fin-drops-onto-the-horizon`,
        fell.drops === 1 && fellAndSettled(fell, false, title.x) && rest.acrossThePage && rest.onTheHorizon && rest.plainLineGone && rest.level,
        { title, fell, rest },
      );
      if (!run.mobile) {
        const climb = await backToTop(page, false);
        recordCheck(checks, 'desktop-1440-hall-colophon-back-to-the-start', climb.ok, climb);
      }
    }
  } finally {
    await page.evaluate(() => {
      localStorage.setItem('shizuku:view', 'wall');
      localStorage.removeItem('shizuku-theme');
    });
    await setViewport(page, { width: 1440, height: 900, mobile: false });
  }
}
