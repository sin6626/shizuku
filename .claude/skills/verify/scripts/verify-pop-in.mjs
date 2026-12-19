import path from 'node:path';

import { capturePng, recordCheck, setViewport } from './verify-public-wall.mjs';

const PHONE = { width: 390, height: 844, mobile: true };
const LIGHT = { name: 'prefers-color-scheme', value: 'light' };
const REDUCE = { name: 'prefers-reduced-motion', value: 'reduce' };

/**
 * The first picture of a row lying wholly under the first screen, and the one after it in the same row; the
 * watcher then notes every 16ms how far each has come in (scale, blur, opacity) and how far its colour has developed.
 */
const WATCH_A_ROW = `(() => {
  const tiles = [...document.querySelectorAll('[data-masonry-item]')].map((el) => ({ el, r: el.getBoundingClientRect() }));
  const below = tiles.filter((t) => t.r.top > innerHeight + 40).sort((a, b) => a.r.top - b.r.top || a.r.left - b.r.left);
  const first = below.find((t) => below.some((o) => o !== t && Math.abs(o.r.top - t.r.top) < 1 && o.r.left > t.r.left));
  const next = below.filter((o) => Math.abs(o.r.top - first.r.top) < 1 && o.r.left > first.r.left).sort((a, b) => a.r.left - b.r.left)[0];
  const read = (tile) => {
    const pop = tile.el.querySelector('.sz-pop');
    const colour = tile.el.querySelector('.sz-color');
    const style = pop ? getComputedStyle(pop) : null;
    const m = style && style.transform !== 'none' ? style.transform.match(/matrix\\(([^,]+)/) : null;
    const blur = style ? Number((style.filter.match(/blur\\(([\\d.]+)px\\)/) || [0, 0])[1]) : 0;
    return {
      seen: pop ? pop.dataset.seen : null,
      scale: m ? Number(m[1]) : 1,
      blur,
      filter: style ? style.filter : null,
      transform: style ? style.transform : null,
      opacity: style ? Number(style.opacity) : 1,
      colour: colour ? Number(getComputedStyle(colour).opacity) : null,
    };
  };
  window.__pop = { before: [read(first), read(next)], frames: [] };
  first.el.scrollIntoView({ block: 'center' });
  const t0 = performance.now();
  const id = setInterval(() => {
    const t = Math.round(performance.now() - t0);
    window.__pop.frames.push({ t, a: read(first), b: read(next) });
    if (t > 2200) clearInterval(id);
  }, 16);
})()`;

/** What the frames say about one picture: when it started to come in, how far it shrank and overshot, how it ended. */
function sum(frames, key) {
  const seen = frames.map((f) => ({ t: f.t, ...f[key] }));
  const started = seen.find((f) => f.opacity > 0.05);
  const end = seen.at(-1);
  return {
    startedAt: started ? started.t : null,
    smallest: Math.min(...seen.map((f) => f.scale)),
    largest: Math.max(...seen.map((f) => f.scale)),
    blurred: Math.max(...seen.map((f) => f.blur)),
    end,
  };
}

/**
 * Turned to in the viewer, a picture the wall has not brought in yet is settled at once (full size, no blur, seen),
 * so closing the viewer flies back to where it really hangs; after closing it never comes in again.
 */
