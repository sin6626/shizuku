import path from 'node:path';

/**
 * The login page, signed out. One rule holds in every situation the network can put it in: once the
 * sign-in panel is visible, the title, the password field and the picture's place never move
 * (five review rounds each found one more way they did). Around that: the buttons lead to the
 * server's sign-in routes, a refused account is told so, the password fallback is a real password
 * field that takes focus only when asked for, and the picture is one layer that fades in whole.
 * The verify stack has no OAuth app, so /api/v1/auth/me is answered in the page.
 */

/**
 * @param {object} o
 * @param {number} o.meMs when /me answers
 * @param {'ok' | 'fail' | 'hang'} [o.me]
 * @param {string[]} [o.providers]
 * @param {boolean} [o.breakPicture] the login picture fails to load (its address is swapped for a broken one)
 * @param {number} [o.watchMs] how long to record frames
 */
const fakeServer = ({ meMs, me = 'ok', providers = ['github', 'google'], breakPicture = false, watchMs = 3000 }) => `(() => {
  const real = window.fetch.bind(window);
  const after = (ms, value) => new Promise((resolve) => setTimeout(() => resolve(value), ms));
  const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
  window.fetch = (input, init) => {
    const pathname = new URL(typeof input === 'string' ? input : input.url, location.href).pathname;
    if (pathname === '/api/v1/auth/me') {
      // Hangs like a dead server: only the page's own abort ends it, as it would a real request
      if (${JSON.stringify(me)} === 'hang') return new Promise((_, reject) => init?.signal?.addEventListener('abort', () => reject(new DOMException('The operation was aborted.', 'AbortError'))));
      if (${JSON.stringify(me)} === 'fail') return after(${meMs}).then(() => Promise.reject(new TypeError('Failed to fetch')));
      return after(${meMs}, json({ authenticated: false, providers: ${JSON.stringify(providers)} }));
    }
    return real(input, init);
  };
  // Blocking the request would also block importing the picture (a module request in dev), so the
  // picture's own load is broken instead, and the page's real error handling takes it from there
  if (${breakPicture}) {
    const setAttribute = Element.prototype.setAttribute;
    Element.prototype.setAttribute = function (name, value) {
      const broken = this.tagName === 'IMG' && name === 'src' && String(value).includes('login-shin');
      return setAttribute.call(this, name, broken ? '/missing-login-picture.webp' : value);
    };
    const src = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src');
    Object.defineProperty(HTMLImageElement.prototype, 'src', {
      ...src,
      set(value) { src.set.call(this, String(value).includes('login-shin') ? '/missing-login-picture.webp' : value); },
    });
  }
  window.__loginFrames = [];
  window.__inkFrames = [];
  const started = performance.now();
  const box = (el) => (el ? el.getBoundingClientRect() : null);
  const tick = () => {
    const panel = document.querySelector('.sz-login-panel');
    if (panel && Number(getComputedStyle(panel).opacity) > 0.01) {
      const title = box(document.querySelector('.sz-login h1'));
      const field = box(document.querySelector('#admin-password'));
      const wall = box(document.querySelector('.sz-water'));
      window.__loginFrames.push({
        x: title.x, y: title.y,
        fx: field?.x ?? null, fy: field?.y ?? null,
        px: wall?.x ?? null, py: wall?.y ?? null,
      });
    }
    const ink = document.querySelector('.sz-water-ink');
    if (ink) {
      window.__inkFrames.push({
        images: ink.querySelectorAll('img').length,
        screened: [ink, ...ink.querySelectorAll('*')].filter((el) => getComputedStyle(el).mixBlendMode === 'screen').length,
        opacity: Number(getComputedStyle(ink).opacity),
      });
    }
    if (performance.now() - started < ${watchMs}) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
})();`;

/** Largest movement of the title, the password field and the picture's place across recorded frames. */
async function steadiness(page) {
  const frames = await page.evaluate(() => window.__loginFrames);
  const lastOf = (key) => [...frames].reverse().find((f) => f[key] !== null)?.[key] ?? null;
  const drift = (key) => {
    const last = lastOf(key);
    return frames.reduce((worst, f) => (f[key] === null || last === null ? worst : Math.max(worst, Math.abs(f[key] - last))), 0);
  };
  const moved = Math.max(...['x', 'y', 'fx', 'fy', 'px', 'py'].map(drift));
  return { frames: frames.length, moved, field: lastOf('fy') !== null, picturePlace: lastOf('px') !== null };
}

