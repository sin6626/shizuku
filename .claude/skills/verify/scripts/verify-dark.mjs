import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { inflateSync } from 'node:zlib';

import { capturePng, collectDiagnostics, hasZeroErrors, recordCheck, setViewport } from './verify-public-wall.mjs';
import { checkThemeRise } from './verify-theme-rise.mjs';

/**
 * Dark theme, as a person meets it: the switch remembers light, dark and 「跟随系统」 and follows the
 * system live; a cold reload under a slow network never paints a white frame; and on every screen,
 * desktop and phone, nothing outside a picture is a light slab and no text sinks into its background.
 */

/**
 * Mean brightness (0-255) of an 8-bit RGB or RGBA PNG, as Chrome writes screenshots. The browser
 * runtime here cannot load native image libraries, and zlib plus the five PNG filters is all it takes.
 */
/** Mean brightness of a PNG, over its first `rows` rows (all of them by default). */
function pngBrightness(png, rows = Infinity) {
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
  let previous = Buffer.alloc(stride);
  let sum = 0;
  const counted = Math.min(height, rows);
  for (let y = 0; y < counted; y += 1) {
    const filter = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const row = Buffer.alloc(stride);
    for (let x = 0; x < stride; x += 1) {
      const left = x >= channels ? row[x - channels] : 0;
      const up = previous[x];
      const corner = x >= channels ? previous[x - channels] : 0;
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
      row[x] = (line[x] + predictor) & 255;
    }
    for (let x = 0; x < stride; x += channels) {
      sum += (row[x] + row[x + 1] + row[x + 2]) / 3;
    }
    previous = row;
  }
  return sum / (width * counted);
}

const DESK = { width: 1440, height: 900, mobile: false };
const PHONE = { width: 390, height: 844, mobile: true };
const KEY = 'shizuku-theme';
const DARK_CANVAS = 'rgb(15, 19, 24)';
/** A cold load of the wall paints the water's deepest night blue (#0a1a2e, lib/water/looks.ts) instead of the canvas. */
const DARK_WALL_WATER = 'rgb(10, 26, 46)';
// The hall paints the page as its own room (--color-hall), so the reserved scrollbar strip matches it
const DARK_HALL_FLOOR = 'rgb(17, 22, 28)';
// The public wall hangs on water, so the page's own edges are its deep colour (lib/water/looks.ts)
const DARK_WATER = 'rgb(10, 26, 46)';
const LIGHT = { name: 'prefers-color-scheme', value: 'light' };
const DARK = { name: 'prefers-color-scheme', value: 'dark' };

