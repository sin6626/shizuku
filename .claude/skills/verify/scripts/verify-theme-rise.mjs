import path from 'node:path';

import { capturePng, recordCheck, setViewport } from './verify-public-wall.mjs';

/** The runner's system appearance (verify-interactions.mjs): every suite but the dark one sees a light system. */
const LIGHT = { name: 'prefers-color-scheme', value: 'light' };
const REDUCED = { name: 'prefers-reduced-motion', value: 'reduce' };
const DESK = { width: 1440, height: 900, mobile: false };
const KEY = 'shizuku-theme';

/** Records every view transition the page starts, the rise animation it runs, and the surface drawn each frame. */
const WATCH_RISES = `(() => {
  window.__rises = [];
  const start = document.startViewTransition?.bind(document);
  if (!start) return;
  document.startViewTransition = (update) => {
    const root = document.documentElement;
    const rise = { animations: [], shapes: 0, line: false, frames: 0, heldFrames: 0, leftOver: null };
    window.__rises.push(rise);
    const transition = start(update);
    const seen = new Set();
    let watching = true;
    transition.ready.then(() => {
      rise.animations = document.getAnimations()
        .filter((a) => String(a.effect?.pseudoElement ?? '').startsWith('::view-transition'))
        .map((a) => a.animationName ?? '');
      const look = () => {
        if (!watching) return;
        const shape = root.style.getPropertyValue('--rise');
        if (shape.startsWith('polygon(')) seen.add(shape);
        rise.shapes = seen.size;
        rise.line ||= document.querySelector('.sz-rise-line') !== null;
        rise.frames += 1;
        // Nothing else may animate while the water rises
        if (root.dataset.themeSwitching !== undefined) rise.heldFrames += 1;
        requestAnimationFrame(look);
      };
      look();
    }, () => {});
    transition.finished.then(() => {
      watching = false;
      // Past the page's own clean-up for this rise, which waits on the same promise
      setTimeout(() => {
        rise.leftOver = {
          rise: root.style.getPropertyValue('--rise'),
          line: document.querySelector('.sz-rise-line') !== null,
          turn: root.dataset.themeTurn ?? null,
          switching: root.dataset.themeSwitching ?? null,
        };
      }, 120);
    }, () => {});
    return transition;
  };
})()`;

const THEME = (page) =>
  page.evaluate((key) => ({ theme: document.documentElement.dataset.theme, saved: localStorage.getItem(key) }), KEY);

async function riseEnded(page) {
  try {
    await page.waitForFunction(() => window.__rises.at(-1)?.leftOver != null, undefined, { timeout: 8_000 });
  } catch (err) {
    if (!/timed? ?out/i.test(String(err?.message ?? err))) {
      throw err;
    }
  }
}

/**
 * A window the machine has stopped drawing for (after a long run, or off screen) gives a rise of 820ms only a few
 * frames, however well the page draws them. The page is given up to 6s to get back to a steady 40 frames a second
 * before a switch is pressed; a page that never does fails the frame count below, with its rate in the details.
 */
async function steadyFrames(page) {
  for (let tries = 0; tries < 12; tries += 1) {
    const fps = await page.evaluate(
      () =>
        new Promise((done) => {
          let frames = 0;
          const t0 = performance.now();
          const count = (now) => {
            frames += 1;
            now - t0 < 400 ? requestAnimationFrame(count) : done((frames * 1000) / (now - t0));
          };
          requestAnimationFrame(count);
        }),
    );
    if (fps >= 40) {
      return fps;
    }
    await page.waitForTimeout(300);
  }
  return 0;
}

/** One pressed switch: the transition that ran for it, and what is left of it afterwards. */
async function press(page, selector, label) {
  const fps = await steadyFrames(page);
  const load = await page.evaluate(() => ({
    animations: document.getAnimations().length,
    elements: document.querySelectorAll('*').length,
    tiles: document.querySelectorAll('[data-masonry-item]').length,
  }));
  await page.evaluate(() => {
    window.__rises = [];
  });
  await page.click(selector, { label });
  await riseEnded(page);
  const rises = await page.evaluate(() => window.__rises);
  return { rises, fps: Math.round(fps), load, ...(await THEME(page)) };
}

const rose = (rises) =>
  rises.length === 1 &&
  rises[0].animations.includes('sz-theme-rise') &&
  // 820ms at one frame in sixteen: fewer than 20 different surfaces means it stuttered
  rises[0].shapes >= 20 &&
  rises[0].line &&
  rises[0].heldFrames === rises[0].frames &&
  rises[0].leftOver?.rise === '' &&
  rises[0].leftOver?.line === false &&
  rises[0].leftOver?.turn === null &&
  rises[0].leftOver?.switching === null;

