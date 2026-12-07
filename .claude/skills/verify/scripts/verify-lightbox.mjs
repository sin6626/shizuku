import path from 'node:path';

/** Where the picture on show, the ones peeking in, the wall label and the details are, and how each looks. */
const readStrip = (page) =>
  page.evaluate(() => {
    const root = document.querySelector('[data-lightbox-mode]');
    const box = (el) => {
      if (!el) {
        return null;
      }
      const r = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      return {
        left: r.left,
        top: r.top,
        right: r.right,
        bottom: r.bottom,
        shown: style.visibility === 'visible' && Number(style.opacity) > 0,
      };
    };
    const plate = (side) => {
      const el = root.querySelector(`[data-plate][data-side="${side}"]`);
      const shade = el?.querySelector('.sz-shade');
      return (
        el && {
          ...box(el),
          id: el.dataset.plate,
          opacity: Number(getComputedStyle(el).opacity),
          shade: shade ? Number(getComputedStyle(shade).opacity) : null,
        }
      );
    };
    const sign = root.querySelector('[data-testid="lightbox-wall-label"]');
    return {
      // Without the room the page keeps for its scrollbar, which nothing can cover
      screen: [root.clientWidth, window.innerHeight],
      info: root.dataset.info,
      shown: plate(0),
      before: plate(-1),
      after: plate(1),
      sign: box(sign),
      signTitle: sign?.querySelector(':scope > span')?.textContent ?? null,
      titleBox: box(sign?.querySelector(':scope > span')),
      countBox: box(sign?.querySelector('[data-testid="lightbox-count"]')),
      signControls: ['lightbox-info-toggle', 'lightbox-copy-image-btn', 'lightbox-back-btn'].filter((id) =>
        sign?.querySelector(`[data-testid="${id}"]`),
      ).length,
      count: sign?.querySelector('[data-testid="lightbox-count"]')?.textContent ?? '',
      details: box(root.querySelector('[data-testid="lightbox-inspector"]')),
      focus: document.activeElement?.dataset.testid ?? null,
      ring: root.querySelector(':focus-visible') !== null,
    };
  });

/**
 * Everything wrong with a settled viewer, one line each: the picture on show must be centred (with the details closed)
 * and in colour. Its wall label takes a small bottom-left corner of it, or, when the picture is too low or too narrow
 * to give one up, hangs on the wall just under it, still on screen. The pictures before and after, where the wall has
 * them, show exactly `peek` at the screen's edges in blue and white, and nothing overlaps anything else.
 */
export function stripProblems(strip, { peek, before, after, title, labelled = false }) {
  const problems = [];
  const [width, height] = strip.screen;
  const { shown, sign, details } = strip;
  const near = (a, b) => Math.abs(a - b) <= 1;
  const overlap = (a, b) =>
    a && b && a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
  if (!labelled && !(near(shown.left + shown.right, width) && near(shown.top + shown.bottom, height))) {
    problems.push('picture on show is not centred');
  }
  if (shown.opacity !== 1 || shown.shade !== 0) {
    problems.push('picture on show is not in colour');
  }
  for (const [name, plate, expected] of [
    ['before', strip.before, before],
    ['after', strip.after, after],
  ]) {
    if (!expected) {
      if (plate) {
        problems.push(`${name}: a picture hangs past the end of the wall`);
      }
      continue;
    }
    if (!plate) {
      problems.push(`${name}: missing`);
      continue;
    }
    const slice = name === 'before' ? plate.right : width - plate.left;
    if (!near(slice, peek) || !(name === 'before' ? plate.left < 0 : plate.right > width)) {
      problems.push(`${name}: shows ${Math.round(slice)}px instead of a ${peek}px slice`);
    }
    if (!(plate.opacity > 0 && plate.opacity < 1 && plate.shade === 1)) {
      problems.push(`${name}: not blue and white (opacity ${plate.opacity}, shade ${plate.shade})`);
    }
    if (overlap(plate, shown) || overlap(plate, sign) || (details?.shown && overlap(plate, details))) {
      problems.push(`${name}: overlaps the picture on show or its words`);
    }
  }
  const tall = (r) => r.bottom - r.top;
  const below = sign && near(sign.top, shown.bottom);
  if (
    !sign ||
    !near(sign.left, shown.left) ||
    (below
      ? sign.bottom > height || sign.right > width - peek
      : !near(sign.bottom, shown.bottom) || sign.right > shown.right || tall(sign) * 3 > tall(shown) + 1)
  ) {
    problems.push('wall label is neither a small bottom-left corner of the picture nor hung just under it');
  }
  const { titleBox, countBox } = strip;
  if (titleBox && (titleBox.right - titleBox.left < 40 || overlap(titleBox, countBox))) {
    problems.push('wall label title is squeezed');
  }
  if (strip.signControls !== 3 || (!labelled && title !== undefined && strip.signTitle !== title)) {
    problems.push(`wall label holds ${strip.signControls} controls and title ${strip.signTitle}`);
  }
  if (labelled ? !details?.shown || overlap(details, shown) || overlap(details, sign) : details?.shown) {
    problems.push(`details are ${labelled ? 'missing or in the way' : 'open'}`);
  }
  return problems;
}

