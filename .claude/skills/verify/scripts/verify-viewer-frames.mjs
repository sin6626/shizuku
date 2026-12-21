import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { capturePng, recordCheck, setViewport } from './verify-public-wall.mjs';
import { decodePng } from './verify-water.mjs';

/**
 * The viewer frame by frame (Item #119, 2026-12-21). Three things Sin saw on the live site:
 * 1. Opening and closing a picture from the library, the next picture showed through the sheet while the sheet faded.
 * 2. The sheet stood empty for as long as the viewer's own fetch took.
 * 3. A public picture whose CORS request failed sat broken on its ThumbHash, and the viewer fetched a thumbnail under
 *    a display image the page already held.
 */

const DESKTOP = { width: 1440, height: 900, mobile: false };
const PHONE = { width: 390, height: 844, mobile: true };
const SHEET = 384;
/** How long the library viewer's own fetch is held in the 600ms check. */
const DETAIL_DELAY_MS = 600;

/** In the page: every animation in the viewer held at `t` ms into it, so one frame of a flight can be read and shot. */
function holdViewerAt(t) {
  const root = document.querySelector('[data-testid="media-lightbox"]');
  const animations = root.getAnimations({ subtree: true });
  for (const animation of animations) {
    animation.pause();
    animation.currentTime = t;
  }
  return animations.length;
}

function releaseViewer() {
  for (const animation of document.querySelector('[data-testid="media-lightbox"]')?.getAnimations({ subtree: true }) ?? []) {
    animation.play();
  }
}

/**
 * In the page: what the sheet's place holds this frame: the sheet's own box, beside the table on a desk (left of the
 * scrollbar's gutter), under it on a phone. A picture other than the one on show that the pointer would hit there, and
 * that is not see-through, is a picture showing through the sheet. The one on show is hit at its own middle, so its
 * flight is never cut.
 */
function readViewerFrame() {
  const root = document.querySelector('[data-testid="media-lightbox"]');
  const sheet = root.querySelector('[data-testid="library-sheet"]').getBoundingClientRect();
  const place = {
    left: Math.round(Math.max(0, sheet.left)),
    top: Math.round(Math.max(0, sheet.top)),
    right: Math.round(Math.min(innerWidth, sheet.right)),
    bottom: Math.round(Math.min(innerHeight, sheet.bottom)),
  };
  const seen = (el) => {
    const style = getComputedStyle(el);
    return style.visibility !== 'hidden' && Number(style.opacity) > 0.01;
  };
  const leaks = [];
  for (let x = place.left + 6; x < place.right; x += 24) {
    for (let y = place.top + 6; y < place.bottom; y += 24) {
      for (const el of document.elementsFromPoint(x, y)) {
        const plate = el.closest?.('[data-plate]');
        if (plate && plate.dataset.side !== '0' && seen(plate)) {
          leaks.push({ x, y, side: plate.dataset.side });
          break;
        }
      }
    }
  }
  const shown = root.querySelector('[data-plate][data-side="0"]');
  const box = shown.getBoundingClientRect();
  const middle = [
    Math.min(innerWidth - 1, Math.max(0, box.left + box.width / 2)),
    Math.min(innerHeight - 1, Math.max(0, box.top + box.height / 2)),
  ];
  return {
    place,
    phase: root.dataset.phase,
    clip: getComputedStyle(root.querySelector('.sz-stage')).clipPath,
    sheetOpacity: Number(getComputedStyle(root.querySelector('[data-testid="library-sheet"]')).opacity),
    neighbours: [...root.querySelectorAll('[data-plate]:not([data-side="0"])')].map((el) => ({
      side: el.dataset.side,
      visibility: getComputedStyle(el).visibility,
      opacity: Number(getComputedStyle(el).opacity),
      left: Math.round(el.getBoundingClientRect().left),
    })),
    leaks: leaks.slice(0, 8),
    leakCount: leaks.length,
    shown: { left: Math.round(box.left), top: Math.round(box.top), right: Math.round(box.right), bottom: Math.round(box.bottom) },
    shownInPlace: box.right > place.left && box.left < place.right && box.bottom > place.top && box.top < place.bottom,
    shownHit: document.elementsFromPoint(...middle).some((el) => el.closest?.('[data-plate]') === shown),
  };
}

/**
 * Two shots of one held frame, the second with every picture but the one on show hidden. Any pixel of the sheet's
 * place that differs was drawn by a picture before or after.
 */
async function ghostPixels(page, view, place, file) {
  const shot = await capturePng(page, file);
  await page.evaluate(() => {
    const style = document.createElement('style');
    style.id = 'sz-verify-no-neighbours';
    style.textContent = '[data-plate]:not([data-side="0"]) { visibility: hidden !important; }';
    document.head.append(style);
  });
  const bare = await capturePng(page, file.replace(/\.png$/, '-without-neighbours.png'));
  await page.evaluate(() => document.getElementById('sz-verify-no-neighbours')?.remove());
  const [a, b] = await Promise.all([shot, bare].map(async (f) => decodePng(await readFile(f))));
  const scale = a.width / view.width;
  let differing = 0;
  let most = 0;
  for (let y = Math.round(place.top * scale); y < Math.round(place.bottom * scale); y += 1) {
    for (let x = Math.round(place.left * scale); x < Math.round(place.right * scale); x += 1) {
      const at = (y * a.width + x) * a.channels;
      const d = Math.max(...[0, 1, 2].map((c) => Math.abs(a.pixels[at + c] - b.pixels[at + c])));
      most = Math.max(most, d);
      // A screen's own noise between two captures stays within a few levels; a picture at even a tenth of its opacity
      // over the page moves a pixel by far more
      if (d > 12) {
        differing += 1;
      }
    }
  }
  return { differing, most, shot: path.basename(shot) };
}

