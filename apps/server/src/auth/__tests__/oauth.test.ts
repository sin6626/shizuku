import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { ApiErrorResponseSchema, AuthMeResponseSchema } from '@shizuku/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createApp } from '../../app.js';
import type { OAuthConfig } from '../../config.js';
import { createDatabase, type DatabaseHandle } from '../../db/connection.js';
import { LocalS3MockAdapter } from '../../storage/local-mock.js';
import { hashPassword } from '../password.js';

const SESSION_SECRET = 'oauth-test-session-secret-0123456789abcdef0123456789abcdef';
const SITE_BASE_URL = 'https://pics.example.com';
const CALLBACK_BASE_URL = 'http://127.0.0.1:4181';
const OWNER_EMAIL = 'owner@example.com';
const GITHUB_SECRET = 'github-client-secret-value';
const GOOGLE_SECRET = 'google-client-secret-value';
const AUTH_CODE = 'provider-auth-code-123';
const ACCESS_TOKEN = 'provider-access-token-456';

const BOTH_PROVIDERS: OAuthConfig = {
  github: { clientId: 'github-client-id', clientSecret: GITHUB_SECRET },
  google: { clientId: 'google-client-id', clientSecret: GOOGLE_SECRET },
  adminEmails: [OWNER_EMAIL],
  callbackBaseUrl: CALLBACK_BASE_URL,
};

interface ProviderBehaviour {
  readonly tokenStatus?: number;
  readonly tokenBody?: unknown;
  readonly githubEmails?: ReadonlyArray<{ email: string; verified: boolean; primary?: boolean }>;
  readonly googleProfile?: { email?: string; email_verified?: boolean };
}

interface RecordedCall {
  readonly url: string;
  readonly init: RequestInit;
}

/** Stands in for GitHub and Google: answers the token, email and userinfo endpoints. */
function fakeProviders(behaviour: ProviderBehaviour = {}) {
  const calls: RecordedCall[] = [];
  const fetchImpl = async (url: string, init: RequestInit): Promise<Response> => {
    calls.push({ url, init });
    if (url === 'https://github.com/login/oauth/access_token' || url === 'https://oauth2.googleapis.com/token') {
      return Response.json(behaviour.tokenBody ?? { access_token: ACCESS_TOKEN, token_type: 'bearer' }, {
        status: behaviour.tokenStatus ?? 200,
      });
    }
    if (url === 'https://api.github.com/user/emails') {
      return Response.json(
        behaviour.githubEmails ?? [{ email: OWNER_EMAIL, verified: true, primary: true }],
      );
    }
    if (url === 'https://openidconnect.googleapis.com/v1/userinfo') {
      return Response.json(
        behaviour.googleProfile ?? { sub: '1', email: OWNER_EMAIL, email_verified: true },
      );
    }
    return new Response('unexpected url', { status: 599 });
  };
  return { fetchImpl, calls };
}

function cookiePair(res: Response, name: string): string | undefined {
  return res.headers
    .getSetCookie()
    .map((cookie) => cookie.split(';')[0] ?? '')
    .find((pair) => pair.startsWith(`${name}=`));
}

function setCookieLine(res: Response, name: string): string {
  const line = res.headers.getSetCookie().find((cookie) => cookie.startsWith(`${name}=`));
  expect(line).toBeDefined();
  return line ?? '';
}

