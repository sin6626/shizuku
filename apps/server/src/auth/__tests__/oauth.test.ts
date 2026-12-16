import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import {
  AdminOwnerResponseSchema,
  ApiErrorResponseSchema,
  AuthMeResponseSchema,
  PublicCollectionsResponseSchema,
} from '@shizuku/shared';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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
const GITHUB_AVATAR = 'https://avatars.githubusercontent.com/u/1?v=4';
const GOOGLE_AVATAR = 'https://lh3.googleusercontent.com/a/owner=s96-c';
const AVATAR_PNG = await sharp({
  create: { width: 460, height: 300, channels: 3, background: { r: 30, g: 110, b: 230 } },
})
  .png()
  .toBuffer();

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
  readonly googleProfile?: { email?: string; email_verified?: boolean; name?: string; picture?: string };
  readonly githubUser?: { login: string; name?: string | null; avatar_url?: string } | 'fail';
  /** What the avatar address answers; a PNG by default. */
  readonly avatar?: () => Response;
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
        behaviour.googleProfile ?? {
          sub: '1',
          email: OWNER_EMAIL,
          email_verified: true,
          name: 'Sin Google',
          picture: GOOGLE_AVATAR,
        },
      );
    }
    if (url === 'https://api.github.com/user') {
      return behaviour.githubUser === 'fail'
        ? new Response('down', { status: 502 })
        : Response.json(behaviour.githubUser ?? { login: 'sin6626', name: 'Sin', avatar_url: GITHUB_AVATAR });
    }
    if (url === GITHUB_AVATAR || url === GOOGLE_AVATAR) {
      return behaviour.avatar?.() ?? new Response(AVATAR_PNG, { headers: { 'Content-Type': 'image/png' } });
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
      publicBaseUrl: `${SITE_BASE_URL}/_mock-s3/public`,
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
    expect(location.searchParams.get('scope')).toBe('openid email profile');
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

  async function signIn(app: ReturnType<typeof buildApp>['app'], provider: 'github' | 'google') {
    const { stateCookie, state } = await startFlow(app, provider);
    return callback(app, provider, { code: AUTH_CODE, state }, stateCookie);
  }

  async function owner(app: ReturnType<typeof buildApp>['app']) {
    const res = await app.request('/api/v1/public/collections');
    const raw = await res.text();
    // Neither the address nor anything the provider gave the server is ever handed out
    for (const secret of [OWNER_EMAIL, ACCESS_TOKEN, GITHUB_AVATAR, GOOGLE_AVATAR]) {
      expect(raw).not.toContain(secret);
    }
    return PublicCollectionsResponseSchema.parse(JSON.parse(raw)).owner;
  }

  async function storedFace(avatarUrl: string | null) {
    expect(avatarUrl).toMatch(/\/_mock-s3\/public\/site\/owner-[0-9a-f]{12}\.webp$/);
    const key = (avatarUrl ?? '').split('/_mock-s3/public/')[1] ?? '';
    const head = await storage.headObject('public', key);
    expect(head).toMatchObject({ exists: true, contentType: 'image/webp', cacheControl: 'public, max-age=3600' });
    expect(await sharp(await storage.getObjectBuffer('public', key)).metadata()).toMatchObject({
      width: 128,
      height: 128,
    });
    return key;
  }

  it('keeps the GitHub name and face once the admin signs in, and asks /user with the same headers', async () => {
    const { app, calls } = buildApp(BOTH_PROVIDERS);
    const res = await signIn(app, 'github');
    expect(res.headers.get('location')).toBe('/library');
    expect(logged).toEqual([]);

    const userCall = calls.find((call) => call.url === 'https://api.github.com/user');
    const headers = new Headers(userCall?.init.headers);
    expect(headers.get('authorization')).toBe(`Bearer ${ACCESS_TOKEN}`);
    expect(headers.get('accept')).toBe('application/vnd.github+json');
    expect(headers.get('user-agent')).toBe('Shizuku');
    // The avatar download never carries the provider token
    const avatarCall = calls.find((call) => call.url === GITHUB_AVATAR);
    expect(new Headers(avatarCall?.init.headers).get('authorization')).toBeNull();

    const shown = await owner(app);
    expect(shown.name).toBe('Sin');
    await storedFace(shown.avatarUrl);

    const cookie = cookiePair(res, 'shizuku_session') ?? '';
    const admin = AdminOwnerResponseSchema.parse(
      await (await app.request('/api/v1/owner', { headers: { Cookie: cookie } })).json(),
    );
    expect(admin).toEqual({
      name: 'Sin',
      loginName: 'Sin',
      customName: null,
      avatarUrl: shown.avatarUrl,
      provider: 'github',
    });
  });

  it('falls back to the GitHub login when the account has no display name', async () => {
    const { app } = buildApp(BOTH_PROVIDERS, {
      githubUser: { login: 'sin6626', name: null, avatar_url: GITHUB_AVATAR },
    });
    await signIn(app, 'github');
    expect((await owner(app)).name).toBe('sin6626');
  });

  it('keeps the Google name and picture, replaces the old face and keeps a custom name over the login', async () => {
    const { app } = buildApp(BOTH_PROVIDERS);
    await signIn(app, 'github');
    const githubKey = await storedFace((await owner(app)).avatarUrl);
    db.sqlite.prepare("UPDATE site_owner SET custom_name = '雫' WHERE id = 1").run();

    const google = buildApp(BOTH_PROVIDERS, {
      avatar: () =>
        new Response(
          new Uint8Array(Buffer.concat([AVATAR_PNG, Buffer.from('different bytes, same picture')])),
          { headers: { 'Content-Type': 'image/png' } },
        ),
    });
    await signIn(google.app, 'google');
    expect(logged).toEqual([]);
    const shown = await owner(google.app);
    expect(shown.name).toBe('雫');
    const googleKey = await storedFace(shown.avatarUrl);
    expect(googleKey).not.toBe(githubKey);
    expect((await storage.headObject('public', githubKey)).exists).toBe(false);
    expect(
      db.sqlite.prepare('SELECT login_name, avatar_provider FROM site_owner WHERE id = 1').get(),
    ).toEqual({ login_name: 'Sin Google', avatar_provider: 'google' });
  });

  it.each([
    ['the avatar address is down', { avatar: () => new Response('nope', { status: 404 }) }, /HTTP 404/],
    [
      'the avatar is not an image',
      { avatar: () => new Response('<html>', { headers: { 'Content-Type': 'text/html' } }) },
      /not an image/,
    ],
    [
      'the avatar says it is over 2 MB',
      {
        avatar: () =>
          new Response(new Uint8Array(16), {
            headers: { 'Content-Type': 'image/png', 'Content-Length': String(3 * 1024 * 1024) },
          }),
      },
      /2 MB/,
    ],
    [
      'the avatar runs past 2 MB',
      {
        avatar: () =>
          new Response(new Uint8Array(2 * 1024 * 1024 + 1), { headers: { 'Content-Type': 'image/png' } }),
      },
      /cut off/,
    ],
    [
      'the avatar is an SVG',
      { avatar: () => new Response('<svg/>', { headers: { 'Content-Type': 'image/svg+xml' } }) },
      /not an image/,
    ],
    [
      'the avatar is not a picture sharp can read',
      { avatar: () => new Response(new Uint8Array(64), { headers: { 'Content-Type': 'image/png' } }) },
      /Error/,
    ],
  ] as const)('still signs the admin in when %s, keeps the name, and logs why', async (_label, behaviour, reason) => {
    const { app } = buildApp(BOTH_PROVIDERS, behaviour);
    const res = await signIn(app, 'github');
    expect(res.headers.get('location')).toBe('/library');
    expect(cookiePair(res, 'shizuku_session')).toBeDefined();

    expect(logged).toHaveLength(1);
    expect(logged[0]).toMatch(/^\[shizuku\] github profile not updated: /);
    expect(logged[0]).toMatch(reason);
    for (const secret of [OWNER_EMAIL, ACCESS_TOKEN, GITHUB_AVATAR]) {
      expect(logged[0]).not.toContain(secret);
    }
    expect(await owner(app)).toEqual({ name: 'Sin', avatarUrl: null });
  });

  it('uses the new face even when the old one cannot be deleted, and says only that in the log', async () => {
    const { app } = buildApp(BOTH_PROVIDERS);
    await signIn(app, 'github');
    const oldKey = await storedFace((await owner(app)).avatarUrl);
    vi.spyOn(storage, 'deleteObject').mockRejectedValueOnce(new Error('bucket said no'));
    const next = buildApp(BOTH_PROVIDERS, {
      avatar: () =>
        new Response(new Uint8Array(Buffer.concat([AVATAR_PNG, Buffer.from('another face')])), {
          headers: { 'Content-Type': 'image/png' },
        }),
    });
    await signIn(next.app, 'github');
    expect(await storedFace((await owner(next.app)).avatarUrl)).not.toBe(oldKey);
    expect(logged).toEqual([
      `[shizuku] github profile updated, but the previous avatar ${oldKey} was not deleted (Error)`,
    ]);
    vi.restoreAllMocks();
  });

  it('fetches a face only from a provider avatar host, without following redirects', async () => {
    const { app, calls } = buildApp(BOTH_PROVIDERS);
    await signIn(app, 'github');
    expect(calls.find((call) => call.url === GITHUB_AVATAR)?.init.redirect).toBe('error');

    const elsewhere = buildApp(BOTH_PROVIDERS, {
      githubUser: { login: 'sin6626', name: 'Sin', avatar_url: 'https://example.com/face.png' },
    });
    logged.length = 0;
    await signIn(elsewhere.app, 'github');
    expect(elsewhere.calls.some((call) => call.url.startsWith('https://example.com/'))).toBe(false);
    expect(logged).toEqual(['[shizuku] github profile not updated: avatar address is not on a provider avatar host']);
  });

  it('keeps a long provider name to the same 40 characters a name typed in settings may have', async () => {
    const { app } = buildApp(BOTH_PROVIDERS, {
      githubUser: { login: 'sin6626', name: '雫'.repeat(60), avatar_url: GITHUB_AVATAR },
    });
    await signIn(app, 'github');
    expect((await owner(app)).name).toBe('雫'.repeat(40));
  });

  it('still signs the admin in when GitHub /user fails, and logs the provider and reason', async () => {
    const { app } = buildApp(BOTH_PROVIDERS, { githubUser: 'fail' });
    const res = await signIn(app, 'github');
    expect(cookiePair(res, 'shizuku_session')).toBeDefined();
    expect(logged).toEqual(['[shizuku] github profile not updated: profile request returned HTTP 502']);
    expect(await owner(app)).toEqual({ name: null, avatarUrl: null });
  });

  it.each([
    ['github', { githubEmails: [{ email: STRANGER, verified: true }] }],
    ['google', { googleProfile: { email: STRANGER, email_verified: true, name: 'Stranger', picture: GOOGLE_AVATAR } }],
  ] as const)('stores nothing about a %s account that is not the admin', async (provider, behaviour) => {
    const { app, calls } = buildApp(BOTH_PROVIDERS, behaviour);
    const res = await signIn(app, provider);
    expect(res.headers.get('location')).toBe('/login?error=denied');
    expect(calls.some((call) => call.url === 'https://api.github.com/user')).toBe(false);
    expect(calls.some((call) => call.url === GOOGLE_AVATAR || call.url === GITHUB_AVATAR)).toBe(false);
    expect(db.sqlite.prepare('SELECT COUNT(*) AS n FROM site_owner').get()).toEqual({ n: 0 });
    expect(await owner(app)).toEqual({ name: null, avatarUrl: null });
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