async function api(page, url, body) {
  const res = await page.fetch(url, {
    method: body ? 'POST' : 'GET',
    headers: { 'content-type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return typeof res.body === 'string' && res.body ? JSON.parse(res.body) : res.body;
}

async function settle(page, ms = 400) {
  await page.waitForTimeout(ms);
  await page.evaluate(async () => {
    await Promise.all(
      document
        .getAnimations()
        // A scroll-linked animation (the top bar's glass) never finishes; only time-based ones settle.
        .filter((a) => a.timeline === document.timeline && a.effect?.getTiming().iterations !== Infinity)
        .map((a) => a.finished.catch(() => {})),
    );
    return true;
  });
}

const themeState = (page) =>
  page.evaluate((key) => ({
    theme: document.documentElement.dataset.theme,
    saved: localStorage.getItem(key),
    canvas: getComputedStyle(document.documentElement).backgroundColor,
    meta: document.querySelector('meta[name="theme-color"]')?.getAttribute('content'),
  }), KEY);

/**
 * In the page: large light surfaces that are not pictures, and text whose contrast with what is
 * behind it falls under 4.5:1. Disabled controls and anything inside a picture are left out.
 */
function scanInPage() {
  const parse = (value) => {
    const m = /rgba?\(([^)]+)\)/.exec(value);
    if (!m) {
      return null;
    }
    const parts = m[1].split(/[\s,/]+/).filter(Boolean).map(Number);
    return { r: parts[0], g: parts[1], b: parts[2], a: parts.length > 3 ? parts[3] : 1 };
  };
  const channel = (v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const luminance = (c) => 0.2126 * channel(c.r) + 0.7152 * channel(c.g) + 0.0722 * channel(c.b);
  const PICTURE = '.sz-print, .sz-near, .sz-stage, .sz-water, .sz-dock-print, .sz-menu-thumb, img, video, svg image';
  const describe = (el) =>
    `${el.tagName.toLowerCase()}${el.dataset.testid ? `[${el.dataset.testid}]` : ''}.${String(el.className).split(' ')[0]}`;
  const shown = (el, rect) => {
    if (rect.width < 2 || rect.height < 2 || rect.bottom <= 0 || rect.top >= innerHeight) {
      return false;
    }
    if (rect.right <= 0 || rect.left >= innerWidth) {
      return false;
    }
    for (let node = el; node; node = node.parentElement) {
      const cs = getComputedStyle(node);
      if (cs.visibility === 'hidden' || cs.display === 'none' || Number(cs.opacity) < 0.5) {
        return false;
      }
    }
    return true;
  };
  const behind = (el) => {
    for (let node = el; node; node = node.parentElement) {
      const bg = parse(getComputedStyle(node).backgroundColor);
      if (bg && bg.a >= 0.5) {
        return bg;
      }
    }
    return parse(getComputedStyle(document.documentElement).backgroundColor);
  };

  const bright = [];
  const faint = [];
  for (const el of document.querySelectorAll('body *')) {
    if (el.closest(PICTURE) || el.closest('.sr-only')) {
      continue;
    }
    const rect = el.getBoundingClientRect();
    if (!shown(el, rect)) {
      continue;
    }
    const cs = getComputedStyle(el);
    const bg = parse(cs.backgroundColor);
    if (bg && bg.a >= 0.5 && luminance(bg) > 0.35 && rect.width >= 24 && rect.height >= 24) {
      bright.push({ el: describe(el), bg: cs.backgroundColor, w: Math.round(rect.width), h: Math.round(rect.height) });
    }
    const ownText = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    if (ownText && !el.closest(':disabled, [aria-disabled="true"], [data-disabled]')) {
      const fg = parse(cs.color);
      const back = behind(el);
      if (fg && back) {
        const [hi, lo] = [luminance(fg), luminance(back)].sort((a, b) => b - a);
        const ratio = (hi + 0.05) / (lo + 0.05);
        if (ratio < 4.5) {
          faint.push({ el: describe(el), text: el.textContent.trim().slice(0, 16), color: cs.color, ratio: Number(ratio.toFixed(2)) });
        }
      }
    }
  }
  return {
    theme: document.documentElement.dataset.theme,
    canvas: getComputedStyle(document.documentElement).backgroundColor,
    hall: document.querySelector('.sz-page')?.dataset.view === 'hall',
    bright,
    faint,
  };
}

/**
 * `hall`: the screen is meant to show the hall, which paints the page as its own room and floor. `water`: it is the
 * public wall (or the viewer over it), whose page edges are the water's deep colour.
 */
async function scan(ctx, name, { hall = false, water = false } = {}) {
  const { page, checks, screenshots, dir } = ctx;
  const found = await page.evaluate(scanInPage);
  const diag = await collectDiagnostics(page);
  screenshots.push(await capturePng(page, path.join(dir, `${name}.png`)));
  recordCheck(
    checks,
    `dark-${name}`,
    found.theme === 'dark' &&
      found.hall === hall &&
      found.canvas === (hall ? DARK_HALL_FLOOR : water ? DARK_WATER : DARK_CANVAS) &&
      found.bright.length === 0 &&
      found.faint.length === 0 &&
      diag.scrollWidth <= diag.innerWidth &&
      hasZeroErrors(diag),
    { ...found, bright: found.bright.slice(0, 8), faint: found.faint.slice(0, 8), ...diag },
  );
}

/**
 * A cold reload over a 180ms link with the cache off. Every frame from the click to the settled page
 * is cut from a strip of chrome (never a picture) and must stay as dark as the canvas.
 */
async function reloadWithoutWhite(ctx, name, url, strip, canvas = DARK_CANVAS) {
  const { page, checks } = ctx;
  // Before any of the page's own code: the canvas colour on every frame the browser paints
  const parsed = await page.cdp('Page.addScriptToEvaluateOnNewDocument', {
    source: `
      window.__FRAMES__ = [];
      const start = performance.now();
      const tick = () => {
        const root = document.documentElement;
        window.__FRAMES__.push({
          t: Math.round(performance.now() - start),
          theme: root.dataset.theme || null,
          canvas: getComputedStyle(root).backgroundColor,
        });
        if (performance.now() - start < 2500) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    `,
  });
  await page.cdp('Network.enable');
  await page.cdp('Network.setCacheDisabled', { cacheDisabled: true });
  await page.cdp('Network.emulateNetworkConditions', {
    offline: false,
    latency: 180,
    downloadThroughput: 1_500_000,
    uploadThroughput: 750_000,
  });
  const levels = [];
  try {
    await page.goto(url, { waitUntil: 'commit', timeout: 15_000 });
    const start = Date.now();
    while (Date.now() - start < 1600) {
      // A clip only a few pixels tall does not come back while a page loads on a 1x screen (it waits for the load to
      // end), so a taller band is taken from the same top edge and only the strip's own rows are measured
      const band = { ...strip, height: Math.max(strip.height, 120), scale: 1 };
      const shot = await page.cdp('Page.captureScreenshot', { format: 'png', clip: band });
      levels.push({ ms: Date.now() - start, mean: Math.round(pngBrightness(Buffer.from(shot.data, 'base64'), strip.height)) });
    }
    await page.waitForFunction(() => document.readyState === 'complete', undefined, { timeout: 15_000 });
  } finally {
    await page.cdp('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    await page.cdp('Network.setCacheDisabled', { cacheDisabled: false });
    await page.cdp('Page.removeScriptToEvaluateOnNewDocument', { identifier: parsed.identifier });
  }
  await page.waitForTimeout(1000);
  const frames = await page.evaluate(() => window.__FRAMES__ ?? []);
  const lightFrames = frames.filter((f) => f.theme !== 'dark' || f.canvas !== canvas);
  const brightest = Math.max(...levels.map((l) => l.mean));
  recordCheck(
    checks,
    `dark-cold-reload-no-white-${name}`,
    frames.length >= 10 && lightFrames.length === 0 && levels.length >= 8 && brightest < 60,
    { paintedFrames: frames.length, lightFrames: lightFrames.slice(0, 5), captures: levels.length, brightest, levels: levels.slice(0, 12) },
  );
}

async function checkSwitches(ctx) {
  const { page, cfg, checks } = ctx;
  await setViewport(page, DESK);
  await page.cdp('Emulation.setEmulatedMedia', { features: [LIGHT] });
  await page.goto(`${cfg.webUrl}/library/settings`);
  await page.waitForSelector('[data-testid="appearance-panel"]', { state: 'visible', timeout: 10_000 });
  const fresh = await themeState(page);
  const systemPressed = await page.evaluate(
    () => document.querySelector('[data-testid="appearance-system"]')?.getAttribute('aria-pressed'),
  );

  await page.click('[data-testid="appearance-dark"]', { label: 'choose dark' });
  await page.waitForTimeout(200);
  const chosen = await themeState(page);
  await page.goto(`${cfg.webUrl}/library/settings`);
  await page.waitForSelector('[data-testid="appearance-panel"]', { state: 'visible', timeout: 10_000 });
  const reloaded = await themeState(page);

  await page.click('[data-testid="appearance-system"]', { label: 'follow the system' });
  await page.waitForTimeout(200);
  const following = await themeState(page);
  // The page is given its time to hear the system change (a busy machine can take longer than a fixed wait)
  const settles = async (theme) => {
    await page
      .waitForFunction((want) => document.documentElement.dataset.theme === want, theme, { timeout: 3_000 })
      .catch(() => {});
    await page.waitForTimeout(100);
    return themeState(page);
  };
  await page.cdp('Emulation.setEmulatedMedia', { features: [DARK] });
  const nightFalls = await settles('dark');
  await page.cdp('Emulation.setEmulatedMedia', { features: [LIGHT] });
  const dayBreaks = await settles('light');

  recordCheck(
    checks,
    'dark-switch-settings-persists-and-follows-system',
    fresh.theme === 'light' &&
      fresh.saved === null &&
      systemPressed === 'true' &&
      chosen.theme === 'dark' &&
      chosen.saved === 'dark' &&
      chosen.canvas === DARK_CANVAS &&
      chosen.meta === '#0f1318' &&
      reloaded.theme === 'dark' &&
      following.saved === null &&
      following.theme === 'light' &&
      nightFalls.theme === 'dark' &&
      dayBreaks.theme === 'light',
    { fresh, systemPressed, chosen, reloaded, following, nightFalls, dayBreaks },
  );

  // The sidebar's quick switch and the public wall's one-icon toggle
  await page.click('[data-testid="theme-menu-trigger"]', { label: 'open the appearance menu' });
  await page.waitForSelector('[data-testid="theme-option-dark"]', { state: 'visible', timeout: 3_000 });
  await page.click('[data-testid="theme-option-dark"]', { label: 'dark from the sidebar' });
  await page.waitForTimeout(250);
  const fromSidebar = await themeState(page);

  await page.goto(`${cfg.webUrl}/`);
  await page.waitForSelector('[data-testid="theme-toggle"]', { state: 'visible', timeout: 10_000 });
  await page.click('[data-testid="theme-toggle"]', { label: 'back to light on the wall' });
  await page.waitForTimeout(250);
  const wallLight = await themeState(page);
  await page.click('[data-testid="theme-toggle"]', { label: 'dark on the wall' });
  await page.waitForTimeout(250);
  const wallDark = await themeState(page);
  recordCheck(
    checks,
    'dark-switch-sidebar-and-public-toggle',
    fromSidebar.theme === 'dark' &&
      fromSidebar.saved === 'dark' &&
      // Light is what the system shows, so turning back to it goes back to following the system
      wallLight.theme === 'light' &&
      wallLight.saved === null &&
      wallDark.theme === 'dark' &&
      wallDark.saved === 'dark',
    { fromSidebar, wallLight, wallDark },
  );
}

async function openReady(page, url, selector) {
  await page.events();
  await page.goto(url);
  await page.waitForSelector(selector, { state: 'visible', timeout: 10_000 });
  await page.mouse.move(8, 8);
  await settle(page, 600);
}

async function checkDesk(ctx) {
  const { page, cfg } = ctx;
  const slug = cfg.seed.publicCollectionSlugs[0];
  await setViewport(page, DESK);

  await reloadWithoutWhite(ctx, 'library', `${cfg.webUrl}/library`, { x: 8, y: 420, width: 210, height: 320 });
  await reloadWithoutWhite(ctx, 'settings', `${cfg.webUrl}/library/settings`, { x: 8, y: 420, width: 210, height: 320 });
  await reloadWithoutWhite(ctx, 'wall', `${cfg.webUrl}/`, { x: 0, y: 2, width: 1440, height: 8 }, DARK_WALL_WATER);

  await openReady(page, `${cfg.webUrl}/library`, '[data-testid="library-masonry"]');
  await scan(ctx, 'desktop-1440-library');
  const ids = await page.evaluate(() =>
    [...document.querySelectorAll('[data-testid^="library-card-"]')].slice(0, 2).map((el) => el.dataset.testid.slice(13)),
  );
  for (const id of ids) {
    await page.hover(`[data-testid="library-card-${id}"]`);
    await page.click(`[data-testid="library-select-btn-${id}"]`, { label: 'choose a picture' });
  }
  await page.mouse.move(700, 600);
  await settle(page, 500);
  await scan(ctx, 'desktop-1440-library-choosing');
  await page.press('body', 'Escape');
  await page.click('[data-testid="library-filter-trigger"]', { label: 'open the filter menu' });
  await page.waitForSelector('[data-testid="library-filter-menu"]', { state: 'visible', timeout: 3_000 });
  await settle(page, 400);
  await scan(ctx, 'desktop-1440-library-filter-menu');
  await page.press('body', 'Escape');

  await openReady(page, `${cfg.webUrl}/library?view=trash`, '[data-testid="library-page"]');
  await scan(ctx, 'desktop-1440-trash');
  await openReady(page, `${cfg.webUrl}/library/collections/${encodeURIComponent(slug)}`, '[data-testid="library-collection-masonry"]');
  await scan(ctx, 'desktop-1440-library-collection');
  await openReady(page, `${cfg.webUrl}/library/settings`, '[data-testid="storage-active-card"]');
  await scan(ctx, 'desktop-1440-settings');
  await page.click('[data-testid="storage-add-btn"]', { label: 'add a storage' });
  await page.waitForSelector('[data-testid="storage-dialog-panel"]', { state: 'visible', timeout: 3_000 });
  await page.click('[data-testid="storage-provider-s3"]', { label: 'generic S3' });
  await settle(page, 600);
  await scan(ctx, 'desktop-1440-settings-add-storage');
  await page.press('body', 'Escape');
  await page.click('[data-testid="confirm-dialog-confirm"]', { label: 'discard the draft' });
  await settle(page, 400);

  await openReady(page, `${cfg.webUrl}/`, '[data-testid="public-masonry"]');
  await scan(ctx, 'desktop-1440-public-wall', { water: true });
  await page.click('[data-testid="public-search-trigger"]', { label: 'open search' });
  await page.waitForSelector('[data-testid="public-search-panel"]', { state: 'visible', timeout: 3_000 });
  await settle(page, 500);
  await scan(ctx, 'desktop-1440-public-search', { water: true });
  await page.press('body', 'Escape');
  await page.press('body', 'Escape');
  try {
    for (const view of ['hall', 'index']) {
      await page.evaluate((mode) => localStorage.setItem('shizuku:view', mode), view);
      await openReady(page, `${cfg.webUrl}/`, '[data-testid^="media-tile-"]');
      await scan(ctx, `desktop-1440-public-${view}`, { hall: view === 'hall' });
    }
  } finally {
    await page.evaluate(() => localStorage.setItem('shizuku:view', 'wall'));
  }
  await openReady(page, `${cfg.webUrl}/c/${encodeURIComponent(slug)}`, '[data-testid^="media-tile-"]');
  await scan(ctx, 'desktop-1440-public-collection', { water: true });
  await page.click('[data-testid^="media-tile-"] >> nth=0', { label: 'open a picture' });
  await page.waitForSelector('[data-testid="media-lightbox"]', { state: 'visible', timeout: 5_000 });
  await settle(page, 900);
  await page.press('body', 'i');
  await settle(page, 900);
  await scan(ctx, 'desktop-1440-lightbox-info', { water: true });
  await page.press('body', 'Escape');
  await page.press('body', 'Escape');
}

async function checkPhone(ctx) {
  const { page, cfg } = ctx;
  await setViewport(page, PHONE);
  await page.cdp('Emulation.setTouchEmulationEnabled', { enabled: true });
  try {
    await openReady(page, `${cfg.webUrl}/library`, '[data-testid="library-masonry"]');
    await scan(ctx, 'mobile-390-library');
    await page.click('[data-testid="library-drawer-trigger"]', { label: 'open the drawer' });
    await page.waitForSelector('[data-testid="library-mobile-drawer"]', { state: 'visible', timeout: 3_000 });
    await settle(page, 700);
    await scan(ctx, 'mobile-390-drawer');
    await page.press('body', 'Escape');
    await settle(page, 600);
    await page.click('[data-testid="library-filter-trigger"]', { label: 'open the filter sheet' });
    await page.waitForSelector('[data-testid="library-filter-menu"]', { state: 'visible', timeout: 3_000 });
    await settle(page, 700);
    await scan(ctx, 'mobile-390-filter-sheet');
    await page.click('[data-testid="filter-sheet-done"]', { label: 'done' });
    await settle(page, 600);
    await page.click('[data-testid="library-select-mode-btn"]', { label: 'start choosing' });
    const tile = await page.evaluate(() => document.querySelector('[data-testid^="media-tile-"]').dataset.testid);
    await page.click(`[data-testid="${tile}"]`, { label: 'choose one' });
    await settle(page, 500);
    await scan(ctx, 'mobile-390-batch-bar');
    await page.click('[data-testid="library-select-mode-btn"]', { label: 'stop choosing' });

    await openReady(page, `${cfg.webUrl}/library/settings`, '[data-testid="storage-active-card"]');
    await page.evaluate(() => window.scrollTo(0, 240));
    await settle(page, 300);
    await scan(ctx, 'mobile-390-settings-scrolled');
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.click('[data-testid="storage-add-btn"]', { label: 'add a storage' });
    await page.waitForSelector('[data-testid="storage-dialog-panel"]', { state: 'visible', timeout: 3_000 });
    await settle(page, 600);
    await scan(ctx, 'mobile-390-settings-add-storage');
    await page.press('body', 'Escape');
    await settle(page, 400);

    await openReady(page, `${cfg.webUrl}/`, '[data-testid="public-masonry"]');
    await scan(ctx, 'mobile-390-public-wall', { water: true });
  } finally {
    await page.cdp('Emulation.setTouchEmulationEnabled', { enabled: false });
  }
}

async function checkLogin(ctx) {
  const { page, cfg } = ctx;
  await setViewport(page, DESK);
  await api(page, '/api/v1/auth/logout', {});
  await reloadWithoutWhite(ctx, 'login', `${cfg.webUrl}/login`, { x: 0, y: 0, width: 400, height: 200 });
  await openReady(page, `${cfg.webUrl}/login`, '[data-testid="login-page"]');
  await settle(page, 1200);
  await scan(ctx, 'desktop-1440-login');
  await setViewport(page, PHONE);
  await openReady(page, `${cfg.webUrl}/login`, '[data-testid="login-page"]');
  await settle(page, 1200);
  await scan(ctx, 'mobile-390-login');
}

export async function runDarkSuite({ page, cfg, checks, screenshots }) {
  const dir = path.join(cfg.evidenceDir, 'dark');
  await mkdir(dir, { recursive: true });
  const ctx = { page, cfg, checks, screenshots, dir };
  await page.goto(`${cfg.webUrl}/`);
  await api(page, '/api/v1/auth/login', { password: cfg.seed.adminPassword });
  // The wall in its first way of hanging, whatever an earlier run left saved in this profile
  await page.evaluate(() => localStorage.setItem('shizuku:view', 'wall'));
  try {
    await checkSwitches(ctx);
    await checkThemeRise(ctx);
    await page.evaluate((key) => localStorage.setItem(key, 'dark'), KEY);
    await checkDesk(ctx);
    await checkPhone(ctx);
    await checkLogin(ctx);
  } finally {
    await page.cdp('Emulation.setEmulatedMedia', { features: [LIGHT] });
    await page.evaluate((key) => localStorage.removeItem(key), KEY);
    await setViewport(page, DESK);
  }
}
