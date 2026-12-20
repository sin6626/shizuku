import path from 'node:path';

import { checkExtremeShapes, readStrip, stripProblems } from './verify-lightbox-shapes.mjs';
import { setViewport } from './verify-public-wall.mjs';

export async function runDesktopLightboxChecks({ page, cfg, checks, screenshots, helpers }) {
  const { evidenceDir, seed } = cfg;
  const { capturePng, collectDiagnostics, hasZeroErrors, recordCheck, waitForPageSettled } =
    helpers;

  const gifMediaId = seed.gifMediaId;
  const secondMediaId = '01JSHIZUKUPUB0000000000006';
  const targetInterruptId = seed.publicSearchExpectedId;
  const totalPublicCount = seed.publicMediaIds.length;

  // Every picture in view has finished coming in (WallRows' PopIn springs it to size), so the rects below are at rest
  const settled = () =>
    [...document.querySelectorAll('.sz-pop')].every((el) => {
      const r = el.getBoundingClientRect();
      const inView = r.bottom > 0 && r.top < window.innerHeight;
      return !inView || (el.dataset.seen === 'true' && getComputedStyle(el).transform === 'none');
    });
  await page.evaluate(() => window.scrollTo(0, 100));
  await page.waitForFunction(settled, undefined, { timeout: 5_000 });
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
    const wordsEl = document.querySelector('[data-testid="lightbox-words"]');
    const waterEl = document.querySelector('[data-testid="media-lightbox"] .sz-water canvas');
    const titleEl = document.querySelector('[data-testid="lightbox-title"]');
    const metaEl = document.querySelector('[data-testid="lightbox-tech-meta"]');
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
      wordsShown: wordsEl ? wordsEl.dataset.shown : null,
      wordsVisibility: wordsEl ? getComputedStyle(wordsEl).visibility : '',
      water: document.querySelector('[data-testid="media-lightbox"]')?.dataset.water ?? null,
      waterRenderer: waterEl?.dataset.renderer ?? null,
      titleText: titleEl?.textContent?.trim() ?? '',
      metaText: metaEl?.textContent?.trim() ?? '',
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
      // Opened from the wall it is held up out of the water, and its words wait for a tap
      openInspect.water === 'true' &&
      ['webgpu', 'webgl2'].includes(openInspect.waterRenderer) &&
      openInspect.wordsShown === 'false' &&
      openInspect.wordsVisibility === 'hidden' &&
      openInspect.titleText === 'Cobalt Pulse Loop' &&
      openInspect.metaText.includes('800 × 600') &&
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
      wordsShown: openInspect.wordsShown,
      wordsVisibility: openInspect.wordsVisibility,
      water: openInspect.water,
      waterRenderer: openInspect.waterRenderer,
      titleText: openInspect.titleText,
      metaText: openInspect.metaText,
      ...openDiag,
    },
  );
  screenshots.push(await capturePng(page, path.join(evidenceDir, 'desktop-1440-lightbox.png')));

  // 1b. Walking up to the picture: it stands in colour with the ones before and after peeking in at the screen's
  //     edges in blue and white, the name and the close in the top corners, and the room for its words kept but empty.
  //     A tap on the picture brings the words in without moving it (after a short wait for a second tap, which comes
  //     closer instead); I takes them away again.
  const order = await page.evaluate(() =>
    [...document.querySelectorAll('[data-testid="public-masonry"] [data-masonry-item]')].map(
      (el) => el.dataset.masonryItem,
    ),
  );
  const around = (id) => ({ before: order.indexOf(id) > 0, after: order.indexOf(id) < order.length - 1 });
  const desktop = { peek: 64, ...around(gifMediaId) };
  await page.mouse.move(700, 460, { label: 'move over the picture' });
  await page.waitForTimeout(300);
  const awake = await readStrip(page);
  screenshots.push(await capturePng(page, path.join(evidenceDir, 'desktop-1440-lightbox-hover.png')));
  const middle = { x: (awake.shown.left + awake.shown.right) / 2, y: (awake.shown.top + awake.shown.bottom) / 2 };
  await page.mouse.click(middle.x, middle.y, { label: 'tap the picture for its words' });
  await page.waitForTimeout(900);
  const labelled = await readStrip(page);
  screenshots.push(await capturePng(page, path.join(evidenceDir, 'desktop-1440-lightbox-words.png')));
  await page.press('body', 'i');
  await page.waitForTimeout(520);
  const restored = await readStrip(page);
  const walkUpProblems = [
    ...stripProblems(awake, desktop),
    ...stripProblems(labelled, { ...desktop, open: true, title: 'Cobalt Pulse Loop' }).map((p) => `words open: ${p}`),
    ...stripProblems(restored, desktop).map((p) => `words closed: ${p}`),
  ];
  const same = (a, b) => ['left', 'top', 'right', 'bottom'].every((k) => Math.abs(a[k] - b[k]) <= 0.5);
  recordCheck(
    checks,
    'desktop-1440-lightbox-walk-up',
    walkUpProblems.length === 0 &&
      same(awake.shown, labelled.shown) &&
      same(awake.shown, restored.shown) &&
      same(awake.words, labelled.words) &&
      awake.focus === 'media-lightbox' &&
      !awake.ring &&
      // The first picture hung is the newest: its drop number is the whole wall's count, from the server's total
      labelled.count === `№ ${String(totalPublicCount).padStart(3, '0')}第 ${totalPublicCount} 滴，共 ${totalPublicCount} 滴`,
    { walkUpProblems, awake, labelled, restored },
  );

  // 1c. The wheel comes closer. A click or Esc goes back to the whole picture first, not straight to the wall.
  //     The closer look hides every control, and Tab must still not reach the wall behind (its buttons copy and
  //     open other pictures).
  const readZoom = () =>
    page.evaluate(
      () => document.querySelector('[data-testid="lightbox-stage-frame"]')?.dataset.zoom ?? null,
    );
  const zooms = [];
  for (const [backOff, tab] of [
    [() => page.mouse.click(720, 450, { label: 'back off' }), 'Shift+Tab'],
    [() => page.press('body', 'Escape'), 'Tab'],
  ]) {
    await page.mouse.move(720, 450, { label: 'point at the picture' });
    await page.mouse.wheel(0, -400, { label: 'come closer' });
    await page.waitForTimeout(260);
    const closer = await readZoom();
    await page.keyboard.press(tab);
    const tabbedTo = await page.evaluate(() => {
      const el = document.activeElement;
      if (!el || el === document.body) {
        return 'nothing';
      }
      return el.closest('[data-lightbox-mode]') ? 'viewer' : `wall: ${el.dataset.testid ?? el.tagName}`;
    });
    await backOff();
    await page.waitForTimeout(520);
    zooms.push({ closer, tab, tabbedTo, after: await readZoom() });
  }
  recordCheck(
    checks,
    'desktop-1440-lightbox-closer-look-ends-before-the-viewer',
    zooms.every(({ closer, after }) => Number(closer) >= 1.6 && after === '1.00'),
    { zooms },
  );
  recordCheck(
    checks,
    'desktop-1440-lightbox-tab-stays-off-the-wall',
    zooms.every(({ tabbedTo }) => !tabbedTo.startsWith('wall')),
    { zooms },
  );

  // 2. The arrow key, a click on the slice of the picture before and a drag all turn to the next picture in the
  //    order of the wall. Halfway through a turn the picture coming in is taking its colour and the one going out
  //    is giving it up; once it has settled, the strip is whole again around the new picture.
  const activeId = () =>
    page.evaluate(
      () =>
        document.querySelector('[data-testid="media-lightbox"]')?.dataset.activeMediaId ?? null,
    );
  await page.events();
  const start = order.indexOf(await activeId());
  const turns = {};
  turns.midway = await page.evaluate(async () => {
    const shadeOf = (id) => {
      const shade = document.querySelector(`[data-plate="${id}"] .sz-shade`);
      return shade ? Number(getComputedStyle(shade).opacity) : null;
    };
    const leaving = document.querySelector('[data-plate][data-side="0"]').dataset.plate;
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
    await new Promise((resolve) => setTimeout(resolve, 200));
    const coming = document.querySelector('[data-plate][data-side="0"]').dataset.plate;
    return { leaving: shadeOf(leaving), coming: shadeOf(coming) };
  });
  await page.waitForTimeout(500);
  turns.key = await activeId();
  await page.click('[data-testid="lightbox-prev-btn"]', { label: 'previous picture' });
  await page.waitForTimeout(600);
  turns.slice = await activeId();
  await page.mouse.move(720, 450, { label: 'take hold of the picture' });
  await page.mouse.down();
  for (let x = 700; x >= 560; x -= 20) {
    await page.mouse.move(x, 452, { label: 'drag to the next' });
  }
  await page.mouse.up();
  await page.waitForTimeout(700);
  turns.drag = await activeId();
  turns.problems = stripProblems(await readStrip(page), { peek: 64, ...around(turns.drag) });
  recordCheck(
    checks,
    'desktop-1440-lightbox-turns-in-wall-order',
    turns.key === order[start + 1] &&
      turns.slice === order[start] &&
      turns.drag === order[start + 1] &&
      turns.midway.leaving > 0 &&
      turns.midway.leaving < 1 &&
      turns.midway.coming > 0 &&
      turns.midway.coming < 1 &&
      turns.problems.length === 0,
    { order, start, turns },
  );

  // Address and details follow
  while ((await activeId()) !== secondMediaId) {
    const ahead = order.indexOf(secondMediaId) > order.indexOf(await activeId());
    await page.press('body', ahead ? 'ArrowRight' : 'ArrowLeft');
    await page.waitForTimeout(420);
  }
  await waitForPageSettled(page, { requireImages: true });
  const nextInspect = await page.evaluate(() => ({
    pathname: window.location.pathname,
    titleText: document.querySelector('[data-testid="lightbox-title"]')?.textContent?.trim() ?? '',
    metaText:
      document.querySelector('[data-testid="lightbox-tech-meta"]')?.textContent?.trim() ?? '',
  }));
  const nextDiag = await collectDiagnostics(page);
  recordCheck(
    checks,
    'desktop-1440-lightbox-address-and-details-follow',
    nextInspect.pathname === `/m/${secondMediaId}` &&
      nextInspect.titleText === 'Gallery Atrium' &&
      nextInspect.metaText.includes('920 × 1320') &&
      hasZeroErrors(nextDiag),
    { ...nextInspect, ...nextDiag },
  );

  // 3. Copy display image via CORS fetch -> PNG ClipboardItem (zero CORS / clipboard errors). Copying is one of the words.
  await page.press('body', 'i');
  await page.waitForFunction(
    () => document.querySelector('[data-testid="lightbox-words"]')?.dataset.shown === 'true',
    {},
    { timeout: 3_000 },
  );
  await page.waitForTimeout(500);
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
    copied: window.__COPIED__.at(-1) ?? null,
    consoleErrors: window.__SHIZUKU_DIAG__?.consoleErrors ?? [],
    pageErrors: window.__SHIZUKU_DIAG__?.pageErrors ?? [],
  }));
  // The copy fetches and encodes the picture in a worker (lib/clipboard.ts), whose requests the page's network events
  // never show; what they used to catch was whatever else happened to load meanwhile. So ask the bucket directly, as
  // the worker does: a CORS request for the picture on show, past every cache, must come back readable.
  const corsProbe = await page.evaluate(async () => {
    const src = document.querySelector('[data-testid="lightbox-display-image"]')?.src ?? '';
    const res = await fetch(src, { mode: 'cors', credentials: 'omit', cache: 'no-store' });
    return { src, type: res.type, status: res.status };
  });
  const hasCorsSuccessResponse =
    corsProbe.src.includes('/_mock-s3/public/') && corsProbe.type === 'cors' && corsProbe.status === 200;
  recordCheck(
    checks,
    'desktop-1440-lightbox-cors-copy-image',
    copyImgState.state === 'copied' &&
      copyImgState.copied?.type === 'image/png' &&
      copyImgState.copied.width === 920 &&
      copyImgState.copied.height === 1320 &&
      hasCorsSuccessResponse &&
      copyImgState.consoleErrors.length === 0 &&
      copyImgState.pageErrors.length === 0,
    { ...copyImgState, corsProbe, corsMockResponses },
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
      inert: document.querySelectorAll('[inert]').length,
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
      closeInspect.inert === 0 &&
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

  // 4b. The viewer itself has the keyboard, so Space closes it, restores focus, and keeps 0px rect shift
  await page.events();
  await page.click(`[data-testid="media-tile-${gifMediaId}"]`, {
    label: 'open lightbox to close it with Space',
  });
  await page.waitForSelector('[data-testid="media-lightbox"]', {
    state: 'visible',
    timeout: 5_000,
  });
  await waitForPageSettled(page, {
    requireImages: true,
    selector: '[data-testid="lightbox-back-btn"]',
  });
  const focusBeforeSpace = await page.evaluate(() => ({
    activeTestId: document.activeElement?.getAttribute('data-testid') ?? '',
    bodyClientWidthWhileOpen: document.body.clientWidth,
  }));
  await page.press('body', 'Space');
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
    'desktop-1440-lightbox-space-closes',
    scrollBefore > 0 &&
      focusBeforeSpace.activeTestId === 'media-lightbox' &&
      focusBeforeSpace.bodyClientWidthWhileOpen === bodyClientWidthBefore &&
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
      focusBeforeSpace,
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

  // 6. After a reload the browser still remembers an old scroll position; closing a picture must not apply it
  await page.evaluate(() => window.scrollTo(0, 300));
  await page.waitForTimeout(300);
  await page.reload();
  await waitForPageSettled(page, { requireImages: true, selector: '[data-testid="public-masonry"]' });
  const readScroll = () => page.evaluate(() => Math.round(window.scrollY));
  const scrollAfterReload = await readScroll();
  await page.click(`[data-testid="media-tile-${gifMediaId}"]`, { label: 'open after a reload' });
  await page.waitForSelector('[data-testid="media-lightbox"]', { state: 'visible', timeout: 5_000 });
  const scrollWhileOpen = await readScroll();
  await page.waitForTimeout(500);
  await page.press('body', 'Escape');
  // A hand rarely holds still while a picture closes
  for (let i = 0; i < 60; i += 1) {
    await page.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 500 + i * 5, y: 400 });
    await page.waitForTimeout(8);
  }
  await page.waitForFunction(
    () => !document.querySelector('[data-testid="media-lightbox"]'),
    {},
    { timeout: 5_000 },
  );
  await page.waitForTimeout(300);
  const scrollAfterClose = await readScroll();
  recordCheck(
    checks,
    'desktop-1440-lightbox-scroll-holds-after-reload',
    scrollAfterClose === scrollWhileOpen,
    { scrollAfterReload, scrollWhileOpen, scrollAfterClose },
  );

  // 7. The label of the picture just closed goes away with the mouse
  await page.mouse.move(8, 8, { label: 'leave the picture that was open' });
  await page.waitForTimeout(400);
  const stuckLabels = await page.evaluate(
    () =>
      [...document.querySelectorAll('.sz-label')].filter(
        (el) => Number(getComputedStyle(el).opacity) > 0,
      ).length,
  );
  recordCheck(checks, 'desktop-1440-lightbox-label-leaves-with-mouse', stuckLabels === 0, {
    stuckLabels,
  });

  // 8. Browser back leaves the viewer without closing it properly; the wall must still show the picture, also after a reload
  // A low window, so that the last picture is well below the first screen
  const resize = (height) => setViewport(page, { width: 1440, height, mobile: false });
  await resize(480);
  await page.waitForTimeout(500);
  const lastTileId = await page.evaluate(() => {
    const tile = [...document.querySelectorAll('[data-testid^="media-tile-"]')].at(-1);
    tile.scrollIntoView({ block: 'center', behavior: 'instant' });
    tile.click();
    return tile.dataset.testid;
  });
  await page.waitForSelector('[data-testid="media-lightbox"]', { state: 'visible', timeout: 5_000 });
  await page.waitForTimeout(500);
  await page.reload();
  await waitForPageSettled(page, { requireImages: true, selector: '[data-testid="media-lightbox"]' });
  await page.waitForTimeout(500);
  await page.evaluate(() => window.history.back());
  await page.waitForFunction(
    () => !document.querySelector('[data-testid="media-lightbox"]'),
    {},
    { timeout: 5_000 },
  );
  await page.waitForTimeout(300);
  const landed = await page.evaluate((testId) => {
    const rect = document.querySelector(`[data-testid="${testId}"]`)?.getBoundingClientRect();
    return {
      scrollY: Math.round(window.scrollY),
      inView: Boolean(rect) && rect.bottom > 0 && rect.top < window.innerHeight,
    };
  }, lastTileId);
  recordCheck(
    checks,
    'desktop-1440-lightbox-back-after-reload-shows-picture',
    landed.scrollY > 0 && landed.inView,
    { lastTileId, ...landed },
  );
  await resize(900);

  await page.evaluate(() => window.scrollTo(0, 0));
  await checkExtremeShapes({ page, cfg, checks, screenshots, helpers }, 'desktop-1440', 64);

  // Just above the 860px line, where a scrollbar gutter once made the layout and the styles disagree
  await setViewport(page, { width: 865, height: 900, mobile: false });
  await page.waitForTimeout(400);
  await checkExtremeShapes({ page, cfg, checks, screenshots, helpers }, 'desktop-865', 64);
  await setViewport(page, { width: 1440, height: 900, mobile: false });
  await page.waitForTimeout(400);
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
  const order = await page.evaluate(() =>
    [...document.querySelectorAll('[data-testid="public-masonry"] [data-masonry-item]')].map(
      (el) => el.dataset.masonryItem,
    ),
  );
  const phone = {
    peek: 16,
    before: order.indexOf(gifMediaId) > 0,
    after: order.indexOf(gifMediaId) < order.length - 1,
  };
  const mobileStrip = await readStrip(page);
  const mobileProblems = stripProblems(mobileStrip, phone);
  recordCheck(
    checks,
    'mobile-390-lightbox',
    mobileProblems.length === 0 &&
      mobileLightboxDiag.scrollWidth <= mobileLightboxDiag.innerWidth &&
      mobileLightboxDiag.brokenImages.length === 0 &&
      hasZeroErrors(mobileLightboxDiag),
    { mobileProblems, mobileStrip, ...mobileLightboxDiag },
  );
  screenshots.push(await capturePng(page, path.join(evidenceDir, 'mobile-390-lightbox.png')));

  // On a phone a tap on the picture brings its words in under it, inside the screen and clear of the slices at the
  // edges, and the picture stays where it was
  const phoneMiddle = {
    x: (mobileStrip.shown.left + mobileStrip.shown.right) / 2,
    y: (mobileStrip.shown.top + mobileStrip.shown.bottom) / 2,
  };
  await page.mouse.click(phoneMiddle.x, phoneMiddle.y, { label: 'tap the picture for its words on mobile' });
  await page.waitForTimeout(900);
  const labelledStrip = await readStrip(page);
  const labelledProblems = stripProblems(labelledStrip, { ...phone, open: true, title: 'Cobalt Pulse Loop' });
  const { words: phoneWords } = labelledStrip;
  recordCheck(
    checks,
    'mobile-390-lightbox-words-under-picture',
    labelledProblems.length === 0 &&
      !phoneWords.beside &&
      phoneWords.top >= labelledStrip.shown.bottom &&
      phoneWords.left > phone.peek &&
      phoneWords.right <= labelledStrip.screen[0] - phone.peek &&
      ['left', 'top', 'right', 'bottom'].every((k) => Math.abs(labelledStrip.shown[k] - mobileStrip.shown[k]) <= 0.5),
    { labelledProblems, labelledStrip, before: mobileStrip.shown },
  );
  screenshots.push(await capturePng(page, path.join(evidenceDir, 'mobile-390-lightbox-words.png')));

  // Close mobile lightbox and verify return to `/`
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
  await checkExtremeShapes({ page, cfg, checks, screenshots, helpers }, 'mobile-390', 16);
}
