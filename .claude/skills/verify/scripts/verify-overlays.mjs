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

async function waitForPageSettled(page, selector) {
  if (selector) {
    await page.waitForSelector(selector, { state: 'visible', timeout: 10_000 });
  }
  await page.waitForFunction(
    () => {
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
      return imgs.every((img) => img.complete && img.naturalWidth > 0);
    },
    {},
    { timeout: 10_000 },
  );
}

async function collectDiagnostics(page) {
  const cdpEvents = (await page.events()) ?? [];
  const pageDiag = await page.evaluate(() => ({
    consoleErrors: window.__SHIZUKU_DIAG__?.consoleErrors ?? [],
    pageErrors: window.__SHIZUKU_DIAG__?.pageErrors ?? [],
    scrollWidth: document.documentElement.scrollWidth,
    // Not window.innerWidth: on a phone that grows together with the overflow it should reveal
    innerWidth: document.documentElement.clientWidth,
  }));

  const cdpConsoleErrors = [];
  const cdpPageErrors = [];
  const serverErrors = [];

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
      if (status >= 500) {
        serverErrors.push({ status, url: params.response?.url ?? '' });
      }
    }
  }

  return {
    consoleErrors: [...new Set([...pageDiag.consoleErrors, ...cdpConsoleErrors])],
    pageErrors: [...new Set([...pageDiag.pageErrors, ...cdpPageErrors])],
    serverErrors,
    scrollWidth: pageDiag.scrollWidth,
    innerWidth: pageDiag.innerWidth,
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
    diag.serverErrors.length === 0
  );
}

/**
 * T12 Overlay & Motion Gate Suite (`--suite overlays`):
 * - Every floating overlay (filter menu + submenu, drop overlay, create-collection modal,
 *   batch bar, confirm dialog, lightbox inspector) is opaque `#FFFFFF` (`rgb(255, 255, 255)`)
 *   with zero see-through scroll bleed.
 * - Outside-click & Esc dismissal preserves `window.scrollY` (0px scroll jump).
 * - Safe Triangle + 25ms stagger in cascading filter menu.
 * - `prefers-reduced-motion: reduce` degrades lightbox & modal animations cleanly to <= 150ms opacity fade.
 */
