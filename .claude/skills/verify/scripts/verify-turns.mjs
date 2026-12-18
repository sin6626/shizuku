import path from 'node:path';

import { capturePng, recordCheck, setViewport } from './verify-public-wall.mjs';

/** The runner's system appearance (verify-interactions.mjs): every suite but the dark one sees a light system. */
const LIGHT = { name: 'prefers-color-scheme', value: 'light' };
const DESKTOP = { width: 1440, height: 900, mobile: false };

/** Records every view transition the page starts, the page-turn animations it runs, and when pictures develop. */
const WATCH_TURNS = `(() => {
  window.__turns = [];
  window.__developed = [];
  const start = document.startViewTransition?.bind(document);
  if (start) {
    document.startViewTransition = (update) => {
      const turn = { direction: document.documentElement.dataset.turn ?? null, animations: [] };
      window.__turns.push(turn);
      const transition = start(update);
      transition.ready.then(() => {
        turn.animations = document.getAnimations()
          .filter((a) => String(a.effect?.pseudoElement ?? '').startsWith('::view-transition'))
          .map((a) => a.animationName ?? '');
      }, () => {});
      return transition;
    };
  }
  new MutationObserver((records) => {
    for (const r of records) {
      const el = r.target;
      if (el.dataset?.developed !== 'true' || !el.closest?.('[data-testid="public-wall-page"]')) continue;
      const box = el.getBoundingClientRect();
      if (box.bottom > 0 && box.top < innerHeight) {
        window.__developed.push({ t: performance.now(), x: box.left + box.width / 2, y: box.top + box.height / 2 });
      }
    }
  }).observe(document, { subtree: true, attributes: true, attributeFilter: ['data-developed'] });
})()`;

/**
 * Waits for the page turn to finish. A browser that draws few frames (a minimized window) takes longer than the
 * turn's own 420ms; a turn that never ends shows up in the check as data-turn left behind.
 */
async function turnEnded(page) {
  try {
    await page.waitForFunction(() => document.documentElement.dataset.turn === undefined, undefined, { timeout: 5_000 });
  } catch (err) {
    if (!/timed? ?out/i.test(String(err?.message ?? err))) {
      throw err;
    }
  }
}

/**
 * The lock turns into the library: the library spreads out of the lock in a view transition. 「公开图墙」 turns back:
 * the library gathers into the link, and the wall's first screen develops in order, top-left to bottom-right.
 * With reduced motion the pages only cross-fade.
 */
export async function checkPageTurns({ page, cfg, checks, screenshots, dir }) {
  const { identifier } = await page.cdp('Page.addScriptToEvaluateOnNewDocument', { source: WATCH_TURNS });
  try {
    await setViewport(page, DESKTOP);
    await page.goto(`${cfg.webUrl}/`);
    await page.waitForSelector('[data-testid="enter-library-link"]', { state: 'visible', timeout: 10_000 });
    await page.waitForTimeout(800);
    await page.click('[data-testid="enter-library-link"]', { label: 'turn into the library' });
    await page.waitForSelector('[data-testid="library-layout"]', { state: 'visible', timeout: 10_000 });
    await turnEnded(page);
    // A soft navigation: the watcher installed on the wall is still there
    const into = await page.evaluate(() => ({ turns: window.__turns, path: location.pathname, left: document.documentElement.dataset.turn ?? null }));

    await page.evaluate(() => {
      window.__developed = [];
      window.__t0 = performance.now();
    });
    await page.click('[data-testid="library-nav-public-wall"]', { label: 'turn back to the wall' });
    await page.waitForSelector('[data-testid="public-wall-page"]', { state: 'visible', timeout: 10_000 });
    await page.waitForTimeout(2_200);
    screenshots.push(await capturePng(page, path.join(dir, 'desktop-1440-back-on-the-wall.png')));
    const back = await page.evaluate(() => ({
      turns: window.__turns,
      path: location.pathname,
      developed: window.__developed.map(({ t, x, y }) => ({
        t: Math.round(t - window.__t0),
        at: (x / innerWidth + y / innerHeight) / 2,
      })),
    }));
    // In order along the diagonal: a picture further down-right never develops clearly before one further up-left
    const sorted = [...back.developed].sort((a, b) => a.at - b.at);
    const outOfOrder = sorted.filter((d, i) => sorted.slice(0, i).some((e) => e.t > d.t + 60)).length;
    const span = sorted.length > 1 ? sorted.at(-1).t - sorted[0].t : 0;
    const [turnIn, turnOut] = back.turns;
    recordCheck(
      checks,
      'guard-lock-spreads-the-library-and-the-wall-develops-in-order-on-return',
      into.path === '/library' &&
        into.left === null &&
        turnIn?.direction === 'in' &&
        turnIn.animations.includes('sz-turn-spread') &&
        back.path === '/' &&
        turnOut?.direction === 'out' &&
        turnOut.animations.includes('sz-turn-gather') &&
        sorted.length >= 5 &&
        outOfOrder === 0 &&
        span >= 250,
      { into, back: { path: back.path }, turns: back.turns, developed: sorted, outOfOrder, span },
    );

    // Reduced motion: still one transition, but only the 150ms cross-fade, no circle
    // Each call replaces every emulated feature: keep the light system the runner set, or this computer's own leaks in
    await page.cdp('Emulation.setEmulatedMedia', { features: [LIGHT, { name: 'prefers-reduced-motion', value: 'reduce' }] });
    await page.goto(`${cfg.webUrl}/`);
    await page.waitForSelector('[data-testid="enter-library-link"]', { state: 'visible', timeout: 10_000 });
    await page.click('[data-testid="enter-library-link"]', { label: 'go into the library without motion' });
    await page.waitForSelector('[data-testid="library-layout"]', { state: 'visible', timeout: 10_000 });
    await page.waitForTimeout(400);
    const still = await page.evaluate(() => ({ turns: window.__turns, path: location.pathname }));
    recordCheck(
      checks,
      'guard-reduced-motion-cross-fades-into-the-library',
      still.path === '/library' &&
        still.turns.length === 1 &&
        still.turns[0].direction === 'fade' &&
        // The cross-fade really ran (a skipped transition has no animations at all)
        still.turns[0].animations.length > 0 &&
        !still.turns[0].animations.some((name) => name.startsWith('sz-turn-')),
      still,
    );
  } finally {
    await page.cdp('Emulation.setEmulatedMedia', { features: [LIGHT] });
    await page.cdp('Page.removeScriptToEvaluateOnNewDocument', { identifier });
  }
}
