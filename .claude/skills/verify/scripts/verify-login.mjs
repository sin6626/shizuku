import path from 'node:path';

/**
 * Signed out, as if the server offered GitHub and Google: the buttons lead to the server's
 * sign-in routes, a refused account is told so, and the password fallback is a field the
 * browser's password manager leaves alone. The verify stack has no real OAuth app, so
 * /api/v1/auth/me is answered in the page.
 */
const FAKE_PROVIDERS = `(() => {
  const real = window.fetch.bind(window);
  window.fetch = (input, init) => {
    const url = typeof input === 'string' ? input : input.url;
    if (new URL(url, location.href).pathname === '/api/v1/auth/me') {
      return Promise.resolve(new Response(JSON.stringify({ authenticated: false, providers: ['github', 'google'] }), {
        status: 200, headers: { 'Content-Type': 'application/json' },
      }));
    }
    return real(input, init);
  };
})();`;

export async function runLoginWaysChecks({ page, cfg, checks, screenshots, helpers }) {
  const { webUrl, evidenceDir } = cfg;
  const { capturePng, collectDiagnostics, hasZeroErrors, recordCheck, waitForPageSettled } =
    helpers;

  const { identifier } = await page.cdp('Page.addScriptToEvaluateOnNewDocument', {
    source: FAKE_PROVIDERS,
  });
  try {
    await page.events();
    await page.goto(`${webUrl}/login?error=denied`);
    await page.waitForSelector('[data-testid="login-github"]', { state: 'visible', timeout: 10_000 });
    await waitForPageSettled(page, { requireImages: true, selector: '[data-testid="login-page"]' });

    const ways = await page.evaluate(() => ({
      github: document.querySelector('[data-testid="login-github"]')?.getAttribute('href'),
      google: document.querySelector('[data-testid="login-google"]')?.getAttribute('href'),
      alert: document.querySelector('.sz-login-panel > [role="alert"]')?.textContent ?? '',
      query: location.search,
      passwordShown: document.querySelector('#admin-password') !== null,
    }));
    screenshots.push(await capturePng(page, path.join(evidenceDir, 'desktop-1440-login-ways.png')));
    recordCheck(
      checks,
      'private-login-oauth-buttons-and-refusal',
      ways.github === '/api/v1/auth/oauth/github' &&
        ways.google === '/api/v1/auth/oauth/google' &&
        ways.alert.includes('这个账号不能进入') &&
        ways.query === '' &&
        !ways.passwordShown,
      ways,
    );

    await page.click('text=用口令登录', { label: 'open the password fallback' });
    await page.waitForSelector('#admin-password', { state: 'visible', timeout: 5_000 });
    await page.fill('#admin-password', 'abcdef');
    await page.waitForTimeout(400);
    const field = await page.evaluate(() => {
      const input = document.querySelector('#admin-password');
      const style = getComputedStyle(input);
      return {
        type: input.type,
        autocomplete: input.autocomplete,
        textSecurity: style.webkitTextSecurity ?? null,
        focused: document.activeElement === input,
      };
    });
    const diag = await collectDiagnostics(page);
    screenshots.push(
      await capturePng(page, path.join(evidenceDir, 'desktop-1440-login-password-fallback.png')),
    );
    recordCheck(
      checks,
      'private-login-password-fallback-masked-without-password-manager',
      // A text field masked in CSS keeps the saved-password popup away; without the mask it must stay a password field
      ((field.type === 'text' && field.textSecurity === 'disc') || field.type === 'password') &&
        field.autocomplete === 'off' &&
        field.focused &&
        diag.scrollWidth <= diag.innerWidth &&
        hasZeroErrors(diag),
      { field, ...diag },
    );
  } finally {
    await page.cdp('Page.removeScriptToEvaluateOnNewDocument', { identifier });
  }
}
