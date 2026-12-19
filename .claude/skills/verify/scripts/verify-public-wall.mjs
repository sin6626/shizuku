import { writeFile } from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';

import { runDesktopLightboxChecks, runMobileLightboxChecks } from './verify-lightbox.mjs';
import { runViewModeChecks } from './verify-view-modes.mjs';

function httpGetRaw(urlString) {
  return new Promise((resolve, reject) => {
    const req = http.get(urlString, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        resolve({
          status: res.statusCode ?? 0,
          headers: res.headers,
          text: Buffer.concat(chunks).toString('utf8'),
        });
      });
    });
    req.on('error', reject);
  });
}

export const DIAG_INIT_SCRIPT = `
(() => {
  const diag = { consoleErrors: [], pageErrors: [] };
  window.__SHIZUKU_DIAG__ = diag;
  const origError = console.error.bind(console);
  console.error = (...args) => {
    diag.consoleErrors.push(args.map((a) => String(a)).join(' '));
    origError(...args);
  };
  window.addEventListener('error', (event) => {
    diag.pageErrors.push(event.message || String(event.error || 'Window error'));
  });
  window.addEventListener('unhandledrejection', (event) => {
    diag.pageErrors.push(String(event.reason || 'Unhandled promise rejection'));
  });
})();
`;

/**
 * The page size under test. The pixel ratio stays the screen's own (0): on a 1x monitor an emulated 2x makes ego's
 * clicks land at half their coordinates once a screenshot has timed out.
 */
export async function setViewport(page, { width, height, mobile }) {
  await page.cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 0, mobile });
}

/**
 * A screenshot waits for the browser to paint a frame. On a busy machine one frame can take longer than the request
 * is allowed; try once more after a breath, and fail for real only if the second try times out too.
 */
export async function capturePng(page, absFilePath) {
  const capture = () => page.cdp('Page.captureScreenshot', { format: 'png', fromSurface: true });
  let result;
  try {
    result = await capture();
  } catch (err) {
    if (!/timed out|did not answer/i.test(String(err?.message ?? err))) {
      throw err;
    }
    console.warn(`[verify] screenshot ${path.basename(absFilePath)} timed out once; trying again`);
    await page.waitForTimeout(2_000);
    result = await capture();
  }
  await writeFile(absFilePath, Buffer.from(result.data, 'base64'));
  return absFilePath;
}

async function waitForPageSettled(page, options = {}) {
  const { requireImages = false, selector } = options;
  if (selector) {
    await page.waitForSelector(selector, { state: 'visible', timeout: 10_000 });
  }
  await page.waitForFunction(
    ({ mustHaveImages }) => {
      const root = document.getElementById('root');
      if (!root || root.childElementCount === 0) {
        return false;
      }
      // Lazy pictures outside the screen are meant to wait.
      const imgs = Array.from(document.querySelectorAll('img')).filter((img) => {
        const r = img.getBoundingClientRect();
        return (
          img.loading !== 'lazy' ||
          (r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight)
        );
      });
      if (mustHaveImages && imgs.length === 0) {
        return false;
      }
      return imgs.every((img) => img.complete && img.naturalWidth > 0);
    },
    { mustHaveImages: requireImages },
    { timeout: 10_000 },
  );

  await page.evaluate(async () => {
    if (document.fonts?.ready) {
      await document.fonts.ready;
    }
    // Scroll-linked animations (the top bar's glass) never finish; only time-based ones settle.
    const animations = (document.getAnimations?.() ?? []).filter((a) => a.timeline === document.timeline);
    await Promise.race([
      Promise.allSettled(animations.map((a) => a.finished)),
      new Promise((resolve) => setTimeout(resolve, 600)),
    ]);
    const isIdentity = (v) => !v || v === 'none' || v === 'matrix(1, 0, 0, 1, 0, 0)';
    const deadline = performance.now() + 600;
    while (performance.now() < deadline) {
      const items = Array.from(document.querySelectorAll('[data-masonry-item]'));
      if (items.every((el) => isIdentity(getComputedStyle(el).transform))) {
        break;
      }
      await new Promise((resolve) => requestAnimationFrame(resolve));
    }
  });
}