/** Holds the library viewer's own fetch of `id` (a GET of /api/v1/media/:id) until `release` is called. */
async function holdDetail(page, id) {
  await page.cdp('Fetch.enable', { patterns: [{ urlPattern: `*/api/v1/media/${id}`, requestStage: 'Request' }] });
  await page.events();
  const held = [];
  let pausedAt = null;
  // A request the page gave up meanwhile (React's development double effect aborts the first fetch) is gone already
  const go = (requestId) =>
    page.cdp('Fetch.continueRequest', { requestId }).catch((err) => {
      if (!/Invalid InterceptionId/i.test(String(err?.message ?? err))) {
        throw err;
      }
    });
  const pump = async () => {
    for (const event of await page.events()) {
      if (event.method !== 'Fetch.requestPaused') {
        continue;
      }
      if (event.params.request.method === 'GET') {
        held.push(event.params.requestId);
        pausedAt ??= Date.now();
      } else {
        await go(event.params.requestId);
      }
    }
  };
  return {
    pump,
    get pausedAt() {
      return pausedAt;
    },
    async release() {
      await pump();
      for (const requestId of held.splice(0)) {
        await go(requestId);
      }
      await page.cdp('Fetch.disable');
    },
  };
}

/** In the page: opens the picture `id` from the library and waits for the viewer's first frame. */
async function openFromLibrary(id) {
  document.querySelector(`[data-testid="media-tile-${CSS.escape(id)}"]`).click();
  const start = performance.now();
  while (!document.querySelector('[data-testid="media-lightbox"] [data-testid="library-sheet"]')) {
    if (performance.now() - start > 3000) {
      throw new Error('the viewer did not open');
    }
    await new Promise((resolve) => requestAnimationFrame(resolve));
  }
  return true;
}

/** In the page: a tile on the side where the sheet will stand, that has a picture after it. */
function tileUnderTheSheet(sheetWidth) {
  const tiles = [...document.querySelectorAll('[data-testid^="media-tile-"]')];
  const pick = tiles.slice(0, -1).find((tile) => {
    const r = tile.getBoundingClientRect();
    return r.left + r.width / 2 > innerWidth - sheetWidth + 20 && r.top > 60 && r.bottom < innerHeight;
  });
  return pick ? pick.dataset.testid.replace('media-tile-', '') : tiles[0].dataset.testid.replace('media-tile-', '');
}

async function openLibrary(page, cfg, view, theme) {
  await setViewport(page, view);
  await page.evaluate((t) => localStorage.setItem('shizuku-theme', t), theme);
  await page.goto(`${cfg.webUrl}/library`);
  await page.waitForSelector('[data-testid^="media-tile-"]', { state: 'visible', timeout: 10_000 });
  await page.mouse.move(4, 400);
  await page.waitForTimeout(900);
  // The viewer asks for the collections once a visit; asked here, every sheet after has them from its first frame
  const first = await page.evaluate(() => document.querySelector('[data-testid^="media-tile-"]').dataset.testid.slice(11));
  await page.evaluate(openFromLibrary, first);
  await page.waitForTimeout(900);
  await page.press('body', 'Escape');
  await page.waitForFunction(() => !document.querySelector('[data-testid="media-lightbox"]'), undefined, { timeout: 4_000 });
  await page.waitForTimeout(500);
}

/**
 * Opening and closing a library picture, frame by frame, on a desk and a phone in light and dark: nothing but the
 * picture on show is ever drawn where the sheet stands, and the picture on show flies whole. While open, a sideways
 * drag carries the next picture only as far as the table's edge.
 */
async function checkLibraryViewerFrames({ page, cfg, checks, screenshots, dir }) {
  const runs = [
    { view: DESKTOP, theme: 'light', opening: [80, 160, 240], closing: [80, 160] },
    { view: DESKTOP, theme: 'dark', opening: [160], closing: [80] },
    { view: PHONE, theme: 'light', opening: [160], closing: [80] },
    { view: PHONE, theme: 'dark', opening: [160], closing: [80] },
  ];
  for (const { view, theme, opening, closing } of runs) {
    const tag = `${view.mobile ? 'mobile-390' : 'desktop-1440'}-${theme}`;
    await openLibrary(page, cfg, view, theme);
    const id = await page.evaluate(tileUnderTheSheet, view.mobile ? 0 : SHEET);
    // The viewer's own fetch is held throughout, so nothing on the sheet changes between the two shots of a frame
    const detail = await holdDetail(page, id);
    const frames = [];
    try {
      await page.evaluate(openFromLibrary, id);
      for (const t of opening) {
        await page.evaluate(holdViewerAt, t);
        const frame = await page.evaluate(readViewerFrame);
        const pixels = await ghostPixels(page, view, frame.place, path.join(dir, `${tag}-library-viewer-opening-${String(t).padStart(3, '0')}ms.png`));
        screenshots.push(path.join(dir, pixels.shot));
        frames.push({ moment: `opening-${t}ms`, ...frame, pixels });
      }
      await detail.pump();
      await page.evaluate(releaseViewer);
    } finally {
      await detail.release();
    }
    await page.waitForFunction(() => document.querySelector('[data-testid="media-lightbox"]')?.dataset.phase === 'open', undefined, { timeout: 3_000 });
    await page.waitForTimeout(400);
    const open = await page.evaluate(readViewerFrame);
    frames.push({ moment: 'open', ...open });

    if (!view.mobile) {
      // A sideways drag at rest: the next picture comes in from the sheet's edge and goes no further than the table
      const shown = open.shown;
      const y = Math.round((shown.top + shown.bottom) / 2);
      const x = Math.round((shown.left + shown.right) / 2);
      await page.mouse.move(x, y);
      await page.mouse.down();
      for (let i = 1; i <= 4; i += 1) {
        await page.mouse.move(x - i * 10, y);
      }
      await page.waitForTimeout(80);
      const dragged = await page.evaluate(readViewerFrame);
      screenshots.push(await capturePng(page, path.join(dir, `${tag}-library-viewer-drag.png`)));
      await page.mouse.up();
      frames.push({ moment: 'drag-40px', ...dragged, nextOnTable: dragged.neighbours.some((n) => n.side === '1' && n.left < dragged.place.left) });
      await page.waitForTimeout(700);
    }

    await page.evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    for (const t of closing) {
      await page.evaluate(holdViewerAt, t);
      const frame = await page.evaluate(readViewerFrame);
      const pixels = await ghostPixels(page, view, frame.place, path.join(dir, `${tag}-library-viewer-closing-${String(t).padStart(3, '0')}ms.png`));
      screenshots.push(path.join(dir, pixels.shot));
      frames.push({ moment: `closing-${t}ms`, ...frame, pixels });
    }
    await page.evaluate(releaseViewer);
    await page.waitForFunction(() => !document.querySelector('[data-testid="media-lightbox"]'), undefined, { timeout: 4_000 });

    const flights = frames.filter((f) => f.moment.startsWith('opening') || f.moment.startsWith('closing'));
    recordCheck(
      checks,
      `${tag}-library-viewer-shows-nothing-through-the-sheet-opening-or-closing`,
      frames.every((f) => f.leakCount === 0) &&
        flights.every(
          (f) =>
            f.pixels.differing === 0 &&
            f.phase !== 'open' &&
            f.clip === 'none' &&
            f.neighbours.every((n) => n.visibility === 'hidden') &&
            // The picture on show is drawn wherever it is, also where the sheet will stand
            f.shownHit,
        ) &&
        open.clip !== 'none' &&
        // Desk: at least one frame of the flight crosses the sheet's place, so the flight is seen to fly there whole
        (view.mobile || flights.some((f) => f.shownInPlace)) &&
        (view.mobile || frames.find((f) => f.moment === 'drag-40px')?.nextOnTable === true),
      { id, frames },
    );
  }
}