async function checkViewerFliesBackToAFullPicture({ page, cfg, checks, screenshots }) {
  await page.goto(`${cfg.webUrl}/`);
  await page.waitForSelector('[data-testid^="media-tile-"]', { state: 'visible', timeout: 10_000 });
  await page.waitForTimeout(1_200);
  const plan = await page.evaluate(() => {
    const tiles = [...document.querySelectorAll('[data-masonry-item]')];
    const index = tiles.findIndex((el) => el.getBoundingClientRect().top > innerHeight + 40);
    const target = tiles[index];
    return { index, id: target.dataset.masonryItem, seen: target.querySelector('.sz-pop').dataset.seen, first: tiles[0].dataset.masonryItem };
  });
  await page.click(`[data-testid="media-tile-${plan.first}"]`, { label: 'open the first picture on the wall' });
  await page.waitForSelector('[data-testid="lightbox-stage-frame"]', { state: 'visible', timeout: 3_000 });
  await page.waitForTimeout(700);
  for (let i = 0; i < plan.index; i += 1) {
    await page.press('body', 'ArrowRight');
    await page.waitForTimeout(260);
  }
  await page.waitForTimeout(500);
  const read = (id) => {
    const tile = document.querySelector(`[data-masonry-item="${id}"]`);
    const pop = tile.querySelector('.sz-pop');
    const style = getComputedStyle(pop);
    const r = pop.getBoundingClientRect();
    const box = tile.getBoundingClientRect();
    return {
      seen: pop.dataset.seen,
      transform: style.transform,
      filter: style.filter,
      opacity: Number(style.opacity),
      fullSize: Math.abs(r.width - box.width) <= 1 && Math.abs(r.height - box.height) <= 1,
    };
  };
  const whileShown = await page.evaluate(read, plan.id);
  const shown = await page.evaluate(() => location.pathname);
  await page.press('body', 'Escape');
  await page.waitForFunction(() => !document.querySelector('[data-testid="media-lightbox"]'), undefined, { timeout: 5_000 });
  const after = [];
  for (let i = 0; i < 12; i += 1) {
    after.push(await page.evaluate(read, plan.id));
    await page.waitForTimeout(90);
  }
  screenshots.push(await capturePng(page, path.join(cfg.evidenceDir, 'mobile-390-wall-viewer-closed-on-a-picture-not-yet-seen.png')));
  recordCheck(
    checks,
    'mobile-390-wall-viewer-flies-back-to-a-picture-at-its-full-size',
    plan.index > 0 &&
      plan.seen === 'false' &&
      shown.endsWith(plan.id) &&
      whileShown.seen === 'true' &&
      whileShown.transform === 'none' &&
      whileShown.fullSize &&
      after.every((s) => s.seen === 'true' && s.transform === 'none' && s.filter === 'none' && s.opacity === 1 && s.fullSize),
    { plan, shown, whileShown, after: after.filter((s, i) => i === 0 || i === after.length - 1 || s.transform !== 'none') },
  );
}

/**
 * On the wall a picture comes in as it is seen (the In View example Sin picked) and develops as it comes: a picture
 * wholly under the first screen waits unseen, with its colour held back; scrolled into view it grows from about 0.8
 * through a little past its size and settles at it, out of a blur, then its colour develops; the next picture in its
 * row follows about 90ms later; nothing is left on it afterwards (no transform, no filter). Under reduced motion there
 * is no coming in: the picture is simply there and develops.
 */
export async function checkPopIn({ page, cfg, checks, screenshots }) {
  try {
    await setViewport(page, PHONE);
    await page.cdp('Emulation.setEmulatedMedia', { features: [LIGHT] });
    await page.goto(`${cfg.webUrl}/`);
    await page.waitForSelector('[data-testid^="media-tile-"]', { state: 'visible', timeout: 10_000 });
    await page.waitForTimeout(1_200);
    await page.evaluate(WATCH_A_ROW);
    await page.waitForTimeout(160);
    screenshots.push(await capturePng(page, path.join(cfg.evidenceDir, 'mobile-390-wall-pop-in-midway.png')));
    await page.waitForTimeout(2_300);
    const pop = await page.evaluate(() => window.__pop);
    const a = sum(pop.frames, 'a');
    const b = sum(pop.frames, 'b');
    const settled = (s) =>
      s.end.seen === 'true' && s.end.transform === 'none' && s.end.filter === 'none' && s.end.opacity === 1 && s.end.colour >= 0.99;
    const gap = a.startedAt !== null && b.startedAt !== null ? b.startedAt - a.startedAt : null;
    recordCheck(
      checks,
      'mobile-390-wall-pictures-pop-in-and-develop-as-they-are-seen',
      pop.before.every((s) => s.seen === 'false' && s.opacity === 0 && s.colour === 0) &&
        a.smallest <= 0.9 &&
        a.largest >= 1.005 &&
        a.blurred >= 4 &&
        settled(a) &&
        settled(b) &&
        gap !== null &&
        gap >= 50 &&
        gap <= 160,
      { before: pop.before, a, b, gap },
    );

    await checkViewerFliesBackToAFullPicture({ page, cfg, checks, screenshots });

    await page.cdp('Emulation.setEmulatedMedia', { features: [LIGHT, REDUCE] });
    await page.goto(`${cfg.webUrl}/`);
    await page.waitForSelector('[data-testid^="media-tile-"]', { state: 'visible', timeout: 10_000 });
    await page.waitForTimeout(800);
    await page.evaluate(WATCH_A_ROW);
    await page.waitForTimeout(2_300);
    const still = await page.evaluate(() => ({
      pops: document.querySelectorAll('.sz-pop').length,
      frames: window.__pop.frames.length,
      end: window.__pop.frames.at(-1),
    }));
    recordCheck(
      checks,
      'mobile-390-wall-pictures-under-reduced-motion-are-simply-there',
      still.pops === 0 && still.end.a.colour >= 0.99 && still.end.b.colour >= 0.99,
      still,
    );
  } finally {
    await page.cdp('Emulation.setEmulatedMedia', { features: [LIGHT] });
    await setViewport(page, { width: 1440, height: 900, mobile: false });
  }
}
