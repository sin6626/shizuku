import path from 'node:path';

/**
 * Signed out, as if the server offered GitHub and Google: the page is laid out once (nothing
 * jumps while /me and the wall answer), the buttons lead to the server's sign-in routes, a
 * refused account is told so, and the password fallback is a real password field that takes
 * focus only when asked for. The verify stack has no real OAuth app, so /api/v1/auth/me is
 * answered in the page; it and the wall are held back 200ms, as a far-away server would.
 */
/** A far-away server that offers GitHub and Google; the wall can also come back empty. */
const fakeServer = ({ meMs, wallMs, emptyWall }) => `(() => {
  const real = window.fetch.bind(window);
  const after = (ms, value) => new Promise((resolve) => setTimeout(() => resolve(value), ms));
  const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
  window.fetch = (input, init) => {
    const pathname = new URL(typeof input === 'string' ? input : input.url, location.href).pathname;
    if (pathname === '/api/v1/auth/me') {
      return after(${meMs}, json({ authenticated: false, providers: ['github', 'google'] }));
    }
    if (pathname === '/api/v1/public/wall') {
      if (${emptyWall}) return after(${wallMs}, json({ items: [], nextCursor: null }));
      // A fresh address each visit, so the picture really loads (and fades in) instead of coming from cache
      const fresh = (url) => url + (url.includes('?') ? '&' : '?') + 'visit=' + Math.random().toString(36).slice(2);
      return after(${wallMs})
        .then(() => real(input, init))
        .then((res) => res.json())
        .then((body) => json({ ...body, items: body.items.map((item) => ({ ...item, thumbUrl: fresh(item.thumbUrl), displayUrl: fresh(item.displayUrl) })) }));
    }
    return real(input, init);
  };
  // Where the title and the picture are on every frame once the sign-in panel is visible
  window.__loginFrames = [];
  const started = performance.now();
  const tick = () => {
    const title = document.querySelector('.sz-login h1');
    const panel = document.querySelector('.sz-login-panel');
    const picture = document.querySelector('.sz-water');
    if (title && panel && Number(getComputedStyle(panel).opacity) > 0.01) {
      const t = title.getBoundingClientRect();
      const p = picture?.getBoundingClientRect();
      window.__loginFrames.push({ x: t.x, y: t.y, px: p?.x ?? null, py: p?.y ?? null });
    }
    // The picture's layers: how many images and screened layers, and how far it has faded in
    const ink = document.querySelector('.sz-water-ink');
    if (ink) {
      window.__inkFrames.push({
        images: ink.querySelectorAll('img').length,
        screened: [ink, ...ink.querySelectorAll('*')].filter(
          (el) => getComputedStyle(el).mixBlendMode === 'screen',
        ).length,
        opacity: Number(getComputedStyle(ink).opacity),
      });
    }
    if (performance.now() - started < 3000) requestAnimationFrame(tick);
  };
  window.__inkFrames = [];
  requestAnimationFrame(tick);
})();`;

/** Largest movement of the title (and the picture, while there is one) after the panel appeared. */
async function frameDrift(page) {
  const frames = await page.evaluate(() => window.__loginFrames);
  const last = frames.at(-1);
  const gap = (a, b) => (a === null || b === null ? 0 : Math.abs(a - b));
  const drift = frames.reduce(
    (worst, f) => Math.max(worst, gap(f.x, last.x), gap(f.y, last.y), gap(f.px, last.px), gap(f.py, last.py)),
    0,
  );
  return { frames: frames.length, drift, first: frames[0], last };
}

const VIEWPORTS = [
  { name: 'mobile-390', width: 390, height: 844, mobile: true },
  { name: 'desktop-1440', width: 1440, height: 900, mobile: false },
];