/**
 * The library viewer's own fetch held back 600ms: from the first frame the sheet stands whole, every section in place
 * and filled from the library's list (title, note, who sees it, tags, file), and only copying the original waits.
 * When the fetch answers, nothing on the sheet moves.
 */
async function checkSheetBeforeTheFetch({ page, cfg, checks, screenshots, dir }) {
  for (const view of [DESKTOP, PHONE]) {
    const tag = view.mobile ? 'mobile-390-light' : 'desktop-1440-light';
    await openLibrary(page, cfg, view, 'light');
    const id = await page.evaluate(tileUnderTheSheet, view.mobile ? 0 : SHEET);
    const listed = JSON.parse((await page.fetch(`/api/v1/media/${encodeURIComponent(id)}`)).body).media;
    const detail = await holdDetail(page, id);
    let answeredAfter = null;
    try {
      await page.evaluate(() => {
        window.__sheet = [];
        const t0 = performance.now();
        const tick = () => {
          const sheet = document.querySelector('[data-testid="library-sheet"]');
          if (sheet) {
            const top = sheet.getBoundingClientRect().top;
            window.__sheet.push({
              t: Math.round(performance.now() - t0),
              sections: [...sheet.querySelectorAll('[data-section]')].map((s) => Math.round(s.getBoundingClientRect().top - top)),
              title: sheet.querySelector('[data-testid="admin-title-input"]')?.value ?? null,
              note: sheet.querySelector('[data-testid="admin-note-input"]')?.value ?? null,
              visibility: sheet.querySelector('.sz-spec-head [aria-pressed="true"]')?.textContent ?? null,
              tags: [...sheet.querySelectorAll('.sz-chip')].map((c) => c.textContent.replace('#', '')),
              file: sheet.querySelector('.sz-spec-file')?.textContent ?? '',
              waiting: sheet.querySelectorAll('.sz-spec-wait').length,
              copyReady: !sheet.querySelector('[data-testid="lightbox-copy-image-btn"]').disabled,
            });
          }
          if (performance.now() - t0 < 2200) {
            requestAnimationFrame(tick);
          }
        };
        requestAnimationFrame(tick);
      });
      await page.evaluate(openFromLibrary, id);
      // Held at the end of the opening, still before the fetch answers: the sheet as the owner first sees it
      while (detail.pausedAt === null) {
        await detail.pump();
        await page.waitForTimeout(20);
      }
      await page.evaluate(holdViewerAt, 540);
      screenshots.push(await capturePng(page, path.join(dir, `${tag}-library-sheet-before-the-fetch.png`)));
      await page.evaluate(releaseViewer);
      await page.waitForTimeout(Math.max(0, DETAIL_DELAY_MS - (Date.now() - detail.pausedAt)));
      answeredAfter = Date.now() - detail.pausedAt;
    } finally {
      await detail.release();
    }
    await page.waitForFunction(() => document.querySelector('[data-testid="lightbox-copy-image-btn"]')?.disabled === false, undefined, { timeout: 5_000 });
    await page.waitForTimeout(1_000);
    screenshots.push(await capturePng(page, path.join(dir, `${tag}-library-sheet-after-the-fetch.png`)));
    const sheetFrames = await page.evaluate(() => window.__sheet);
    const first = sheetFrames[0];
    const ready = sheetFrames.findIndex((f) => f.copyReady);
    const before = sheetFrames.slice(0, ready < 0 ? undefined : ready);
    const fileSays = `${listed.width} × ${listed.height}`;
    recordCheck(
      checks,
      `${tag}-library-sheet-is-whole-before-the-viewer-fetch-answers`,
      answeredAfter >= DETAIL_DELAY_MS &&
        sheetFrames.length > 10 &&
        first.sections.length === 7 &&
        first.title === (listed.title ?? '') &&
        first.note === (listed.note ?? '') &&
        first.visibility === (listed.visibility === 'public' ? '公开' : '私密') &&
        first.tags.join() === listed.tags.join() &&
        first.file.includes(fileSays) &&
        first.waiting === 0 &&
        before.length > 0 &&
        before.every((f) => !f.copyReady && f.sections.length === 7) &&
        ready > 0 &&
        // Nothing moves on the sheet, before or after the answer
        sheetFrames.every((f) => f.sections.every((top, i) => Math.abs(top - first.sections[i]) <= 1)),
      { id, answeredAfter, frames: sheetFrames.length, first, readyAt: sheetFrames[ready]?.t ?? null, last: sheetFrames.at(-1) },
    );
    await page.press('body', 'Escape');
    await page.waitForTimeout(700);
  }
  await page.evaluate(() => localStorage.removeItem('shizuku-theme'));
}

