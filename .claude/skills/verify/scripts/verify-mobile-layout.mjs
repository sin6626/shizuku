import path from 'node:path';

/** Phone-only layout states that a desktop run never shows. Expects a 390x844 viewport. */

function readBoxes(page, selectors) {
  return page.evaluate((entries) => {
    const boxes = {};
    for (const [name, selector] of Object.entries(entries)) {
      const rect = document.querySelector(selector)?.getBoundingClientRect();
      boxes[name] = rect
        ? { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom }
        : null;
    }
    return { boxes, width: document.documentElement.clientWidth, height: window.innerHeight };
  }, selectors);
}

function overlaps(a, b) {
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
}

function insideScreen(box, width, height) {
  return box.left >= 0 && box.right <= width && box.top >= 0 && box.bottom <= height;
}

const FORM = {
  message: '.sz-login-key [role="alert"]',
  input: '#admin-password',
  button: '[data-testid="login-submit-btn"]',
  homeLink: '.sz-login-home',
};

/** Signed out: a wrong password and a failed session check must both stay readable. */
export async function runMobileLoginChecks({ page, cfg, checks, screenshots, helpers }) {
  const { webUrl, evidenceDir } = cfg;
  const { capturePng, collectDiagnostics, hasZeroErrors, recordCheck, waitForPageSettled } =
    helpers;

  await page.events();
  await page.goto(`${webUrl}/login`);
  await waitForPageSettled(page, { requireImages: true, selector: '[data-testid="login-page"]' });
  await page.fill('#admin-password', 'wrong-password-on-phone');
  await page.click('[data-testid="login-submit-btn"]', { label: 'submit wrong password on phone' });
  await page.waitForSelector(FORM.message, { state: 'visible', timeout: 5_000 });
  await page.waitForTimeout(900);

  const measure = async () => {
    const { boxes, width, height } = await readBoxes(page, FORM);
    const parts = Object.entries(boxes);
    const collisions = parts.flatMap(([name, box], i) =>
      parts.slice(i + 1).filter(([, other]) => overlaps(box, other)).map(([other]) => `${name}/${other}`),
    );
    return { boxes, width, height, collisions };
  };
  const wrong = await measure();
  const diag = await collectDiagnostics(page);
  screenshots.push(await capturePng(page, path.join(evidenceDir, 'mobile-390-login-error.png')));

  // The longest message the app has, doubled, has to push the button down instead of covering it
  await page.evaluate((selector) => {
    document.querySelector(selector).textContent = '无法连接服务器，请检查网络后重试。'.repeat(2);
  }, FORM.message);
  const long = await measure();
  recordCheck(
    checks,
    'private-mobile-390-login-error-no-overlap',
    wrong.collisions.length === 0 &&
      long.collisions.length === 0 &&
      long.boxes.message.bottom - long.boxes.message.top >
        wrong.boxes.message.bottom - wrong.boxes.message.top &&
      Object.values(wrong.boxes).every((box) => insideScreen(box, wrong.width, wrong.height)) &&
      diag.scrollWidth <= diag.innerWidth &&
      hasZeroErrors(diag),
    { wrong, long, ...diag },
  );

  // Session check fails: its banner belongs above the form, inside the screen
  await page.cdp('Network.setBlockedURLs', { urls: ['*/api/v1/auth/me*'] });
  try {
    await page.goto(`${webUrl}/login`);
    await page.waitForSelector('[data-testid="error-banner"]', { state: 'visible', timeout: 5_000 });
    await page.waitForTimeout(400);
    const { boxes, width, height } = await readBoxes(page, {
      banner: '[data-testid="error-banner"]',
      form: '.sz-login-key',
    });
    screenshots.push(
      await capturePng(page, path.join(evidenceDir, 'mobile-390-login-session-error.png')),
    );
    recordCheck(
      checks,
      'private-mobile-390-login-session-banner-in-place',
      insideScreen(boxes.banner, width, height) && !overlaps(boxes.banner, boxes.form),
      { boxes, width, height },
    );
  } finally {
    await page.cdp('Network.setBlockedURLs', { urls: [] });
    // The blocked request was intended; later checks start with a clean record
    await page.events();
  }
}

