import path from 'node:path';

const MODES = [
  { key: 'hall', label: 'B porcelain hall' },
  { key: 'index', label: 'C blue-ink index' },
  { key: 'wall', label: 'A blue-and-white rows' },
];

async function chooseMode(page, mode, mobile) {
  if (mobile) {
    // Phones: one icon opens a small menu of the three ways to hang the wall
    await page.click('[data-testid="view-mode-select"]', { label: 'open the hanging menu' });
    await page.waitForSelector(`[data-testid="view-mode-option-${mode}"]`, { state: 'visible', timeout: 3_000 });
    await page.click(`[data-testid="view-mode-option-${mode}"]`, { label: `hang the wall as ${mode}` });
  } else {
    await page.click(`[data-testid="view-mode-${mode}"]`, { label: `hang the wall as ${mode}` });
  }
}

/** Where the hall stands, and how far the work nearest the middle is from it. */
function hallStance(page) {
  return page.evaluate(() => {
    const hall = document.querySelector('section[data-view="hall"]');
    const middle = hall.scrollLeft + hall.clientWidth / 2;
    const off = Math.min(
      ...[...hall.querySelectorAll('.sz-work')].map((w) => Math.abs(w.offsetLeft + w.offsetWidth / 2 - middle)),
    );
    return { left: Math.round(hall.scrollLeft), off: Math.round(off), open: Boolean(document.querySelector('[data-testid="media-lightbox"]')) };
  });
}

/**
 * With a mouse the hall walks three ways: → steps one work into the middle, a vertical wheel glides sideways,
 * and a press-and-drag carries the wall and lets it come to rest on a work without opening it. ← steps back.
 */
async function checkHallWalk(page, checks, recordCheck) {
  const settle = () => page.waitForTimeout(1_100);
  const start = await hallStance(page);
  await page.press('body', 'ArrowRight');
  await settle();
  const key = await hallStance(page);
  const box = await page.evaluate(() => {
    const r = document.querySelector('section[data-view="hall"]').getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  });
  await page.mouse.move(box.x, box.y);
  await page.mouse.wheel(0, 300, { label: 'wheel along the hall' });
  await settle();
  const wheel = await hallStance(page);
  await page.mouse.move(box.x + 200, box.y);
  await page.mouse.down();
  for (let i = 1; i <= 8; i += 1) {
    await page.mouse.move(box.x + 200 - i * 50, box.y);
  }
  await page.mouse.up();
  await settle();
  const drag = await hallStance(page);
  await page.press('body', 'ArrowLeft');
  await settle();
  const back = await hallStance(page);
  recordCheck(
    checks,
    'desktop-1440-view-hall-walks-by-key-wheel-and-drag',
    key.left > start.left && key.off <= 2 &&
      wheel.left > key.left &&
      drag.left > wheel.left && drag.off <= 2 && !drag.open &&
      back.left < drag.left && back.off <= 2,
    { start, key, wheel, drag, back },
  );
  await page.evaluate(() => {
    document.querySelector('section[data-view="hall"]').scrollLeft = 0;
  });
  await page.waitForTimeout(300);
}

/**
 * The public wall hangs three ways. For each: it shows every public picture, survives a reload,
 * opens a picture and gives focus back, and never scrolls the page sideways.
 */
export async function runViewModeChecks({ page, cfg, checks, screenshots, mobile, helpers }) {
  const { webUrl, evidenceDir, seed } = cfg;
  const { capturePng, collectDiagnostics, hasZeroErrors, recordCheck } = helpers;
  const prefix = mobile ? 'mobile-390' : 'desktop-1440';

  for (const { key, label } of MODES) {
    await page.events();
    await chooseMode(page, key, mobile);
    await page.waitForFunction(
      ({ mode }) =>
        document.querySelector('[data-testid="public-wall-page"]')?.dataset.view === mode,
      { mode: key },
      { timeout: 5_000 },
    );
    // Remembered: a fresh load starts in the mode that was chosen
    await page.goto(`${webUrl}/`);
    await page.waitForSelector('[data-testid="public-masonry"]', {
      state: 'visible',
      timeout: 10_000,
    });
    await page.waitForFunction(
      ({ expected }) =>
        document.querySelectorAll('[data-testid^="media-tile-"]').length === expected,
      { expected: seed.publicMediaIds.length },
      { timeout: 5_000 },
    );
    await page.waitForTimeout(1_100);

    const state = await page.evaluate(() => ({
      view: document.querySelector('[data-testid="public-wall-page"]')?.dataset.view,
      stored: window.localStorage.getItem('shizuku:view'),
      privateLeak: /CONFIDENTIAL|SECRET|PRIVATE_NOTE/.test(document.body.innerText),
      previewLoaded:
        document.querySelector('[data-testid="index-preview"] img.sz-color')?.naturalWidth ?? null,
      hallScrollable: (() => {
        const hall = document.querySelector('section[data-view="hall"]');
        return hall ? hall.scrollWidth > hall.clientWidth : null;
      })(),
    }));
    const diag = await collectDiagnostics(page);
    recordCheck(
      checks,
      `${prefix}-view-${key}`,
      state.view === key &&
        state.stored === key &&
        !state.privateLeak &&
        (key !== 'index' || state.previewLoaded > 0) &&
        (key !== 'hall' || state.hallScrollable === true) &&
        diag.scrollWidth <= diag.innerWidth &&
        hasZeroErrors(diag),
      { label, ...state, ...diag },
    );
    screenshots.push(await capturePng(page, path.join(evidenceDir, `${prefix}-view-${key}.png`)));
    if (key === 'hall' && !mobile) {
      await checkHallWalk(page, checks, recordCheck);
    }

    // Open the first picture and come back to the same place
    const firstId = await page.evaluate(() =>
      document
        .querySelector('[data-testid^="media-tile-"]')
        .getAttribute('data-testid')
        .replace('media-tile-', ''),
    );
    await page.click(`[data-testid="media-tile-${firstId}"]`, { label: `open a picture in ${key}` });
    await page.waitForSelector('[data-testid="media-lightbox"]', {
      state: 'visible',
      timeout: 5_000,
    });
    // Works far along the hall load lazily, so only the picture being opened has to be there
    await page.waitForFunction(
      () => document.querySelector('[data-testid="lightbox-display-image"]')?.naturalWidth > 0,
      {},
      { timeout: 5_000 },
    );
    await page.waitForTimeout(420);
    if (key === 'index') {
      await page.press('body', 'ArrowRight');
      await page.waitForTimeout(500);
    }
    const lastId = await page.evaluate(
      () => document.querySelector('[data-testid="media-lightbox"]').dataset.activeMediaId,
    );
    const previewBehind = await page.evaluate(
      () => document.querySelector('[data-testid="index-preview"]')?.dataset.flipId ?? null,
    );
    await page.press('body', 'Escape');
    await page.waitForFunction(
      () => !document.querySelector('[data-testid="media-lightbox"]'),
      {},
      { timeout: 5_000 },
    );
    await page.waitForTimeout(80);
    const back = await page.evaluate(() => ({
      pathname: window.location.pathname,
      focus: document.activeElement?.getAttribute('data-testid') ?? '',
    }));
    recordCheck(
      checks,
      `${prefix}-view-${key}-lightbox-roundtrip`,
      back.pathname === '/' &&
        back.focus === `media-tile-${lastId}` &&
        (key !== 'index' || (lastId !== firstId && previewBehind === lastId)),
      { firstId, lastId, previewBehind, ...back },
    );
  }
}