/** In the page: what the viewer's picture shows and whether any image in the viewer is broken and visible. */
function readViewerPicture() {
  const root = document.querySelector('[data-testid="media-detail-page"], [data-testid="media-lightbox"]');
  const plate = root?.querySelector('[data-plate][data-side="0"]');
  const display = plate?.querySelector('[data-testid="lightbox-display-image"]');
  const failed = plate?.querySelector('[data-testid="lightbox-image-failed"]');
  const box = (el) => {
    const r = el.getBoundingClientRect();
    return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
  };
  return {
    state: plate?.dataset.display ?? null,
    display: display
      ? {
          loaded: display.complete && display.naturalWidth > 0,
          crossOrigin: display.crossOrigin,
          visible: getComputedStyle(display).visibility !== 'hidden' && Number(getComputedStyle(display).opacity) > 0,
        }
      : null,
    // What the browser would draw its broken-picture mark on: an image that finished with no pixels, yet is shown
    brokenShown: [...(root?.querySelectorAll('img') ?? [])]
      .filter((img) => img.complete && img.naturalWidth === 0 && getComputedStyle(img).visibility !== 'hidden' && getComputedStyle(img).display !== 'none')
      .map((img) => img.getAttribute('src')),
    failed: failed ? { box: box(failed), plate: box(plate), text: failed.textContent, retry: box(failed.querySelector('button')) } : null,
  };
}

/**
 * A public picture, opened by a visitor (`/m/:id`, nothing else on the page has asked for it):
 * - its CORS request is answered without CORS headers, as a copy cached before the bucket sent them would be: the
 *   viewer asks again without CORS and shows the picture, never a broken mark;
 * - with the network gone for it, the viewer says so over its ThumbHash with a retry that brings it once the network
 *   is back.
 */