export async function collectDiagnostics(page) {
  const cdpEvents = (await page.events()) ?? [];
  const pageDiag = await page.evaluate(() => ({
    consoleErrors: window.__SHIZUKU_DIAG__?.consoleErrors ?? [],
    pageErrors: window.__SHIZUKU_DIAG__?.pageErrors ?? [],
    scrollWidth: document.documentElement.scrollWidth,
    // Not window.innerWidth: on a phone that grows together with the overflow it should reveal
    innerWidth: document.documentElement.clientWidth,
    title: document.title,
    bodyBg: getComputedStyle(document.body).backgroundColor,
    brokenImages: Array.from(document.querySelectorAll('img'))
      .filter((img) => (img.complete ? img.naturalWidth === 0 : img.loading !== 'lazy'))
      .map((img) => img.getAttribute('src')),
  }));

  const cdpConsoleErrors = [];
  const cdpPageErrors = [];
  const serverErrors = [];
  const failedRequests = [];

  for (const evt of cdpEvents) {
    const method = evt?.method ?? '';
    const params = evt?.params ?? {};
    if (method === 'Runtime.consoleAPICalled' && params.type === 'error') {
      const text = (params.args ?? []).map((a) => a.value ?? a.description ?? '').join(' ');
      cdpConsoleErrors.push(text);
    } else if (method === 'Runtime.exceptionThrown') {
      cdpPageErrors.push(params.exceptionDetails?.text ?? 'Uncaught exception');
    } else if (method === 'Network.responseReceived') {
      const status = params.response?.status ?? 0;
      const url = params.response?.url ?? '';
      if (status >= 500) {
        serverErrors.push({ status, url });
      }
    } else if (method === 'Network.loadingFailed' && !params.canceled) {
      failedRequests.push({ errorText: params.errorText ?? 'loadingFailed', type: params.type });
    }
  }

  return {
    consoleErrors: [...new Set([...pageDiag.consoleErrors, ...cdpConsoleErrors])],
    pageErrors: [...new Set([...pageDiag.pageErrors, ...cdpPageErrors])],
    serverErrors,
    failedRequests,
    scrollWidth: pageDiag.scrollWidth,
    innerWidth: pageDiag.innerWidth,
    title: pageDiag.title,
    bodyBg: pageDiag.bodyBg,
    brokenImages: pageDiag.brokenImages,
  };
}

export function recordCheck(checks, name, passed, details) {
  checks.push({ name, passed, details });
  if (!passed) {
    throw new Error(`Verification check failed [${name}]: ${JSON.stringify(details)}`);
  }
}

export function hasZeroErrors(diag) {
  return (
    diag.consoleErrors.length === 0 &&
    diag.pageErrors.length === 0 &&
    diag.serverErrors.length === 0 &&
    diag.failedRequests.length === 0
  );
}

export async function verifyDirectServerOgAnd404(cfg, checks) {
  const { apiUrl, seed } = cfg;

  const homeRes = await httpGetRaw(`${apiUrl}/`);
  const homeHtml = homeRes.text;
  recordCheck(
    checks,
    'direct-4190-home-og',
    homeRes.status === 200 &&
      homeHtml.includes('property="og:title"') &&
      homeHtml.includes('property="og:description"') &&
      homeHtml.includes('property="og:image"') &&
      homeHtml.includes('property="og:url"'),
    { status: homeRes.status },
  );

  const pubColSlug = seed.publicCollectionSlugs[0];
  const pubColRes = await httpGetRaw(`${apiUrl}/c/${encodeURIComponent(pubColSlug)}`);
  const pubColHtml = pubColRes.text;
  recordCheck(
    checks,
    'direct-4190-public-collection-og',
    pubColRes.status === 200 &&
      pubColHtml.includes('property="og:title"') &&
      pubColHtml.includes('property="og:image"'),
    { status: pubColRes.status, slug: pubColSlug },
  );

  const privColRes = await httpGetRaw(`${apiUrl}/c/${encodeURIComponent(seed.privateCollectionSlug)}`);
  const privColHtml = privColRes.text;
  recordCheck(
    checks,
    'direct-4190-private-collection-404',
    privColRes.status === 404 &&
      !privColHtml.includes(seed.privateCollectionName) &&
      !privColHtml.includes(seed.privateCollectionSlug),
    { status: privColRes.status },
  );

  const privMediaRes = await httpGetRaw(`${apiUrl}/m/${encodeURIComponent(seed.privateMediaId)}`);
  const privMediaHtml = privMediaRes.text;
  recordCheck(
    checks,
    'direct-4190-private-media-404',
    privMediaRes.status === 404 &&
      !privMediaHtml.includes(seed.privateMediaTitle) &&
      !privMediaHtml.includes(seed.privateSecretNote),
    { status: privMediaRes.status },
  );

  const unknownRes = await httpGetRaw(`${apiUrl}/does-not-exist-route`);
  recordCheck(checks, 'direct-4190-unknown-404', unknownRes.status === 404, {
    status: unknownRes.status,
  });

  for (const spaRoute of ['/login', '/library', '/library/collections/any-slug', '/library/settings']) {
    const res = await httpGetRaw(`${apiUrl}${spaRoute}`);
    const html = res.text;
    recordCheck(
      checks,
      `direct-4190-spa-shell:${spaRoute}`,
      res.status === 200 &&
        !html.includes(seed.privateMediaTitle) &&
        !html.includes(seed.privateSecretNote),
      { status: res.status },
    );
  }
}