/** Signed in, on a collection: no search box in the top bar, and "add" still sits at the right edge. */
export async function runMobileCollectionChecks({ page, cfg, checks, screenshots, helpers }) {
  const { webUrl, evidenceDir, seed } = cfg;
  const { capturePng, collectDiagnostics, hasZeroErrors, recordCheck, waitForPageSettled } =
    helpers;

  await page.events();
  await page.goto(
    `${webUrl}/library/collections/${encodeURIComponent(seed.publicCollectionSlugs[0])}`,
  );
  await waitForPageSettled(page, {
    requireImages: true,
    selector: '[data-testid="library-collection-masonry"]',
  });
  const { boxes, width } = await readBoxes(page, {
    menu: '[data-testid="library-drawer-trigger"]',
    upload: '[data-testid="library-upload-btn"]',
  });
  const diag = await collectDiagnostics(page);
  screenshots.push(
    await capturePng(page, path.join(evidenceDir, 'mobile-390-library-collection.png')),
  );
  recordCheck(
    checks,
    'private-mobile-390-library-collection-topbar',
    boxes.menu.left <= 8 &&
      width - boxes.upload.right <= 8 &&
      boxes.upload.right - boxes.upload.left >= 44 &&
      diag.scrollWidth <= diag.innerWidth &&
      diag.brokenImages.length === 0 &&
      hasZeroErrors(diag),
    { boxes, width, ...diag },
  );

  // The head's controls share one row under the name: no lone delete icon hanging over the pictures
  const head = await page.evaluate(() => {
    const controls = [...document.querySelectorAll('[data-testid="collection-manage-bar"] .sz-collection-actions > *')];
    const rects = controls.map((el) => el.getBoundingClientRect());
    return {
      tops: rects.map((r) => Math.round(r.top)),
      smallest: Math.min(...rects.map((r) => Math.min(r.width, r.height))),
      right: Math.max(...rects.map((r) => r.right)),
      lonelyDelete: Boolean(document.querySelector('[data-testid="collection-manage-bar"] > [data-testid="collection-delete-btn"]')),
    };
  });
  recordCheck(
    checks,
    'private-mobile-390-collection-head-one-row',
    head.tops.length >= 2 &&
      new Set(head.tops).size === 1 &&
      head.smallest >= 44 &&
      head.right <= width &&
      !head.lonelyDelete,
    head,
  );

  // Choosing in a collection: the count moves to the top bar; the bottom bar keeps four actions in reach
  await page.click('[data-testid="library-select-mode-btn"]', { label: 'start choosing in collection' });
  const firstTile = await page.evaluate(
    () => document.querySelector('[data-testid^="media-tile-"]')?.dataset.testid ?? '',
  );
  await page.click(`[data-testid="${firstTile}"]`, { label: 'choose first picture' });
  await page.waitForSelector('[data-testid="batch-selection-bar"]', { state: 'visible', timeout: 3_000 });
  await page.waitForTimeout(500);
  const bar = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="batch-selection-bar"]');
    const r = el.getBoundingClientRect();
    const buttons = [...el.querySelectorAll('button')].filter((b) => getComputedStyle(b).display !== 'none');
    return {
      left: r.left,
      right: r.right,
      overflow: el.scrollWidth - el.clientWidth,
      buttons: buttons.map((b) => ({
        text: b.textContent.trim(),
        w: Math.round(b.getBoundingClientRect().width),
        h: Math.round(b.getBoundingClientRect().height),
        right: Math.round(b.getBoundingClientRect().right),
      })),
      count: document.querySelector('[data-testid="library-select-count"]')?.textContent?.trim() ?? '',
    };
  });
  screenshots.push(
    await capturePng(page, path.join(evidenceDir, 'mobile-390-library-collection-batch.png')),
  );
  recordCheck(
    checks,
    'private-mobile-390-collection-batch-bar-fits',
    bar.left >= 0 &&
      bar.right <= width &&
      bar.overflow <= 0 &&
      bar.buttons.length === 4 &&
      bar.buttons.every((b) => b.w >= 44 && b.h >= 44 && b.right <= width) &&
      bar.count === '已选 1 张',
    bar,
  );
  await page.click('[data-testid="library-select-mode-btn"]', { label: 'stop choosing' });
}

/**
 * Settings on a phone: a solid bar with the title in it (nothing reads through when scrolled),
 * finger-sized targets, and an add-storage dialog that scrolls inside 90dvh with both buttons in sight.
 */