async function checkPublicViewerFallbacks({ page, cfg, checks, screenshots, dir }) {
  await setViewport(page, DESKTOP);
  const id = cfg.seed.publicMediaIds[1] ?? cfg.seed.publicMediaIds[0];
  const { media } = JSON.parse((await page.fetch(`/api/v1/public/media/${encodeURIComponent(id)}`)).body);
  const key = (url) => new URL(url, cfg.webUrl).pathname.split('/').pop();
  // A fresh copy every time: neither this page's memory nor the disk cache answers for the network
  await page.cdp('Network.setCacheDisabled', { cacheDisabled: true });
  try {
    // 1. The CORS request fails, the plain one loads
    await page.cdp('Fetch.enable', { patterns: [{ urlPattern: `*${key(media.displayUrl)}*`, requestStage: 'Response' }] });
    await page.events();
    const asked = [];
    let loaded = false;
    const navigation = page.goto(`${cfg.webUrl}/m/${encodeURIComponent(id)}`).finally(() => {
      loaded = true;
    });
    const since = Date.now();
    try {
      while (!loaded || Date.now() - since < 3_000) {
        for (const event of await page.events()) {
          if (event.method !== 'Fetch.requestPaused') {
            continue;
          }
          const { requestId, request, responseStatusCode, responseHeaders = [] } = event.params;
          const cors = Object.keys(request.headers ?? {}).some((name) => name.toLowerCase() === 'origin');
          const answer = await page.cdp('Fetch.getResponseBody', { requestId });
          // Kept out of the browser's cache, so a refused answer never outlives this check
          const kept = responseHeaders.filter((h) => !/^cache-control$/i.test(h.name) && !(cors && /^access-control-/i.test(h.name)));
          await page.cdp('Fetch.fulfillRequest', {
            requestId,
            responseCode: responseStatusCode,
            responseHeaders: [...kept, { name: 'Cache-Control', value: 'no-store' }],
            body: answer.base64Encoded ? answer.body : Buffer.from(answer.body).toString('base64'),
          });
          asked.push(cors ? 'cors-refused' : 'plain');
        }
        await page.waitForTimeout(30);
      }
      await navigation;
    } finally {
      await page.cdp('Fetch.disable');
    }
    await page.waitForFunction(() => document.querySelector('[data-plate][data-side="0"]')?.dataset.display !== 'waiting', undefined, { timeout: 5_000 });
    await page.waitForTimeout(300);
    const fellBack = await page.evaluate(readViewerPicture);
    screenshots.push(await capturePng(page, path.join(dir, 'desktop-1440-public-viewer-cors-refused-falls-back.png')));
    // The picture shown without CORS is the proof a CORS request failed first: every viewer image starts with one
    recordCheck(
      checks,
      'desktop-1440-public-viewer-asks-again-without-cors-and-shows-the-picture',
      asked.includes('plain') &&
        fellBack.state === 'sharp' &&
        fellBack.display?.loaded === true &&
        fellBack.display.crossOrigin === null &&
        fellBack.display.visible &&
        fellBack.brokenShown.length === 0 &&
        fellBack.failed === null,
      { id, asked, ...fellBack },
    );

    // 2. No network for this picture at all: a quiet card with a retry, then the picture once the network is back
    await page.cdp('Fetch.enable', {
      patterns: [key(media.displayUrl), key(media.thumbUrl)].map((k) => ({ urlPattern: `*${k}*`, requestStage: 'Request' })),
    });
    await page.events();
    let failedRequests = 0;
    loaded = false;
    const offline = page.goto(`${cfg.webUrl}/m/${encodeURIComponent(id)}`).finally(() => {
      loaded = true;
    });
    const cut = Date.now();
    try {
      while (!loaded || Date.now() - cut < 2_500) {
        for (const event of await page.events()) {
          if (event.method === 'Fetch.requestPaused') {
            await page.cdp('Fetch.failRequest', { requestId: event.params.requestId, errorReason: 'InternetDisconnected' });
            failedRequests += 1;
          }
        }
        await page.waitForTimeout(30);
      }
      await offline;
    } finally {
      await page.cdp('Fetch.disable');
    }
    await page.waitForSelector('[data-testid="lightbox-image-failed"]', { state: 'visible', timeout: 5_000 });
    await page.waitForTimeout(200);
    const gone = await page.evaluate(readViewerPicture);
    screenshots.push(await capturePng(page, path.join(dir, 'desktop-1440-public-viewer-offline-says-so.png')));
    await page.click('[data-testid="lightbox-image-retry"]', { label: 'try the picture again' });
    await page.waitForFunction(() => document.querySelector('[data-plate][data-side="0"]')?.dataset.display === 'sharp', undefined, { timeout: 6_000 });
    await page.waitForTimeout(300);
    const back = await page.evaluate(readViewerPicture);
    screenshots.push(await capturePng(page, path.join(dir, 'desktop-1440-public-viewer-retry-brings-it-back.png')));
    const inside = (a, b) => a.left >= b.left && a.right <= b.right && a.top >= b.top && a.bottom <= b.bottom;
    const centred = gone.failed && Math.abs((gone.failed.box.left + gone.failed.box.right) / 2 - (gone.failed.plate.left + gone.failed.plate.right) / 2) <= 1;
    recordCheck(
      checks,
      'desktop-1440-public-viewer-without-network-says-so-and-retries',
      failedRequests >= 3 &&
        gone.state === 'failed' &&
        gone.brokenShown.length === 0 &&
        gone.failed !== null &&
        gone.failed.text.includes('图片加载失败') &&
        inside(gone.failed.box, gone.failed.plate) &&
        centred &&
        gone.failed.retry.height >= 32 &&
        back.state === 'sharp' &&
        back.display?.loaded === true &&
        back.display.crossOrigin === 'anonymous' &&
        back.failed === null &&
        back.brokenShown.length === 0,
      { id, failedRequests, gone, back },
    );
  } finally {
    await page.cdp('Network.setCacheDisabled', { cacheDisabled: false });
  }

  // 3. Opened from the wall, a picture the wall already shows sharp fetches no thumbnail in the viewer
  await page.goto(`${cfg.webUrl}/`);
  await page.waitForSelector('[data-testid^="media-tile-"]', { state: 'visible', timeout: 10_000 });
  await page.waitForTimeout(1_200);
  const wallHolds = await page.evaluate(() =>
    [...document.querySelectorAll('[data-testid^="media-tile-"]')].flatMap((tile) => {
      const img = tile.querySelector('img.sz-color');
      const still = !tile.querySelector('[data-testid^="gif-badge-"]');
      return still && img?.complete && img.naturalWidth > 0 && /display/.test(img.currentSrc) ? [tile.dataset.testid.slice(11)] : [];
    }),
  );
  // A screen whose pixel ratio has the wall pick thumbnails everywhere: the page fetches one display image itself, the
  // way the hall or a wide tile would have
  const target =
    wallHolds[0] ??
    (await page.evaluate(() =>
      // A still: a GIF's display image is the whole animation, which the viewer never shades
      [...document.querySelectorAll('[data-testid^="media-tile-"]')]
        .map((tile) => tile.dataset.testid.slice(11))
        .find((id) => !document.querySelector(`[data-testid="gif-badge-${CSS.escape(id)}"]`)),
    ));
  const { media: wide } = JSON.parse((await page.fetch(`/api/v1/public/media/${encodeURIComponent(target)}`)).body);
  if (!wallHolds.includes(target)) {
    await page.evaluate(async (url) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.src = url;
      await img.decode();
      window.__heldDisplay = img;
    }, wide.displayUrl);
  }
  let requested = [];
  let plate = null;
  {
    await page.evaluate(() => performance.clearResourceTimings());
    await page.evaluate((t) => document.querySelector(`[data-testid="media-tile-${CSS.escape(t)}"]`).click(), target);
    await page.waitForSelector('[data-testid="media-lightbox"]', { state: 'visible', timeout: 5_000 });
    await page.waitForTimeout(900);
    requested = await page.evaluate(() => performance.getEntriesByType('resource').map((e) => e.name));
    plate = await page.evaluate(() => {
      const shown = document.querySelector('[data-plate][data-side="0"]');
      return { state: shown.dataset.display, srcs: [...shown.querySelectorAll('img')].map((img) => img.getAttribute('src')) };
    });
    screenshots.push(await capturePng(page, path.join(dir, 'desktop-1440-public-viewer-from-a-sharp-wall-picture.png')));
    await page.press('body', 'Escape');
    await page.waitForTimeout(800);
    recordCheck(
      checks,
      'desktop-1440-public-viewer-fetches-no-thumbnail-under-a-held-display-image',
      plate.state === 'sharp' && !plate.srcs.includes(wide.thumbUrl) && !requested.some((name) => name.includes(key(wide.thumbUrl))),
      { target, heldByTheWall: wallHolds.includes(target), plate, requested: requested.filter((name) => !name.includes('/api/')) },
    );
  }
}

/**
 * In the page: picks `ids` in the library, then ends the choosing with the batch bar's clear and records every frame
 * for `watchMs`: for each picture on screen that was not chosen, whether its colour is still fading back in and
 * whether its blue and white is there underneath. A colour short of whole with nothing under it is a bare tile.
 */
async function clearChoosingAndWatch(watchMs) {
  const tiles = [...document.querySelectorAll('[data-testid^="library-card-"][data-selected="false"]')].filter((tile) => {
    const r = tile.getBoundingClientRect();
    return r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;
  });
  const frames = [];
  const t0 = performance.now();
  document.querySelector('[data-testid="batch-clear-btn"]').click();
  while (performance.now() - t0 < watchMs) {
    await new Promise((resolve) => requestAnimationFrame(resolve));
    let fading = 0;
    let bare = 0;
    for (const tile of tiles) {
      const print = tile.querySelector('.sz-print');
      const colour = print?.querySelector(':scope > .sz-color');
      const mono = print?.querySelector(':scope > .sz-mono');
      if (!colour?.complete || colour.naturalWidth === 0) {
        continue;
      }
      const opacity = Number(getComputedStyle(colour).opacity);
      const under = Boolean(mono?.complete && mono.naturalWidth > 0);
      fading += opacity < 0.95 ? 1 : 0;
      bare += opacity < 0.95 && !under ? 1 : 0;
    }
    frames.push({ t: Math.round(performance.now() - t0), fading, bare });
  }
  return { tiles: tiles.length, frames };
}

