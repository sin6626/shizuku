import { writeFile } from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { deflateSync } from 'node:zlib';

import { runAdminLifecycleChecks } from './verify-admin-lifecycle.mjs';
import { runLoginWaysChecks } from './verify-login.mjs';
import {
  runMobileCollectionChecks,
  runMobileLoginChecks,
  runMobileSettingsChecks,
} from './verify-mobile-layout.mjs';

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

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c ^= buf[i];
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

/**
 * Generates a real valid RGB PNG binary without external runtime imports inside ego-browser sandbox.
 */
function buildTestPngBuffer(width, height, r, g, b) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const rowSize = 1 + width * 3;
  const raw = Buffer.alloc(rowSize * height);
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * rowSize;
    raw[rowStart] = 0;
    for (let x = 0; x < width; x += 1) {
      const px = rowStart + 1 + x * 3;
      const inCircle = (x - width / 2) ** 2 + (y - height / 2) ** 2 < (Math.min(width, height) / 4) ** 2;
      raw[px] = inCircle ? 0x1d : r;
      raw[px + 1] = inCircle ? 0x4e : g;
      raw[px + 2] = inCircle ? 0xd8 : b;
    }
  }

  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

const DIAG_INIT_SCRIPT = `
(() => {
  if (window.__SHIZUKU_DIAG__) {
    return;
  }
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

async function setViewport(page, { width, height, mobile }) {
  await page.cdp('Emulation.setDeviceMetricsOverride', {
    width,
    height,
    deviceScaleFactor: 2,
    mobile,
  });
}

async function capturePng(page, absFilePath) {
  const result = await page.cdp('Page.captureScreenshot', {
    format: 'png',
    fromSurface: true,
  });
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
  });
}

async function collectDiagnostics(page) {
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

function recordCheck(checks, name, passed, details) {
  checks.push({ name, passed, details });
  if (!passed) {
    throw new Error(`Verification check failed [${name}]: ${JSON.stringify(details)}`);
  }
}

function hasZeroErrors(diag) {
  return (
    diag.consoleErrors.length === 0 &&
    diag.pageErrors.length === 0 &&
    diag.serverErrors.length === 0 &&
    diag.failedRequests.length === 0
  );
}

async function setFileInput(page, selector, absFiles) {
  await page.cdp('DOM.enable');
  const doc = await page.cdp('DOM.getDocument', { depth: -1 });
  const node = await page.cdp('DOM.querySelector', {
    nodeId: doc.root.nodeId,
    selector,
  });
  if (!node?.nodeId) {
    throw new Error(`File input not found for selector: ${selector}`);
  }
  await page.cdp('DOM.setFileInputFiles', {
    nodeId: node.nodeId,
    files: absFiles,
  });
}

async function verifyDirectUnauthAndPublicIsolation(cfg, checks) {
  const { apiUrl, seed } = cfg;

  const media401 = await httpGetRaw(`${apiUrl}/api/v1/media`);
  recordCheck(checks, 'private-direct-4190-unauth-media-401', media401.status === 401, {
    status: media401.status,
  });

  const cols401 = await httpGetRaw(`${apiUrl}/api/v1/collections`);
  recordCheck(checks, 'private-direct-4190-unauth-collections-401', cols401.status === 401, {
    status: cols401.status,
  });

  const privCol404 = await httpGetRaw(
    `${apiUrl}/c/${encodeURIComponent(seed.privateCollectionSlug)}`,
  );
  recordCheck(
    checks,
    'private-direct-4190-private-collection-404',
    privCol404.status === 404 && !privCol404.text.includes(seed.privateCollectionName),
    { status: privCol404.status },
  );

  const privMedia404 = await httpGetRaw(`${apiUrl}/m/${encodeURIComponent(seed.privateMediaId)}`);
  recordCheck(
    checks,
    'private-direct-4190-private-media-404',
    privMedia404.status === 404 &&
      !privMedia404.text.includes(seed.privateMediaTitle) &&
      !privMedia404.text.includes(seed.privateSecretNote),
    { status: privMedia404.status },
  );

  const pubSlug = seed.publicCollectionSlugs[0];
  for (const [scope, baseUrl] of [
    ['wall', `${apiUrl}/api/v1/public/wall`],
    ['collection', `${apiUrl}/api/v1/public/collections/${encodeURIComponent(pubSlug)}`],
  ]) {
    for (const [kind, kw] of [
      ['note', seed.privateSecretNote],
      ['ocr', seed.privateSecretOcr],
    ]) {
      const res = await httpGetRaw(`${baseUrl}?q=${encodeURIComponent(kw)}`);
      const parsed = JSON.parse(res.text);
      recordCheck(
        checks,
        `private-direct-4190-public-${scope}-isolation-${kind}`,
        res.status === 200 &&
          Array.isArray(parsed.items) &&
          parsed.items.length === 0 &&
          !res.text.includes(seed.privateSecretNote) &&
          !res.text.includes(seed.privateSecretOcr),
        { status: res.status, count: parsed.items?.length ?? -1 },
      );
    }
  }
}

export async function runPrivateAdminSuite({ page, cfg, checks, screenshots }) {
  await verifyDirectUnauthAndPublicIsolation(cfg, checks);

  await page.cdp('egoAutomated.disable');
  await page.cdp('Page.enable');
  await page.cdp('Runtime.enable');
  await page.cdp('Network.enable');
  await page.cdp('Page.addScriptToEvaluateOnNewDocument', { source: DIAG_INIT_SCRIPT });

  const { webUrl, verifyDir, evidenceDir, seed } = cfg;

  const layoutHelpers = {
    capturePng,
    collectDiagnostics,
    hasZeroErrors,
    recordCheck,
    waitForPageSettled,
  };

  // --- Mobile 390x844, signed out ---
  await setViewport(page, { width: 390, height: 844, mobile: true });
  await runMobileLoginChecks({ page, cfg, checks, screenshots, helpers: layoutHelpers });

  // --- Desktop 1440x900 ---
  await setViewport(page, { width: 1440, height: 900, mobile: false });
  // Ends on the desktop viewport
  await runLoginWaysChecks({ page, cfg, checks, screenshots, helpers: { ...layoutHelpers, setViewport } });

  // 1. Unauthenticated `/library` -> `/login`, wrong password -> 401 message, valid login -> `/library`
  await page.events();
  await page.goto(`${webUrl}/library`);
  await page.waitForSelector('[data-testid="login-page"]', { state: 'visible', timeout: 10_000 });
  // Start from default preferences, whatever an earlier run or a person left in this profile
  await page.evaluate(() => window.localStorage.clear());
  await waitForPageSettled(page, { requireImages: false });

  await page.fill('#admin-password', 'wrong-password-for-test');
  await page.click('[data-testid="login-submit-btn"]', { label: 'submit wrong password' });
  await page.waitForSelector('[role="alert"]', { state: 'visible', timeout: 5_000 });
  const badLoginText = await page.evaluate(
    () => document.querySelector('[role="alert"]')?.textContent?.trim() ?? '',
  );
  recordCheck(checks, 'private-login-wrong-password-401', badLoginText.includes('口令不正确'), {
    badLoginText,
  });

  await page.events();
  await page.fill('#admin-password', seed.adminPassword);
  await page.click('[data-testid="login-submit-btn"]', { label: 'submit valid admin password' });
  await page.waitForSelector('[data-testid="library-page"]', { state: 'visible', timeout: 10_000 });
  await page.mouse.move(8, 8, { label: 'park pointer neutrally' });
  await waitForPageSettled(page, { requireImages: true, selector: '[data-testid="library-masonry"]' });

  // Authenticated `/login` redirects directly back to `/library`
  await page.goto(`${webUrl}/login`);
  await page.waitForSelector('[data-testid="library-page"]', { state: 'visible', timeout: 10_000 });
  await page.mouse.move(8, 8, { label: 'park pointer neutrally after redirect' });
  await waitForPageSettled(page, { requireImages: true, selector: '[data-testid="library-masonry"]' });

  const libDefaultInspect = await page.evaluate(
    ({ firstPublicId }) => {
      const sidebar = document.querySelector('[data-testid="library-sidebar"]');
      const topbar = document.querySelector('[data-testid="library-topbar"]');
      const tileAction = document.querySelector(
        `[data-testid="library-tile-action-${firstPublicId}"]`,
      );
      const cards = document.querySelectorAll('[data-testid^="library-card-"]');
      return {
        pathname: window.location.pathname,
        sidebarWidth: sidebar ? Math.round(sidebar.getBoundingClientRect().width) : 0,
        sidebarFlat: sidebar ? getComputedStyle(sidebar).backgroundImage === 'none' : false,
        topbarHeight: topbar ? Math.round(topbar.getBoundingClientRect().height) : 0,
        topbarBg: topbar ? getComputedStyle(topbar).backgroundColor : '',
        topbarBlur: topbar ? getComputedStyle(topbar).backdropFilter : '',
        // One control height across the bar, and the one blue button is flat: no gradient, glow or pill
        controlHeights: [
          '.sz-search',
          '.sz-visibility',
          '[data-testid="library-filter-trigger"]',
          '[data-testid="library-select-mode-btn"]',
          '[data-testid="library-upload-btn"]',
        ].map((sel) => Math.round(topbar?.querySelector(sel)?.getBoundingClientRect().height ?? 0)),
        upload: (() => {
          const el = topbar?.querySelector('[data-testid="library-upload-btn"]');
          const cs = el ? getComputedStyle(el) : null;
          return cs
            ? {
                image: cs.backgroundImage,
                bg: cs.backgroundColor,
                shadow: cs.boxShadow,
                textShadow: cs.textShadow,
                radius: cs.borderTopLeftRadius,
              }
            : null;
        })(),
        sideCounts: ['all', 'unorganized', 'trash'].map(
          (key) => document.querySelector(`[data-testid="library-nav-count-${key}"]`)?.textContent?.trim() ?? '',
        ),
        publicWallLink: document.querySelector('[data-testid="library-nav-public-wall"]')?.textContent?.trim() ?? '',
        publicCollectionMarks: document.querySelectorAll('[data-testid^="library-collection-public-"]').length,
        // Most pictures here are public, so only the private ones say who can see them
        marks: [...document.querySelectorAll('[data-testid^="library-visibility-mark-"]')].map(
          (el) => `${el.dataset.testid.replace('library-visibility-mark-', '')}:${el.title}`,
        ),
        actionOpacityAtRest: tileAction ? Number(getComputedStyle(tileAction).opacity) : -1,
        cardCount: cards.length,
      };
    },
    { firstPublicId: seed.gifMediaId },
  );
  const libDefaultDiag = await collectDiagnostics(page);
  recordCheck(
    checks,
    'private-desktop-1440-library-default',
    libDefaultInspect.pathname === '/library' &&
      // A flat mist sidebar and a solid white top bar: nothing reads through, nothing glows
      libDefaultInspect.sidebarWidth === 232 &&
      libDefaultInspect.sidebarFlat === true &&
      libDefaultInspect.topbarHeight === 56 &&
      libDefaultInspect.topbarBg === 'rgb(255, 255, 255)' &&
      libDefaultInspect.topbarBlur === 'none' &&
      libDefaultInspect.controlHeights.every((h) => h === 32) &&
      libDefaultInspect.upload?.image === 'none' &&
      libDefaultInspect.upload?.bg === 'rgb(10, 83, 190)' &&
      libDefaultInspect.upload?.shadow === 'none' &&
      libDefaultInspect.upload?.textShadow === 'none' &&
      libDefaultInspect.upload?.radius === '8px' &&
      libDefaultInspect.sideCounts.every((count) => /^\d+$/.test(count)) &&
      libDefaultInspect.publicWallLink.includes('公开图墙') &&
      libDefaultInspect.publicCollectionMarks >= 1 &&
      libDefaultInspect.marks.length === 1 &&
      libDefaultInspect.marks[0] === `${seed.privateMediaId}:只有自己` &&
      libDefaultInspect.actionOpacityAtRest === 0 &&
      libDefaultInspect.cardCount >= seed.publicMediaIds.length + 1 &&
      libDefaultDiag.scrollWidth <= libDefaultDiag.innerWidth &&
      libDefaultDiag.brokenImages.length === 0 &&
      hasZeroErrors(libDefaultDiag),
    { ...libDefaultInspect, ...libDefaultDiag },
  );
  screenshots.push(
    await capturePng(page, path.join(evidenceDir, 'desktop-1440-library-default.png')),
  );

  // 1b. The size slider makes pictures bigger, and a reload keeps the choice
  const readTileHeight = () =>
    page.evaluate(() =>
      Math.round(
        document.querySelector('[data-testid="library-masonry"] [data-masonry-item]').offsetHeight,
      ),
    );
  const heightBefore = await readTileHeight();
  await page.focus('[data-testid="library-density"]');
  await page.press('[data-testid="library-density"]', 'End');
  await page.waitForTimeout(320);
  const heightLarge = await readTileHeight();
  await page.goto(`${webUrl}/library`);
  await waitForPageSettled(page, { requireImages: true, selector: '[data-testid="library-masonry"]' });
  const heightReloaded = await readTileHeight();
  recordCheck(
    checks,
    'private-desktop-1440-picture-size-slider',
    heightLarge > heightBefore && heightReloaded === heightLarge,
    { heightBefore, heightLarge, heightReloaded },
  );

  // 2. Hover state reveals top-right secondary action button
  await page.events();
  await page.hover(`[data-testid="library-card-${seed.gifMediaId}"]`, {
    label: 'hover library card to reveal secondary action',
  });
  await page.waitForTimeout(260);
  const hoverOpacity = await page.evaluate(({ id }) => {
    const btn = document.querySelector(`[data-testid="library-tile-action-${id}"]`);
    return btn ? Number(getComputedStyle(btn).opacity) : 0;
  }, { id: seed.gifMediaId });
  const hoverDiag = await collectDiagnostics(page);
  recordCheck(
    checks,
    'private-desktop-1440-library-hover-action-reveal',
    hoverOpacity >= 0.99 && hasZeroErrors(hoverDiag),
    { hoverOpacity, ...hoverDiag },
  );
  screenshots.push(
    await capturePng(page, path.join(evidenceDir, 'desktop-1440-library-hover.png')),
  );
  await page.mouse.move(8, 8, { label: 'clear hover before lightbox check' });

  // 3. Clicking a PRIVATE image card in `/library` opens lightbox cleanly (never hits public 404)
  await page.events();
  await page.click(`[data-testid="media-tile-${seed.privateMediaId}"]`, {
    label: 'open private media in lightbox from library',
  });
  await page.waitForSelector('[data-testid="media-lightbox"]', {
    state: 'visible',
    timeout: 5_000,
  });
  await waitForPageSettled(page, {
    requireImages: true,
    selector: '[data-testid="lightbox-display-image"]',
  });
  const privLightboxInspect = await page.evaluate(() => ({
    activeId: document.querySelector('[data-testid="media-lightbox"]')?.getAttribute('data-active-media-id'),
    title: document.querySelector('[data-testid="lightbox-title"]')?.textContent?.trim() ?? '',
  }));
  const privLightboxDiag = await collectDiagnostics(page);
  recordCheck(
    checks,
    'private-desktop-1440-private-media-lightbox-preview',
    privLightboxInspect.activeId === seed.privateMediaId &&
      privLightboxInspect.title === seed.privateMediaTitle &&
      privLightboxDiag.brokenImages.length === 0 &&
      hasZeroErrors(privLightboxDiag),
    { ...privLightboxInspect, ...privLightboxDiag },
  );
  await page.press('body', 'Escape');
  await page.waitForFunction(
    () => !document.querySelector('[data-testid="media-lightbox"]'),
    {},
    { timeout: 5_000 },
  );
  await page.waitForTimeout(80);

  // 4. ⌘K shortcut focus + 1-char / 2-char / 4-char Chinese OCR live search hits private item
  await page.events();
  await page.evaluate(() => {
    const active = document.activeElement;
    if (active instanceof HTMLElement) {
      active.blur();
    }
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'k', metaKey: true, bubbles: true, cancelable: true }),
    );
  });
  const cmdKFocused = await page.evaluate(
    () => document.activeElement?.getAttribute('data-testid') === 'library-search-input',
  );
  recordCheck(checks, 'private-desktop-1440-cmdk-focus', cmdKFocused, { cmdKFocused });

  for (const [label, keyword] of [
    ['1-char-cn', '票'],
    ['2-char-cn', '发票'],
    ['4-char-cn', '私密发票'],
  ]) {
    await page.events();
    await page.fill('[data-testid="library-search-input"]', keyword);
    await page.press('[data-testid="library-search-input"]', 'Enter');
    await page.waitForFunction(
      ({ expectedId }) => {
        const cards = Array.from(document.querySelectorAll('[data-testid^="library-card-"]'));
        return (
          cards.length >= 1 &&
          cards.some((el) => el.getAttribute('data-testid') === `library-card-${expectedId}`)
        );
      },
      { expectedId: seed.privateMediaId },
      { timeout: 5_000 },
    );
    await waitForPageSettled(page, { requireImages: true });
    const ocrDiag = await collectDiagnostics(page);
    const matchedIds = await page.evaluate(() =>
      Array.from(document.querySelectorAll('[data-testid^="library-card-"]')).map((el) =>
        el.getAttribute('data-testid'),
      ),
    );
    recordCheck(
      checks,
      `private-desktop-1440-ocr-search-${label}`,
      matchedIds.includes(`library-card-${seed.privateMediaId}`) && hasZeroErrors(ocrDiag),
      { keyword, matchedIds, ...ocrDiag },
    );
  }

  await page.click('[data-testid="library-search-clear"]', { label: 'clear library OCR search' });
  await page.waitForFunction(
    ({ minCount }) => document.querySelectorAll('[data-testid^="library-card-"]').length >= minCount,
    { minCount: seed.publicMediaIds.length + 1 },
    { timeout: 5_000 },
  );
  await waitForPageSettled(page, { requireImages: true });

  // 5. Solid #FFFFFF cascading filter menu + Safe Triangle + Esc/outside-click close (0px scroll jump)
  const filterScrollBefore = await page.evaluate(() => {
    window.scrollTo(0, 60);
    return Math.round(window.scrollY);
  });

  await page.events();
  await page.click('[data-testid="library-filter-trigger"]', { label: 'open library filter menu' });
  await page.waitForSelector('[data-testid="library-filter-menu"]', {
    state: 'visible',
    timeout: 5_000,
  });
  await page.waitForTimeout(280);

  // Hover "按合集" parent item -> submenu opens after open delay
  await page.hover('[data-testid="filter-parent-collections"]', {
    label: 'hover By Collection parent menu item',
  });
  await page.waitForSelector('[data-testid="library-filter-submenu-collections"]', {
    state: 'visible',
    timeout: 3_000,
  });
  await page.waitForTimeout(240);

  // Safe Triangle test: move pointer diagonally from collections parent across tags parent edge toward collections submenu
  const safeTriCoords = await page.evaluate(() => {
    const colParent = document.querySelector('[data-testid="filter-parent-collections"]');
    const tagParent = document.querySelector('[data-testid="filter-parent-tags"]');
    const submenu = document.querySelector('[data-testid="library-filter-submenu-collections"]');
    if (!colParent || !tagParent || !submenu) {
      return null;
    }
    const cr = colParent.getBoundingClientRect();
    const tr = tagParent.getBoundingClientRect();
    const sr = submenu.getBoundingClientRect();
    return {
      // Point near left edge of the sibling "按标签" item, inside the diagonal Safe Triangle toward collections submenu
      diagonalX: Math.round(tr.left + 8),
      diagonalY: Math.round(tr.top + tr.height * 0.5),
      submenuX: Math.round(sr.right - 20),
      submenuY: Math.round(sr.top + sr.height * 0.5),
      startX: Math.round(cr.left + cr.width * 0.6),
      startY: Math.round(cr.top + cr.height * 0.5),
    };
  });

  let safeTriangleHeld = false;
  if (safeTriCoords) {
    await page.mouse.move(safeTriCoords.startX, safeTriCoords.startY, {
      label: 'anchor cursor on collections parent',
    });
    await page.mouse.move(safeTriCoords.diagonalX, safeTriCoords.diagonalY, {
      label: 'glide diagonally inside Safe Triangle across tags sibling',
    });
    await page.waitForTimeout(60);
    const heldAtDiagonal = await page.evaluate(() =>
      Boolean(document.querySelector('[data-testid="library-filter-submenu-collections"]')),
    );
    await page.mouse.move(safeTriCoords.submenuX, safeTriCoords.submenuY, {
      label: 'enter collections submenu',
    });
    await page.waitForTimeout(80);
    const heldInsideSubmenu = await page.evaluate(() =>
      Boolean(document.querySelector('[data-testid="library-filter-submenu-collections"]')),
    );
    safeTriangleHeld = heldAtDiagonal && heldInsideSubmenu;
  }

  const menuInspect = await page.evaluate(() => {
    const menu = document.querySelector('[data-testid="library-filter-menu"]');
    const submenu = document.querySelector('[data-testid="library-filter-submenu-collections"]');
    return {
      menuBg: menu ? getComputedStyle(menu).backgroundColor : '',
      submenuBg: submenu ? getComputedStyle(submenu).backgroundColor : '',
      submenuItemCount: submenu ? submenu.querySelectorAll('[role="menuitemradio"]').length : 0,
    };
  });
  const menuDiag = await collectDiagnostics(page);
  recordCheck(
    checks,
    'private-desktop-1440-filter-menu-solid-and-safe-triangle',
    menuInspect.menuBg === 'rgb(255, 255, 255)' &&
      menuInspect.submenuBg === 'rgb(255, 255, 255)' &&
      menuInspect.submenuItemCount >= 3 &&
      safeTriangleHeld &&
      hasZeroErrors(menuDiag),
    { ...menuInspect, safeTriangleHeld, ...menuDiag },
  );
  screenshots.push(
    await capturePng(page, path.join(evidenceDir, 'desktop-1440-library-filter-menu.png')),
  );

  // Esc closes filter menu cleanly with 0px scroll jump & focus return
  await page.press('body', 'Escape');
  await page.waitForFunction(
    () => !document.querySelector('[data-testid="library-filter-menu"]'),
    {},
    { timeout: 3_000 },
  );
  await page.waitForTimeout(60);
  const escMenuState = await page.evaluate(() => ({
    activeTestId: document.activeElement?.getAttribute('data-testid') ?? '',
    scrollY: Math.round(window.scrollY),
  }));
  recordCheck(
    checks,
    'private-desktop-1440-filter-menu-esc-close-zero-scroll',
    filterScrollBefore > 0 &&
      escMenuState.activeTestId === 'library-filter-trigger' &&
      escMenuState.scrollY === filterScrollBefore,
    { filterScrollBefore, ...escMenuState },
  );

  // Reopen & click blank canvas outside menu -> closes with 0px scroll jump
  await page.click('[data-testid="library-filter-trigger"]', { label: 'reopen filter menu' });
  await page.waitForSelector('[data-testid="library-filter-menu"]', {
    state: 'visible',
    timeout: 3_000,
  });
  await page.mouse.click(120, 640, { label: 'click blank area outside filter menu' });
  await page.waitForFunction(
    () => !document.querySelector('[data-testid="library-filter-menu"]'),
    {},
    { timeout: 3_000 },
  );
  const outsideScrollY = await page.evaluate(() => Math.round(window.scrollY));
  recordCheck(
    checks,
    'private-desktop-1440-filter-menu-outside-click-zero-scroll',
    outsideScrollY === filterScrollBefore,
    { filterScrollBefore, outsideScrollY },
  );

  await page.evaluate(() => window.scrollTo(0, 0));

  // 6. Real upload flow: new PNG upload -> repeat same file triggers deduplicated -> HEIC friendly hint
  const idsBeforeUpload = await page.evaluate(() =>
    Array.from(document.querySelectorAll('[data-testid^="library-card-"]')).map((el) =>
      (el.getAttribute('data-testid') ?? '').replace('library-card-', ''),
    ),
  );
  const countBeforeUpload = idsBeforeUpload.length;
  const testPngPath = path.join(verifyDir, 'verify-upload-drop.png');
  const testHeicPath = path.join(verifyDir, 'verify-iphone-photo.heic');
  await writeFile(testPngPath, buildTestPngBuffer(320, 240, 0xee, 0xf2, 0xfa));
  await writeFile(testHeicPath, Buffer.from([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63]));

  // The button hands over to the system file picker straight away: no dialog in between
  await page.events();
  const chooserPromise = page.waitForFileChooser({ timeout: 5_000 });
  await page.click('[data-testid="library-upload-btn"]', { label: 'open the system file picker' });
  const chooser = await chooserPromise;
  recordCheck(checks, 'private-desktop-1440-upload-opens-file-picker', Boolean(chooser), {});

  const gridTopBeforeUpload = await page.evaluate(() =>
    Math.round(document.querySelector('[data-testid="library-masonry"]').getBoundingClientRect().top),
  );

  // Upload 1: brand-new PNG. Colour must rise over the blue-and-white picture while it goes up.
  await page.evaluate(() => {
    window.__SHIZUKU_LEVELS__ = new Set();
    const tick = () => {
      const item = document.querySelector('[data-testid="upload-queue-item"]');
      if (item) {
        window.__SHIZUKU_LEVELS__.add(getComputedStyle(item).getPropertyValue('--level').trim());
      }
      window.__SHIZUKU_LEVEL_RAF__ = requestAnimationFrame(tick);
    };
    tick();
  });
  await chooser.setFiles(testPngPath);
  await page.waitForFunction(
    () =>
      document.querySelector('[data-testid="upload-queue-item"]')?.getAttribute('data-upload-status') ===
      'uploaded',
    {},
    { timeout: 10_000 },
  );
  await page.waitForFunction(
    ({ expectedCount }) =>
      document.querySelectorAll('[data-testid^="library-card-"]').length === expectedCount,
    { expectedCount: countBeforeUpload + 1 },
    { timeout: 10_000 },
  );

  const waterLevels = await page.evaluate(() => {
    cancelAnimationFrame(window.__SHIZUKU_LEVEL_RAF__);
    return [...window.__SHIZUKU_LEVELS__];
  });
  recordCheck(
    checks,
    'private-desktop-1440-upload-colour-rises',
    waterLevels.length >= 2 && waterLevels.at(-1) === '100%',
    { waterLevels },
  );

  // Upload 2: exact same PNG -> deduplicated (count stays constant)
  await setFileInput(page, '[data-testid="upload-file-input"]', [testPngPath]);
  await page.waitForFunction(
    () => {
      const items = Array.from(document.querySelectorAll('[data-testid="upload-queue-item"]'));
      return items.length >= 2 && items[0]?.getAttribute('data-upload-status') === 'deduplicated';
    },
    {},
    { timeout: 10_000 },
  );

  // Upload 3: HEIC file -> clear friendly guidance (no silent failure, zero console error)
  await setFileInput(page, '[data-testid="upload-file-input"]', [testHeicPath]);
  await page.waitForFunction(
    () => {
      const items = Array.from(document.querySelectorAll('[data-testid="upload-queue-item"]'));
      return items.length >= 3 && items[0]?.getAttribute('data-upload-status') === 'error';
    },
    {},
    { timeout: 5_000 },
  );

  await page.waitForTimeout(200);
  const uploadSummary = await page.evaluate(() => {
    const queue = Array.from(document.querySelectorAll('[data-testid="upload-queue-item"]')).map(
      (el) => ({
        status: el.getAttribute('data-upload-status'),
        text: el.textContent?.trim() ?? '',
      }),
    );
    return {
      cardCountAfterUpload: document.querySelectorAll('[data-testid^="library-card-"]').length,
      queue,
    };
  });
  const uploadDiag = await collectDiagnostics(page);
  recordCheck(
    checks,
    'private-desktop-1440-upload-dedup-and-heic-guidance',
    uploadSummary.cardCountAfterUpload === countBeforeUpload + 1 &&
      uploadSummary.queue[0]?.status === 'error' &&
      uploadSummary.queue[0]?.text.includes('Android') &&
      uploadSummary.queue[1]?.status === 'deduplicated' &&
      uploadSummary.queue[2]?.status === 'uploaded' &&
      hasZeroErrors(uploadDiag),
    { countBeforeUpload, ...uploadSummary, ...uploadDiag },
  );
  // Uploads speak in one place only: a small card in the corner. No tray pushes the pictures down,
  // no toast repeats it, and nothing scrolls the page back to the top.
  const dock = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="upload-tray"]');
    const r = el?.getBoundingClientRect();
    return {
      gridTop: Math.round(document.querySelector('[data-testid="library-masonry"]').getBoundingClientRect().top),
      position: el ? getComputedStyle(el.parentElement).position : '',
      rightGap: r ? Math.round(window.innerWidth - r.right) : -1,
      bottomGap: r ? Math.round(window.innerHeight - r.bottom) : -1,
      width: r ? Math.round(r.width) : 0,
      toasts: document.querySelectorAll('[data-testid="toast"]').length,
    };
  });
  recordCheck(
    checks,
    'private-desktop-1440-upload-single-corner-dock',
    dock.gridTop === gridTopBeforeUpload &&
      dock.position === 'fixed' &&
      dock.rightGap >= 16 &&
      dock.rightGap <= 40 &&
      dock.bottomGap >= 16 &&
      dock.width <= 360 &&
      dock.toasts === 0,
    { gridTopBeforeUpload, ...dock },
  );
  screenshots.push(
    await capturePng(page, path.join(evidenceDir, 'desktop-1440-library-upload-tray.png')),
  );

  const uploadedMediaId = await page.evaluate(
    ({ prevIds }) => {
      const prevSet = new Set(prevIds);
      const ids = Array.from(document.querySelectorAll('[data-testid^="library-card-"]')).map(
        (el) => (el.getAttribute('data-testid') ?? '').replace('library-card-', ''),
      );
      return ids.find((id) => id && !prevSet.has(id)) ?? '';
    },
    { prevIds: idsBeforeUpload },
  );

  // A finished batch can be picked up in one click, so it can be filed, tagged or published together
  await page.click('[data-testid="upload-select-batch"]', { label: 'select the uploaded batch' });
  await page.waitForSelector('[data-testid="batch-selection-bar"]', {
    state: 'visible',
    timeout: 3_000,
  });
  const batchSelected = await page.evaluate(
    ({ id }) =>
      document.querySelector(`[data-testid="library-card-${id}"]`)?.getAttribute('data-selected'),
    { id: uploadedMediaId },
  );
  recordCheck(checks, 'private-desktop-1440-upload-select-batch', batchSelected === 'true', {
    uploadedMediaId,
    batchSelected,
  });
  await page.press('body', 'Escape');
  // The dock glides back down once the batch bar has gone; click it where it comes to rest
  await page.waitForFunction(
    () => !document.querySelector('[data-testid="batch-selection-bar"]'),
    {},
    { timeout: 3_000 },
  );
  await page.waitForTimeout(400);
  await page.click('[data-testid="upload-tray-clear"]', { label: 'put the upload tray away' });
  await page.waitForFunction(
    () =>
      !document.querySelector('[data-testid="upload-tray"]') &&
      !document.querySelector('[data-testid="batch-selection-bar"]'),
    {},
    { timeout: 3_000 },
  );

  // --- Mobile 390x844 ---
  await setViewport(page, { width: 390, height: 844, mobile: true });
  await page.events();
  await page.goto(`${webUrl}/library`);
  await waitForPageSettled(page, { requireImages: true, selector: '[data-testid="library-masonry"]' });

  const mobileLibInspect = await page.evaluate(() => {
    const sizeOf = (testId) => {
      const rect = document.querySelector(`[data-testid="${testId}"]`)?.getBoundingClientRect();
      return rect ? Math.round(Math.min(rect.width, rect.height)) : 0;
    };
    const firstRow = Array.from(
      document.querySelectorAll('[data-testid="library-masonry"] [data-masonry-item]'),
    ).map((el) => Math.round(el.getBoundingClientRect().top));
    return {
      sidebarVisible:
        getComputedStyle(document.querySelector('[data-testid="library-sidebar"]')).display !==
        'none',
      // Everything the old bottom bar offered is one thumb-sized tap away in the top bar
      drawerTarget: sizeOf('library-drawer-trigger'),
      uploadTarget: sizeOf('library-upload-btn'),
      filterTarget: sizeOf('library-filter-trigger'),
      picturesInFirstRow: firstRow.filter((top) => top === firstRow[0]).length,
    };
  });
  const mobileLibDiag = await collectDiagnostics(page);
  recordCheck(
    checks,
    'private-mobile-390-library-default',
    !mobileLibInspect.sidebarVisible &&
      mobileLibInspect.drawerTarget >= 44 &&
      mobileLibInspect.uploadTarget >= 44 &&
      mobileLibInspect.filterTarget >= 44 &&
      mobileLibInspect.picturesInFirstRow >= 1 &&
      mobileLibInspect.picturesInFirstRow <= 4 &&
      mobileLibDiag.scrollWidth <= mobileLibDiag.innerWidth &&
      mobileLibDiag.brokenImages.length === 0 &&
      hasZeroErrors(mobileLibDiag),
    { ...mobileLibInspect, ...mobileLibDiag },
  );
  screenshots.push(
    await capturePng(page, path.join(evidenceDir, 'mobile-390-library-default.png')),
  );

  // Open mobile solid #FFFFFF drawer and close via Esc
  await page.click('[data-testid="library-drawer-trigger"]', { label: 'open mobile library drawer' });
  await page.waitForSelector('[data-testid="library-mobile-drawer"]', {
    state: 'visible',
    timeout: 3_000,
  });
  await page.waitForTimeout(260);
  const drawerBg = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="library-mobile-drawer"]');
    return el ? getComputedStyle(el).backgroundColor : '';
  });
  await page.press('body', 'Escape');
  await page.waitForFunction(
    () => !document.querySelector('[data-testid="library-mobile-drawer"]'),
    {},
    { timeout: 3_000 },
  );
  recordCheck(checks, 'private-mobile-390-drawer-solid-and-esc', drawerBg === 'rgb(255, 255, 255)', {
    drawerBg,
  });

  await runMobileCollectionChecks({ page, cfg, checks, screenshots, helpers: layoutHelpers });
  await runMobileSettingsChecks({ page, cfg, checks, screenshots, helpers: layoutHelpers });

  // 7. T12 Full Admin Lifecycle (lightbox admin edit + R2 sync/revoke, batch ops, collection mgmt, trash, API tokens)
  await runAdminLifecycleChecks({
    page,
    cfg,
    checks,
    screenshots,
    collectDiagnostics,
    uploadedMediaId,
  });

  // Cleanly log out at the end of the private suite
  await page.fetch('/api/v1/auth/logout', { method: 'POST' });
}