export async function runLoginWaysChecks({ page, cfg, checks, screenshots, helpers }) {
  const { webUrl, evidenceDir } = cfg;
  const { capturePng, collectDiagnostics, hasZeroErrors, recordCheck, setViewport, waitForPageSettled } =
    helpers;
  const shot = async (name) => screenshots.push(await capturePng(page, path.join(evidenceDir, name)));

  for (const viewport of VIEWPORTS) {
    await setViewport(page, viewport);

    // Both answers 200ms away, a picture on the wall
    const { identifier } = await page.cdp('Page.addScriptToEvaluateOnNewDocument', {
      source: fakeServer({ meMs: 200, wallMs: 200, emptyWall: false }),
    });
    try {
      await page.events();
      await page.goto(`${webUrl}/login?error=denied`);
      await page.waitForSelector('[data-testid="login-github"]', { state: 'visible', timeout: 10_000 });
      await waitForPageSettled(page, { requireImages: true, selector: '[data-testid="login-page"]' });
      await page.waitForTimeout(800);

      const laidOut = await frameDrift(page);
      recordCheck(
        checks,
        `${viewport.name}-login-laid-out-once`,
        laidOut.frames > 0 && laidOut.first.px !== null && laidOut.drift <= 1,
        laidOut,
      );

      // One image screened onto the blue once, faded in without going back: a stand-in layer under
      // it added up with it, then darkened and fringed the hand-over (review rounds 3 to 5)
      const fade = await page.evaluate(() => window.__inkFrames);
      const backwards = fade.some((f, i) => i > 0 && f.opacity < fade[i - 1].opacity - 0.001);
      recordCheck(
        checks,
        `${viewport.name}-login-picture-is-one-layer`,
        fade.length > 0 &&
          fade.every((f) => f.images === 1 && f.screened === 1) &&
          !backwards &&
          fade.at(-1).opacity === 1,
        {
          frames: fade.length,
          fading: fade.filter((f) => f.opacity > 0.01 && f.opacity < 0.99).length,
          images: [...new Set(fade.map((f) => f.images))],
          screened: [...new Set(fade.map((f) => f.screened))],
          backwards,
        },
      );

      const ways = await page.evaluate(() => ({
        github: document.querySelector('[data-testid="login-github"]')?.getAttribute('href'),
        google: document.querySelector('[data-testid="login-google"]')?.getAttribute('href'),
        alert: document.querySelector('.sz-login-panel > [role="alert"]')?.textContent ?? '',
        query: location.search,
        passwordShown: document.querySelector('#admin-password') !== null,
        altHeight: document.querySelector('.sz-login-alt')?.getBoundingClientRect().height ?? 0,
      }));
      await shot(`${viewport.name}-login-ways.png`);
      recordCheck(
        checks,
        `${viewport.name}-login-oauth-buttons-and-refusal`,
        ways.github === '/api/v1/auth/oauth/github' &&
          ways.google === '/api/v1/auth/oauth/google' &&
          ways.alert.includes('这个账号不能进入') &&
          ways.query === '' &&
          !ways.passwordShown &&
          ways.altHeight >= 44,
        ways,
      );

      await page.hover('[data-testid="login-github"]', { label: 'hover GitHub sign-in' });
      await page.waitForTimeout(300);
      await shot(`${viewport.name}-login-hover-github.png`);
      await page.hover('text=用口令登录', { label: 'hover password link' });
      await page.waitForTimeout(300);
      await shot(`${viewport.name}-login-hover-password-link.png`);

      await page.click('text=用口令登录', { label: 'open the password fallback' });
      await page.waitForSelector('#admin-password', { state: 'visible', timeout: 5_000 });
      await page.fill('#admin-password', 'abcdef');
      await page.waitForTimeout(400);
      const field = await page.evaluate(() => {
        const input = document.querySelector('#admin-password');
        return { type: input.type, focused: document.activeElement === input };
      });
      const diag = await collectDiagnostics(page);
      await shot(`${viewport.name}-login-password-fallback.png`);
      recordCheck(
        checks,
        `${viewport.name}-login-password-fallback-is-a-password-field`,
        // A text field would hand the key to the input method (pinyin candidates, phone suggestions)
        field.type === 'password' &&
          field.focused &&
          diag.scrollWidth <= diag.innerWidth &&
          hasZeroErrors(diag),
        { field, ...diag },
      );
    } finally {
      await page.cdp('Page.removeScriptToEvaluateOnNewDocument', { identifier });
    }

    // A new site: nothing public yet, and the empty wall answers after /me
    const empty = await page.cdp('Page.addScriptToEvaluateOnNewDocument', {
      source: fakeServer({ meMs: 60, wallMs: 400, emptyWall: true }),
    });
    try {
      await page.goto(`${webUrl}/login`);
      await page.waitForSelector('.sz-login-panel[data-settled="true"]', { timeout: 10_000 });
      await page.waitForTimeout(600);
      const bare = await frameDrift(page);
      const picture = await page.evaluate(
        () => document.querySelector('[data-testid="login-page"]').dataset.picture,
      );
      recordCheck(
        checks,
        `${viewport.name}-login-empty-wall-laid-out-once`,
        picture === 'false' && bare.frames > 0 && bare.drift <= 1,
        { picture, ...bare },
      );
    } finally {
      await page.cdp('Page.removeScriptToEvaluateOnNewDocument', { identifier: empty.identifier });
    }
  }

  // The login check fails slowly; retrying must not take the password field away while it waits
  const failing = await page.cdp('Page.addScriptToEvaluateOnNewDocument', {
    source: `(() => {
      const real = window.fetch.bind(window);
      window.fetch = (input, init) => {
        const pathname = new URL(typeof input === 'string' ? input : input.url, location.href).pathname;
        return pathname === '/api/v1/auth/me'
          ? new Promise((_, reject) => setTimeout(() => reject(new TypeError('Failed to fetch')), 600))
          : real(input, init);
      };
    })();`,
  });
  try {
    await page.goto(`${webUrl}/login`);
    await page.waitForSelector('[data-testid="retry-button"]', { state: 'visible', timeout: 10_000 });
    await page.waitForSelector('.sz-login-panel[data-settled="true"]', { timeout: 10_000 });
    await page.waitForTimeout(300);
    await page.evaluate(() => {
      window.__panelLowest = 1;
      window.__fieldTops = [];
      window.__retryBusy = false;
      const started = performance.now();
      const tick = () => {
        const panel = document.querySelector('.sz-login-panel');
        window.__panelLowest = Math.min(window.__panelLowest, Number(getComputedStyle(panel).opacity));
        const field = document.querySelector('#admin-password');
        if (field) window.__fieldTops.push(field.getBoundingClientRect().top);
        const retry = document.querySelector('[data-testid="retry-button"]');
        if (retry?.disabled && retry.getAttribute('aria-busy') === 'true') window.__retryBusy = true;
        if (performance.now() - started < 1000) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    await page.click('[data-testid="retry-button"]', { label: 'retry the login check' });
    await page.waitForTimeout(1100);
    const retry = await page.evaluate(() => ({
      lowest: window.__panelLowest,
      password: document.querySelector('#admin-password') !== null,
      fieldMoved: Math.max(...window.__fieldTops) - Math.min(...window.__fieldTops),
      busyWhileRetrying: window.__retryBusy,
    }));
    recordCheck(
      checks,
      'private-login-retry-keeps-the-panel',
      retry.lowest >= 0.99 && retry.password && retry.fieldMoved <= 1 && retry.busyWhileRetrying,
      retry,
    );
  } finally {
    await page.cdp('Page.removeScriptToEvaluateOnNewDocument', { identifier: failing.identifier });
    // The failed checks were intended; later checks start with a clean record
    await page.events();
  }

  // Password only (no provider configured): the field is there but waits to be clicked
  await page.goto(`${webUrl}/login`);
  await page.waitForSelector('#admin-password', { state: 'visible', timeout: 10_000 });
  await page.waitForTimeout(400);
  const idle = await page.evaluate(() => ({
    focused: document.activeElement === document.querySelector('#admin-password'),
    active: document.activeElement?.tagName ?? null,
  }));
  recordCheck(checks, 'private-login-password-only-does-not-grab-focus', !idle.focused, idle);

  // The picture cannot be fetched: no blue block, no broken image, just the sign-in column
  await page.cdp('Network.setBlockedURLs', { urls: ['*/_mock-s3/*'] });
  try {
    await page.goto(`${webUrl}/login`);
    await page.waitForSelector('[data-testid="login-page"][data-picture="false"]', {
      state: 'visible',
      timeout: 10_000,
    });
    // Let the sign-in column finish fading in before it is photographed
    await page.waitForTimeout(400);
    const lost = await page.evaluate(() => ({
      picture: document.querySelector('.sz-water') !== null,
      title: document.querySelector('.sz-login h1')?.getBoundingClientRect().x ?? null,
    }));
    await shot('desktop-1440-login-picture-unavailable.png');
    recordCheck(
      checks,
      'private-login-picture-unavailable-falls-back-to-one-column',
      !lost.picture && lost.title !== null,
      lost,
    );
  } finally {
    await page.cdp('Network.setBlockedURLs', { urls: [] });
    // The blocked requests were intended; later checks start with a clean record
    await page.events();
  }
}
