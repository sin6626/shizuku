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
  message: '.sz-login form [role="alert"]',
  input: '#admin-password',
  button: '[data-testid="login-submit-btn"]',
  homeLink: '.sz-login form > a',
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
      form: '.sz-login form',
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
}
