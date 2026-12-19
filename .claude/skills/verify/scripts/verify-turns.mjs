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
      const root = document.documentElement;
      const turn = { direction: root.dataset.turn ?? null, animations: [], edges: [], rim: false, leftOver: null };
      window.__turns.push(turn);
      const transition = start(update);
      let watching = true;
      transition.ready.then(() => {
        turn.animations = document.getAnimations()
          .filter((a) => String(a.effect?.pseudoElement ?? '').startsWith('::view-transition'))
          .map((a) => a.animationName ?? '');
        // The water's edge as it is drawn each frame, and whether the wet rim is there
        const look = () => {
          if (!watching) return;
          const edge = root.style.getPropertyValue('--soak');
          if (edge && edge !== turn.edges.at(-1)) turn.edges.push(edge);
          turn.rim ||= document.querySelector('.sz-soak-rim') !== null;
          requestAnimationFrame(look);
        };
        look();
      }, () => {});
      transition.finished.then(() => {
        watching = false;
        // Queued behind the page's own clean-up for this turn, which was waiting on the same promise
        queueMicrotask(() => {
          turn.leftOver = { soak: root.style.getPropertyValue('--soak'), rim: document.querySelector('.sz-soak-rim') !== null };
        });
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
 * turn's own 680ms; a turn that never ends shows up in the check as data-turn left behind.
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
 * The lock turns into the library: the library soaks out of the lock like water into paper, in a view transition.
 * 「公开图墙」 turns back: the wall soaks out of the link the same way, and its first screen develops in order,
 * top-left to bottom-right. With reduced motion the pages only cross-fade: no edge, no rim.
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
    // Each way the arriving page soaks out along an uneven edge that grows frame by frame, under a wet rim
    const soaked = (turn) =>
      turn.animations.includes('sz-turn-soak') &&
      // Drawn every frame: a 680ms soak gives about 40, so fewer than 20 means it stuttered
      turn.edges.length >= 20 &&
      turn.edges.slice(1).every((edge) => edge.startsWith('path(')) &&
      turn.edges.at(-1).length > 400 &&
      turn.rim &&
      turn.leftOver?.soak === '' &&
      turn.leftOver?.rim === false;
    recordCheck(
      checks,
      'guard-the-library-and-the-wall-soak-in-from-what-was-pressed-and-the-wall-develops-in-order',
      into.path === '/library' &&
        into.left === null &&
        turnIn?.direction === 'in' &&
        soaked(turnIn) &&
        back.path === '/' &&
        turnOut?.direction === 'out' &&
        soaked(turnOut) &&
        sorted.length >= 5 &&
        outOfOrder === 0 &&
        span >= 250,
      {
        into: { path: into.path, left: into.left },
        back: { path: back.path },
        turns: back.turns.map(({ edges, leftOver, ...turn }) => ({ ...turn, edges: edges.length, lastEdge: edges.at(-1)?.slice(0, 60), leftOver: leftOver && { soak: leftOver.soak.slice(0, 40), rim: leftOver.rim } })),
        developed: sorted,
        outOfOrder,
        span,
      },
    );

    // Reduced motion: still one transition, but only the 150ms cross-fade, no water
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
        !still.turns[0].animations.some((name) => name.startsWith('sz-turn-')) &&
        still.turns[0].edges.length === 0 &&
        !still.turns[0].rim,
      still,
    );
  } finally {
    await page.cdp('Emulation.setEmulatedMedia', { features: [LIGHT] });
    await page.cdp('Page.removeScriptToEvaluateOnNewDocument', { identifier });
  }
}

/**
 * On the whole wall the name in the top bar has nowhere else to go: pressed at the foot of the wall it takes the
 * visitor smoothly back to the top, and the address stays the same.
 */
export async function checkBrandHome({ page, cfg, checks }) {
  await setViewport(page, DESKTOP);
  await page.goto(`${cfg.webUrl}/`);
  await page.waitForSelector('[data-testid="brand-home"]', { state: 'visible', timeout: 10_000 });
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await page.waitForTimeout(600);
  const before = await page.evaluate(() => ({ y: Math.round(scrollY), url: location.href }));
  await page.evaluate(() => {
    window.__ys = [];
    const look = () => {
      window.__ys.push(Math.round(scrollY));
      if (window.__ys.length < 90) requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
  await page.click('[data-testid="brand-home"]', { label: 'press the name at the foot of the wall' });
  await page.waitForTimeout(1_600);
  const after = await page.evaluate(() => ({ y: Math.round(scrollY), url: location.href, ys: window.__ys }));
  // Smooth: on its way up it is seen at several heights between the foot and the top
  const between = new Set(after.ys.filter((y) => y > 0 && y < before.y)).size;
  recordCheck(
    checks,
    'guard-the-name-takes-the-wall-back-to-its-start',
    before.y > 300 && after.y === 0 && after.url === before.url && between >= 3,
    { before, after: { y: after.y, url: after.url }, between },
  );
}
