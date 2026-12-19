import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { inflateSync } from 'node:zlib';

import { capturePng, recordCheck, setViewport } from './verify-public-wall.mjs';

/**
 * The water the public pages hang on (lib/water, components/WaterCanvas.tsx): behind the wall and the public
 * collection's wall, never behind the hall, the index or the library. It is drawn by the GPU, moves at most 30 times a
 * second, stands still with reduced motion, and the wall's text on it is white.
 */

const DESK = { width: 1440, height: 900, mobile: false, name: 'desktop-1440' };
const PHONE = { width: 390, height: 844, mobile: true, name: 'mobile-390' };
const SYSTEM = (value) => ({ name: 'prefers-color-scheme', value });
const REDUCED = { name: 'prefers-reduced-motion', value: 'reduce' };
const VIEW = 'shizuku:view';

/** Counts the frames the renderers draw: a WebGPU submit or a WebGL2 draw, whichever the page ends up using. */
const COUNT_FRAMES = `(() => {
  window.__waterFrames = 0;
  if (typeof GPUQueue !== 'undefined') {
    const submit = GPUQueue.prototype.submit;
    GPUQueue.prototype.submit = function (...args) { window.__waterFrames += 1; return submit.apply(this, args); };
  }
  const draw = WebGL2RenderingContext.prototype.drawArrays;
  WebGL2RenderingContext.prototype.drawArrays = function (...args) { window.__waterFrames += 1; return draw.apply(this, args); };
})()`;

/** An 8-bit RGB or RGBA PNG, as Chrome writes screenshots, unpacked to its raw pixels. */
function decodePng(png) {
  let pos = 8;
  let width = 0;
  let height = 0;
  let channels = 4;
  const idat = [];
  while (pos < png.length) {
    const length = png.readUInt32BE(pos);
    const type = png.toString('ascii', pos + 4, pos + 8);
    const data = png.subarray(pos + 8, pos + 8 + length);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      channels = data[9] === 6 ? 4 : 3;
    } else if (type === 'IDAT') {
      idat.push(data);
    } else if (type === 'IEND') {
      break;
    }
    pos += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const pixels = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)];
    for (let x = 0; x < stride; x += 1) {
      const left = x >= channels ? pixels[y * stride + x - channels] : 0;
      const up = y > 0 ? pixels[(y - 1) * stride + x] : 0;
      const corner = y > 0 && x >= channels ? pixels[(y - 1) * stride + x - channels] : 0;
      let predictor = 0;
      if (filter === 1) {
        predictor = left;
      } else if (filter === 2) {
        predictor = up;
      } else if (filter === 3) {
        predictor = (left + up) >> 1;
      } else if (filter === 4) {
        const p = left + up - corner;
        const [pa, pb, pc] = [Math.abs(p - left), Math.abs(p - up), Math.abs(p - corner)];
        predictor = pa <= pb && pa <= pc ? left : pb <= pc ? up : corner;
      }
      pixels[y * stride + x] = (raw[y * (stride + 1) + 1 + x] + predictor) & 255;
    }
  }
  return { width, height, channels, pixels };
}

const pixelAt = ({ width, channels, pixels }, x, y) => {
  const at = (Math.round(y) * width + Math.round(x)) * channels;
  return [pixels[at], pixels[at + 1], pixels[at + 2]];
};