/** The water held half way up, for a look: the clock of the view transition is paused at 410ms. */
async function holdMidRise(ctx, selector, name) {
  const { page, screenshots, dir } = ctx;
  await steadyFrames(page);
  await page.click(selector, { label: `hold the rise half way (${name})` });
  await page.waitForFunction(
    () => document.getAnimations().some((a) => a.animationName === 'sz-theme-rise'),
    undefined,
    { timeout: 5_000 },
  );
  await page.evaluate(() => {
    const clock = document.getAnimations().find((a) => a.animationName === 'sz-theme-rise');
    clock.pause();
    clock.currentTime = 410;
  });
  await page.waitForTimeout(500);
  screenshots.push(await capturePng(page, path.join(dir, `${name}.png`)));
  await page.evaluate(() => document.getAnimations().find((a) => a.animationName === 'sz-theme-rise')?.play());
  await riseEnded(page);
}

/**
 * The theme switch rises: pressed in the public wall's top bar and in the settings page's control, the new theme fills
 * the page from the foot in one view transition, drawn every frame, and leaves nothing behind. With reduced motion the
 * theme just flips.
 */
export async function checkThemeRise(ctx) {
  const { page, cfg, checks } = ctx;
  const { identifier } = await page.cdp('Page.addScriptToEvaluateOnNewDocument', { source: WATCH_RISES });
  try {
    await setViewport(page, DESK);
    await page.cdp('Emulation.setEmulatedMedia', { features: [LIGHT] });
    await page.goto(`${cfg.webUrl}/`);
    await page.evaluate((key) => localStorage.removeItem(key), KEY);
    await page.goto(`${cfg.webUrl}/`);
    await page.waitForSelector('[data-testid="theme-toggle"]', { state: 'visible', timeout: 10_000 });
    await page.waitForTimeout(800);
    const wall = await press(page, '[data-testid="theme-toggle"]', 'rise to dark on the wall');
    recordCheck(
      checks,
      'dark-rise-wall-toggle-fills-the-page-from-the-foot',
      wall.theme === 'dark' && wall.saved === 'dark' && rose(wall.rises),
      { ...wall, rises: wall.rises.map(({ leftOver, ...rise }) => ({ ...rise, leftOver })) },
    );

    // Evidence: each way, held half way up
    await holdMidRise(ctx, '[data-testid="theme-toggle"]', 'desktop-1440-theme-rise-mid-dark-to-light');
    await holdMidRise(ctx, '[data-testid="theme-toggle"]', 'desktop-1440-theme-rise-mid-light-to-dark');

    await page.goto(`${cfg.webUrl}/library/settings`);
    await page.waitForSelector('[data-testid="appearance-panel"]', { state: 'visible', timeout: 10_000 });
    await page.waitForTimeout(800);
    const settings = await press(page, '[data-testid="appearance-light"]', 'rise to light in the settings');
    recordCheck(
      checks,
      'dark-rise-settings-control-fills-the-page-from-the-foot',
      settings.theme === 'light' && settings.saved === 'light' && rose(settings.rises),
      settings,
    );

    // Reduced motion: the theme flips at once, no transition, no rise frames
    await page.cdp('Emulation.setEmulatedMedia', { features: [LIGHT, REDUCED] });
    await page.goto(`${cfg.webUrl}/`);
    await page.waitForSelector('[data-testid="theme-toggle"]', { state: 'visible', timeout: 10_000 });
    await page.waitForTimeout(600);
    await page.evaluate(() => {
      window.__rises = [];
    });
    await page.click('[data-testid="theme-toggle"]', { label: 'switch the theme without motion' });
    await page.waitForTimeout(500);
    const still = await page.evaluate(() => ({
      rises: window.__rises.length,
      turn: document.documentElement.dataset.themeTurn ?? null,
      rise: document.documentElement.style.getPropertyValue('--rise'),
      line: document.querySelector('.sz-rise-line') !== null,
    }));
    const flipped = await THEME(page);
    recordCheck(
      checks,
      'dark-rise-reduced-motion-flips-at-once',
      flipped.theme === 'dark' && flipped.saved === 'dark' && still.rises === 0 && still.turn === null && still.rise === '' && !still.line,
      { ...flipped, ...still },
    );
  } finally {
    await page.cdp('Emulation.setEmulatedMedia', { features: [LIGHT] });
    await page.evaluate((key) => localStorage.removeItem(key), KEY);
    await page.cdp('Page.removeScriptToEvaluateOnNewDocument', { identifier });
  }
}
