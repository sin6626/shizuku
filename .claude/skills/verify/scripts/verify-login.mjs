import path from 'node:path';

/**
 * Signed out, as if the server offered GitHub and Google: the page is laid out once (nothing
 * jumps while /me and the wall answer), the buttons lead to the server's sign-in routes, a
 * refused account is told so, and the password fallback is a real password field that takes
 * focus only when asked for. The verify stack has no real OAuth app, so /api/v1/auth/me is
 * answered in the page; it and the wall are held back 200ms, as a far-away server would.
 */
const SLOW_SERVER_WITH_PROVIDERS = `(() => {
  const real = window.fetch.bind(window);
  const later = (value) => new Promise((resolve) => setTimeout(() => resolve(value), 200));
  window.fetch = (input, init) => {
    const pathname = new URL(typeof input === 'string' ? input : input.url, location.href).pathname;
    if (pathname === '/api/v1/auth/me') {
      return later(new Response(JSON.stringify({ authenticated: false, providers: ['github', 'google'] }), {
        status: 200, headers: { 'Content-Type': 'application/json' },
      }));
    }
    if (pathname === '/api/v1/public/wall') {
      return later().then(() => real(input, init));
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
    if (performance.now() - started < 3000) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
})();`;

const VIEWPORTS = [
  { name: 'mobile-390', width: 390, height: 844, mobile: true },
  { name: 'desktop-1440', width: 1440, height: 900, mobile: false },
];

export async function runLoginWaysChecks({ page, cfg, checks, screenshots, helpers }) {
  const { webUrl, evidenceDir } = cfg;
  const { capturePng, collectDiagnostics, hasZeroErrors, recordCheck, setViewport, waitForPageSettled } =
    helpers;
  const shot = async (name) => screenshots.push(await capturePng(page, path.join(evidenceDir, name)));

  const { identifier } = await page.cdp('Page.addScriptToEvaluateOnNewDocument', {
    source: SLOW_SERVER_WITH_PROVIDERS,
  });
  try {
    for (const viewport of VIEWPORTS) {
      await setViewport(page, viewport);
      await page.events();
      await page.goto(`${webUrl}/login?error=denied`);
      await page.waitForSelector('[data-testid="login-github"]', { state: 'visible', timeout: 10_000 });
      await waitForPageSettled(page, { requireImages: true, selector: '[data-testid="login-page"]' });
      await page.waitForTimeout(800);

      const frames = await page.evaluate(() => window.__loginFrames);
      const last = frames.at(-1);
      const drift = frames.reduce(
        (worst, f) =>
          Math.max(
            worst,
            Math.abs(f.x - last.x),
            Math.abs(f.y - last.y),
            f.px === null || last.px === null ? 0 : Math.abs(f.px - last.px),
            f.py === null || last.py === null ? 0 : Math.abs(f.py - last.py),
          ),
        0,
      );
      recordCheck(
        checks,
        `${viewport.name}-login-laid-out-once`,
        frames.length > 0 && frames.every((f) => f.px !== null) && drift <= 1,
        { frames: frames.length, drift, first: frames[0], last },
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
    }
  } finally {
    await page.cdp('Page.removeScriptToEvaluateOnNewDocument', { identifier });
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