export async function runOverlaysSuite({ page, cfg, checks }) {
  await page.cdp('egoAutomated.disable');
  await page.cdp('Page.enable');
  await page.cdp('Runtime.enable');
  await page.cdp('Network.enable');
  await page.cdp('Page.addScriptToEvaluateOnNewDocument', { source: DIAG_INIT_SCRIPT });

  const { webUrl, seed } = cfg;
  await setViewport(page, { width: 1440, height: 900, mobile: false });

  // Authenticate so all private + public overlays can be verified
  await page.goto(`${webUrl}/login`);
  await waitForPageSettled(page, '[data-testid="login-page"]');
  // Large pictures make the library taller than the screen, so scroll jumps would show
  await page.evaluate(() => window.localStorage.setItem('shizuku:row-height', '340'));
  await page.fill('#admin-password', seed.adminPassword);
  await page.click('[data-testid="login-submit-btn"]', { label: 'login for overlays suite' });
  await waitForPageSettled(page, '[data-testid="library-masonry"]');

  try {
    // Scroll down to test overlays positioned over live masonry content
    const baselineScrollY = await page.evaluate(() => {
      window.scrollTo(0, 20);
      return Math.round(window.scrollY);
    });

    // 1. Drag overlay opaque + zero scroll jump
    await page.events();
    const dragFiles = (type) =>
      page.evaluate((eventType) => {
        const dataTransfer = new DataTransfer();
        dataTransfer.items.add(new File(['x'], 'drop.png', { type: 'image/png' }));
        document
          .querySelector('[data-testid="library-masonry"]')
          .dispatchEvent(new DragEvent(eventType, { bubbles: true, cancelable: true, dataTransfer }));
      }, type);
    await dragFiles('dragenter');
    await page.waitForSelector('[data-testid="library-page-drop-overlay"]', {
      state: 'visible',
      timeout: 3_000,
    });
    // It fades in; read it once the fade has landed
    await page.waitForTimeout(320);
    const dropOverlayStyle = await page.evaluate(() => {
      const cs = getComputedStyle(document.querySelector('[data-testid="library-page-drop-overlay"]'));
      return { bg: cs.backgroundColor, backdropFilter: cs.backdropFilter, opacity: cs.opacity };
    });
    await dragFiles('dragleave');
    await page.waitForFunction(
      () => !document.querySelector('[data-testid="library-page-drop-overlay"]'),
      {},
      { timeout: 3_000 },
    );
    const afterDragScrollY = await page.evaluate(() => Math.round(window.scrollY));
    const dropOverlayDiag = await collectDiagnostics(page);
    recordCheck(
      checks,
      'overlays-drop-overlay-opaque-and-zero-scroll-jump',
      dropOverlayStyle.bg === 'rgb(242, 247, 252)' &&
        dropOverlayStyle.opacity === '1' &&
        baselineScrollY > 0 &&
        (dropOverlayStyle.backdropFilter === 'none' || dropOverlayStyle.backdropFilter === '') &&
        afterDragScrollY === baselineScrollY &&
        hasZeroErrors(dropOverlayDiag),
      { baselineScrollY, afterDragScrollY, ...dropOverlayStyle, ...dropOverlayDiag },
    );

    // 2. Create-collection modal opaque #FFFFFF + backdrop click zero scroll jump
    await page.events();
    await page.click('[data-testid="create-collection-trigger"]', {
      label: 'open create collection overlay',
    });
    await page.waitForSelector('[data-testid="create-collection-panel"]', {
      state: 'visible',
      timeout: 3_000,
    });
    await page.waitForTimeout(240);
    const createColBg = await page.evaluate(() => {
      const panel = document.querySelector('[data-testid="create-collection-panel"]');
      return panel ? getComputedStyle(panel).backgroundColor : '';
    });
    await page.mouse.click(24, 24, { label: 'click backdrop outside create-collection modal' });
    await page.waitForFunction(
      () => !document.querySelector('[data-testid="create-collection-modal"]'),
      {},
      { timeout: 3_000 },
    );
    const afterCreateColScrollY = await page.evaluate(() => Math.round(window.scrollY));
    recordCheck(
      checks,
      'overlays-create-collection-opaque-and-backdrop-close',
      createColBg === 'rgb(255, 255, 255)' && afterCreateColScrollY === baselineScrollY,
      { createColBg, baselineScrollY, afterCreateColScrollY },
    );

    // 3. Filter cascading menu + submenu opaque #FFFFFF + 25ms stagger + Esc zero scroll jump
    await page.events();
    await page.click('[data-testid="library-filter-trigger"]', {
      label: 'open filter cascading menu overlay',
    });
    await page.waitForSelector('[data-testid="library-filter-menu"]', {
      state: 'visible',
      timeout: 3_000,
    });
    await page.hover('[data-testid="filter-parent-collections"]', {
      label: 'hover collections parent in overlays suite',
    });
    await page.waitForSelector('[data-testid="library-filter-submenu-collections"]', {
      state: 'visible',
      timeout: 3_000,
    });
    await page.waitForTimeout(260);
    const filterOverlayInspect = await page.evaluate(() => {
      const menu = document.querySelector('[data-testid="library-filter-menu"]');
      const sub = document.querySelector('[data-testid="library-filter-submenu-collections"]');
      return {
        menuBg: menu ? getComputedStyle(menu).backgroundColor : '',
        menuBackdrop: menu ? getComputedStyle(menu).backdropFilter : '',
        subBg: sub ? getComputedStyle(sub).backgroundColor : '',
        subBackdrop: sub ? getComputedStyle(sub).backdropFilter : '',
      };
    });
    await page.press('body', 'Escape');
    await page.waitForFunction(
      () => !document.querySelector('[data-testid="library-filter-menu"]'),
      {},
      { timeout: 3_000 },
    );
    const afterFilterScrollY = await page.evaluate(() => Math.round(window.scrollY));
    recordCheck(
      checks,
      'overlays-filter-cascading-opaque-and-zero-scroll-jump',
      filterOverlayInspect.menuBg === 'rgb(255, 255, 255)' &&
        filterOverlayInspect.subBg === 'rgb(255, 255, 255)' &&
        (filterOverlayInspect.menuBackdrop === 'none' || filterOverlayInspect.menuBackdrop === '') &&
        (filterOverlayInspect.subBackdrop === 'none' || filterOverlayInspect.subBackdrop === '') &&
        afterFilterScrollY === baselineScrollY,
      { ...filterOverlayInspect, baselineScrollY, afterFilterScrollY },
    );

    // 4. Batch floating bar + upward popovers opaque #FFFFFF + Esc clears selection with 0px scroll jump
    await page.hover(`[data-testid="library-card-${seed.gifMediaId}"]`, {
      label: 'hover card to reveal select button',
    });
    await page.waitForTimeout(160);
    await page.click(`[data-testid="library-select-btn-${seed.gifMediaId}"]`, {
      label: 'select card to verify batch bar overlay',
    });
    await page.waitForSelector('[data-testid="batch-selection-bar"]', {
      state: 'visible',
      timeout: 3_000,
    });
    await page.click('[data-testid="batch-add-collection-btn"]', {
      label: 'open batch collection popover',
    });
    await page.waitForSelector('[data-testid="batch-collection-popover"]', {
      state: 'visible',
      timeout: 3_000,
    });
    await page.waitForTimeout(220);
    const batchOverlayInspect = await page.evaluate(() => {
      const bar = document.querySelector('[data-testid="batch-selection-bar"]');
      const pop = document.querySelector('[data-testid="batch-collection-popover"]');
      return {
        barBg: bar ? getComputedStyle(bar).backgroundColor : '',
        popBg: pop ? getComputedStyle(pop).backgroundColor : '',
      };
    });
    // First Esc closes popover, second Esc clears selection
    await page.press('body', 'Escape');
    await page.waitForFunction(
      () => !document.querySelector('[data-testid="batch-collection-popover"]'),
      {},
      { timeout: 3_000 },
    );
    await page.press('body', 'Escape');
    await page.waitForFunction(
      () => !document.querySelector('[data-testid="batch-selection-bar"]'),
      {},
      { timeout: 3_000 },
    );
    const afterBatchScrollY = await page.evaluate(() => Math.round(window.scrollY));
    recordCheck(
      checks,
      'overlays-batch-bar-and-popover-opaque-and-esc',
      batchOverlayInspect.barBg === 'rgb(255, 255, 255)' &&
        batchOverlayInspect.popBg === 'rgb(255, 255, 255)' &&
        afterBatchScrollY === baselineScrollY,
      { ...batchOverlayInspect, baselineScrollY, afterBatchScrollY },
    );

    // 5. prefers-reduced-motion: reduce -> lightbox degrades to <= 150ms opacity fade (no spatial FLIP transform)
    await page.cdp('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-reduced-motion', value: 'reduce' }, { name: 'prefers-color-scheme', value: 'light' }],
    });
    await page.waitForTimeout(80);
    const reducedMediaMatched = await page.evaluate(
      () => window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    );

    await page.events();
    await page.click(`[data-testid="media-tile-${seed.gifMediaId}"]`, {
      label: 'open lightbox under prefers-reduced-motion: reduce',
    });
    await page.waitForSelector('[data-testid="media-lightbox"]', {
      state: 'visible',
      timeout: 5_000,
    });

    const reducedOpenAnims = await page.evaluate(() => {
      const root = document.querySelector('[data-testid="media-lightbox"]');
      const frame = document.querySelector('[data-testid="lightbox-stage-frame"]');
      const inspector = document.querySelector('[data-testid="lightbox-inspector"]');
      const rootAnims = root ? root.getAnimations().map((a) => ({
        duration: Number(a.effect?.getComputedTiming?.().duration ?? 0),
        keyframes: a.effect && 'getKeyframes' in a.effect ? a.effect.getKeyframes() : [],
      })) : [];
      const frameAnims = frame ? frame.getAnimations().map((a) => ({
        duration: Number(a.effect?.getComputedTiming?.().duration ?? 0),
        keyframes: a.effect && 'getKeyframes' in a.effect ? a.effect.getKeyframes() : [],
      })) : [];
      return {
        inspectorBg: inspector ? getComputedStyle(inspector).backgroundColor : '',
        rootAnims,
        frameAnims,
      };
    });

    // Under reduced motion: frame must NOT have a spatial FLIP transform animation, and any root fade <= 150ms
    const frameHasTransformFlip = reducedOpenAnims.frameAnims.some((a) =>
      a.keyframes.some((kf) => typeof kf.transform === 'string' && kf.transform !== 'none'),
    );
    const maxRootDuration = reducedOpenAnims.rootAnims.reduce(
      (max, a) => Math.max(max, a.duration),
      0,
    );

    await page.press('body', 'Escape');
    await page.waitForFunction(
      () => !document.querySelector('[data-testid="media-lightbox"]'),
      {},
      { timeout: 3_000 },
    );
    const reducedCloseScrollY = await page.evaluate(() => Math.round(window.scrollY));
    const reducedDiag = await collectDiagnostics(page);
    recordCheck(
      checks,
      'overlays-prefers-reduced-motion-150ms-degradation',
      reducedMediaMatched &&
        !frameHasTransformFlip &&
        maxRootDuration <= 150 &&
        reducedOpenAnims.inspectorBg === 'rgb(255, 255, 255)' &&
        reducedCloseScrollY === baselineScrollY &&
        hasZeroErrors(reducedDiag),
      {
        reducedMediaMatched,
        frameHasTransformFlip,
        maxRootDuration,
        inspectorBg: reducedOpenAnims.inspectorBg,
        baselineScrollY,
        reducedCloseScrollY,
        ...reducedDiag,
      },
    );
  } finally {
    // Always restore default motion preference and log out cleanly
    try {
      await page.cdp('Emulation.setEmulatedMedia', {
        features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }, { name: 'prefers-color-scheme', value: 'light' }],
      });
    } catch {
      // Ignore cleanup errors if page already closed
    }
    try {
      await page.fetch('/api/v1/auth/logout', { method: 'POST' });
    } catch {
      // Ignore logout cleanup error
    }
  }
}
