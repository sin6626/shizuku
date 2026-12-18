import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { APP_ROUTE_PATHS } from '../App';
import {
  ApiClientError,
  apiRequest,
  buildQueryUrl,
  formatApiErrorMessage,
  formatLoginErrorMessage,
} from '../lib/api';
import {
  MOTION_CURVE,
  MOTION_CURVE_CSS,
  MOTION_DURATIONS,
  createLightboxTransition,
  createPanelTransition,
  createPillTransition,
  createStaggerItemTransition,
} from '../lib/motion';

const WEB_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Web design system tokens, continuity motion primitives, routes, and apiClient', () => {
  it('declares all 7 canonical routes required by TechStack.md', () => {
    expect(APP_ROUTE_PATHS).toEqual([
      '/',
      '/c/:slug',
      '/m/:id',
      '/login',
      '/library',
      '/library/collections/:slug',
      '/library/settings',
    ]);
  });

  it('defines DESIGN.md light-only blue-and-white CSS tokens with no dark mode', () => {
    const css = readFileSync(path.join(WEB_ROOT, 'src/index.css'), 'utf8');
    const styleDir = path.join(WEB_ROOT, 'src/styles');
    const allCss = [css, ...readdirSync(styleDir).map((name) => readFileSync(path.join(styleDir, name), 'utf8'))].join('\n');
    expect(css).toContain('--color-bg: #ffffff;');
    expect(css).toContain('--color-mist: #f2f7fc;');
    expect(css).toContain('--color-accent: #0a53be;');
    expect(css).toContain('--color-accent-hover: #08429a;');
    expect(css).toContain('--color-text: #0a1f3a;');
    expect(css).toContain('--color-text-secondary: #3f5670;');
    expect(css).toContain('--motion-curve: cubic-bezier(0.32, 0.72, 0, 1);');
    expect(css).toContain('color-scheme: only light;');
    expect(css).toContain('prefers-reduced-motion: reduce');
    // The sky scale and the water-drop gradient are the colour of the whole site, not of one component
    expect(css).toContain('--color-sky-500: #3c88e5;');
    expect(css).toContain('--gradient-drop:');
    // No grey ink: a mask's black only means opaque
    expect(allCss.replace(/mask-image:[^;]+;/g, '')).not.toMatch(/#(?:000|111|222|333)(?:000)?\b/);
    expect(allCss).not.toContain('prefers-color-scheme: dark');
  });

  it('speaks in three voices everywhere, /login included: the display voice never reaches a control, and nothing loads Geist', () => {
    const styleDir = path.join(WEB_ROOT, 'src/styles');
    const sheets = [path.join(WEB_ROOT, 'src/index.css'), ...readdirSync(styleDir).map((name) => path.join(styleDir, name))];
    const rules = sheets.flatMap((file) =>
      [...readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(
        ([, selector, body]) => ({ file: path.basename(file), selector: selector!.trim(), body: body! }),
      ),
    );
    const display = rules.filter((rule) => rule.body.includes('var(--font-display)'));
    expect(display.length).toBeGreaterThan(0);
    for (const rule of display) {
      expect(rule.selector).not.toMatch(/button|input|textarea|select|\.sz-btn|\.sz-menu|\.sz-field|\[role/);
    }
    // The sidebar's one exception: a collection's name is a name, so it may speak in the display voice; the places
    // (全部 · 未整理 · 回收站 · 设置) never do
    const sidebar = display.filter((rule) => rule.selector.includes('.sz-side'));
    expect(sidebar.length).toBeGreaterThan(0);
    for (const rule of sidebar) {
      expect(rule.selector).toMatch(/\.sz-side-cols\b[^,]*\.sz-side-name/);
    }
    const tokens = readFileSync(path.join(WEB_ROOT, 'src/index.css'), 'utf8');
    for (const voice of ['--font-display:', '--font-text:', '--font-data:']) expect(tokens).toContain(voice);
    // /login was finished in Geist once; it now speaks in the same three voices, and the face is gone from the build
    expect(sheets.filter((file) => /geist|--font-sans|--font-login/i.test(readFileSync(file, 'utf8')))).toEqual([]);
    const manifest = JSON.parse(readFileSync(path.join(WEB_ROOT, 'package.json'), 'utf8')) as Record<string, object>;
    expect(JSON.stringify(manifest).toLowerCase()).not.toContain('geist');
    // Every face the login page names is one of the three voices; its password dots come first in their own drop face
    const login = rules.filter((rule) => rule.file === 'login.css' && !rule.selector.startsWith('@font-face'));
    const faces = login.flatMap((rule) => [...rule.body.matchAll(/font(?:-family)?:([^;]+);/g)].map(([, value]) => value!.trim()));
    expect(faces.length).toBeGreaterThan(0);
    for (const face of faces) {
      expect(face).toMatch(/^(?:[\d\s/a-z]+?\s)?(?:"Shizuku Drop", )?var\(--font-(?:display|text|data)\)$/);
    }
  });

  it('opens the public wall on one bar: no masthead, no retired copy, the count in oldstyle figures', () => {
    const files = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
        entry.isDirectory()
          ? entry.name === '__tests__'
            ? []
            : files(path.join(dir, entry.name))
          : /\.(tsx?|css)$/.test(entry.name)
            ? [path.join(dir, entry.name)]
            : [],
      );
    const sources = files(path.join(WEB_ROOT, 'src')).map((file) => ({ file, text: readFileSync(file, 'utf8') }));
    // The second header under the bar and its saying are gone for good, and so is the copy that came with them
    expect(sources.filter(({ text }) => /汇成一墙|守墙人|攒|sz-masthead|sz-saying|Masthead/.test(text)).map(({ file }) => path.basename(file))).toEqual([]);
    // The figures are a cut of EB Garamond that keeps onum, shipped with its licence, and used with oldstyle numerals on
    const css = readFileSync(path.join(WEB_ROOT, 'src/index.css'), 'utf8');
    expect(css).toMatch(/font-family: "Shizuku Figures";[^}]*url\("\.\/assets\/figures-eb-garamond\.woff2"\)/);
    expect(css).toMatch(/\.sz-figures \{[^}]*oldstyle-nums[^}]*"onum" 1/);
    expect(readFileSync(path.join(WEB_ROOT, 'src/assets/figures-eb-garamond.OFL.txt'), 'utf8')).toContain('SIL Open Font License, Version 1.1');
    // The bar's height is said once: every place that steps around the bar reads the same variable
    const sheets = sources.filter(({ file }) => file.endsWith('.css'));
    expect(sheets.filter(({ text }) => /\b68px\b/.test(text)).map(({ file }) => path.basename(file))).toEqual([]);
  });

  it('configures Continuity motion durations (desktop 2/3, 25ms stagger, 150ms reduced fade)', () => {
    expect(MOTION_CURVE).toEqual([0.32, 0.72, 0, 1]);
    expect(MOTION_CURVE_CSS).toBe('cubic-bezier(0.32, 0.72, 0, 1)');
    expect(MOTION_DURATIONS.desktop.lightboxMs).toBeGreaterThanOrEqual(300);
    expect(MOTION_DURATIONS.desktop.lightboxMs).toBeLessThanOrEqual(460);
    expect(MOTION_DURATIONS.desktop.panelMs).toBeGreaterThanOrEqual(230);
    expect(MOTION_DURATIONS.desktop.panelMs).toBeLessThanOrEqual(330);
    expect(MOTION_DURATIONS.desktop.pillMs).toBeGreaterThanOrEqual(260);
    expect(MOTION_DURATIONS.desktop.pillMs).toBeLessThanOrEqual(300);
    expect(MOTION_DURATIONS.menuStaggerMs).toBe(25);
    expect(MOTION_DURATIONS.reducedFadeMs).toBe(150);

    expect(createPillTransition(false)).toMatchObject({ duration: 0.28, ease: MOTION_CURVE });
    expect(createPillTransition(true)).toMatchObject({ duration: 0.15 });
    expect(createPanelTransition(true)).toMatchObject({ duration: 0.15 });
    expect(createLightboxTransition(true)).toMatchObject({ duration: 0.15 });
    expect(createStaggerItemTransition(2, false)).toMatchObject({ delay: 0.05 });
    expect(createStaggerItemTransition(2, true)).toMatchObject({ duration: 0.15 });
  });

  it('builds clean query URLs skipping undefined values', () => {
    const built = buildQueryUrl('/api/v1/public/wall', {
      q: 'cobalt',
      tag: undefined,
      limit: 20,
    });
    expect(built.url).toBe('/api/v1/public/wall?q=cobalt&limit=20');
    expect(built.cleanParams).toEqual({ q: 'cobalt', limit: 20 });
  });

  it('maps login errors strictly so only HTTP 401 reports incorrect password', () => {
    expect(formatLoginErrorMessage(new ApiClientError(401, 'UNAUTHORIZED', 'Invalid password'))).toBe(
      '口令不正确',
    );

    const rateLimitMsg = formatLoginErrorMessage(
      new ApiClientError(429, 'RATE_LIMITED', 'Too many attempts'),
    );
    expect(rateLimitMsg).toContain('尝试次数过多');
    expect(rateLimitMsg).not.toContain('口令不正确');

    const networkMsg = formatLoginErrorMessage(
      new ApiClientError(0, 'NETWORK_ERROR', 'Failed to fetch'),
    );
    expect(networkMsg).toContain('网络');
    expect(networkMsg).not.toContain('口令不正确');

    const payloadTooLargeMsg = formatLoginErrorMessage(
      new ApiClientError(413, 'PAYLOAD_TOO_LARGE', 'Body too large'),
    );
    expect(payloadTooLargeMsg).toContain('超出大小限制');
    expect(payloadTooLargeMsg).not.toContain('口令不正确');

    const server500Msg = formatLoginErrorMessage(
      new ApiClientError(500, 'INTERNAL_ERROR', 'Internal server error'),
    );
    expect(server500Msg).toContain('服务暂时不可用');
    expect(server500Msg).not.toContain('口令不正确');

    const server503Msg = formatLoginErrorMessage(
      new ApiClientError(503, 'INTERNAL_ERROR', 'Service unavailable'),
    );
    expect(server503Msg).toContain('服务暂时不可用');
    expect(server503Msg).not.toContain('口令不正确');

    const badReqMsg = formatLoginErrorMessage(
      new ApiClientError(400, 'VALIDATION_ERROR', 'Bad request'),
    );
    expect(badReqMsg).not.toContain('口令不正确');
    expect(formatLoginErrorMessage(new Error('unexpected'))).not.toContain('口令不正确');
  });

  it('formats API data errors distinctly across network, auth, rate-limit, payload, and 5xx states', async () => {
    expect(formatApiErrorMessage(new ApiClientError(0, 'NETWORK_ERROR', 'offline'))).toContain(
      '网络连接失败',
    );
    expect(formatApiErrorMessage(new ApiClientError(401, 'UNAUTHORIZED', 'expired'))).toContain(
      '登录状态已失效',
    );
    expect(formatApiErrorMessage(new ApiClientError(403, 'FORBIDDEN', 'denied'))).toContain(
      '没有权限',
    );
    expect(
      formatApiErrorMessage(new ApiClientError(413, 'PAYLOAD_TOO_LARGE', 'too large')),
    ).toContain('超出大小限制');
    expect(formatApiErrorMessage(new ApiClientError(429, 'RATE_LIMITED', 'slow down'))).toContain(
      '请求过于频繁',
    );
    expect(formatApiErrorMessage(new ApiClientError(502, 'INTERNAL_ERROR', 'bad gateway'))).toContain(
      '服务端响应异常',
    );

    // End-to-end apiRequest failure classification
    vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new TypeError('network down'));
    await expect(apiRequest({ path: '/api/v1/public/wall' })).rejects.toMatchObject({
      status: 0,
      code: 'NETWORK_ERROR',
    });

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ error: { code: 'INTERNAL_ERROR', message: 'boom' } }), {
        status: 500,
        headers: { 'content-type': 'application/json' },
      }),
    );
    await expect(apiRequest({ path: '/api/v1/public/wall' })).rejects.toMatchObject({
      status: 500,
      code: 'INTERNAL_ERROR',
    });
  });

  it('forbids silent .catch(() => undefined) swallowing across all route modules and requires ErrorState wiring', () => {
    const routesDir = path.join(WEB_ROOT, 'src/routes');
    const routeFiles = readdirSync(routesDir).filter(
      (name) => name.endsWith('.ts') || name.endsWith('.tsx'),
    );

    for (const file of routeFiles) {
      const source = readFileSync(path.join(routesDir, file), 'utf8');
      expect(source, `${file} must never swallow errors with .catch(() => undefined)`).not.toMatch(
        /\.catch\(\s*\(\s*\)\s*=>\s*undefined\s*\)/,
      );
    }

    const pagesRequiringErrorState = [
      'MediaDetailPage.tsx',
      'LoginPage.tsx',
      'LibraryPage.tsx',
      'LibraryCollectionPage.tsx',
      'LibrarySettingsPage.tsx',
    ];
    for (const pageFile of pagesRequiringErrorState) {
      const source = readFileSync(path.join(routesDir, pageFile), 'utf8');
      expect(source, `${pageFile} must render ErrorState with retry`).toContain('<ErrorState');
      expect(source, `${pageFile} must wire onRetry`).toContain('onRetry=');
    }

    const galleryContentSource = readFileSync(
      path.join(WEB_ROOT, 'src/components/PublicGalleryContent.tsx'),
      'utf8',
    );
    expect(galleryContentSource).toContain('<ErrorState');
    expect(galleryContentSource).toContain('onRetry=');

    for (const publicPage of ['PublicWallPage.tsx', 'PublicCollectionPage.tsx']) {
      const source = readFileSync(path.join(routesDir, publicPage), 'utf8');
      expect(source, `${publicPage} must render PublicGalleryContent with retry`).toContain(
        '<PublicGalleryContent',
      );
      expect(source, `${publicPage} must wire onRetryMain`).toContain('onRetryMain=');
    }

    const gateSource = readFileSync(path.join(routesDir, 'useAdminGate.ts'), 'utf8');
    expect(gateSource).toContain("status: 'checking' | 'authenticated' | 'error'");
    expect(gateSource).toContain('formatApiErrorMessage');
  });
});
