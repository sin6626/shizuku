import { writeFile } from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';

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

const DIAG_INIT_SCRIPT = `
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
      const imgs = Array.from(document.querySelectorAll('img'));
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
    const animations = document.getAnimations?.() ?? [];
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
    innerWidth: window.innerWidth,
    title: document.title,
    bodyBg: getComputedStyle(document.body).backgroundColor,
    brokenImages: Array.from(document.querySelectorAll('img'))
      .filter((img) => !img.complete || img.naturalWidth === 0)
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

export async function runPublicWallSuite({ page, cfg, checks, screenshots }) {
  await verifyDirectServerOgAnd404(cfg, checks);

  await page.cdp('egoAutomated.disable');
  await page.cdp('Page.enable');
  await page.cdp('Runtime.enable');
  await page.cdp('Network.enable');
  // Seeds reuse identical mock-S3 URLs (max-age=3600) across runs; stale profile cache would fake evidence.
  await page.cdp('Network.setCacheDisabled', { cacheDisabled: true });
  await page.cdp('Page.addScriptToEvaluateOnNewDocument', { source: DIAG_INIT_SCRIPT });

  const { webUrl, evidenceDir, seed } = cfg;
  const firstPublicId = seed.publicMediaIds[0];
  const firstPublicSlug = seed.publicCollectionSlugs[0];

  // --- Desktop 1440x900 ---
  await setViewport(page, { width: 1440, height: 900, mobile: false });

  // 1. Public wall `/` default + hover
  await page.events();
  await page.goto(`${webUrl}/`);
  await waitForPageSettled(page, { requireImages: true, selector: '[data-testid="public-masonry"]' });
  const homeDesktopDiag = await collectDiagnostics(page);
  const topbarHeight = await page.evaluate(() => {
    const bar = document.querySelector('[data-testid="public-topbar"] > div');
    return bar ? Math.round(bar.getBoundingClientRect().height) : 0;
  });
  recordCheck(
    checks,
    'desktop-1440-home-default',
    homeDesktopDiag.title.includes('Shizuku') &&
      homeDesktopDiag.bodyBg === 'rgb(255, 255, 255)' &&
      topbarHeight === 64 &&
      homeDesktopDiag.scrollWidth <= homeDesktopDiag.innerWidth &&
      homeDesktopDiag.brokenImages.length === 0 &&
      homeDesktopDiag.consoleErrors.length === 0 &&
      homeDesktopDiag.pageErrors.length === 0 &&
      homeDesktopDiag.serverErrors.length === 0 &&
      homeDesktopDiag.failedRequests.length === 0,
    { ...homeDesktopDiag, topbarHeight },
  );
  screenshots.push(await capturePng(page, path.join(evidenceDir, 'desktop-1440-home-default.png')));

  // Hover state on first public tile
  await page.hover(`[data-testid="media-tile-${firstPublicId}"]`, {
    label: 'hover first public masonry tile',
  });
  await page.waitForTimeout(250);
  screenshots.push(await capturePng(page, path.join(evidenceDir, 'desktop-1440-home-hover.png')));

  // 2. Public collection `/c/:slug`
  await page.events();
  await page.goto(`${webUrl}/c/${encodeURIComponent(firstPublicSlug)}`);
  await waitForPageSettled(page, { requireImages: true, selector: '[data-testid="public-collection-page"]' });
  const colDiag = await collectDiagnostics(page);
  recordCheck(
    checks,
    'desktop-1440-public-collection',
    colDiag.scrollWidth <= colDiag.innerWidth &&
      colDiag.brokenImages.length === 0 &&
      colDiag.consoleErrors.length === 0 &&
      colDiag.pageErrors.length === 0 &&
      colDiag.serverErrors.length === 0,
    colDiag,
  );

  // 3. Single public media `/m/:id`
  await page.events();
  await page.goto(`${webUrl}/m/${encodeURIComponent(firstPublicId)}`);
  await waitForPageSettled(page, { requireImages: true, selector: '[data-testid="media-detail-page"]' });
  const mediaDetailDiag = await collectDiagnostics(page);
  const mediaText = await page.evaluate(() => document.body.innerText);
  recordCheck(
    checks,
    'desktop-1440-public-media-detail',
    mediaDetailDiag.scrollWidth <= mediaDetailDiag.innerWidth &&
      mediaDetailDiag.brokenImages.length === 0 &&
      !mediaText.includes(seed.privateSecretNote) &&
      mediaDetailDiag.consoleErrors.length === 0 &&
      mediaDetailDiag.pageErrors.length === 0 &&
      mediaDetailDiag.serverErrors.length === 0,
    mediaDetailDiag,
  );
  screenshots.push(await capturePng(page, path.join(evidenceDir, 'desktop-1440-media-detail.png')));

  // 4. Unauthenticated `/library` redirects cleanly to `/login`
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
      loginDiag.consoleErrors.length === 0 &&
      loginDiag.pageErrors.length === 0 &&
      loginDiag.serverErrors.length === 0,
    { loginUrl, ...loginDiag },
  );
  screenshots.push(await capturePng(page, path.join(evidenceDir, 'desktop-1440-login-default.png')));

  // 5. Authenticate via `/login` and verify `/library`, `/library/collections/:slug`, `/library/settings`
  await page.events();
  await page.fill('#admin-password', seed.adminPassword);
  await page.click('[data-testid="login-submit-btn"]', { label: 'submit admin login' });
  await page.waitForSelector('[data-testid="library-page"]', { state: 'visible', timeout: 10_000 });
  await page.mouse.move(8, 8, { label: 'reset pointer to neutral corner' });
  await waitForPageSettled(page, { requireImages: true });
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
      libDiag.consoleErrors.length === 0 &&
      libDiag.pageErrors.length === 0 &&
      libDiag.serverErrors.length === 0,
    { sidebarWidth, ...libDiag },
  );
  screenshots.push(await capturePng(page, path.join(evidenceDir, 'desktop-1440-library-default.png')));

  await page.events();
  await page.goto(`${webUrl}/library/collections/${encodeURIComponent(firstPublicSlug)}`);
  await waitForPageSettled(page, { requireImages: true, selector: '[data-testid="library-collection-page"]' });
  const libColDiag = await collectDiagnostics(page);
  recordCheck(
    checks,
    'desktop-1440-library-collection',
    libColDiag.scrollWidth <= libColDiag.innerWidth &&
      libColDiag.consoleErrors.length === 0 &&
      libColDiag.pageErrors.length === 0 &&
      libColDiag.serverErrors.length === 0,
    libColDiag,
  );

  await page.events();
  await page.goto(`${webUrl}/library/settings`);
  await waitForPageSettled(page, { requireImages: false, selector: '[data-testid="library-settings-page"]' });
  const libSettingsDiag = await collectDiagnostics(page);
  recordCheck(
    checks,
    'desktop-1440-library-settings',
    libSettingsDiag.scrollWidth <= libSettingsDiag.innerWidth &&
      libSettingsDiag.consoleErrors.length === 0 &&
      libSettingsDiag.pageErrors.length === 0 &&
      libSettingsDiag.serverErrors.length === 0,
    libSettingsDiag,
  );

  // Logout before mobile guest viewport sweep
  await page.fetch('/api/v1/auth/logout', { method: 'POST' });

  // --- Mobile 390x844 ---
  await setViewport(page, { width: 390, height: 844, mobile: true });

  await page.events();
  await page.goto(`${webUrl}/`);
  await waitForPageSettled(page, { requireImages: true, selector: '[data-testid="public-masonry"]' });
  const homeMobileDiag = await collectDiagnostics(page);
  recordCheck(
    checks,
    'mobile-390-home-default',
    homeMobileDiag.scrollWidth <= homeMobileDiag.innerWidth &&
      homeMobileDiag.brokenImages.length === 0 &&
      homeMobileDiag.consoleErrors.length === 0 &&
      homeMobileDiag.pageErrors.length === 0 &&
      homeMobileDiag.serverErrors.length === 0 &&
      homeMobileDiag.failedRequests.length === 0,
    homeMobileDiag,
  );
  screenshots.push(await capturePng(page, path.join(evidenceDir, 'mobile-390-home-default.png')));

  await page.events();
  await page.goto(`${webUrl}/login`);
  await waitForPageSettled(page, { requireImages: false, selector: '[data-testid="login-page"]' });
  const loginMobileDiag = await collectDiagnostics(page);
  recordCheck(
    checks,
    'mobile-390-login-default',
    loginMobileDiag.scrollWidth <= loginMobileDiag.innerWidth &&
      loginMobileDiag.consoleErrors.length === 0 &&
      loginMobileDiag.pageErrors.length === 0 &&
      loginMobileDiag.serverErrors.length === 0,
    loginMobileDiag,
  );
  screenshots.push(await capturePng(page, path.join(evidenceDir, 'mobile-390-login-default.png')));
}