async function chooseThree(page) {
  const ids = await page.evaluate(() =>
    [...document.querySelectorAll('[data-testid^="library-card-"]')].slice(0, 3).map((el) => el.dataset.testid.slice(13)),
  );
  for (const id of ids) {
    await page.hover(`[data-testid="library-card-${id}"]`, { label: `point at ${id}` });
    await page.waitForTimeout(120);
    await page.click(`[data-testid="library-select-btn-${id}"]`, { label: `choose ${id}` });
  }
  await page.waitForSelector('[data-testid="batch-selection-bar"]', { state: 'visible', timeout: 5_000 });
  await page.mouse.move(4, 400);
  // The rest have stepped back into blue and white
  await page.waitForTimeout(500);
  return ids;
}

/**
 * Sweep Round 1, P1-1: ending the choosing, every picture not chosen fades its colour back in over its own blue and
 * white, never over the tile's bare backing (a black frame at night, a grey-blue one by day).
 */
async function checkChoosingEndsWithoutBareTiles({ page, cfg, checks, screenshots, dir }) {
  for (const theme of ['dark', 'light']) {
    const tag = `desktop-1440-${theme}`;
    await setViewport(page, DESKTOP);
    await page.evaluate((t) => localStorage.setItem('shizuku-theme', t), theme);
    await page.goto(`${cfg.webUrl}/library`);
    await page.waitForSelector('[data-testid^="media-tile-"]', { state: 'visible', timeout: 10_000 });
    await page.waitForTimeout(900);
    const chosen = await chooseThree(page);
    const watched = await page.evaluate(clearChoosingAndWatch, 320);
    // Once more, held 60ms into the fade, for the eye
    await chooseThree(page);
    await page.evaluate(() => {
      document.querySelector('[data-testid="batch-clear-btn"]').click();
      for (const animation of document.getAnimations()) {
        if (animation.effect?.target?.classList?.contains('sz-color')) {
          animation.pause();
          animation.currentTime = 60;
        }
      }
    });
    screenshots.push(await capturePng(page, path.join(dir, `${tag}-library-choosing-ends-60ms-into-the-fade.png`)));
    await page.evaluate(() => {
      for (const animation of document.getAnimations()) {
        animation.play();
      }
    });
    await page.waitForTimeout(700);
    const fadingFrames = watched.frames.filter((f) => f.fading > 0).length;
    recordCheck(
      checks,
      `${tag}-library-choosing-ends-without-a-bare-tile`,
      watched.tiles >= 5 &&
        watched.frames.length >= 10 &&
        // The fade was caught in the act, so the frames say something
        fadingFrames >= 3 &&
        watched.frames.every((f) => f.bare === 0),
      { chosen, tiles: watched.tiles, fadingFrames, frames: watched.frames.filter((f) => f.fading > 0 || f.bare > 0).slice(0, 24) },
    );
  }
}

/** In the page: a picture of the viewer hit anywhere in the given bands, and the stage's own clip. */
function readTableBands(bands) {
  const root = document.querySelector('[data-testid="media-lightbox"]');
  const hits = [];
  for (const band of bands) {
    for (let x = band.left + 6; x < band.right; x += 24) {
      for (let y = band.top + 4; y < band.bottom; y += 12) {
        if (document.elementsFromPoint(x, y).some((el) => el.closest?.('[data-plate]'))) {
          hits.push({ band: band.name, x, y });
        }
      }
    }
  }
  const shown = root.querySelector('[data-plate][data-side="0"]').getBoundingClientRect();
  return {
    zoom: root.querySelector('[data-plate][data-side="0"]').dataset.zoom,
    clip: getComputedStyle(root.querySelector('.sz-stage')).clipPath,
    shown: { top: Math.round(shown.top), bottom: Math.round(shown.bottom), left: Math.round(shown.left), right: Math.round(shown.right) },
    hits: hits.slice(0, 6),
    hitCount: hits.length,
  };
}

/**
 * Sweep Round 1, P1-2: a closer look in the library viewer stays inside the light table's frame: nothing of the
 * picture under the bar's words, nothing under the strip, nothing on the sheet.
 */