const luminance = ([r, g, b]) => {
  const lin = (c) => ((c /= 255) <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
};
const contrast = (a, b) => (Math.max(luminance(a), luminance(b)) + 0.05) / (Math.min(luminance(a), luminance(b)) + 0.05);

/** The wall's brightest water colour, from the renderer's own table (lib/water/looks.ts), so the two cannot drift apart. */
async function brightestWater() {
  const source = await readFile(new URL('../../../../apps/web/src/lib/water/looks.ts', import.meta.url), 'utf8');
  const wall = source.slice(source.indexOf('wall: {'), source.indexOf('floor: {'));
  const read = (theme) => {
    const [, deep, shallow, bright] = new RegExp(
      `${theme}: \\{ deep: hex\\('(#\\w+)'\\), shallow: hex\\('(#\\w+)'\\), bright: ([\\d.]+)`,
    ).exec(wall);
    const rgb = (hex) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
    const along = Math.min(1, 0.15 + Number(bright));
    const [d, s] = [rgb(deep), rgb(shallow)];
    return { deep: d, brightest: d.map((c, i) => c + (s[i] - c) * along) };
  };
  return { light: read('light'), dark: read('dark') };
}

/** In the page: where the water shows (a gap between two pictures of the first row, and the wall's margin) and the wall's ink. */
function lookAtTheWall() {
  const canvas = document.querySelector('.sz-water[data-kind="wall"] canvas');
  const tiles = [...document.querySelectorAll('[data-masonry-item]')].map((el) => el.getBoundingClientRect());
  const first = tiles.filter((r) => Math.abs(r.top - tiles[0].top) < 1).sort((a, b) => a.left - b.left);
  const edge = parseFloat(getComputedStyle(document.querySelector('.sz-wall')).paddingLeft);
  const css = canvas.getBoundingClientRect();
  return {
    renderer: canvas.dataset.renderer,
    canvas: { width: canvas.width, height: canvas.height, cssWidth: css.width, cssHeight: css.height, top: css.top, left: css.left },
    gap: { x: (first[0].right + first[1].left) / 2, y: first[0].top + first[0].height / 2, width: first[1].left - first[0].right },
    margin: { x: edge / 2, y: first[0].top + first[0].height / 2, edge },
    theme: document.documentElement.dataset.theme,
    themeColor: document.querySelector('meta[name="theme-color"]')?.content,
    htmlBackground: getComputedStyle(document.documentElement).backgroundColor,
    barInk: getComputedStyle(document.querySelector('[data-testid="brand-mark"]')).color,
  };
}

async function openWall(page, cfg, view, { reduced = false, theme }) {
  await page.cdp('Emulation.setEmulatedMedia', { features: [SYSTEM(theme), ...(reduced ? [REDUCED] : [])] });
  await page.goto(`${cfg.webUrl}/`);
  await page.evaluate(
    ({ key, value }) => {
      localStorage.setItem(key, value);
      localStorage.removeItem('shizuku-theme');
    },
    { key: VIEW, value: view },
  );
  await page.goto(`${cfg.webUrl}/`);
  await page.waitForSelector('[data-testid^="media-tile-"]', { state: 'visible', timeout: 10_000 });
}

const framesNow = (page) => page.evaluate(() => window.__waterFrames);

async function checkOneWall(ctx, size, theme, brightest) {
  const { page, cfg, checks, screenshots, dir } = ctx;
  await setViewport(page, size);
  await openWall(page, cfg, 'wall', { theme });
  await page.waitForFunction(
    () => document.querySelector('.sz-water[data-kind="wall"] canvas')?.dataset.renderer !== undefined,
    undefined,
    { timeout: 10_000 },
  );
  // The first screen develops and the water has a moment to draw
  await page.waitForTimeout(1_800);
  const seen = await page.evaluate(lookAtTheWall);
  const before = await framesNow(page);
  await page.waitForTimeout(1_000);
  const advanced = (await framesNow(page)) - before;
  const file = await capturePng(page, path.join(dir, `${size.name}-${theme}-water-wall.png`));
  screenshots.push(file);
  const shot = decodePng(await readFile(file));
  const scale = shot.width / size.width;
  const inGap = pixelAt(shot, seen.gap.x * scale, seen.gap.y * scale);
  const inMargin = pixelAt(shot, seen.margin.x * scale, seen.margin.y * scale);
  // Blue, not white: the blue channel leads and the red is low, and the light never passes the cap white text is held to
  const blue = (rgb) => rgb[2] > rgb[0] + 20 && rgb[0] < 100 && contrast([255, 255, 255], rgb) >= 4.5;
  const deepHex = `#${seen.theme === 'dark' ? '0a1a2e' : '0b4f9e'}`;
  recordCheck(
    checks,
    `water-${size.name}-${theme}-wall-hangs-on-drawn-moving-water`,
    seen.theme === theme &&
      ['webgpu', 'webgl2'].includes(seen.renderer) &&
      // Half the size it is shown at
      Math.abs(seen.canvas.width - seen.canvas.cssWidth / 2) <= 1 &&
      Math.abs(seen.canvas.height - seen.canvas.cssHeight / 2) <= 1 &&
      seen.canvas.top === 0 &&
      seen.canvas.left === 0 &&
      seen.canvas.cssWidth >= size.width - 20 &&
      blue(inGap) &&
      blue(inMargin) &&
      // Moving, but no faster than 30 frames a second
      advanced >= 8 &&
      advanced <= 34 &&
      // The page's edges are water too, and the bar's own ink stays dark
      seen.themeColor === deepHex &&
      seen.htmlBackground === `rgb(${[1, 3, 5].map((i) => Number.parseInt(deepHex.slice(i, i + 2), 16)).join(', ')})` &&
      seen.barInk !== 'rgb(255, 255, 255)',
    { ...seen, advanced, inGap, inMargin, shot: path.basename(file) },
  );

  // The last page: Fin. and its figures are white, and white holds 4.5:1 against the brightest water there is
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await page.waitForSelector('[data-testid="wall-colophon"]', { state: 'visible', timeout: 5_000 });
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await page.waitForTimeout(700);
  const ink = await page.evaluate(() => {
    const color = (selector) => getComputedStyle(document.querySelector(selector)).color;
    const label = document.querySelector('.sz-label');
    return {
      title: color('.sz-colophon-title'),
      data: color('[data-testid="colophon-days"]'),
      run: color('[data-testid="colophon-run"]'),
      back: color('[data-testid="colophon-back-to-top"]'),
      line: getComputedStyle(document.querySelector('.sz-drop-rest')).stroke,
      // A label inside a picture keeps its own ink
      label: label ? getComputedStyle(label).color : null,
    };
  });
  const white = 'rgb(255, 255, 255)';
  const water = brightest[theme];
  recordCheck(
    checks,
    `water-${size.name}-${theme}-colophon-reads-white-with-4-5-contrast`,
    ink.title === white &&
      ink.data === white &&
      ink.run === white &&
      ink.back === white &&
      ink.line.startsWith('rgba(255, 255, 255') &&
      ink.label !== white &&
      contrast([255, 255, 255], water.brightest) >= 4.5,
    { ...ink, deep: water.deep, brightest: water.brightest.map(Math.round), contrast: contrast([255, 255, 255], water.brightest) },
  );
  if (size === DESK) {
    screenshots.push(await capturePng(page, path.join(dir, `${size.name}-${theme}-water-wall-foot.png`)));
  }
}

/** With reduced motion the water is drawn once and never again: no frames in a second, and the picture does not change. */
async function checkStill(ctx) {
  const { page, cfg, checks, screenshots, dir } = ctx;
  await setViewport(page, DESK);
  await openWall(page, cfg, 'wall', { theme: 'light', reduced: true });
  await page.waitForFunction(
    () => document.querySelector('.sz-water[data-kind="wall"] canvas')?.dataset.renderer !== undefined,
    undefined,
    { timeout: 10_000 },
  );
  await page.waitForTimeout(1_800);
  const seen = await page.evaluate(lookAtTheWall);
  const sample = async (name) => {
    const file = await capturePng(page, path.join(dir, name));
    const shot = decodePng(await readFile(file));
    const scale = shot.width / DESK.width;
    // Down the wall's margin, which is water all the way
    return { file, points: [0.2, 0.4, 0.6, 0.8].map((f) => pixelAt(shot, seen.margin.x * scale, f * DESK.height * scale)) };
  };
  const frames = await framesNow(page);
  const first = await sample('desktop-1440-light-water-wall-still-a.png');
  await page.waitForTimeout(1_000);
  const second = await sample('desktop-1440-light-water-wall-still-b.png');
  screenshots.push(first.file, second.file);
  const after = await framesNow(page);
  recordCheck(
    checks,
    'water-reduced-motion-draws-one-frame-and-holds-it',
    ['webgpu', 'webgl2'].includes(seen.renderer) &&
      frames >= 1 &&
      frames <= 3 &&
      after === frames &&
      JSON.stringify(first.points) === JSON.stringify(second.points),
    { renderer: seen.renderer, frames, after, first: first.points, second: second.points },
  );
}

/** The hall, the index and the library hang on their own ground: no wall water behind them. */
async function checkNoWaterElsewhere(ctx) {
  const { page, cfg, checks } = ctx;
  await setViewport(page, DESK);
  const found = {};
  for (const view of ['hall', 'index']) {
    await openWall(page, cfg, view, { theme: 'light' });
    await page.waitForTimeout(800);
    found[view] = await page.evaluate(() => document.querySelectorAll('.sz-water[data-kind="wall"]').length);
    // The hall's floor is the hall's alone
    found[`${view}Floor`] = await page.evaluate(() => document.querySelectorAll('.sz-water[data-kind="floor"]').length);
  }
  await openWall(page, cfg, 'wall', { theme: 'light' });
  found.wallFloor = await page.evaluate(() => document.querySelectorAll('.sz-water[data-kind="floor"]').length);
  await page.evaluate(({ key }) => localStorage.setItem(key, 'wall'), { key: VIEW });
  await page.goto(`${cfg.webUrl}/library`);
  await page.waitForSelector('[data-testid="library-layout"]', { state: 'visible', timeout: 10_000 });
  await page.waitForTimeout(600);
  found.library = await page.evaluate(() => document.querySelectorAll('.sz-water').length);
  recordCheck(
    checks,
    'water-only-behind-the-wall-and-under-the-hall',
    found.hall === 0 &&
      found.index === 0 &&
      found.library === 0 &&
      found.hallFloor === 1 &&
      found.indexFloor === 0 &&
      found.wallFloor === 0,
    found,
  );
}

/** The public collection's wall hangs on the same water, and its name and lead are white on it. */
async function checkCollection(ctx) {
  const { page, cfg, checks } = ctx;
  await setViewport(page, DESK);
  await page.cdp('Emulation.setEmulatedMedia', { features: [SYSTEM('light')] });
  await page.evaluate(({ key }) => localStorage.setItem(key, 'wall'), { key: VIEW });
  await page.goto(`${cfg.webUrl}/c/${encodeURIComponent(cfg.seed.publicCollectionSlugs[0])}`);
  await page.waitForSelector('[data-testid="collection-heading"] h1', { state: 'visible', timeout: 10_000 });
  await page.waitForFunction(
    () => document.querySelector('.sz-water[data-kind="wall"] canvas')?.dataset.renderer !== undefined,
    undefined,
    { timeout: 10_000 },
  );
  const seen = await page.evaluate(() => ({
    canvases: document.querySelectorAll('.sz-water[data-kind="wall"]').length,
    renderer: document.querySelector('.sz-water[data-kind="wall"] canvas').dataset.renderer,
    name: getComputedStyle(document.querySelector('[data-testid="collection-heading"] h1')).color,
    // The opening's pictures sit as far apart as the rows below them
    gap: parseFloat(getComputedStyle(document.querySelector('.sz-opening-prints')).columnGap),
  }));
  recordCheck(
    checks,
    'water-public-collection-wall-hangs-on-water-with-a-white-name',
    seen.canvases === 1 && ['webgpu', 'webgl2'].includes(seen.renderer) && seen.name === 'rgb(255, 255, 255)' && seen.gap === 10,
    seen,
  );
}

/** In the page: the hall's floor against the horizon, and each work's reflection against it. */
function lookAtTheFloor() {
  const horizon = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--horizon'));
  const canvas = document.querySelector('.sz-water[data-kind="floor"] canvas');
  const box = canvas?.getBoundingClientRect();
  const works = [...document.querySelectorAll('.sz-work')].filter((work) => {
    const r = work.getBoundingClientRect();
    return r.right > 0 && r.left < innerWidth;
  });
  return {
    renderer: canvas?.dataset.renderer ?? null,
    horizon,
    horizonY: innerHeight - horizon,
    floors: document.querySelectorAll('.sz-water[data-kind="floor"]').length,
    wallWaters: document.querySelectorAll('.sz-water[data-kind="wall"]').length,
    canvasTop: box?.top,
    canvasBottom: box?.bottom,
    canvasWidth: box?.width,
    layer: canvas ? getComputedStyle(canvas.parentElement).zIndex : null,
    works: works.length,
    mirrors: works.map((work) => {
      const mirrors = work.querySelectorAll('.sz-work-mirror');
      return {
        count: mirrors.length,
        top: mirrors[0]?.getBoundingClientRect().top,
        shown: mirrors[0] ? getComputedStyle(mirrors[0]).display !== 'none' : false,
        decoration: mirrors[0]?.getAttribute('aria-hidden') === 'true',
      };
    }),
  };
}

/**
 * The hall stands on a thin sheet of water under its horizon: a floor band behind everything, from the horizon to the
 * foot of the screen, and under each work a reflection whose top edge is the horizon. A phone keeps the band and has
 * no reflections. With reduced motion the floor is drawn once.
 */
async function checkHallFloor(ctx, size, theme, { reduced = false } = {}) {
  const { page, cfg, checks, screenshots, dir } = ctx;
  await setViewport(page, size);
  await openWall(page, cfg, 'hall', { theme, reduced });
  await page.waitForFunction(
    () => document.querySelector('.sz-water[data-kind="floor"] canvas')?.dataset.renderer !== undefined,
    undefined,
    { timeout: 10_000 },
  );
  await page.waitForTimeout(1_800);
  const seen = await page.evaluate(lookAtTheFloor);
  const frames = await framesNow(page);
  await page.waitForTimeout(1_000);
  const after = await framesNow(page);
  const tag = `${size.name}-${theme}${reduced ? '-reduced' : ''}`;
  const file = await capturePng(page, path.join(dir, `${tag}-water-hall.png`));
  screenshots.push(file);
  const shot = decodePng(await readFile(file));
  const scale = shot.width / size.width;
  // The band's own water, left of the first reflection: pale in light, a deep slate at night
  const floor = pixelAt(shot, 6 * scale, (seen.horizonY + seen.horizon / 2) * scale);
  const tone = luminance(floor);
  const phone = size === PHONE;
  recordCheck(
    checks,
    `water-${tag}-hall-floor-is-a-band-under-the-horizon${phone ? '' : '-with-a-reflection-under-each-work'}`,
    ['webgpu', 'webgl2'].includes(seen.renderer) &&
      seen.floors === 1 &&
      seen.wallWaters === 0 &&
      Math.abs(seen.canvasTop - seen.horizonY) <= 1 &&
      Math.abs(seen.canvasBottom - size.height) <= 1 &&
      seen.canvasWidth >= size.width - 20 &&
      seen.horizon === (phone ? 40 : 96) &&
      // Behind everything, the horizon's hairline included
      seen.layer === '-2' &&
      (theme === 'light' ? tone > 0.5 : tone < 0.15) &&
      seen.works >= 2 &&
      (phone
        ? seen.mirrors.every((m) => !m.shown)
        : seen.mirrors.every((m) => m.count === 1 && m.shown && m.decoration && Math.abs(m.top - seen.horizonY) <= 2)) &&
      (reduced ? frames >= 1 && frames <= 3 && after === frames : after - frames >= 8 && after - frames <= 34),
    { ...seen, frames, after, floor, tone, shot: path.basename(file) },
  );
}

/** Needs the owner signed in (the library check) and the wall's first screen of pictures. */
export async function checkWater(ctx) {
  const { page } = ctx;
  const brightest = await brightestWater();
  const { identifier } = await page.cdp('Page.addScriptToEvaluateOnNewDocument', { source: COUNT_FRAMES });
  try {
    for (const size of [DESK, PHONE]) {
      for (const theme of ['light', 'dark']) {
        await checkOneWall(ctx, size, theme, brightest);
      }
    }
    await checkStill(ctx);
    await checkHallFloor(ctx, DESK, 'light');
    await checkHallFloor(ctx, DESK, 'dark');
    await checkHallFloor(ctx, PHONE, 'light');
    await checkHallFloor(ctx, DESK, 'light', { reduced: true });
    await checkCollection(ctx);
    await checkNoWaterElsewhere(ctx);
  } finally {
    await page.cdp('Emulation.setEmulatedMedia', { features: [SYSTEM('light')] });
    await page.evaluate(({ key }) => localStorage.setItem(key, 'wall'), { key: VIEW });
    await page.cdp('Page.removeScriptToEvaluateOnNewDocument', { identifier });
    await setViewport(page, DESK);
  }
}