/**
 * A 9:1 panorama and a 1:6 screenshot, with the details closed and open: the wall label fits each without covering
 * it, and a picture too narrow for its title leaves the title to the details.
 */
async function checkExtremeShapes({ page, cfg, checks, screenshots, helpers }, screen, peek) {
  const { capturePng, recordCheck, waitForPageSettled } = helpers;
  const { seed, evidenceDir } = cfg;
  const order = await page.evaluate(() =>
    [...document.querySelectorAll('[data-testid="public-masonry"] [data-masonry-item]')].map(
      (el) => el.dataset.masonryItem,
    ),
  );
  const shapes = [];
  for (const [shape, id, title] of [
    ['panorama', seed.panoramaMediaId, 'Harbour Panorama'],
    ['tall', seed.tallMediaId, null],
  ]) {
    // On the wall a 9:1 tile is hardly taller than its own label and its copy button, so open it without the mouse
    await page.evaluate((selector) => {
      const tile = document.querySelector(selector);
      tile.scrollIntoView({ block: 'center', behavior: 'instant' });
      tile.click();
    }, `[data-testid="media-tile-${id}"]`);
    await page.waitForSelector('[data-testid="media-lightbox"]', { state: 'visible', timeout: 5_000 });
    await waitForPageSettled(page, { requireImages: true, selector: '[data-testid="lightbox-display-image"]' });
    const expected = { peek, title, before: order.indexOf(id) > 0, after: order.indexOf(id) < order.length - 1 };
    const strip = await readStrip(page);
    screenshots.push(await capturePng(page, path.join(evidenceDir, `${screen}-lightbox-${shape}.png`)));
    await page.press('body', 'i');
    await page.waitForTimeout(520);
    const labelled = await readStrip(page);
    screenshots.push(await capturePng(page, path.join(evidenceDir, `${screen}-lightbox-${shape}-info.png`)));
    await page.press('body', 'Escape');
    await page.waitForFunction(() => !document.querySelector('[data-testid="media-lightbox"]'), {}, { timeout: 5_000 });
    await page.waitForTimeout(300);
    shapes.push({
      shape,
      problems: [
        ...stripProblems(strip, expected),
        ...stripProblems(labelled, { ...expected, labelled: true }).map((p) => `details open: ${p}`),
      ],
      strip,
      labelled,
    });
  }
  await page.evaluate(() => window.scrollTo(0, 0));
  recordCheck(
    checks,
    `${screen}-lightbox-wall-label-fits-any-shape`,
    shapes.every(({ problems }) => problems.length === 0),
    { order, shapes },
  );
}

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
      openInspect.inspectorWidth === 304 &&
      openInspect.inspectorBg === 'rgb(255, 255, 255)' &&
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
      inspectorWidth: openInspect.inspectorWidth,
      inspectorBg: openInspect.inspectorBg,
      titleText: openInspect.titleText,
      metaText: openInspect.metaText,
      ...openDiag,
    },
  );
  screenshots.push(await capturePng(page, path.join(evidenceDir, 'desktop-1440-lightbox.png')));

  // 1b. Walking up to the wall: the picture stands in the middle in colour, the ones before and after peek in at the
  //     screen's edges in blue and white, and its wall label sits in its bottom-left corner, resting with the
  //     mouse. Nothing looks selected. Details are closed until asked for, and then stand beside the picture.
  const order = await page.evaluate(() =>
    [...document.querySelectorAll('[data-testid="public-masonry"] [data-masonry-item]')].map(
      (el) => el.dataset.masonryItem,
    ),
  );
  const around = (id) => ({ before: order.indexOf(id) > 0, after: order.indexOf(id) < order.length - 1 });
  const desktop = { peek: 64, ...around(gifMediaId) };
  await page.mouse.move(700, 460, { label: 'move, then let the mouse rest' });
  await page.waitForTimeout(2600);
  const resting = await readStrip(page);
  await page.mouse.move(720, 440, { label: 'wake the wall label' });
  await page.waitForTimeout(300);
  const awake = await readStrip(page);
  screenshots.push(await capturePng(page, path.join(evidenceDir, 'desktop-1440-lightbox-hover.png')));
  await page.press('body', 'i');
  await page.waitForTimeout(520);
  const labelled = await readStrip(page);
  screenshots.push(await capturePng(page, path.join(evidenceDir, 'desktop-1440-lightbox-info.png')));
  await page.press('body', 'i');
  await page.waitForTimeout(520);
  const restored = await readStrip(page);
  const walkUpProblems = [
    ...stripProblems(awake, { ...desktop, title: 'Cobalt Pulse Loop' }),
    ...stripProblems(labelled, { ...desktop, labelled: true }).map((p) => `details open: ${p}`),
    ...stripProblems(restored, { ...desktop, title: 'Cobalt Pulse Loop' }).map((p) => `details closed: ${p}`),
  ];
  recordCheck(
    checks,
    'desktop-1440-lightbox-walk-up',
    walkUpProblems.length === 0 &&
      // Only the active picture and the white wall's middle are taken: as large as the margins allow
      (Math.abs(awake.shown.right - awake.shown.left - (awake.screen[0] - 192)) <= 1 ||
        Math.abs(awake.shown.bottom - awake.shown.top - (awake.screen[1] - 96)) <= 1) &&
      !resting.sign.shown &&
      awake.sign.shown &&
      awake.focus === 'media-lightbox' &&
      !awake.ring &&
      awake.count.endsWith(`/ ${totalPublicCount}`) &&
      labelled.details.left >= labelled.shown.right - 1 &&
      restored.shown.left === awake.shown.left,
    { walkUpProblems, resting, awake, labelled, restored },
  );

  // 1c. The wheel comes closer. A click or Esc goes back to the whole picture first, not straight to the wall.
  const readZoom = () =>
    page.evaluate(
      () => document.querySelector('[data-testid="lightbox-stage-frame"]')?.dataset.zoom ?? null,
    );
  const zooms = [];
  for (const backOff of [
    () => page.mouse.click(720, 450, { label: 'back off' }),
    () => page.press('body', 'Escape'),
  ]) {
    await page.mouse.move(720, 450, { label: 'point at the picture' });
    await page.mouse.wheel(0, -400, { label: 'come closer' });
    await page.waitForTimeout(260);
    const closer = await readZoom();
    await backOff();
    await page.waitForTimeout(520);
    zooms.push({ closer, after: await readZoom() });
  }
  recordCheck(
    checks,
    'desktop-1440-lightbox-closer-look-ends-before-the-viewer',
    zooms.every(({ closer, after }) => Number(closer) >= 1.6 && after === '1.00'),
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
    copied: window.__COPIED__.at(-1) ?? null,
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
      copyImgState.copied?.type === 'image/png' &&
      copyImgState.copied.width === 920 &&
      copyImgState.copied.height === 1320 &&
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
  const resize = (height) =>
    page.cdp('Emulation.setDeviceMetricsOverride', {
      width: 1440,
      height,
      deviceScaleFactor: 2,
      mobile: false,
    });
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
  const mobileProblems = stripProblems(mobileStrip, { ...phone, title: 'Cobalt Pulse Loop' });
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

  // On a phone the details hang under the picture, their words starting at its left edge, clear of the slices at the
  // edges and inside the screen
  await page.click('[data-testid="lightbox-info-toggle"]', { label: 'open the details on mobile' });
  await page.waitForTimeout(520);
  const labelledStrip = await readStrip(page);
  const label = await page.evaluate(() => {
    const rect = document.querySelector('[data-testid="lightbox-inspector"]').getBoundingClientRect();
    const frame = document
      .querySelector('[data-testid="lightbox-stage-frame"]')
      .getBoundingClientRect();
    return {
      top: Math.round(rect.top),
      bottom: Math.round(rect.bottom),
      left: Math.round(rect.left),
      right: Math.round(rect.right),
      wordsLeft: Math.round(document.querySelector('[data-testid="lightbox-tech-meta"]').getBoundingClientRect().left),
      frameLeft: Math.round(frame.left),
      frameTop: Math.round(frame.top),
      frameBottom: Math.round(frame.bottom),
      viewport: [document.documentElement.clientWidth, window.innerHeight],
    };
  });
  const labelledProblems = stripProblems(labelledStrip, { ...phone, labelled: true });
  recordCheck(
    checks,
    'mobile-390-lightbox-label-under-picture',
    labelledProblems.length === 0 &&
      label.bottom === label.viewport[1] &&
      label.wordsLeft === label.frameLeft &&
      label.left > phone.peek &&
      label.right <= label.viewport[0] - 24 &&
      label.frameTop >= 0 &&
      Math.abs(label.frameBottom - label.top) <= 1,
    { labelledProblems, ...label },
  );
  screenshots.push(await capturePng(page, path.join(evidenceDir, 'mobile-390-lightbox-info.png')));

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