async function checkCloserLookStaysOnTheTable({ page, cfg, checks, screenshots, dir }) {
  for (const theme of ['light', 'dark']) {
    const tag = `desktop-1440-${theme}`;
    await openLibrary(page, cfg, DESKTOP, theme);
    const id = await page.evaluate(() => document.querySelector('[data-testid^="media-tile-"]').dataset.testid.slice(11));
    await page.evaluate(openFromLibrary, id);
    await page.waitForFunction(() => document.querySelector('[data-testid="media-lightbox"]')?.dataset.phase === 'open', undefined, { timeout: 3_000 });
    await page.waitForTimeout(700);
    const table = await page.evaluate(() => {
      const sheet = document.querySelector('[data-testid="library-sheet"]').getBoundingClientRect();
      const frame = document.querySelector('[data-plate][data-side="0"]').getBoundingClientRect();
      return { right: Math.round(sheet.left), height: innerHeight, frame: { left: frame.left, top: frame.top, width: frame.width, height: frame.height } };
    });
    // Closer, at a point near the top of the picture, so the picture grows past the table's top and bottom
    const at = { x: Math.round(table.frame.left + table.frame.width / 2), y: Math.round(table.frame.top + table.frame.height * 0.2) };
    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    await page.mouse.up();
    await page.waitForFunction(() => document.querySelector('[data-plate][data-side="0"]')?.dataset.zoom !== '1.00', undefined, { timeout: 3_000 });
    await page.waitForTimeout(600);
    await page.mouse.move(table.right - 4, 400);
    const bands = [
      { name: 'bar', left: 0, top: 0, right: table.right, bottom: 56 },
      { name: 'strip', left: 0, top: table.height - 104, right: table.right, bottom: table.height },
    ];
    const zoomed = await page.evaluate(readTableBands, bands);
    // The bar's band in two shots of the same frame, the second without the stage: any pixel that differs is picture
    const shot = await capturePng(page, path.join(dir, `${tag}-library-viewer-closer-look-stays-on-the-table.png`));
    await page.evaluate(() => {
      const style = document.createElement('style');
      style.id = 'sz-verify-no-stage';
      style.textContent = '.sz-stage { visibility: hidden !important; }';
      document.head.append(style);
    });
    const bare = await capturePng(page, path.join(dir, `${tag}-library-viewer-closer-look-without-the-stage.png`));
    await page.evaluate(() => document.getElementById('sz-verify-no-stage')?.remove());
    screenshots.push(shot);
    const [a, b] = await Promise.all([shot, bare].map(async (f) => decodePng(await readFile(f))));
    const scale = a.width / DESKTOP.width;
    let differing = 0;
    for (const band of bands) {
      for (let y = Math.round(band.top * scale); y < Math.round(band.bottom * scale); y += 1) {
        for (let x = 0; x < Math.round(band.right * scale); x += 1) {
          const i = (y * a.width + x) * a.channels;
          if (Math.max(...[0, 1, 2].map((c) => Math.abs(a.pixels[i + c] - b.pixels[i + c]))) > 3) {
            differing += 1;
          }
        }
      }
    }
    await page.press('body', 'Escape');
    await page.waitForTimeout(500);
    await page.press('body', 'Escape');
    await page.waitForFunction(() => !document.querySelector('[data-testid="media-lightbox"]'), undefined, { timeout: 4_000 });
    recordCheck(
      checks,
      `${tag}-library-viewer-closer-look-stays-on-the-table`,
      zoomed.zoom !== '1.00' &&
        // The picture really is larger than the table, past both its top and its foot
        zoomed.shown.top < 56 &&
        zoomed.shown.bottom > table.height - 104 &&
        zoomed.clip === 'inset(56px 384px 104px 0px)' &&
        zoomed.hitCount === 0 &&
        differing === 0,
      { id, table: { right: table.right, height: table.height }, ...zoomed, differing },
    );
  }
}

/**
 * Sweep Round 1, P1-3: putting the second picture in the trash from the viewer takes it out of the viewer at once:
 * `2 / N-1`, one frame fewer on the strip and none of its own, and the arrow left goes to the first picture, never
 * back to the one in the trash. Taking it back from the trash breaks nothing.
 */
async function checkTrashLeavesTheViewer({ page, cfg, checks, screenshots, dir }) {
  const tag = 'desktop-1440-light';
  await openLibrary(page, cfg, DESKTOP, 'light');
  const first = await page.evaluate(() => document.querySelector('[data-testid^="media-tile-"]').dataset.testid.slice(11));
  await page.evaluate(openFromLibrary, first);
  await page.waitForFunction(() => document.querySelector('[data-testid="media-lightbox"]')?.dataset.phase === 'open', undefined, { timeout: 3_000 });
  const readViewer = () =>
    page.evaluate(() => ({
      id: document.querySelector('[data-testid="media-lightbox"]')?.dataset.activeMediaId ?? null,
      where: document.querySelector('[data-testid="library-viewer-position"]')?.textContent.replace(/\s+/g, ' ').trim() ?? '',
      frames: [...document.querySelectorAll('[data-testid="library-viewer-strip"] > button')].map((b) => b.dataset.testid.slice(21)),
    }));
  const opened = await readViewer();
  await page.press('body', 'ArrowRight');
  await page.waitForFunction((was) => document.querySelector('[data-testid="media-lightbox"]')?.dataset.activeMediaId !== was, opened.id, { timeout: 3_000 });
  await page.waitForTimeout(700);
  const before = await readViewer();
  const trashed = before.id;
  let after;
  let left;
  let toast;
  let undone;
  let record;
  try {
    await page.click('[data-testid="lightbox-trash-btn"]', { label: 'put the second picture in the trash' });
    await page.waitForFunction((was) => document.querySelector('[data-testid="media-lightbox"]')?.dataset.activeMediaId !== was, trashed, { timeout: 4_000 });
    await page.waitForTimeout(800);
    after = await readViewer();
    // The undo hangs at the top right of the light table, clear of the sheet, and the viewer leaves it reachable
    toast = await page.evaluate(() => {
      const box = (el) => {
        const r = el.getBoundingClientRect();
        return { left: Math.round(r.left), top: Math.round(r.top), right: Math.round(r.right), bottom: Math.round(r.bottom) };
      };
      const card = document.querySelector('[data-testid="toast"]');
      return {
        card: card ? box(card) : null,
        sheet: box(document.querySelector('[data-testid="library-sheet"]')),
        title: box(document.querySelector('[data-testid="admin-title-input"]')),
        inert: Boolean(card?.closest('[inert]')),
      };
    });
    screenshots.push(await capturePng(page, path.join(dir, `${tag}-library-viewer-after-trash.png`)));
    await page.press('body', 'ArrowLeft');
    await page.waitForTimeout(800);
    left = await readViewer();
    screenshots.push(await capturePng(page, path.join(dir, `${tag}-library-viewer-after-trash-arrow-left.png`)));
    // Take it back from the trash with the toast's undo, pressed with the mouse while the viewer is open, then go on
    // turning: nothing out of range, nothing stale
    await page.click('[data-testid="toast-action"]', { label: 'take it back from the trash with the undo' });
    await page.waitForTimeout(900);
    await page.press('body', 'ArrowRight');
    await page.waitForTimeout(700);
    undone = await readViewer();
    record = JSON.parse((await page.fetch(`/api/v1/media/${encodeURIComponent(trashed)}`)).body).media;
    await page.press('body', 'Escape');
    await page.waitForFunction(() => !document.querySelector('[data-testid="media-lightbox"]'), undefined, { timeout: 4_000 });
  } finally {
    // Whatever happened above, the picture leaves the trash, so no suite after this one finds the seed changed
    await page.fetch('/api/v1/media/batch', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ids: [trashed], action: 'restore' }),
    });
  }
  const [, n] = /\/ (\d+)/.exec(before.where) ?? [];
  const wall = Number(n);
  recordCheck(
    checks,
    `${tag}-library-viewer-lets-a-trashed-picture-go`,
    before.where === `2 / ${wall}` &&
      before.frames.includes(trashed) &&
      after.where === `2 / ${wall - 1}` &&
      after.id === before.frames[2] &&
      after.frames.length === before.frames.length - 1 &&
      !after.frames.includes(trashed) &&
      left.id === before.frames[0] &&
      left.where === `1 / ${wall - 1}` &&
      toast.card !== null &&
      !toast.inert &&
      toast.card.right <= toast.sheet.left - 8 &&
      toast.card.top >= 56 &&
      undone.id === before.frames[2] &&
      undone.where === `2 / ${wall - 1}` &&
      record.deletedAt === null,
    { trashed, before, after, left, toast, undone, restored: record.deletedAt === null },
  );
}