describe('OAuth sign-in with GitHub and Google', () => {
  let tmpDir: string;
  let db: DatabaseHandle;
  let storage: LocalS3MockAdapter;
  let adminHash: string;
  let nowMs: number;
  let logged: string[];

  beforeEach(async () => {
    tmpDir = await mkdtemp(path.join(os.tmpdir(), 'shizuku-oauth-'));
    db = createDatabase(':memory:');
    storage = new LocalS3MockAdapter({
      rootDir: path.join(tmpDir, 'mock-s3'),
      baseUrl: SITE_BASE_URL,
      signingSecret: SESSION_SECRET,
    });
    adminHash = await hashPassword('oauth-admin-pass');
    nowMs = 1_764_691_200_000;
    logged = [];
  });

  afterEach(async () => {
    db.close();
    await rm(tmpDir, { recursive: true, force: true });
  });

  function buildApp(oauth: OAuthConfig | undefined, behaviour?: ProviderBehaviour) {
    const providers = fakeProviders(behaviour);
    const app = createApp({
      sqlite: db.sqlite,
      storage,
      adminPasswordHash: adminHash,
      sessionSecret: SESSION_SECRET,
      secureCookie: true,
      siteBaseUrl: SITE_BASE_URL,
      oauth,
      fetchImpl: providers.fetchImpl,
      now: () => nowMs,
      logger: { error: (line: string) => logged.push(line) },
    });
    return { app, calls: providers.calls };
  }

  async function startFlow(app: ReturnType<typeof buildApp>['app'], provider: string) {
    const res = await app.request(`/api/v1/auth/oauth/${provider}`);
    expect(res.status).toBe(302);
    const location = new URL(res.headers.get('location') ?? '');
    const stateCookie = cookiePair(res, 'shizuku_oauth');
    expect(stateCookie).toBeDefined();
    return { res, location, stateCookie: stateCookie ?? '', state: location.searchParams.get('state') ?? '' };
  }

  async function callback(
    app: ReturnType<typeof buildApp>['app'],
    provider: string,
    query: Record<string, string>,
    cookie?: string,
  ) {
    return app.request(
      `/api/v1/auth/oauth/${provider}/callback?${new URLSearchParams(query).toString()}`,
      cookie === undefined ? {} : { headers: { Cookie: cookie } },
    );
  }

  async function me(app: ReturnType<typeof buildApp>['app'], cookie?: string) {
    const res = await app.request('/api/v1/auth/me', cookie ? { headers: { Cookie: cookie } } : {});
    return AuthMeResponseSchema.parse(await res.json());
  }

  function expectFailedWithoutSession(res: Response) {
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/login?error=failed');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(cookiePair(res, 'shizuku_session')).toBeUndefined();
    expect(setCookieLine(res, 'shizuku_oauth')).toContain('Max-Age=0');
    expect(logged).toHaveLength(1);
    for (const secret of [AUTH_CODE, ACCESS_TOKEN, GITHUB_SECRET, GOOGLE_SECRET, SESSION_SECRET]) {
      expect(logged[0]).not.toContain(secret);
    }
  }

  it('starts GitHub with client_id, redirect_uri, state and S256 PKCE, plus a signed state cookie', async () => {
    const { app } = buildApp(BOTH_PROVIDERS);
    const { res, location, state } = await startFlow(app, 'github');

    expect(`${location.origin}${location.pathname}`).toBe('https://github.com/login/oauth/authorize');
    expect(location.searchParams.get('client_id')).toBe('github-client-id');
    expect(location.searchParams.get('redirect_uri')).toBe(
      `${CALLBACK_BASE_URL}/api/v1/auth/oauth/github/callback`,
    );
    expect(location.searchParams.get('response_type')).toBe('code');
    expect(location.searchParams.get('scope')).toBe('user:email');
    expect(state.length).toBeGreaterThanOrEqual(32);
    expect(location.searchParams.get('code_challenge')).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(location.searchParams.get('code_challenge_method')).toBe('S256');
    expect(res.headers.get('cache-control')).toBe('no-store');

    const cookie = setCookieLine(res, 'shizuku_oauth');
    expect(cookie).toContain('Max-Age=600');
    expect(cookie).toContain('Path=/api/v1/auth/oauth');
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('Secure');
    expect(cookie).toContain('SameSite=Lax');

    // A second start gets fresh state, so one leaked URL cannot be replayed
    const second = await startFlow(app, 'github');
    expect(second.state).not.toBe(state);
  });

  it('signs the owner in through GitHub with a verified email and proves PKCE to the token endpoint', async () => {
    const { app, calls } = buildApp(BOTH_PROVIDERS, {
      githubEmails: [
        { email: 'old@example.com', verified: false },
        { email: 'Owner@Example.com', verified: true, primary: true },
      ],
    });
    const { location, stateCookie, state } = await startFlow(app, 'github');

    const res = await callback(app, 'github', { code: AUTH_CODE, state }, stateCookie);
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/library');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(setCookieLine(res, 'shizuku_oauth')).toContain('Max-Age=0');
    const sessionCookie = cookiePair(res, 'shizuku_session');
    expect(sessionCookie).toBeDefined();
    expect(logged).toEqual([]);

    const tokenCall = calls.find((call) => call.url === 'https://github.com/login/oauth/access_token');
    expect(tokenCall?.init.method).toBe('POST');
    expect(new Headers(tokenCall?.init.headers).get('accept')).toBe('application/json');
    const tokenForm = new URLSearchParams(String(tokenCall?.init.body));
    expect(tokenForm.get('code')).toBe(AUTH_CODE);
    expect(tokenForm.get('client_id')).toBe('github-client-id');
    expect(tokenForm.get('client_secret')).toBe(GITHUB_SECRET);
    expect(tokenForm.get('redirect_uri')).toBe(location.searchParams.get('redirect_uri'));
    const verifier = tokenForm.get('code_verifier') ?? '';
    expect(createHash('sha256').update(verifier).digest('base64url')).toBe(
      location.searchParams.get('code_challenge'),
    );

    const emailsCall = calls.find((call) => call.url === 'https://api.github.com/user/emails');
    const emailsHeaders = new Headers(emailsCall?.init.headers);
    expect(emailsHeaders.get('authorization')).toBe(`Bearer ${ACCESS_TOKEN}`);
    expect(emailsHeaders.get('accept')).toBe('application/vnd.github+json');
    expect(emailsHeaders.get('user-agent')).toBeTruthy();

    expect(await me(app, sessionCookie)).toMatchObject({ authenticated: true });
  });

  it('signs the owner in through Google when userinfo reports email_verified', async () => {
    const { app, calls } = buildApp(BOTH_PROVIDERS);
    const { location, stateCookie, state } = await startFlow(app, 'google');
    expect(`${location.origin}${location.pathname}`).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(location.searchParams.get('scope')).toBe('openid email');
    expect(location.searchParams.get('code_challenge_method')).toBe('S256');

    const res = await callback(app, 'google', { code: AUTH_CODE, state }, stateCookie);
    expect(res.headers.get('location')).toBe('/library');
    const sessionCookie = cookiePair(res, 'shizuku_session');
    expect(sessionCookie).toBeDefined();

    const tokenForm = new URLSearchParams(
      String(calls.find((call) => call.url === 'https://oauth2.googleapis.com/token')?.init.body),
    );
    expect(tokenForm.get('grant_type')).toBe('authorization_code');
    expect(tokenForm.get('client_secret')).toBe(GOOGLE_SECRET);
    expect(createHash('sha256').update(tokenForm.get('code_verifier') ?? '').digest('base64url')).toBe(
      location.searchParams.get('code_challenge'),
    );
    const userinfo = calls.find((call) => call.url === 'https://openidconnect.googleapis.com/v1/userinfo');
    expect(new Headers(userinfo?.init.headers).get('authorization')).toBe(`Bearer ${ACCESS_TOKEN}`);

    expect(await me(app, sessionCookie)).toMatchObject({ authenticated: true });
  });

  const STRANGER = 'stranger@example.com';
  it.each([
    [
      'GitHub account whose admin email is unverified',
      'github',
      { githubEmails: [{ email: OWNER_EMAIL, verified: false }] },
    ],
    [
      'GitHub account with no email on the list',
      'github',
      { githubEmails: [{ email: STRANGER, verified: true }] },
    ],
    [
      'Google account whose email is not verified',
      'google',
      { googleProfile: { email: OWNER_EMAIL, email_verified: false } },
    ],
    [
      'Google account with no email on the list',
      'google',
      { googleProfile: { email: STRANGER, email_verified: true } },
    ],
  ] as const)('denies a %s', async (_label, provider, behaviour) => {
    const { app } = buildApp(BOTH_PROVIDERS, behaviour);
    const { stateCookie, state } = await startFlow(app, provider);

    const res = await callback(app, provider, { code: AUTH_CODE, state }, stateCookie);
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/login?error=denied');
    expect(cookiePair(res, 'shizuku_session')).toBeUndefined();
    expect(setCookieLine(res, 'shizuku_oauth')).toContain('Max-Age=0');
    // The owner can tell why from the log, and nobody's address ends up in it
    expect(logged.some((line) => line.includes('refused'))).toBe(true);
    expect(logged.join('\n')).not.toMatch(/@/);
  });

  it('sends a person who declined on the provider page back as cancelled', async () => {
    const { app, calls } = buildApp(BOTH_PROVIDERS);
    const { stateCookie, state } = await startFlow(app, 'github');

    const res = await callback(app, 'github', { error: 'access_denied', state }, stateCookie);
    expect(res.headers.get('location')).toBe('/login?error=cancelled');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(cookiePair(res, 'shizuku_session')).toBeUndefined();
    expect(setCookieLine(res, 'shizuku_oauth')).toContain('Max-Age=0');
    expect(calls).toEqual([]);
  });

  it('fails without a session when the state cookie was tampered with', async () => {
    const { app, calls } = buildApp(BOTH_PROVIDERS);
    const { stateCookie } = await startFlow(app, 'github');

    // Swap in an attacker-chosen state but keep the original signature
    const [name, encoded] = stateCookie.split('=') as [string, string];
    const value = decodeURIComponent(encoded);
    const dot = value.lastIndexOf('.');
    const payload = JSON.parse(value.slice(0, dot)) as Record<string, unknown>;
    const forged = `${JSON.stringify({ ...payload, state: 'attacker-state' })}${value.slice(dot)}`;

    const res = await callback(
      app,
      'github',
      { code: AUTH_CODE, state: 'attacker-state' },
      `${name}=${encodeURIComponent(forged)}`,
    );
    expectFailedWithoutSession(res);
    expect(calls).toEqual([]);
  });

  it('fails without a session when the returned state does not match the cookie', async () => {
    const { app, calls } = buildApp(BOTH_PROVIDERS);
    const { stateCookie, state } = await startFlow(app, 'github');

    const res = await callback(app, 'github', { code: AUTH_CODE, state: `${state.slice(0, -1)}x` }, stateCookie);
    expectFailedWithoutSession(res);
    expect(calls).toEqual([]);
  });

  it('fails without a session once the state cookie is older than ten minutes', async () => {
    const { app, calls } = buildApp(BOTH_PROVIDERS);
    const { stateCookie, state } = await startFlow(app, 'github');

    nowMs += 10 * 60 * 1000 + 1;
    const res = await callback(app, 'github', { code: AUTH_CODE, state }, stateCookie);
    expectFailedWithoutSession(res);
    expect(calls).toEqual([]);
  });

  it('fails without a session when the state cookie is missing or was issued for the other provider', async () => {
    const { app } = buildApp(BOTH_PROVIDERS);
    const { stateCookie, state } = await startFlow(app, 'github');

    expectFailedWithoutSession(await callback(app, 'github', { code: AUTH_CODE, state }));
    logged = [];
    expectFailedWithoutSession(await callback(app, 'google', { code: AUTH_CODE, state }, stateCookie));
  });

  it.each([
    ['the token endpoint errors', { tokenStatus: 500 }],
    ['the token endpoint refuses the code', { tokenBody: { error: 'bad_verification_code' } }],
  ] as const)('fails without a session when %s', async (_label, behaviour) => {
    const { app } = buildApp(BOTH_PROVIDERS, behaviour);
    const { stateCookie, state } = await startFlow(app, 'github');

    expectFailedWithoutSession(await callback(app, 'github', { code: AUTH_CODE, state }, stateCookie));
  });

  it('returns JSON 404 for an unknown or unconfigured provider', async () => {
    const { app } = buildApp({ ...BOTH_PROVIDERS, google: null });

    for (const url of [
      '/api/v1/auth/oauth/google',
      '/api/v1/auth/oauth/google/callback?code=x&state=y',
      '/api/v1/auth/oauth/twitter',
    ]) {
      const res = await app.request(url);
      expect(res.status).toBe(404);
      expect(ApiErrorResponseSchema.parse(await res.json()).error.code).toBe('NOT_FOUND');
      expect(cookiePair(res, 'shizuku_oauth')).toBeUndefined();
    }
  });

  it('tells a signed-out visitor which providers are configured, in GitHub then Google order', async () => {
    expect(await me(buildApp(BOTH_PROVIDERS).app)).toEqual({
      authenticated: false,
      providers: ['github', 'google'],
    });
    expect(await me(buildApp({ ...BOTH_PROVIDERS, github: null }).app)).toEqual({
      authenticated: false,
      providers: ['google'],
    });

    const passwordOnly = buildApp(undefined).app;
    expect(await me(passwordOnly)).toEqual({ authenticated: false, providers: [] });
    expect((await passwordOnly.request('/api/v1/auth/oauth/github')).status).toBe(404);
  });
});
