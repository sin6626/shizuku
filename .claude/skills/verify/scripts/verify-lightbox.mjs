import path from 'node:path';

export async function runDesktopLightboxChecks({ page, cfg, checks, screenshots, helpers }) {
  const { evidenceDir, seed } = cfg;
  const { capturePng, collectDiagnostics, hasZeroErrors, recordCheck, waitForPageSettled } =
    helpers;

  const gifMediaId = seed.gifMediaId;
  const secondMediaId = '01JSHIZUKUPUB0000000000006';
  const targetInterruptId = seed.publicSearchExpectedId;
  const totalPublicCount = seed.publicMediaIds.length;

  // Scroll wall down before opening and record exact clientWidth + source tile rects (for 0px-shift FLIP proof)
  const beforeState = await page.evaluate(
    ({ firstId, secondId, interruptId }) => {
      window.scrollTo(0, 100);
      const readRect = (id) => {
        const el = document.querySelector(`[data-testid="media-tile-${id}"]`);
        if (!el) {
          return null;
        }
        const r = el.getBoundingClientRect();
        return { left: r.left, top: r.top, width: r.width, height: r.height };
      };
      return {
        scrollBefore: Math.round(window.scrollY),
        clientWidthBefore: document.documentElement.clientWidth,
        bodyClientWidthBefore: document.body.clientWidth,
        firstRectBefore: readRect(firstId),
        secondRectBefore: readRect(secondId),
        interruptRectBefore: readRect(interruptId),
      };
    },
    { firstId: gifMediaId, secondId: secondMediaId, interruptId: targetInterruptId },
  );
  const {
    scrollBefore,
    clientWidthBefore,
    bodyClientWidthBefore,
    firstRectBefore,
    secondRectBefore,
    interruptRectBefore,
  } = beforeState;

  const maxRectDiff = (a, b) => {
    if (!a || !b) {
      return 999;
    }
    return Math.max(
      Math.abs(a.left - b.left),
      Math.abs(a.top - b.top),
      Math.abs(a.width - b.width),
      Math.abs(a.height - b.height),
    );
  };

  // 1. Open modal lightbox from masonry tile & probe real FLIP opening animation + 0px resting alignment
  await page.events();
  await page.evaluate(() => {
    const probe = {
      active: true,
      frames: 0,
      nonIdentityTransforms: [],
      runningAnimCount: 0,
      rafId: 0,
    };
    const isIdentity = (v) => !v || v === 'none' || v === 'matrix(1, 0, 0, 1, 0, 0)';
    const startedAt = performance.now();

    const tick = () => {
      if (!probe.active || performance.now() - startedAt > 3000) {
        return;
      }
      probe.frames += 1;
      const frameEl = document.querySelector('[data-testid="lightbox-stage-frame"]');
      if (frameEl) {
        const transform = getComputedStyle(frameEl).transform;
        if (!isIdentity(transform) && probe.nonIdentityTransforms.length < 24) {
          probe.nonIdentityTransforms.push(transform);
        }
        const running = (frameEl.getAnimations?.() ?? []).filter(
          (anim) => anim.playState === 'running',
        );
        if (running.length > 0) {
          probe.runningAnimCount += running.length;
        }
      }
      probe.rafId = requestAnimationFrame(tick);
    };

    window.__SHIZUKU_LIGHTBOX_PROBE__ = probe;
    probe.rafId = requestAnimationFrame(tick);
  });

  await page.click(`[data-testid="media-tile-${gifMediaId}"]`, {
    label: 'open desktop FLIP lightbox from GIF tile',
  });
  await page.waitForSelector('[data-testid="media-lightbox"]', {
    state: 'visible',
    timeout: 5_000,
  });
  await waitForPageSettled(page, {
    requireImages: true,
    selector: '[data-testid="lightbox-display-image"]',
  });

  const openInspect = await page.evaluate(({ secondId }) => {
    const probe = window.__SHIZUKU_LIGHTBOX_PROBE__;
    if (probe) {
      probe.active = false;
      if (probe.rafId) {
        cancelAnimationFrame(probe.rafId);
      }
    }
    const frameEl = document.querySelector('[data-testid="lightbox-stage-frame"]');
    const imgEl = document.querySelector('[data-testid="lightbox-display-image"]');
    const inspectorEl = document.querySelector('[data-testid="lightbox-inspector"]');
    const titleEl = document.querySelector('[data-testid="lightbox-title"]');
    const metaEl = document.querySelector('[data-testid="lightbox-tech-meta"]');
    const counterEl = document.querySelector('[data-testid="lightbox-counter-pill"]');
    const secondTile = document.querySelector(`[data-testid="media-tile-${secondId}"]`);

    const frameRect = frameEl?.getBoundingClientRect();
    const imgRect = imgEl?.getBoundingClientRect();
    const secondTileRect = secondTile?.getBoundingClientRect();
    const finalTransform = frameEl ? getComputedStyle(frameEl).transform : 'none';

    return {
      clientWidthOpen: document.documentElement.clientWidth,
      bodyClientWidthOpen: document.body.clientWidth,
      secondRectOpen: secondTileRect
        ? {
            left: secondTileRect.left,
            top: secondTileRect.top,
            width: secondTileRect.width,
            height: secondTileRect.height,
          }
        : null,
      nonIdentityTransformCount: probe?.nonIdentityTransforms?.length ?? 0,
      sampleTransforms: (probe?.nonIdentityTransforms ?? []).slice(0, 5),
      runningAnimCount: probe?.runningAnimCount ?? 0,
      finalTransform,
      frameDeltaLeft: frameRect && imgRect ? Math.abs(frameRect.left - imgRect.left) : 999,
      frameDeltaTop: frameRect && imgRect ? Math.abs(frameRect.top - imgRect.top) : 999,
      frameDeltaWidth: frameRect && imgRect ? Math.abs(frameRect.width - imgRect.width) : 999,
      frameDeltaHeight: frameRect && imgRect ? Math.abs(frameRect.height - imgRect.height) : 999,
      inspectorWidth: inspectorEl ? Math.round(inspectorEl.getBoundingClientRect().width) : 0,
      inspectorBg: inspectorEl ? getComputedStyle(inspectorEl).backgroundColor : '',
      titleText: titleEl?.textContent?.trim() ?? '',
      metaText: metaEl?.textContent?.trim() ?? '',
      counterText: counterEl?.textContent?.trim() ?? '',
      bodyText: document.body.innerText,
    };
  }, { secondId: secondMediaId });
  const openDiag = await collectDiagnostics(page);
  const bgTileShiftWhileOpen = maxRectDiff(openInspect.secondRectOpen, secondRectBefore);

  recordCheck(
    checks,
    'desktop-1440-lightbox-flip-open-and-meta',
    openInspect.bodyClientWidthOpen === bodyClientWidthBefore &&
      bgTileShiftWhileOpen <= 0.5 &&
      (openInspect.nonIdentityTransformCount > 0 || openInspect.runningAnimCount > 0) &&
      (openInspect.finalTransform === 'none' ||
        openInspect.finalTransform === 'matrix(1, 0, 0, 1, 0, 0)') &&
      openInspect.frameDeltaLeft <= 1 &&
      openInspect.frameDeltaTop <= 1 &&
      openInspect.frameDeltaWidth <= 1 &&
      openInspect.frameDeltaHeight <= 1 &&
      openInspect.inspectorWidth === 340 &&
      openInspect.inspectorBg === 'rgb(255, 255, 255)' &&
      openInspect.titleText === 'Cobalt Pulse Loop' &&
      openInspect.metaText.includes('800 × 600') &&
      openInspect.metaText.includes('GIF') &&
      /(KB|B|MB)/.test(openInspect.metaText) &&
      openInspect.counterText.includes(`1 / ${totalPublicCount}`) &&
      !openInspect.bodyText.includes(seed.privateSecretNote) &&
      !openInspect.bodyText.includes(seed.privateSecretOcr) &&
      openDiag.scrollWidth <= openDiag.innerWidth &&
      openDiag.brokenImages.length === 0 &&
      hasZeroErrors(openDiag),
    {
      clientWidthBefore,
      clientWidthOpen: openInspect.clientWidthOpen,
      bodyClientWidthBefore,
      bodyClientWidthOpen: openInspect.bodyClientWidthOpen,
      bgTileShiftWhileOpen,
      nonIdentityTransformCount: openInspect.nonIdentityTransformCount,
      sampleTransforms: openInspect.sampleTransforms,
      runningAnimCount: openInspect.runningAnimCount,
      finalTransform: openInspect.finalTransform,
      frameDelta: {
        left: openInspect.frameDeltaLeft,
        top: openInspect.frameDeltaTop,
        width: openInspect.frameDeltaWidth,
        height: openInspect.frameDeltaHeight,
      },
      inspectorWidth: openInspect.inspectorWidth,
      inspectorBg: openInspect.inspectorBg,
      titleText: openInspect.titleText,
      metaText: openInspect.metaText,
      counterText: openInspect.counterText,
      ...openDiag,
    },
  );
  screenshots.push(await capturePng(page, path.join(evidenceDir, 'desktop-1440-lightbox.png')));

  // 1b. The room takes a light blue shadow of the picture, only the active thumbnail has colour,
  //     the palette is read from the picture, and the information panel folds away and comes back
  await page.waitForFunction(
    () => document.querySelectorAll('[data-testid="lightbox-palette"] button').length >= 2,
    {},
    { timeout: 5_000 },
  );
  const readRoom = () =>
    page.evaluate(() => {
      const strip = document.querySelector('[data-testid="lightbox-filmstrip"]');
      const frame = document.querySelector('[data-testid="lightbox-stage-frame"]');
      return {
        info: document.querySelector('[data-testid="media-lightbox"]').dataset.info,
        inspectorVisible:
          getComputedStyle(document.querySelector('[data-testid="lightbox-inspector"]'))
            .visibility === 'visible',
        backdropBase: getComputedStyle(document.querySelector('[data-testid="lightbox-backdrop"]'))
          .backgroundColor,
        thumbnails: strip.querySelectorAll('img').length,
        colouredThumbnails: strip.querySelectorAll('img:not(.sz-mono)').length,
        palette: Array.from(
          document.querySelectorAll('[data-testid="lightbox-palette"] button'),
        ).map((el) => el.title),
        frameCentre: Math.round(
          frame.getBoundingClientRect().left + frame.getBoundingClientRect().width / 2,
        ),
      };
    });
  const roomOpen = await readRoom();
  await page.press('body', 'i');
  await page.waitForTimeout(400);
  const roomFolded = await readRoom();
  await page.press('body', 'i');
  await page.waitForTimeout(400);
  const roomRestored = await readRoom();
  recordCheck(
    checks,
    'desktop-1440-lightbox-room-filmstrip-palette-and-info',
    roomOpen.backdropBase === 'rgb(255, 255, 255)' &&
      roomOpen.thumbnails === totalPublicCount &&
      roomOpen.colouredThumbnails === 1 &&
      roomOpen.palette.length <= 5 &&
      roomOpen.palette.every((hex) => /^#[0-9A-F]{6}$/.test(hex)) &&
      roomOpen.inspectorVisible &&
      roomFolded.info === 'false' &&
      !roomFolded.inspectorVisible &&
      roomFolded.frameCentre - roomOpen.frameCentre > 100 &&
      roomRestored.inspectorVisible &&
      roomRestored.frameCentre === roomOpen.frameCentre,
    { roomOpen, roomFolded, roomRestored },
  );

  // 1c. A click zooms towards the pointer, a second click puts the picture back
  await page.click('[data-testid="lightbox-stage-frame"]', { label: 'zoom into the picture' });
  await page.waitForTimeout(320);
  const zoomedIn = await page.evaluate(
    () => document.querySelector('[data-testid="lightbox-stage-frame"]').dataset.zoom,
  );
  await page.click('[data-testid="lightbox-stage-frame"]', { label: 'zoom back out' });
  await page.waitForTimeout(320);
  const zoomedOut = await page.evaluate(
    () => document.querySelector('[data-testid="lightbox-stage-frame"]').dataset.zoom,
  );
  recordCheck(
    checks,
    'desktop-1440-lightbox-click-zoom',
    Number(zoomedIn) >= 1.6 && zoomedOut === '1.00',
    { zoomedIn, zoomedOut },
  );

  // 2. Keyboard ArrowRight switches to next item and syncs URL + inspector metadata
  await page.events();
  await page.press('body', 'ArrowRight');
  await page.waitForFunction(
    ({ expectedId }) =>
      document
        .querySelector('[data-testid="media-lightbox"]')
        ?.getAttribute('data-active-media-id') === expectedId,
    { expectedId: secondMediaId },
    { timeout: 5_000 },
  );
  await waitForPageSettled(page, { requireImages: true });
  const nextInspect = await page.evaluate(() => ({
    pathname: window.location.pathname,
    titleText: document.querySelector('[data-testid="lightbox-title"]')?.textContent?.trim() ?? '',
    metaText:
      document.querySelector('[data-testid="lightbox-tech-meta"]')?.textContent?.trim() ?? '',
    counterText:
      document.querySelector('[data-testid="lightbox-counter-pill"]')?.textContent?.trim() ?? '',
  }));
  const nextDiag = await collectDiagnostics(page);
  recordCheck(
    checks,
    'desktop-1440-lightbox-keyboard-next',
    nextInspect.pathname === `/m/${secondMediaId}` &&
      nextInspect.titleText === 'Gallery Atrium' &&
      nextInspect.metaText.includes('920 × 1320') &&
      nextInspect.counterText.includes(`2 / ${totalPublicCount}`) &&
      hasZeroErrors(nextDiag),
    { ...nextInspect, ...nextDiag },
  );

  // 3. Copy display image via CORS fetch -> PNG ClipboardItem (zero CORS / clipboard errors)
  await page.events();
  await page.click('[data-testid="lightbox-copy-image-btn"]', {
    label: 'copy display image via CORS fetch',
  });
  await page.waitForFunction(
    () => {
      const state = document
        .querySelector('[data-testid="lightbox-copy-image-btn"]')
        ?.getAttribute('data-copy-state');
      return state === 'copied' || state === 'error';
    },
    {},
    { timeout: 5_000 },
  );
  const copyCdpEvents = (await page.events()) ?? [];
  const corsMockResponses = copyCdpEvents
    .filter(
      (evt) =>
        evt?.method === 'Network.responseReceived' &&
        String(evt?.params?.response?.url ?? '').includes('/_mock-s3/public/'),
    )
    .map((evt) => {
      const headers = evt.params.response.headers ?? {};
      const acao = headers['access-control-allow-origin'] ?? headers['Access-Control-Allow-Origin'];
      return {
        url: evt.params.response.url,
        status: evt.params.response.status,
        acao: acao ?? null,
      };
    });

  const copyImgState = await page.evaluate(() => ({
    state:
      document
        .querySelector('[data-testid="lightbox-copy-image-btn"]')
        ?.getAttribute('data-copy-state') ?? '',
    errorText:
      document.querySelector('[data-testid="lightbox-action-error"]')?.textContent?.trim() ?? null,
    consoleErrors: window.__SHIZUKU_DIAG__?.consoleErrors ?? [],
    pageErrors: window.__SHIZUKU_DIAG__?.pageErrors ?? [],
  }));
  const hasCorsSuccessResponse = corsMockResponses.some(
    (entry) => entry.status === 200 && Boolean(entry.acao),
  );
  recordCheck(
    checks,
    'desktop-1440-lightbox-cors-copy-image',
    copyImgState.state === 'copied' &&
      copyImgState.errorText === null &&
      hasCorsSuccessResponse &&
      copyImgState.consoleErrors.length === 0 &&
      copyImgState.pageErrors.length === 0,
    { ...copyImgState, corsMockResponses },
  );

  // 4. Esc closes lightbox cleanly, restores focus to the active tile, and preserves scrollY
  await page.events();
  await page.press('body', 'Escape');
  await page.waitForFunction(
    () => !document.querySelector('[data-testid="media-lightbox"]'),
    {},
    { timeout: 5_000 },
  );
  await page.waitForTimeout(80);
  const closeInspect = await page.evaluate(({ secondId }) => {
    const tile = document.querySelector(`[data-testid="media-tile-${secondId}"]`);
    const rect = tile?.getBoundingClientRect();
    return {
      pathname: window.location.pathname,
      activeTestId: document.activeElement?.getAttribute('data-testid') ?? '',
      scrollY: Math.round(window.scrollY),
      clientWidthAfter: document.documentElement.clientWidth,
      bodyClientWidthAfter: document.body.clientWidth,
      secondRectAfter: rect
        ? { left: rect.left, top: rect.top, width: rect.width, height: rect.height }
        : null,
    };
  }, { secondId: secondMediaId });
  const closeDiag = await collectDiagnostics(page);
  const closeTileRectShift = maxRectDiff(closeInspect.secondRectAfter, secondRectBefore);
  recordCheck(
    checks,
    'desktop-1440-lightbox-esc-close-focus-scroll',
    scrollBefore > 0 &&
      closeInspect.clientWidthAfter === clientWidthBefore &&
      closeInspect.bodyClientWidthAfter === bodyClientWidthBefore &&
      closeTileRectShift <= 0.5 &&
      closeInspect.pathname === '/' &&
      closeInspect.activeTestId === `media-tile-${secondMediaId}` &&
      closeInspect.scrollY === scrollBefore &&
      hasZeroErrors(closeDiag),
    {
      scrollBefore,
      clientWidthBefore,
      bodyClientWidthBefore,
      closeTileRectShift,
      ...closeInspect,
      ...closeDiag,
    },
  );

  // 4b. Pressing Space on focused Back button closes lightbox cleanly, restores focus, and keeps 0px rect shift
  await page.events();
  await page.click(`[data-testid="media-tile-${gifMediaId}"]`, {
    label: 'open lightbox to verify Space key activates focused Back button',
  });
  await page.waitForSelector('[data-testid="media-lightbox"]', {
    state: 'visible',
    timeout: 5_000,
  });
  await waitForPageSettled(page, {
    requireImages: true,
    selector: '[data-testid="lightbox-back-btn"]',
  });
  const backFocusedBeforeSpace = await page.evaluate(() => ({
    activeTestId: document.activeElement?.getAttribute('data-testid') ?? '',
    bodyClientWidthWhileOpen: document.body.clientWidth,
  }));
  await page.press('[data-testid="lightbox-back-btn"]', 'Space');
  await page.waitForFunction(
    () => !document.querySelector('[data-testid="media-lightbox"]'),
    {},
    { timeout: 5_000 },
  );
  await page.waitForTimeout(80);
  const spaceCloseInspect = await page.evaluate(({ firstId }) => {
    const tile = document.querySelector(`[data-testid="media-tile-${firstId}"]`);
    const rect = tile?.getBoundingClientRect();
    return {
      pathname: window.location.pathname,
      activeTestId: document.activeElement?.getAttribute('data-testid') ?? '',
      scrollY: Math.round(window.scrollY),
      clientWidthAfterSpace: document.documentElement.clientWidth,
      bodyClientWidthAfterSpace: document.body.clientWidth,
      firstRectAfter: rect
        ? { left: rect.left, top: rect.top, width: rect.width, height: rect.height }
        : null,
    };
  }, { firstId: gifMediaId });
  const spaceCloseDiag = await collectDiagnostics(page);
  const spaceCloseTileRectShift = maxRectDiff(spaceCloseInspect.firstRectAfter, firstRectBefore);
  recordCheck(
    checks,
    'desktop-1440-lightbox-space-on-back-closes',
    scrollBefore > 0 &&
      backFocusedBeforeSpace.activeTestId === 'lightbox-back-btn' &&
      backFocusedBeforeSpace.bodyClientWidthWhileOpen === bodyClientWidthBefore &&
      spaceCloseInspect.clientWidthAfterSpace === clientWidthBefore &&
      spaceCloseInspect.bodyClientWidthAfterSpace === bodyClientWidthBefore &&
      spaceCloseTileRectShift <= 0.5 &&
      spaceCloseInspect.pathname === '/' &&
      spaceCloseInspect.activeTestId === `media-tile-${gifMediaId}` &&
      spaceCloseInspect.scrollY === scrollBefore &&
      hasZeroErrors(spaceCloseDiag),
    {
      scrollBefore,
      clientWidthBefore,
      bodyClientWidthBefore,
      backFocusedBeforeSpace,
      spaceCloseTileRectShift,
      ...spaceCloseInspect,
      ...spaceCloseDiag,
    },
  );

  // 5. Mid-flight Esc interruption during opening animation: reverses immediately without locking input
  await page.events();
  await page.click(`[data-testid="media-tile-${targetInterruptId}"]`, {
    label: 'open lightbox from col 4 to test mid-flight Esc interrupt',
  });
  await page.waitForSelector('[data-testid="lightbox-stage-frame"]', {
    state: 'visible',
    timeout: 3_000,
  });
  await page.waitForTimeout(70);
  const interruptMidState = await page.evaluate(() => {
    const frameEl = document.querySelector('[data-testid="lightbox-stage-frame"]');
    return {
      interruptedRunningAnim: Boolean(
        frameEl?.getAnimations?.().some((anim) => anim.playState === 'running'),
      ),
      clientWidthDuringInterrupt: document.documentElement.clientWidth,
      bodyClientWidthDuringInterrupt: document.body.clientWidth,
    };
  });
  await page.press('body', 'Escape');
  await page.waitForFunction(
    () => !document.querySelector('[data-testid="media-lightbox"]'),
    {},
    { timeout: 5_000 },
  );
  await page.waitForTimeout(80);
  const interruptInspect = await page.evaluate(({ interruptId }) => {
    const tile = document.querySelector(`[data-testid="media-tile-${interruptId}"]`);
    const rect = tile?.getBoundingClientRect();
    return {
      pathname: window.location.pathname,
      activeTestId: document.activeElement?.getAttribute('data-testid') ?? '',
      scrollY: Math.round(window.scrollY),
      clientWidthAfterInterrupt: document.documentElement.clientWidth,
      bodyClientWidthAfterInterrupt: document.body.clientWidth,
      interruptRectAfter: rect
        ? { left: rect.left, top: rect.top, width: rect.width, height: rect.height }
        : null,
    };
  }, { interruptId: targetInterruptId });
  const interruptDiag = await collectDiagnostics(page);
  const interruptTileRectShift = maxRectDiff(
    interruptInspect.interruptRectAfter,
    interruptRectBefore,
  );
  recordCheck(
    checks,
    'desktop-1440-lightbox-midflight-esc-interrupt',
    scrollBefore > 0 &&
      interruptMidState.interruptedRunningAnim &&
      interruptMidState.bodyClientWidthDuringInterrupt === bodyClientWidthBefore &&
      interruptInspect.clientWidthAfterInterrupt === clientWidthBefore &&
      interruptInspect.bodyClientWidthAfterInterrupt === bodyClientWidthBefore &&
      interruptTileRectShift <= 0.5 &&
      interruptInspect.pathname === '/' &&
      interruptInspect.activeTestId === `media-tile-${targetInterruptId}` &&
      interruptInspect.scrollY === scrollBefore &&
      hasZeroErrors(interruptDiag),
    {
      ...interruptMidState,
      scrollBefore,
      clientWidthBefore,
      bodyClientWidthBefore,
      interruptTileRectShift,
      ...interruptInspect,
      ...interruptDiag,
    },
  );

  await page.evaluate(() => window.scrollTo(0, 0));
}

export async function runMobileLightboxChecks({ page, cfg, checks, screenshots, helpers }) {
  const { evidenceDir, seed } = cfg;
  const { capturePng, collectDiagnostics, hasZeroErrors, recordCheck, waitForPageSettled } =
    helpers;

  const gifMediaId = seed.gifMediaId;

  await page.events();
  await page.click(`[data-testid="media-tile-${gifMediaId}"]`, {
    label: 'open mobile 390x844 lightbox',
  });
  await page.waitForSelector('[data-testid="media-lightbox"]', {
    state: 'visible',
    timeout: 5_000,
  });
  await waitForPageSettled(page, {
    requireImages: true,
    selector: '[data-testid="lightbox-display-image"]',
  });

  const mobileLightboxDiag = await collectDiagnostics(page);
  const mobileInspect = await page.evaluate(() => ({
    titleText: document.querySelector('[data-testid="lightbox-title"]')?.textContent?.trim() ?? '',
    hasCopyImageBtn: Boolean(document.querySelector('[data-testid="lightbox-copy-image-btn"]')),
    hasCopyLinkBtn: Boolean(document.querySelector('[data-testid="lightbox-copy-link-btn"]')),
  }));
  recordCheck(
    checks,
    'mobile-390-lightbox',
    mobileInspect.titleText === 'Cobalt Pulse Loop' &&
      mobileInspect.hasCopyImageBtn &&
      mobileInspect.hasCopyLinkBtn &&
      mobileLightboxDiag.scrollWidth <= mobileLightboxDiag.innerWidth &&
      mobileLightboxDiag.brokenImages.length === 0 &&
      hasZeroErrors(mobileLightboxDiag),
    { ...mobileInspect, ...mobileLightboxDiag },
  );
  screenshots.push(await capturePng(page, path.join(evidenceDir, 'mobile-390-lightbox.png')));

  // The information sheet slides up over the room and stays inside the screen
  await page.click('[data-testid="lightbox-info-toggle"]', { label: 'open mobile information sheet' });
  await page.waitForTimeout(520);
  const sheet = await page.evaluate(() => {
    const rect = document.querySelector('[data-testid="lightbox-inspector"]').getBoundingClientRect();
    const frame = document
      .querySelector('[data-testid="lightbox-stage-frame"]')
      .getBoundingClientRect();
    return {
      top: Math.round(rect.top),
      bottom: Math.round(rect.bottom),
      width: Math.round(rect.width),
      frameBottom: Math.round(frame.bottom),
      viewport: [window.innerWidth, window.innerHeight],
    };
  });
  recordCheck(
    checks,
    'mobile-390-lightbox-info-sheet',
    sheet.bottom === sheet.viewport[1] &&
      sheet.width === sheet.viewport[0] &&
      sheet.top > 0 &&
      sheet.frameBottom <= sheet.top,
    sheet,
  );
  screenshots.push(await capturePng(page, path.join(evidenceDir, 'mobile-390-lightbox-info.png')));

  // Close mobile lightbox via back pill and verify return to `/`
  await page.events();
  await page.click('[data-testid="lightbox-back-btn"]', { label: 'close mobile lightbox' });
  await page.waitForFunction(
    () => !document.querySelector('[data-testid="media-lightbox"]'),
    {},
    { timeout: 5_000 },
  );
  await page.waitForTimeout(80);
  const mobileClosedDiag = await collectDiagnostics(page);
  const closedPath = await page.evaluate(() => window.location.pathname);
  recordCheck(
    checks,
    'mobile-390-lightbox-close',
    closedPath === '/' && hasZeroErrors(mobileClosedDiag),
    { closedPath, ...mobileClosedDiag },
  );
}