/**
 * Sweep Round 1, P2-3 and P2-2: the library's search box says how many it found only for the words in it, never the
 * last answer's count while it waits to ask; on a phone its hint fits the box whole.
 */
async function checkLibrarySearchBox({ page, cfg, checks, screenshots, dir }) {
  const count = async (query) => {
    const res = JSON.parse((await page.fetch(`/api/v1/media?limit=100${query ? `&q=${encodeURIComponent(query)}` : ''}`)).body);
    return res.total ?? res.items.length;
  };
  await setViewport(page, DESKTOP);
  await page.evaluate(() => localStorage.setItem('shizuku-theme', 'light'));
  await page.goto(`${cfg.webUrl}/library`);
  await page.waitForSelector('[data-testid^="media-tile-"]', { state: 'visible', timeout: 10_000 });
  await page.waitForTimeout(900);
  const [all, cobalt] = [await count(''), await count('Cobalt')];
  await page.evaluate(() => {
    window.__searchBox = [];
    const t0 = performance.now();
    const tick = () => {
      window.__searchBox.push({
        t: Math.round(performance.now() - t0),
        value: document.querySelector('[data-testid="library-search-input"]').value,
        count: document.querySelector('[data-testid="library-search-count"]')?.textContent.trim() ?? null,
        asking: Boolean(document.querySelector('[data-testid="library-search-loading"]')),
      });
      if (performance.now() - t0 < 2200) {
        requestAnimationFrame(tick);
      }
    };
    requestAnimationFrame(tick);
  });
  await page.fill('[data-testid="library-search-input"]', 'Cobalt');
  await page.waitForFunction(() => (window.__searchBox.at(-1)?.t ?? 0) >= 2100, undefined, { timeout: 6_000 });
  const frames = await page.evaluate(() => window.__searchBox);
  screenshots.push(await capturePng(page, path.join(dir, 'desktop-1440-light-library-search-says-its-own-count.png')));
  const typed = frames.filter((f) => f.value === 'Cobalt');
  const said = [...new Set(typed.map((f) => f.count).filter(Boolean))];
  const firstSaid = typed.find((f) => f.count)?.t ?? null;
  await page.fill('[data-testid="library-search-input"]', '');
  await page.waitForTimeout(600);
  recordCheck(
    checks,
    'desktop-1440-light-library-search-says-only-its-own-count',
    cobalt !== all &&
      typed.length >= 10 &&
      // Waiting to ask and asking, no count; then the count of what is in the box, and nothing else ever
      said.length === 1 &&
      said[0] === `${cobalt} 张` &&
      typed.filter((f) => f.t < firstSaid).every((f) => f.count === null),
    { all, cobalt, said, firstSaid, frames: typed.length, waited: typed.filter((f) => f.t < firstSaid).length },
  );

  await setViewport(page, PHONE);
  await page.goto(`${cfg.webUrl}/library`);
  await page.waitForSelector('[data-testid="library-search-input"]', { state: 'visible', timeout: 10_000 });
  await page.waitForTimeout(700);
  const hint = await page.evaluate(() => {
    const input = document.querySelector('[data-testid="library-search-input"]');
    const style = getComputedStyle(input);
    const probe = document.createElement('span');
    probe.textContent = input.placeholder;
    Object.assign(probe.style, { position: 'absolute', visibility: 'hidden', whiteSpace: 'pre', font: style.font, letterSpacing: style.letterSpacing });
    document.body.append(probe);
    const width = probe.getBoundingClientRect().width;
    probe.remove();
    return {
      placeholder: input.placeholder,
      width: Math.round(width * 10) / 10,
      room: input.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight),
    };
  });
  screenshots.push(await capturePng(page, path.join(dir, 'mobile-390-light-library-search-hint-fits.png')));
  recordCheck(checks, 'mobile-390-light-library-search-hint-fits-whole', hint.placeholder.length > 0 && hint.width <= hint.room, hint);
  await setViewport(page, DESKTOP);
}

/** Public first (signed out), then the library (signed in by the caller). */
export async function checkViewerFrames(context, { signedIn }) {
  if (!signedIn) {
    await checkPublicViewerFallbacks(context);
    return;
  }
  await checkLibraryViewerFrames(context);
  await checkSheetBeforeTheFetch(context);
  await checkChoosingEndsWithoutBareTiles(context);
  await checkCloserLookStaysOnTheTable(context);
  await checkTrashLeavesTheViewer(context);
  await checkLibrarySearchBox(context);
  await context.page.evaluate(() => localStorage.removeItem('shizuku-theme'));
}