/**
 * Whether the print is really painted on the light table: the share of pixels in the middle of the plate that are
 * neither the table's paper nor the bare wall under a missing picture, read from a screenshot. Also how the two
 * .sz-water layers that are not the moving water sit (this print, and a stand-in for the upload tray's colour layer):
 * the water's rule once caught them too, fixed at z-index -1, and the print sank under its own paper while every
 * opacity still read 1.
 */
async function pictureIsSeen(page) {
  const clip = await page.evaluate(() => {
    const r = document.querySelector('.sz-login-plate').getBoundingClientRect();
    return { x: r.left + r.width / 2 - 40, y: r.top + r.height / 2 - 40, width: 80, height: 80, scale: 1 };
  });
  const { data } = await page.cdp('Page.captureScreenshot', { format: 'png', fromSurface: true, clip });
  return page.evaluate(async (png) => {
    const img = new Image();
    img.src = `data:image/png;base64,${png}`;
    await img.decode();
    const canvas = Object.assign(document.createElement('canvas'), { width: img.width, height: img.height });
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0);
    const px = ctx.getImageData(0, 0, img.width, img.height).data;
    const rgb = (el) => getComputedStyle(el).backgroundColor.match(/\d+/g).slice(0, 3).map(Number);
    const papers = [rgb(document.querySelector('.sz-login-table')), rgb(document.querySelector('.sz-login-plate > .sz-water'))];
    let inked = 0;
    for (let i = 0; i < px.length; i += 4) {
      if (papers.every(([r, g, b]) => Math.abs(px[i] - r) + Math.abs(px[i + 1] - g) + Math.abs(px[i + 2] - b) > 24)) inked += 1;
    }
    const tray = document.body.appendChild(Object.assign(document.createElement('span'), { className: 'sz-dock-print' }));
    tray.innerHTML = '<img class="sz-water" alt="">';
    const sits = (el) => ({ position: getComputedStyle(el).position, zIndex: getComputedStyle(el).zIndex });
    const layers = [sits(document.querySelector('.sz-login-plate > .sz-water')), sits(tray.firstChild)];
    tray.remove();
    return { inked: inked / (px.length / 4), papers, layers };
  }, data);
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
  /** Load /login with the server faked as given, run `act`, and return how far things moved. */
  const visit = async (fake, { act = async () => {} } = {}) => {
    const { identifier } = await page.cdp('Page.addScriptToEvaluateOnNewDocument', {
      source: fakeServer(fake),
    });
    try {
      await page.goto(`${webUrl}/login`);
      await page.waitForSelector('.sz-login-panel[data-settled="true"]', { timeout: 10_000 });
      await act();
      return await steadiness(page);
    } finally {
      await page.cdp('Page.removeScriptToEvaluateOnNewDocument', { identifier });
    }
  };

  // Each row is one way the network or the owner can treat the page
  const SCENARIOS = [
    // The picture cannot be had: its place stays a pale wall and nothing moves
    { name: 'picture-unavailable', fake: { meMs: 60, breakPicture: true }, bareWall: true },
    { name: 'me-fails', fake: { meMs: 600, me: 'fail' } },
    // The page gives up on /me after 5s and offers the password
    { name: 'me-never-answers', fake: { meMs: 0, me: 'hang', watchMs: 7000 } },
    {
      name: 'wrong-password-then-typing',
      fake: { meMs: 60, providers: [], watchMs: 6000 },
      act: async () => {
        await page.fill('#admin-password', 'wrong-password-for-steadiness');
        await page.click('[data-testid="login-submit-btn"]', { label: 'submit a wrong password' });
        await page.waitForSelector('#login-error', { state: 'visible', timeout: 5_000 });
        await page.fill('#admin-password', 'wrong-password-for-steadiness-x');
      },
    },
  ];

  for (const viewport of VIEWPORTS) {
    await setViewport(page, viewport);
    await page.events();

    // Both answers 200ms away, a picture on the wall, an account that was refused
    const { identifier } = await page.cdp('Page.addScriptToEvaluateOnNewDocument', {
      source: fakeServer({ meMs: 200 }),
    });
    try {
      await page.goto(`${webUrl}/login?error=denied`);
      await page.waitForSelector('[data-testid="login-github"]', { state: 'visible', timeout: 10_000 });
      await waitForPageSettled(page, { requireImages: true, selector: '[data-testid="login-page"]' });
      await page.waitForTimeout(800);

      const loading = await steadiness(page);
      recordCheck(
        checks,
        `${viewport.name}-login-steady-while-loading`,
        loading.frames > 0 && loading.picturePlace && loading.moved <= 1,
        loading,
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

      const seen = await pictureIsSeen(page);
      recordCheck(
        checks,
        `${viewport.name}-login-picture-is-seen-on-the-plate`,
        seen.inked >= 0.9 && seen.layers.every((layer) => layer.position !== 'fixed' && !(Number(layer.zIndex) < 0)),
        seen,
      );

      // What a screen reader says for each way in: its words alone, never the arrow drawn after them
      const accessibleName = async (selector) => {
        const { root } = await page.cdp('DOM.getDocument', { depth: 0 });
        const { nodeId } = await page.cdp('DOM.querySelector', { nodeId: root.nodeId, selector });
        const { nodes } = await page.cdp('Accessibility.getPartialAXTree', { nodeId, fetchRelatives: false });
        return nodes[0]?.name?.value ?? null;
      };
      const said = [
        await accessibleName('[data-testid="login-github"]'),
        await accessibleName('[data-testid="login-google"]'),
      ];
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
          ways.altHeight >= 44 &&
          said[0] === '使用 GitHub 登录' &&
          said[1] === '使用 Google 登录',
        { ...ways, said },
      );

      // The page was finished in Geist once; it now speaks in the site's three voices, and no Geist face is even loaded
      const voices = await page.evaluate(() => {
        const face = (selector) => getComputedStyle(document.querySelector(selector)).fontFamily;
        return {
          title: face('.sz-login h1'),
          caption: face('.sz-login-cap b'),
          words: [face('.sz-login-sub'), face('[data-testid="login-github"]'), face('.sz-login-alt')],
          numbers: face('.sz-login-cap .sz-no'),
          geist: [
            ...[...document.fonts].filter((font) => /geist/i.test(font.family)).map((font) => font.family),
            ...[...document.querySelectorAll('.sz-login, .sz-login *')]
              .map((el) => getComputedStyle(el).fontFamily)
              .filter((family) => /geist/i.test(family)),
          ],
        };
      });
      recordCheck(
        checks,
        `${viewport.name}-login-speaks-in-the-three-voices`,
        voices.title.startsWith('"Shizuku Display Latin"') &&
          voices.caption.startsWith('"Shizuku Display Latin"') &&
          voices.words.every((family) => family.startsWith('-apple-system')) &&
          voices.numbers.startsWith('"Xanh Mono"') &&
          voices.geist.length === 0,
        voices,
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

    for (const scenario of SCENARIOS) {
      const result = await visit(scenario.fake, {
        act: async () => {
          await scenario.act?.();
          await page.waitForTimeout(scenario.waitMs ?? 1500);
        },
      });
      await shot(`${viewport.name}-login-${scenario.name}.png`);
      // Where the picture could not be had, its place is an empty pale wall, not a broken image
      const pictures = await page.evaluate(() => document.querySelectorAll('.sz-water img').length);
      recordCheck(
        checks,
        `${viewport.name}-login-steady-${scenario.name}`,
        result.frames > 0 &&
          result.picturePlace &&
          result.moved <= 1 &&
          (!scenario.bareWall || pictures === 0),
        { ...result, pictures },
      );
    }
    // Requests the scenarios failed on purpose are not errors of the page
    await page.events();
  }

  // The login check fails slowly; retrying must say so and keep the panel and the field where they are
  const failing = await page.cdp('Page.addScriptToEvaluateOnNewDocument', {
    source: fakeServer({ meMs: 600, me: 'fail' }),
  });
  try {
    await page.goto(`${webUrl}/login`);
    await page.waitForSelector('[data-testid="retry-button"]', { state: 'visible', timeout: 10_000 });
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
}
