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

/**
 * Counts the frames the page's water draws (the wall's, or the hall's floor): a WebGPU texture taken for its canvas, or
 * a WebGL2 draw on it. The viewer has a water of its own, which is not the page's, so its frames are left out.
 */
const COUNT_FRAMES = `(() => {
  window.__waterFrames = 0;
  const wall = (canvas) => Boolean(canvas?.closest?.('.sz-water') && !canvas.closest('.sz-lightbox'));
  if (typeof GPUCanvasContext !== 'undefined') {
    const take = GPUCanvasContext.prototype.getCurrentTexture;
    GPUCanvasContext.prototype.getCurrentTexture = function (...args) {
      if (wall(this.canvas)) window.__waterFrames += 1;
      return take.apply(this, args);
    };
  }
  const draw = WebGL2RenderingContext.prototype.drawArrays;
  WebGL2RenderingContext.prototype.drawArrays = function (...args) {
    if (wall(this.canvas)) window.__waterFrames += 1;
    return draw.apply(this, args);
  };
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


/**
 * In the page: every text under `scopes` with the ink it is painted in and the ground it sits on, both read from the
 * page. A ground that is not opaque shows `under` (the water at its brightest, the worst case for white). Ink and
 * ground are composited with their alpha and with the opacity of everything above them.
 */
function inkOnGround({ scopes, under }) {
  const parse = (value) => {
    const n = value.match(/-?[\d.]+(?:e-?\d+)?/g)?.map(Number) ?? [];
    const k = value.startsWith('color(') ? 255 : 1;
    return n.length >= 3 ? [n[0] * k, n[1] * k, n[2] * k, n[3] ?? 1] : null;
  };
  const lin = (c) => ((c /= 255) <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const lum = ([r, g, b]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  const ratio = (a, b) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
  const over = ([r, g, b, a], [br, bg, bb]) => [r * a + br * (1 - a), g * a + bg * (1 - a), b * a + bb * (1 - a)];
  const found = [];
  for (const scope of document.querySelectorAll(scopes.join(','))) {
    const page = scope.closest('.sz-page');
    const walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT);
    for (let node; (node = walker.nextNode()); ) {
      const text = node.textContent.trim();
      const host = node.parentElement;
      const range = document.createRange();
      range.selectNodeContents(node);
      const box = range.getBoundingClientRect();
      if (!text || box.width < 1 || box.height < 1 || getComputedStyle(host).visibility === 'hidden') {
        continue;
      }
      // A disabled control is out of the rule
      if (host.closest('button:disabled')) {
        continue;
      }
      const layers = [];
      let opacity = 1;
      let unknown = false;
      for (let n = host; n && n !== page; n = n.parentElement) {
        const cs = getComputedStyle(n);
        opacity *= Number(cs.opacity);
        if (cs.backgroundImage !== 'none') {
          unknown = true;
        }
        const bg = parse(cs.backgroundColor);
        if (bg && bg[3] > 0) {
          layers.push(bg);
          if (bg[3] === 1) {
            break;
          }
        }
      }
      let ground = under;
      for (const layer of layers.reverse()) {
        ground = over(layer, ground);
      }
      const ink = parse(getComputedStyle(host).color);
      const seen = over([ink[0], ink[1], ink[2], ink[3] * opacity], ground);
      found.push({
        text: text.slice(0, 24),
        where: `${host.tagName.toLowerCase()}.${[...host.classList].join('.')}`,
        ink: ink.map((c, i) => (i < 3 ? Math.round(c) : Number(c.toFixed(2)))),
        opacity,
        ground: ground.map(Math.round),
        unknown,
        contrast: Number(ratio(seen, ground).toFixed(2)),
      });
    }
  }
  return found;
}

/**
 * Reads the ink of everything in `scopes` against the water's brightest colour (or the ground it sits on): none of it
 * is fainter than 4.5:1, and there is at least `least` of it to read, so an empty page cannot pass.
 */
async function checkInkOnWater(ctx, name, scopes, brightest, least, extra = {}) {
  const { page, checks } = ctx;
  const seen = await page.evaluate(inkOnGround, { scopes, under: brightest.map(Math.round) });
  const worst = Math.min(...seen.map((one) => one.contrast));
  recordCheck(
    checks,
    name,
    seen.length >= least && seen.every((one) => !one.unknown && one.contrast >= 4.5) && (extra.ok?.(seen) ?? true),
    { worst, under: brightest.map(Math.round), seen },
  );
  return seen;
}

/** In the page: each text of the top bar (and each dot a pseudo-element writes) with its ink and the box to read behind it. */
function lookAtBarInk() {
  const box = (r) => ({ left: r.left, right: r.right, top: r.top, bottom: r.bottom });
  const found = [];
  const bar = document.querySelector('.sz-top');
  const walker = document.createTreeWalker(bar, NodeFilter.SHOW_TEXT);
  for (let node; (node = walker.nextNode()); ) {
    const host = node.parentElement;
    const range = document.createRange();
    range.selectNodeContents(node);
    const r = range.getBoundingClientRect();
    if (node.textContent.trim() && r.width >= 1 && r.height >= 1 && getComputedStyle(host).visibility !== 'hidden') {
      found.push({
        text: node.textContent.trim().slice(0, 12),
        kind: host.matches('.sz-names small') ? 'count' : host.matches('.sz-top-total small') ? 'figure-unit' : host.closest('.sz-views') ? 'view' : 'text',
        ink: getComputedStyle(host).color,
        box: box(r),
      });
    }
  }
  for (const host of bar.querySelectorAll('*')) {
    for (const pseudo of ['::before', '::after']) {
      const cs = getComputedStyle(host, pseudo);
      const said = cs.content.split(' / ')[0].replace(/^"|"$/g, '');
      const r = host.getBoundingClientRect();
      if (cs.content !== 'none' && cs.content !== 'normal' && said.trim() && r.width > 0) {
        found.push({
          text: said,
          kind: 'dot',
          ink: cs.color,
          box: { left: r.left - 8, right: r.left + 8, top: r.top, bottom: r.bottom },
        });
      }
    }
  }
  return found;
}

const HIDE_BAR_INK = `.sz-top, .sz-top *, .sz-top *::before, .sz-top *::after {
  color: transparent !important; text-shadow: none !important; -webkit-text-fill-color: transparent !important; transition: none !important;
}`;

/**
 * The glass of the top bar over the water is bluer than over white paper, so its ink is read where it is: with the ink
 * hidden the bar is photographed, and each text is measured against the pixels of the glass behind it (the darkest or
 * the lightest of them, whichever is nearer its colour).
 */
async function checkBarInk(ctx, size, theme) {
  const { page, checks, screenshots, dir } = ctx;
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(300);
  const inks = await page.evaluate(lookAtBarInk);
  await page.evaluate((css) => {
    const style = document.createElement('style');
    style.id = 'verify-hide-bar-ink';
    style.textContent = css;
    document.head.append(style);
  }, HIDE_BAR_INK);
  await page.waitForTimeout(400);
  const file = await capturePng(page, path.join(dir, `${size.name}-${theme}-water-top-bar-ground.png`));
  screenshots.push(file);
  await page.evaluate(() => document.getElementById('verify-hide-bar-ink')?.remove());
  const shot = decodePng(await readFile(file));
  const scale = shot.width / size.width;
  const seen = inks.map((one) => {
    const [r, g, b, a = 1] = one.ink.match(/-?[\d.]+/g).map(Number);
    const points = [];
    for (let i = 0; i < 7; i += 1) {
      for (let j = 0; j < 3; j += 1) {
        const x = one.box.left + ((one.box.right - one.box.left) * (i + 0.5)) / 7;
        const y = one.box.top + ((one.box.bottom - one.box.top) * (j + 1)) / 4;
        points.push(pixelAt(shot, x * scale, y * scale));
      }
    }
    const ratios = points.map((p) => contrast([r * a + p[0] * (1 - a), g * a + p[1] * (1 - a), b * a + p[2] * (1 - a)], p));
    const worst = Math.min(...ratios);
    return { text: one.text, kind: one.kind, ink: one.ink, contrast: Number(worst.toFixed(2)), ground: points[ratios.indexOf(worst)] };
  });
  const kinds = new Set(seen.map((one) => one.kind));
  recordCheck(
    checks,
    `water-${size.name}-${theme}-top-bar-ink-reads-4-5-on-the-glass-over-the-water`,
    seen.length >= 3 &&
      seen.every((one) => one.contrast >= 4.5) &&
      kinds.has('count') &&
      (size === PHONE || ['figure-unit', 'view', 'dot'].every((kind) => kinds.has(kind))),
    { worst: Math.min(...seen.map((one) => one.contrast)), seen, shot: path.basename(file) },
  );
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

  await checkBarInk(ctx, size, theme);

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
  await checkInkOnWater(ctx, `water-${size.name}-${theme}-colophon-text-holds-4-5-on-the-brightest-water`, ['.sz-colophon'], water.brightest, 6);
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

/** Nobody sees the water while the viewer covers the wall or a view transition draws it as a picture, so it rests. */
async function checkRestsWhenCovered(ctx) {
  const { page, cfg, checks } = ctx;
  await setViewport(page, DESK);
  await openWall(page, cfg, 'wall', { theme: 'light' });
  await page.waitForFunction(
    () => document.querySelector('.sz-water[data-kind="wall"] canvas')?.dataset.renderer !== undefined,
    undefined,
    { timeout: 10_000 },
  );
  await page.waitForTimeout(1_500);
  const drawn = async (ms) => {
    const before = await framesNow(page);
    await page.waitForTimeout(ms);
    return (await framesNow(page)) - before;
  };
  const open = { moving: await drawn(1_000) };

  // The viewer is open: the wall behind it is inert
  await page.evaluate(() => document.querySelector('[data-testid^="media-tile-"]').click());
  await page.waitForSelector('[data-testid="media-lightbox"]', { state: 'visible', timeout: 5_000 });
  await page.waitForTimeout(700);
  const behind = await page.evaluate(() => document.querySelector('.sz-water[data-kind="wall"]').closest('[inert]') !== null);
  const viewer = { inert: behind, whileOpen: await drawn(900) };
  await page.press('body', 'Escape');
  await page.waitForSelector('[data-testid="media-lightbox"]', { state: 'hidden', timeout: 5_000 });
  await page.waitForTimeout(500);
  viewer.after = await drawn(1_000);

  // A theme rise held half way up
  await page.waitForSelector('[data-testid="theme-toggle"]', { state: 'visible', timeout: 5_000 });
  await page.click('[data-testid="theme-toggle"]', { label: 'start a theme rise to hold half way' });
  await page.waitForFunction(() => document.getAnimations().some((a) => a.animationName === 'sz-theme-rise'), undefined, { timeout: 5_000 });
  await page.evaluate(() => {
    const clock = document.getAnimations().find((a) => a.animationName === 'sz-theme-rise');
    clock.pause();
    clock.currentTime = 410;
  });
  await page.waitForTimeout(400);
  const rise = {
    turn: await page.evaluate(() => document.documentElement.dataset.themeTurn !== undefined),
    whileHeld: await drawn(900),
  };
  await page.evaluate(() => document.getAnimations().find((a) => a.animationName === 'sz-theme-rise')?.play());
  await page.waitForFunction(() => document.documentElement.dataset.themeTurn === undefined, undefined, { timeout: 5_000 });
  await page.waitForTimeout(500);
  rise.after = await drawn(1_000);
  rise.theme = await page.evaluate(() => document.documentElement.dataset.theme);
  await page.evaluate(() => localStorage.removeItem('shizuku-theme'));

  recordCheck(
    checks,
    'water-rests-under-the-viewer-and-a-theme-rise-and-goes-on-after',
    open.moving >= 8 &&
      viewer.inert &&
      viewer.whileOpen === 0 &&
      viewer.after >= 8 &&
      rise.turn &&
      rise.whileHeld === 0 &&
      rise.after >= 8 &&
      rise.theme === 'dark',
    { open, viewer, rise },
  );
}

/** Without WebGPU the water is WebGL2; when that context is lost it keeps its blue, and when it is restored the water draws again. */
async function checkRecoversFromContextLoss(ctx) {
  const { page, cfg, checks, screenshots, dir } = ctx;
  const { identifier } = await page.cdp('Page.addScriptToEvaluateOnNewDocument', {
    source: `Object.defineProperty(navigator, 'gpu', { get: () => undefined })`,
  });
  try {
    await setViewport(page, DESK);
    await openWall(page, cfg, 'wall', { theme: 'light' });
    await page.waitForFunction(
      () => document.querySelector('.sz-water[data-kind="wall"] canvas')?.dataset.renderer !== undefined,
      undefined,
      { timeout: 10_000 },
    );
    await page.waitForTimeout(1_500);
    const seen = await page.evaluate(lookAtTheWall);
    const drawn = async (ms) => {
      const before = await framesNow(page);
      await page.waitForTimeout(ms);
      return (await framesNow(page)) - before;
    };
    const moving = await drawn(1_000);
    await page.evaluate(() => {
      const gl = document.querySelector('.sz-water[data-kind="wall"] canvas').getContext('webgl2');
      // A lost context gives no extension any more, so the one that can restore it is kept
      window.__loseContext = gl.getExtension('WEBGL_lose_context');
      window.__loseContext.loseContext();
    });
    await page.waitForTimeout(500);
    const whileLost = await page.evaluate(() => ({
      lost: document.querySelector('.sz-water[data-kind="wall"] canvas').getContext('webgl2').isContextLost(),
    }));
    // Lost, the water is its flat deep blue: not white, not black
    const lostFile = await capturePng(page, path.join(dir, 'desktop-1440-light-water-wall-context-lost.png'));
    screenshots.push(lostFile);
    const lostShot = decodePng(await readFile(lostFile));
    const lostScale = lostShot.width / DESK.width;
    const flat = pixelAt(lostShot, seen.margin.x * lostScale, DESK.height * 0.6 * lostScale);
    whileLost.frames = await drawn(600);
    whileLost.flat = flat;
    await page.evaluate(() => {
      window.__loseContext.restoreContext();
    });
    await page.waitForTimeout(800);
    const back = {
      frames: await drawn(1_000),
      lost: await page.evaluate(() => document.querySelector('.sz-water[data-kind="wall"] canvas').getContext('webgl2').isContextLost()),
      renderer: await page.evaluate(() => document.querySelector('.sz-water[data-kind="wall"] canvas').dataset.renderer),
    };
    const backFile = await capturePng(page, path.join(dir, 'desktop-1440-light-water-wall-context-restored.png'));
    screenshots.push(backFile);
    const backShot = decodePng(await readFile(backFile));
    back.margin = pixelAt(backShot, seen.margin.x * (backShot.width / DESK.width), DESK.height * 0.6 * (backShot.width / DESK.width));
    const isBlue = (rgb) => rgb[2] > rgb[0] + 20 && rgb[0] < 100 && contrast([255, 255, 255], rgb) >= 4.5;
    recordCheck(
      checks,
      'water-webgl2-context-loss-keeps-the-blue-and-draws-again-once-restored',
      seen.renderer === 'webgl2' &&
        moving >= 8 &&
        whileLost.lost &&
        whileLost.frames === 0 &&
        isBlue(flat) &&
        back.frames >= 8 &&
        !back.lost &&
        back.renderer === 'webgl2' &&
        isBlue(back.margin),
      { renderer: seen.renderer, moving, whileLost, back },
    );
  } finally {
    await page.cdp('Page.removeScriptToEvaluateOnNewDocument', { identifier });
  }
}

/**
 * A cold load of the wall is its deep blue before any script or stylesheet has arrived (the app's own files are held
 * back here), not white; the hall, the index and every other page keep the canvas they had.
 */
async function checkColdLoadPaintsTheWater(ctx) {
  const { page, cfg, checks, screenshots, dir } = ctx;
  await setViewport(page, DESK);
  await page.cdp('Network.enable');
  const deepest = await brightestWater();
  const rgb = (c) => `rgb(${c.map(Math.round).join(', ')})`;
  const cases = [
    { name: 'light-wall', theme: 'light', view: 'wall', path: '/', want: rgb(deepest.light.deep) },
    { name: 'dark-wall', theme: 'dark', view: 'wall', path: '/', want: rgb(deepest.dark.deep) },
    { name: 'light-collection', theme: 'light', view: 'wall', path: `/c/${encodeURIComponent(cfg.seed.publicCollectionSlugs[0])}`, want: rgb(deepest.light.deep) },
    { name: 'light-hall', theme: 'light', view: 'hall', path: '/', want: 'rgb(255, 255, 255)' },
    { name: 'light-index', theme: 'light', view: 'index', path: '/', want: 'rgb(255, 255, 255)' },
    { name: 'dark-hall', theme: 'dark', view: 'hall', path: '/', want: 'rgb(15, 19, 24)' },
    { name: 'light-library', theme: 'light', view: 'wall', path: '/library', want: 'rgb(255, 255, 255)' },
  ];
  const seen = {};
  try {
    for (const one of cases) {
      await page.cdp('Network.setBlockedURLs', { urls: [] });
      await page.cdp('Emulation.setEmulatedMedia', { features: [SYSTEM(one.theme)] });
      await page.goto(`${cfg.webUrl}/`);
      await page.evaluate(({ key, value }) => {
        localStorage.setItem(key, value);
        localStorage.removeItem('shizuku-theme');
      }, { key: VIEW, value: one.view });
      await page.cdp('Network.setBlockedURLs', { urls: ['*main.tsx*', '*/assets/*.js', '*/assets/*.css'] });
      await page.goto(`${cfg.webUrl}${one.path}`);
      await page.waitForTimeout(400);
      seen[one.name] = await page.evaluate(() => ({
        background: getComputedStyle(document.documentElement).backgroundColor,
        empty: document.getElementById('root').children.length === 0,
        theme: document.documentElement.dataset.theme,
      }));
      if (one.name === 'light-wall') {
        screenshots.push(await capturePng(page, path.join(dir, 'desktop-1440-light-water-cold-load.png')));
      }
    }
  } finally {
    await page.cdp('Network.setBlockedURLs', { urls: [] });
    await page.cdp('Emulation.setEmulatedMedia', { features: [SYSTEM('light')] });
  }
  recordCheck(
    checks,
    'water-cold-load-of-the-wall-paints-its-deep-blue-before-the-app-and-nothing-else-does',
    cases.every((one) => seen[one.name].empty && seen[one.name].background === one.want && seen[one.name].theme === one.theme),
    { seen, want: Object.fromEntries(cases.map((one) => [one.name, one.want])) },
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

/** The public collection's wall hangs on the same water, and its name, lead and counts are white on it. */
async function checkCollection(ctx, theme, brightest) {
  const { page, cfg, checks, screenshots, dir } = ctx;
  await setViewport(page, DESK);
  await page.cdp('Emulation.setEmulatedMedia', { features: [SYSTEM(theme)] });
  await page.evaluate(({ key }) => {
    localStorage.setItem(key, 'wall');
    localStorage.removeItem('shizuku-theme');
  }, { key: VIEW });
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
    `water-public-collection-${theme}-wall-hangs-on-water-with-a-white-name`,
    seen.canvases === 1 && ['webgpu', 'webgl2'].includes(seen.renderer) && seen.name === 'rgb(255, 255, 255)' && seen.gap === 10,
    seen,
  );
  // The name, the lead, and the line of counts and links under it: each pure white, none fainter than 4.5:1
  const ink = await checkInkOnWater(
    ctx,
    `water-public-collection-${theme}-opening-text-holds-4-5-on-the-brightest-water`,
    ['.sz-opening-text'],
    brightest[theme].brightest,
    3,
    { ok: (all) => all.every((one) => one.ink[3] === 1 && one.opacity === 1) },
  );
  screenshots.push(await capturePng(page, path.join(dir, `desktop-1440-${theme}-water-collection-opening.png`)));
  return ink;
}

/** An empty search on the wall: the notice's title and its button are white on the water. */
async function checkNotice(ctx, theme, brightest) {
  const { page, cfg, screenshots, dir } = ctx;
  await setViewport(page, DESK);
  await openWall(page, cfg, 'wall', { theme });
  await page.goto(`${cfg.webUrl}/?q=qwxz-nowhere`);
  await page.waitForSelector('.sz-notice h2', { state: 'visible', timeout: 10_000 });
  await page.waitForTimeout(600);
  await checkInkOnWater(
    ctx,
    `water-${theme}-empty-search-notice-holds-4-5-on-the-brightest-water`,
    ['.sz-notice'],
    brightest[theme].brightest,
    2,
    { ok: (all) => all.some((one) => one.where.startsWith('h2')) && all.some((one) => one.where.startsWith('button')) && all.every((one) => one.ink[3] === 1) },
  );
  screenshots.push(await capturePng(page, path.join(dir, `desktop-1440-${theme}-water-notice.png`)));
}

/** Makes the page's own requests fail the way a dead network does: the next pages, or the first one. */
const FAIL_REQUESTS = `(() => {
  const real = window.fetch;
  window.fetch = async (url, init) => {
    const mode = sessionStorage.getItem('verify-fail');
    if (typeof url === 'string' && url.includes('/api/v1/public/')) {
      if (mode === 'more') {
        url = url.replace('limit=40', 'limit=3');
        if (/[?&]cursor=/.test(url)) throw new TypeError('Failed to fetch');
      } else if (mode === 'first') {
        throw new TypeError('Failed to fetch');
      }
    }
    return real(url, init);
  };
})()`;

/**
 * When the next page of the wall cannot be fetched the strip says so in its own pale banner with dark ink, and its
 * retry keeps the colours of that banner (it once went transparent and white on it, 1.1:1). When the first page cannot
 * be fetched the error state stands on the water, and its retry is a white outline.
 */
async function checkLoadFailures(ctx, brightest) {
  const { page, cfg, screenshots, dir } = ctx;
  await setViewport(page, DESK);
  await page.cdp('Emulation.setEmulatedMedia', { features: [SYSTEM('light')] });
  const { identifier } = await page.cdp('Page.addScriptToEvaluateOnNewDocument', { source: FAIL_REQUESTS });
  try {
    await page.evaluate(({ key }) => {
      localStorage.setItem(key, 'wall');
      localStorage.removeItem('shizuku-theme');
    }, { key: VIEW });
    for (const theme of ['light', 'dark']) {
      await page.cdp('Emulation.setEmulatedMedia', { features: [SYSTEM(theme)] });
      await page.evaluate(() => sessionStorage.setItem('verify-fail', 'more'));
      await page.goto(`${cfg.webUrl}/`);
      await page.waitForSelector('.sz-load-more [data-testid="error-banner"]', { state: 'visible', timeout: 15_000 });
      await page.waitForTimeout(500);
      await checkInkOnWater(
        ctx,
        `water-${theme}-load-more-failure-banner-keeps-its-own-ground-and-its-retry-reads`,
        ['.sz-load-more'],
        brightest[theme].brightest,
        2,
        // The retry sits on the banner's own ground, not on the water, and reads on it
        { ok: (all) => all.some((one) => one.text === '重试' && one.ground.join() !== brightest[theme].brightest.map(Math.round).join()) },
      );
      screenshots.push(await capturePng(page, path.join(dir, `desktop-1440-${theme}-water-load-more-failure.png`)));

      await page.evaluate(() => sessionStorage.setItem('verify-fail', 'first'));
      await page.goto(`${cfg.webUrl}/`);
      await page.waitForSelector('[data-testid="error-state"] [data-testid="retry-button"]', { state: 'visible', timeout: 15_000 });
      await page.waitForTimeout(500);
      await checkInkOnWater(
        ctx,
        `water-${theme}-first-page-error-state-holds-4-5-on-the-brightest-water`,
        ['.sz-error-state'],
        brightest[theme].brightest,
        2,
        { ok: (all) => all.some((one) => one.text.includes('重试')) && all.every((one) => one.ink[3] === 1) },
      );
      screenshots.push(await capturePng(page, path.join(dir, `desktop-1440-${theme}-water-error-state.png`)));
    }
  } finally {
    await page.evaluate(() => sessionStorage.removeItem('verify-fail'));
    await page.cdp('Page.removeScriptToEvaluateOnNewDocument', { identifier });
  }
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
    await checkRestsWhenCovered(ctx);
    await checkRecoversFromContextLoss(ctx);
    await checkColdLoadPaintsTheWater(ctx);
    await checkHallFloor(ctx, DESK, 'light');
    await checkHallFloor(ctx, DESK, 'dark');
    await checkHallFloor(ctx, PHONE, 'light');
    await checkHallFloor(ctx, DESK, 'light', { reduced: true });
    await checkCollection(ctx, 'light', brightest);
    await checkCollection(ctx, 'dark', brightest);
    await checkNotice(ctx, 'light', brightest);
    await checkNotice(ctx, 'dark', brightest);
    await checkLoadFailures(ctx, brightest);
    await checkNoWaterElsewhere(ctx);
  } finally {
    await page.cdp('Emulation.setEmulatedMedia', { features: [SYSTEM('light')] });
    await page.evaluate(({ key }) => localStorage.setItem(key, 'wall'), { key: VIEW });
    await page.cdp('Page.removeScriptToEvaluateOnNewDocument', { identifier });
    await setViewport(page, DESK);
  }
}