export async function runMobileSettingsChecks({ page, cfg, checks, screenshots, helpers }) {
  const { webUrl, evidenceDir } = cfg;
  const { capturePng, collectDiagnostics, hasZeroErrors, recordCheck, waitForPageSettled } =
    helpers;

  await page.events();
  await page.goto(`${webUrl}/library/settings`);
  await waitForPageSettled(page, { requireImages: false, selector: '[data-testid="storage-active-card"]' });
  await page.evaluate(() => window.scrollTo(0, 240));
  await page.waitForTimeout(300);
  const top = await page.evaluate(() => {
    const bar = document.querySelector('[data-testid="library-topbar"]');
    const r = bar.getBoundingClientRect();
    // Sample the bar: every point must belong to the bar itself, never to the page scrolled under it
    const foreign = [];
    for (let x = 4; x < r.width; x += 24) {
      for (const y of [4, r.height / 2, r.height - 4]) {
        const hit = document.elementFromPoint(x, y);
        if (hit && !bar.contains(hit)) {
          foreign.push(hit.className?.toString() ?? hit.tagName);
        }
      }
    }
    const cs = getComputedStyle(bar);
    const targets = [...document.querySelectorAll(
      '[data-testid="library-settings-page"] button, [data-testid="library-topbar"] button',
    )].filter((el) => el.offsetParent !== null);
    return {
      bg: cs.backgroundColor,
      barTitle: bar.querySelector('.sz-top-title')?.textContent?.trim() ?? '',
      foreign: foreign.length,
      small: targets
        .map((el) => ({ label: el.textContent.trim() || el.getAttribute('aria-label'), w: el.offsetWidth, h: el.offsetHeight }))
        .filter((t) => t.w < 44 || t.h < 44),
    };
  });
  const diag = await collectDiagnostics(page);
  screenshots.push(await capturePng(page, path.join(evidenceDir, 'mobile-390-settings-scrolled.png')));
  recordCheck(
    checks,
    'private-mobile-390-settings-solid-bar-and-targets',
    top.bg === 'rgb(255, 255, 255)' &&
      top.barTitle === '设置' &&
      top.foreign === 0 &&
      top.small.length === 0 &&
      diag.scrollWidth <= diag.innerWidth &&
      hasZeroErrors(diag),
    { ...top, ...diag },
  );

  await page.evaluate(() => window.scrollTo(0, 0));
  await page.click('[data-testid="storage-add-btn"]', { label: 'open add storage on phone' });
  await page.waitForSelector('[data-testid="storage-dialog-panel"]', { state: 'visible', timeout: 3_000 });
  await page.click('[data-testid="storage-provider-s3"]', { label: 'pick generic S3' });
  await page.waitForTimeout(700);
  const dialog = await page.evaluate(() => {
    const panel = document.querySelector('[data-testid="storage-dialog-panel"]');
    const box = (sel) => {
      const r = document.querySelector(sel)?.getBoundingClientRect();
      return r ? { top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right), w: Math.round(r.width), h: Math.round(r.height) } : null;
    };
    const fields = ['private-bucket', 'public-bucket', 'endpoint'].map((key) => {
      const input = document.querySelector(`[data-testid="storage-field-${key}"]`);
      const ctx = document.createElement('canvas').getContext('2d');
      ctx.font = getComputedStyle(input).font;
      const cs = getComputedStyle(input);
      const room = input.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
      return { key, room: Math.round(room), needs: Math.round(ctx.measureText(input.placeholder).width) };
    });
    return {
      vh: window.innerHeight,
      vw: window.innerWidth,
      panel: box('[data-testid="storage-dialog-panel"]'),
      test: box('[data-testid="storage-dialog-test"]'),
      save: box('[data-testid="storage-dialog-save"]'),
      scrolls: panel.querySelector('.sz-dialog-body').scrollHeight > panel.querySelector('.sz-dialog-body').clientHeight,
      fields,
    };
  });
  screenshots.push(await capturePng(page, path.join(evidenceDir, 'mobile-390-settings-add-storage.png')));
  recordCheck(
    checks,
    'private-mobile-390-storage-dialog-fits',
    dialog.panel.h <= Math.ceil(dialog.vh * 0.9) &&
      dialog.panel.bottom <= dialog.vh &&
      [dialog.test, dialog.save].every((b) => b && b.bottom <= dialog.vh && b.h >= 44 && b.right <= dialog.vw) &&
      dialog.fields.every((f) => f.needs <= f.room),
    dialog,
  );
  // Switching the type counts as an edit, so closing asks once before throwing it away
  await page.press('body', 'Escape');
  await page.waitForSelector('[data-testid="confirm-dialog-confirm"]', { state: 'visible', timeout: 3_000 });
  await page.click('[data-testid="confirm-dialog-confirm"]', { label: 'discard the draft' });
  await page.waitForFunction(
    () => !document.querySelector('[data-testid="storage-dialog-panel"]'),
    {},
    { timeout: 3_000 },
  );
}