async function submitPublicSearch(page, rawText) {
  const inputVisible = await page.evaluate(
    () => Boolean(document.querySelector('[data-testid="public-search-input"]')),
  );
  if (!inputVisible) {
    await page.click('[data-testid="public-search-trigger"]', { label: 'open public search' });
    await page.waitForSelector('[data-testid="public-search-input"]', {
      state: 'visible',
      timeout: 5_000,
    });
  }
  await page.fill('[data-testid="public-search-input"]', rawText);
  await page.press('[data-testid="public-search-input"]', 'Enter');
}

export async function runPublicWallSuite({ page, cfg, checks, screenshots }) {
  await verifyDirectServerOgAnd404(cfg, checks);

  await page.cdp('egoAutomated.disable');
  await page.cdp('Page.enable');
  await page.cdp('Runtime.enable');
  await page.cdp('Network.enable');
  try {
    await page.cdp('Browser.grantPermissions', {
      origin: cfg.webUrl,
      permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'],
    });
  } catch {
    // Some runtimes already allow clipboard on 127.0.0.1 without Browser.grantPermissions.
  }
  await page.cdp('Page.addScriptToEvaluateOnNewDocument', { source: DIAG_INIT_SCRIPT });

  const { webUrl, evidenceDir, seed } = cfg;
  const firstPublicId = seed.publicMediaIds[0];
  const gifMediaId = seed.gifMediaId;
  const firstPublicSlug = seed.publicCollectionSlugs[0];

  // --- Desktop 1440x900 ---
  await setViewport(page, { width: 1440, height: 900, mobile: false });

  // 1. Public wall `/` default state (edge-to-edge uncropped rows, ThumbHash, static GIF resting state)
  await page.goto(`${webUrl}/`);
  // The browser profile may remember a view chosen by a person; a first visit has no choice yet
  await page.evaluate(() => window.localStorage.clear());
  await page.events();
  await page.goto(`${webUrl}/`);
  await page.mouse.move(8, 8, { label: 'park pointer in neutral corner' });
  await waitForPageSettled(page, { requireImages: true, selector: '[data-testid="public-masonry"]' });
  // The first screen develops in order over about 0.85s after arriving; a picture that never develops still fails below
  await page
    .waitForFunction(() => document.querySelectorAll('[data-developed="false"]').length === 0, undefined, { timeout: 3_000 })
    .catch((err) => {
      if (!/timed? ?out/i.test(String(err?.message ?? err))) throw err;
    });

  const homeDesktopDiag = await collectDiagnostics(page);
  const homeInspect = await page.evaluate(({ targetGifId }) => {
    const bar = document.querySelector('[data-testid="public-topbar"]');
    const masonry = document.querySelector('[data-testid="public-masonry"]');
    const wallRect = masonry.getBoundingClientRect();
    const boxes = Array.from(document.querySelectorAll('[data-masonry-item]')).map((el) => {
      const rect = el.getBoundingClientRect();
      const img = el.querySelector('img.sz-color');
      // Relative, so a half-pixel row on a 9:1 panorama is not counted as cropping. `sizes` scales the natural size
      // down to the tile, and a tile 10px high has its natural height rounded by up to 5%: any ratio that rounding
      // allows is the picture's own.
      const shown = rect.width / rect.height;
      const widest = img.naturalWidth / Math.max(0.5, img.naturalHeight - 0.5);
      const narrowest = img.naturalWidth / (img.naturalHeight + 0.5);
      const cropped = Math.max(0, Math.log(shown / widest), Math.log(narrowest / shown));
      return { rect, cropped };
    });
    const firstRow = boxes.filter((box) => Math.abs(box.rect.top - wallRect.top) < 1);
    // Share of the first screen that is picture, not interface
    const cell = 8;
    let covered = 0;
    for (let y = cell / 2; y < window.innerHeight; y += cell) {
      for (let x = cell / 2; x < document.documentElement.clientWidth; x += cell) {
        covered += boxes.some(
          ({ rect }) => x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom,
        )
          ? 1
          : 0;
      }
    }
    const cells =
      Math.ceil((window.innerHeight - cell / 2) / cell) *
      Math.ceil((document.documentElement.clientWidth - cell / 2) / cell);
    const tiles = Array.from(document.querySelectorAll('[data-testid^="media-tile-"]'));
    const allHaveThumbhash =
      tiles.length > 0 && tiles.every((el) => el.getAttribute('data-has-thumbhash') === 'true');
    const gifCard = document.querySelector(`[data-testid="media-card-${targetGifId}"]`);
    const gifBadge = document.querySelector(`[data-testid="gif-badge-${targetGifId}"]`);
    const gifThumb = gifCard?.querySelector('img.sz-color');
    const animatedLayer = gifCard?.querySelector('[data-testid="gif-animated-layer"]');

    return {
      topbarHeight: bar ? Math.round(bar.getBoundingClientRect().height) : 0,
      firstRowCount: firstRow.length,
      firstRowRightGap: Math.round(
        wallRect.right - Math.max(...firstRow.map((box) => box.rect.right)),
      ),
      worstCropping: Math.max(...boxes.map((box) => box.cropped)),
      pictureShare: covered / cells,
      stillBlue: document.querySelectorAll('[data-developed="false"]').length,
      tileCount: tiles.length,
      allHaveThumbhash,
      gifBadgeText: gifBadge?.textContent?.trim() ?? '',
      gifThumbSrc: gifThumb?.getAttribute('src') ?? '',
      gifAnimatedLayerAtRest: Boolean(animatedLayer),
    };
  }, { targetGifId: gifMediaId });

  recordCheck(
    checks,
    'desktop-1440-home-default-masonry-thumbhash-gif',
    homeDesktopDiag.title.includes('Shizuku') &&
      homeDesktopDiag.bodyBg === 'rgb(255, 255, 255)' &&
      homeInspect.topbarHeight === 64 &&
      homeInspect.firstRowCount >= 2 &&
      homeInspect.firstRowRightGap === 0 &&
      homeInspect.worstCropping < 0.02 &&
      // The wall hangs on water since 2026-12-19: 28px edges and 10px gaps let it show, so about 85% of the first
      // screen is picture rather than 88% or more (DESIGN.md, the public wall on water). Under 82% is too much water.
      homeInspect.pictureShare >= 0.82 &&
      homeInspect.stillBlue === 0 &&
      homeInspect.tileCount === seed.publicMediaIds.length &&
      homeInspect.allHaveThumbhash &&
      homeInspect.gifBadgeText === 'GIF' &&
      homeInspect.gifThumbSrc.endsWith('.webp') &&
      !homeInspect.gifAnimatedLayerAtRest &&
      homeDesktopDiag.scrollWidth <= homeDesktopDiag.innerWidth &&
      homeDesktopDiag.brokenImages.length === 0 &&
      hasZeroErrors(homeDesktopDiag),
    { ...homeInspect, ...homeDesktopDiag },
  );
  screenshots.push(await capturePng(page, path.join(evidenceDir, 'desktop-1440-home-default.png')));

  // 2. Hover GIF card -> animated .gif playback activates + copy-link button reveals & works
  await page.events();
  await page.hover(`[data-testid="media-card-${gifMediaId}"]`, {
    label: 'hover gif tile to play animation',
  });
  await page.waitForSelector('[data-testid="gif-animated-layer"]', {
    state: 'visible',
    timeout: 5_000,
  });
  await waitForPageSettled(page, { requireImages: true });
  await page.waitForTimeout(240);

  const hoverInspect = await page.evaluate(({ targetGifId }) => {
    const card = document.querySelector(`[data-testid="media-card-${targetGifId}"]`);
    const animatedImg = card?.querySelector('[data-testid="gif-animated-layer"]');
    const copyBtn = document.querySelector(`[data-testid="copy-link-btn-${targetGifId}"]`);
    const label = copyBtn?.closest('.sz-label');
    return {
      gifPlayingAttr: card?.getAttribute('data-gif-playing'),
      animatedSrc: animatedImg?.getAttribute('src') ?? '',
      animatedLoaded: Boolean(animatedImg && animatedImg.complete && animatedImg.naturalWidth > 0),
      copyBtnOpacity: label ? Number(getComputedStyle(label).opacity) : 0,
    };
  }, { targetGifId: gifMediaId });

  recordCheck(
    checks,
    'desktop-1440-gif-hover-play-and-action-reveal',
    hoverInspect.gifPlayingAttr === 'true' &&
      hoverInspect.animatedSrc.endsWith('.gif') &&
      hoverInspect.animatedLoaded &&
      hoverInspect.copyBtnOpacity >= 0.99,
    hoverInspect,
  );
  screenshots.push(await capturePng(page, path.join(evidenceDir, 'desktop-1440-home-hover.png')));

  // Click copy-link button and verify copied state without error
  await page.click(`[data-testid="copy-link-btn-${gifMediaId}"]`, {
    label: 'copy public media link',
  });
  await page.waitForFunction(
    ({ targetGifId }) =>
      document
        .querySelector(`[data-testid="copy-link-btn-${targetGifId}"]`)
        ?.getAttribute('data-copy-state') === 'copied',
    { targetGifId: gifMediaId },
    { timeout: 3_000 },
  );
  const copyDiag = await collectDiagnostics(page);
  const copiedLink = await page.evaluate(() => window.__COPIED__.at(-1)?.text ?? '');
  recordCheck(
    checks,
    'desktop-1440-tile-copy-link',
    copiedLink.endsWith(`/m/${gifMediaId}`) && hasZeroErrors(copyDiag),
    { copiedLink, ...copyDiag },
  );

  // Move pointer away and verify GIF animated layer unmounts cleanly
  await page.mouse.move(8, 8, { label: 'leave gif tile to restore static thumb' });
  await page.waitForFunction(
    ({ targetGifId }) => {
      const card = document.querySelector(`[data-testid="media-card-${targetGifId}"]`);
      return (
        card?.getAttribute('data-gif-playing') === 'false' &&
        !card.querySelector('[data-testid="gif-animated-layer"]')
      );
    },
    { targetGifId: gifMediaId },
    { timeout: 3_000 },
  );
  recordCheck(checks, 'desktop-1440-gif-leave-unloads', true, { gifMediaId });

  // 3. Public q search hit + Continuity reflow verification + #tag filter + privacy isolation
  await page.events();
  await page.evaluate(({ expectedId }) => {
    const initialNode = document.querySelector(`[data-masonry-item="${expectedId}"]`);
    const initialRect = initialNode?.getBoundingClientRect();

    const probe = {
      active: true,
      frames: 0,
      initialLeft: initialRect ? Math.round(initialRect.left) : null,
      initialTop: initialRect ? Math.round(initialRect.top + window.scrollY) : null,
      nonIdentityTransforms: [],
      survivorWebAnimationCount: 0,
      exitingFadeSamples: 0,
      intermediateLefts: [],
      rafId: 0,
    };

    const isIdentityTransform = (value) =>
      !value || value === 'none' || value === 'matrix(1, 0, 0, 1, 0, 0)';

    const startedAt = performance.now();
    const tick = () => {
      if (!probe.active || performance.now() - startedAt > 3000) {
        return;
      }
      probe.frames += 1;

      const survivorNodes = Array.from(
        document.querySelectorAll(`[data-masonry-item="${expectedId}"]`),
      );
      for (const node of survivorNodes) {
        const style = getComputedStyle(node);
        if (!isIdentityTransform(style.transform) && probe.nonIdentityTransforms.length < 24) {
          probe.nonIdentityTransforms.push(style.transform);
          const rect = node.getBoundingClientRect();
          if (probe.intermediateLefts.length < 24) {
            probe.intermediateLefts.push(Math.round(rect.left));
          }
        }
        const runningAnims = (node.getAnimations?.() ?? []).filter(
          (anim) => anim.playState === 'running',
        );
        if (runningAnims.length > 0) {
          probe.survivorWebAnimationCount += runningAnims.length;
        }
      }

      const otherNodes = Array.from(document.querySelectorAll('[data-masonry-item]')).filter(
        (node) => node.getAttribute('data-masonry-item') !== expectedId,
      );
      for (const node of otherNodes) {
        const opacity = Number(getComputedStyle(node).opacity);
        const runningAnims = (node.getAnimations?.() ?? []).filter(
          (anim) => anim.playState === 'running',
        );
        if ((opacity > 0.01 && opacity < 0.99) || runningAnims.length > 0) {
          probe.exitingFadeSamples += 1;
          break;
        }
      }

      probe.rafId = requestAnimationFrame(tick);
    };

    window.__SHIZUKU_REFLOW_PROBE__ = probe;
    probe.rafId = requestAnimationFrame(tick);
  }, { expectedId: seed.publicSearchExpectedId });

  await submitPublicSearch(page, seed.publicSearchKeyword);
  await page.waitForFunction(
    ({ expectedId }) => {
      const tiles = Array.from(document.querySelectorAll('[data-testid^="media-tile-"]'));
      if (
        !window.location.search.includes('q=') ||
        tiles.length !== 1 ||
        tiles[0].getAttribute('data-testid') !== `media-tile-${expectedId}`
      ) {
        return false;
      }
      const itemNode = document.querySelector(`[data-masonry-item="${expectedId}"]`);
      const transform = itemNode ? getComputedStyle(itemNode).transform : 'none';
      return !transform || transform === 'none' || transform === 'matrix(1, 0, 0, 1, 0, 0)';
    },
    { expectedId: seed.publicSearchExpectedId },
    { timeout: 5_000 },
  );
  await waitForPageSettled(page, { requireImages: true });

  const reflowProbeResult = await page.evaluate(({ expectedId }) => {
    const probe = window.__SHIZUKU_REFLOW_PROBE__;
    if (probe) {
      probe.active = false;
      if (probe.rafId) {
        cancelAnimationFrame(probe.rafId);
      }
    }
    const finalNode = document.querySelector(`[data-masonry-item="${expectedId}"]`);
    const finalRect = finalNode?.getBoundingClientRect();
    const finalTransform = finalNode ? getComputedStyle(finalNode).transform : 'none';
    const finalTransformSettled =
      !finalTransform ||
      finalTransform === 'none' ||
      finalTransform === 'matrix(1, 0, 0, 1, 0, 0)';

    return {
      initialLeft: probe?.initialLeft ?? null,
      finalLeft: finalRect ? Math.round(finalRect.left) : null,
      initialTop: probe?.initialTop ?? null,
      finalTop: finalRect ? Math.round(finalRect.top + window.scrollY) : null,
      frames: probe?.frames ?? 0,
      nonIdentityTransformCount: probe?.nonIdentityTransforms?.length ?? 0,
      sampleTransforms: (probe?.nonIdentityTransforms ?? []).slice(0, 6),
      intermediateLefts: (probe?.intermediateLefts ?? []).slice(0, 6),
      survivorWebAnimationCount: probe?.survivorWebAnimationCount ?? 0,
      exitingFadeSamples: probe?.exitingFadeSamples ?? 0,
      finalTransform,
      finalTransformSettled,
    };
  }, { expectedId: seed.publicSearchExpectedId });

  recordCheck(
    checks,
    'desktop-1440-search-continuity-reflow',
    reflowProbeResult.initialLeft !== null &&
      reflowProbeResult.finalLeft !== null &&
      Math.hypot(
        reflowProbeResult.initialLeft - reflowProbeResult.finalLeft,
        reflowProbeResult.initialTop - reflowProbeResult.finalTop,
      ) > 200 &&
      (reflowProbeResult.nonIdentityTransformCount > 0 ||
        reflowProbeResult.survivorWebAnimationCount > 0) &&
      reflowProbeResult.finalTransformSettled,
    reflowProbeResult,
  );

  const searchHitDiag = await collectDiagnostics(page);
  recordCheck(
    checks,
    'desktop-1440-public-search-q-hit',
    searchHitDiag.scrollWidth <= searchHitDiag.innerWidth && hasZeroErrors(searchHitDiag),
    { url: await page.url(), ...searchHitDiag },
  );
  screenshots.push(await capturePng(page, path.join(evidenceDir, 'desktop-1440-home-search.png')));

  // `#tag` filter
  await page.events();
  await submitPublicSearch(page, `#${seed.publicTag}`);
  await page.waitForSelector('[data-testid="active-tag-chip"]', { state: 'visible', timeout: 5_000 });
  await page.waitForFunction(
    () => document.querySelectorAll('[data-testid^="media-tile-"]').length >= 2,
    {},
    { timeout: 5_000 },
  );
  await waitForPageSettled(page, { requireImages: true });
  const tagFilterState = await page.evaluate(() => ({
    search: window.location.search,
    tileCount: document.querySelectorAll('[data-testid^="media-tile-"]').length,
    chipText: document.querySelector('[data-testid="active-tag-chip"]')?.textContent?.trim() ?? '',
    inputText: document.querySelector('[data-testid="public-search-input"]').value,
  }));
  const tagDiag = await collectDiagnostics(page);
  recordCheck(
    checks,
    'desktop-1440-public-search-tag-filter',
    tagFilterState.search.includes(`tag=${seed.publicTag}`) &&
      tagFilterState.tileCount >= 2 &&
      tagFilterState.chipText === seed.publicTag &&
      tagFilterState.inputText === '' &&
      hasZeroErrors(tagDiag),
    { ...tagFilterState, ...tagDiag },
  );

  await page.click('[data-testid="active-tag-chip"]', { label: 'take the tag off again' });

  // Privacy isolation on public wall: searching private note & OCR text MUST return 0 items
  for (const [label, secretKeyword] of [
    ['note', seed.privateSecretNote],
    ['ocr', seed.privateSecretOcr],
  ]) {
    await page.events();
    await submitPublicSearch(page, secretKeyword);
    await page.waitForSelector('[data-testid="public-empty-state"]', {
      state: 'visible',
      timeout: 5_000,
    });
    const isoCount = await page.evaluate(
      () => document.querySelectorAll('[data-testid^="media-tile-"]').length,
    );
    const isoDiag = await collectDiagnostics(page);
    recordCheck(
      checks,
      `desktop-1440-public-wall-privacy-isolation-${label}`,
      isoCount === 0 && hasZeroErrors(isoDiag),
      { secretKeyword, isoCount, ...isoDiag },
    );
  }

  // Clear search back to full wall
  await page.click('[data-testid="public-search-clear"]', { label: 'clear public search' });
  await waitForPageSettled(page, { requireImages: true, selector: '[data-testid="public-masonry"]' });

  const lightboxHelpers = {
    capturePng,
    collectDiagnostics,
    hasZeroErrors,
    recordCheck,
    waitForPageSettled,
  };

  // 3b. Desktop 1440x900 Continuity FLIP Lightbox full journey (open/0px/next/CORS copy/Esc/interrupt)
  await runDesktopLightboxChecks({
    page,
    cfg,
    checks,
    screenshots,
    helpers: lightboxHelpers,
  });

  // 3c. The three ways of hanging the wall: switch, remember, open a picture from each
  await runViewModeChecks({
    page,
    cfg,
    checks,
    screenshots,
    mobile: false,
    helpers: lightboxHelpers,
  });

  // 4. Collection pill navigation -> `/c/:slug` + collection-scoped q search & privacy isolation
  await page.events();
  await page.click('[data-testid="collection-pill-col_pub_cobalt"]', {
    label: 'switch to cobalt collection pill',
  });
  await page.waitForSelector('[data-testid="public-collection-page"]', {
    state: 'visible',
    timeout: 10_000,
  });
  await waitForPageSettled(page, {
    requireImages: true,
    selector: '[data-testid="collection-masonry"]',
  });
  const colDiag = await collectDiagnostics(page);
  const colUrl = await page.url();
  recordCheck(
    checks,
    'desktop-1440-public-collection',
    colUrl.includes(`/c/${firstPublicSlug}`) &&
      colDiag.scrollWidth <= colDiag.innerWidth &&
      colDiag.brokenImages.length === 0 &&
      hasZeroErrors(colDiag),
    { colUrl, ...colDiag },
  );
  screenshots.push(
    await capturePng(page, path.join(evidenceDir, 'desktop-1440-collection-default.png')),
  );

  // Collection search hit + private note isolation
  await submitPublicSearch(page, seed.publicSearchKeyword);
  await page.waitForFunction(
    ({ expectedId }) => {
      const tiles = Array.from(document.querySelectorAll('[data-testid^="media-tile-"]'));
      return tiles.length === 1 && tiles[0].getAttribute('data-testid') === `media-tile-${expectedId}`;
    },
    { expectedId: seed.publicSearchExpectedId },
    { timeout: 5_000 },
  );
  await submitPublicSearch(page, seed.privateSecretNote);
  await page.waitForSelector('[data-testid="public-empty-state"]', {
    state: 'visible',
    timeout: 5_000,
  });
  const colIsoCount = await page.evaluate(
    () => document.querySelectorAll('[data-testid^="media-tile-"]').length,
  );
  recordCheck(checks, 'desktop-1440-collection-privacy-isolation', colIsoCount === 0, {
    colIsoCount,
  });

  // 5. Single public media `/m/:id`
  await page.events();
  await page.goto(`${webUrl}/m/${encodeURIComponent(firstPublicId)}`);
  await waitForPageSettled(page, {
    requireImages: true,
    selector: '[data-testid="media-detail-page"]',
  });
  const mediaDetailDiag = await collectDiagnostics(page);
  const mediaText = await page.evaluate(() => document.body.innerText);
  recordCheck(
    checks,
    'desktop-1440-public-media-detail',
    mediaDetailDiag.scrollWidth <= mediaDetailDiag.innerWidth &&
      mediaDetailDiag.brokenImages.length === 0 &&
      !mediaText.includes(seed.privateSecretNote) &&
      hasZeroErrors(mediaDetailDiag),
    mediaDetailDiag,
  );
  screenshots.push(await capturePng(page, path.join(evidenceDir, 'desktop-1440-media-detail.png')));

  // 6. Unauthenticated `/library` -> `/login`, then login & verify private routes
  await page.events();
  await page.goto(`${webUrl}/library`);
  await page.waitForSelector('[data-testid="login-page"]', { state: 'visible', timeout: 10_000 });
  await waitForPageSettled(page, { requireImages: false });
  const loginDiag = await collectDiagnostics(page);
  const loginUrl = await page.url();
  recordCheck(
    checks,
    'desktop-1440-login-and-guard',
    loginUrl.endsWith('/login') &&
      loginDiag.scrollWidth <= loginDiag.innerWidth &&
      hasZeroErrors(loginDiag),
    { loginUrl, ...loginDiag },
  );

  await page.events();
  await page.fill('#admin-password', seed.adminPassword);
  await page.click('[data-testid="login-submit-btn"]', { label: 'submit admin login' });
  await page.waitForSelector('[data-testid="library-page"]', { state: 'visible', timeout: 10_000 });
  await page.mouse.move(8, 8, { label: 'reset pointer to neutral corner' });
  await waitForPageSettled(page, { requireImages: true, selector: '[data-testid="library-masonry"]' });
  const libDiag = await collectDiagnostics(page);
  const sidebarWidth = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="library-sidebar"]');
    return el ? Math.round(el.getBoundingClientRect().width) : 0;
  });
  recordCheck(
    checks,
    'desktop-1440-library-default',
    sidebarWidth === 232 &&
      libDiag.scrollWidth <= libDiag.innerWidth &&
      libDiag.brokenImages.length === 0 &&
      hasZeroErrors(libDiag),
    { sidebarWidth, ...libDiag },
  );

  await page.events();
  await page.goto(`${webUrl}/library/collections/${encodeURIComponent(firstPublicSlug)}`);
  await waitForPageSettled(page, {
    requireImages: true,
    selector: '[data-testid="library-collection-masonry"]',
  });
  const libColDiag = await collectDiagnostics(page);
  recordCheck(
    checks,
    'desktop-1440-library-collection',
    libColDiag.scrollWidth <= libColDiag.innerWidth &&
      libColDiag.brokenImages.length === 0 &&
      hasZeroErrors(libColDiag),
    libColDiag,
  );

  await page.events();
  await page.goto(`${webUrl}/library/settings`);
  await waitForPageSettled(page, {
    requireImages: false,
    selector: '[data-testid="library-settings-page"]',
  });
  const libSettingsDiag = await collectDiagnostics(page);
  recordCheck(
    checks,
    'desktop-1440-library-settings',
    libSettingsDiag.scrollWidth <= libSettingsDiag.innerWidth && hasZeroErrors(libSettingsDiag),
    libSettingsDiag,
  );

  await page.fetch('/api/v1/auth/logout', { method: 'POST' });

  // --- Mobile 390x844 ---
  await setViewport(page, { width: 390, height: 844, mobile: true });

  await page.events();
  await page.goto(`${webUrl}/`);
  await waitForPageSettled(page, { requireImages: true, selector: '[data-testid="public-masonry"]' });
  const homeMobileDiag = await collectDiagnostics(page);
  const mobileInspect = await page.evaluate(({ targetGifId }) => {
    const masonry = document.querySelector('[data-testid="public-masonry"]');
    const gifBadge = document.querySelector(`[data-testid="gif-badge-${targetGifId}"]`);
    return {
      // Rows of one height on a phone too: the first rows reach both edges, and no picture hangs much taller.
      ...(() => {
        const wall = masonry?.getBoundingClientRect();
        const boxes = masonry
          ? Array.from(masonry.querySelectorAll('[data-masonry-item]'), (el) => el.getBoundingClientRect())
          : [];
        const tops = [...new Set(boxes.map((box) => Math.round(box.top)))].slice(0, 3);
        return {
          firstRows: tops.length,
          rowRightGaps: tops.map((top) =>
            Math.round(wall.right - Math.max(...boxes.filter((b) => Math.round(b.top) === top).map((b) => b.right))),
          ),
          tallestTile: Math.round(Math.max(0, ...boxes.slice(0, 12).map((box) => box.height))),
        };
      })(),
      gifBadgeText: gifBadge?.textContent?.trim() ?? '',
    };
  }, { targetGifId: gifMediaId });
  recordCheck(
    checks,
    'mobile-390-home-default',
    mobileInspect.firstRows === 3 &&
      mobileInspect.rowRightGaps.every((gap) => Math.abs(gap) <= 1) &&
      mobileInspect.tallestTile <= 260 &&
      mobileInspect.gifBadgeText === 'GIF' &&
      homeMobileDiag.scrollWidth <= homeMobileDiag.innerWidth &&
      homeMobileDiag.brokenImages.length === 0 &&
      hasZeroErrors(homeMobileDiag),
    { ...mobileInspect, ...homeMobileDiag },
  );
  screenshots.push(await capturePng(page, path.join(evidenceDir, 'mobile-390-home-default.png')));

  // Mobile 390x844 Lightbox open, screenshot & close
  await runMobileLightboxChecks({
    page,
    cfg,
    checks,
    screenshots,
    helpers: lightboxHelpers,
  });

  await runViewModeChecks({
    page,
    cfg,
    checks,
    screenshots,
    mobile: true,
    helpers: lightboxHelpers,
  });

  // Mobile search expand & submit (zero horizontal overflow at 390px)
  await page.events();
  await submitPublicSearch(page, seed.publicSearchKeyword);
  await page.waitForFunction(
    ({ expectedId }) => {
      const tiles = Array.from(document.querySelectorAll('[data-testid^="media-tile-"]'));
      return tiles.length === 1 && tiles[0].getAttribute('data-testid') === `media-tile-${expectedId}`;
    },
    { expectedId: seed.publicSearchExpectedId },
    { timeout: 5_000 },
  );
  await waitForPageSettled(page, { requireImages: true });
  const mobileSearchDiag = await collectDiagnostics(page);
  recordCheck(
    checks,
    'mobile-390-home-search',
    mobileSearchDiag.scrollWidth <= mobileSearchDiag.innerWidth && hasZeroErrors(mobileSearchDiag),
    mobileSearchDiag,
  );
  screenshots.push(await capturePng(page, path.join(evidenceDir, 'mobile-390-home-search.png')));

  await page.events();
  await page.goto(`${webUrl}/c/${encodeURIComponent(firstPublicSlug)}`);
  await waitForPageSettled(page, {
    requireImages: true,
    selector: '[data-testid="collection-masonry"]',
  });
  const mobileColDiag = await collectDiagnostics(page);
  recordCheck(
    checks,
    'mobile-390-public-collection',
    mobileColDiag.scrollWidth <= mobileColDiag.innerWidth &&
      mobileColDiag.brokenImages.length === 0 &&
      hasZeroErrors(mobileColDiag),
    mobileColDiag,
  );
}
