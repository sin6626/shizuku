import { API_TOKEN_PREFIX } from '@shizuku/shared';
import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createDatabase, type DatabaseHandle } from '../../db/index.js';
import {
  LoginRateLimiter,
  SESSION_COOKIE_NAME,
  createAuthRoutes,
  createTokenRoutes,
  getAuthContext,
  hashApiToken,
  hashPassword,
  requireAuth,
  verifyPassword,
  type AuthEnv,
} from '../index.js';

const SESSION_SECRET = 'test-session-secret-0123456789abcdef';
const ADMIN_PASSWORD = 'shizuku-admin-secret-pass';

function extractCookiePair(setCookieHeader: string | null): string {
  expect(setCookieHeader).toBeTruthy();
  const firstSegment = (setCookieHeader ?? '').split(';')[0]?.trim() ?? '';
  expect(firstSegment.startsWith(`${SESSION_COOKIE_NAME}=`)).toBe(true);
  return firstSegment;
}

describe('Auth: scrypt password verification, brute-force rate limit, sessions, and API tokens', () => {
  let dbHandle: DatabaseHandle;
  let adminPasswordHash: string;
  let nowMs: number;
  let app: Hono<AuthEnv>;

  beforeEach(async () => {
    dbHandle = createDatabase(':memory:');
    adminPasswordHash = await hashPassword(ADMIN_PASSWORD);
    nowMs = 1_764_691_200_000;

    const now = () => nowMs;
    const rateLimiter = new LoginRateLimiter({
      maxAttempts: 3,
      windowMs: 60_000,
      now,
    });

    app = new Hono<AuthEnv>();
    app.route(
      '/',
      createAuthRoutes({
        sqlite: dbHandle.sqlite,
        adminPasswordHash,
        sessionSecret: SESSION_SECRET,
        sessionTtlDays: 7,
        secureCookie: true,
        trustProxy: true,
        rateLimiter,
        now,
      }),
    );
    app.route(
      '/',
      createTokenRoutes({
        sqlite: dbHandle.sqlite,
        sessionSecret: SESSION_SECRET,
        now,
      }),
    );

    const authDeps = {
      sqlite: dbHandle.sqlite,
      sessionSecret: SESSION_SECRET,
      now,
    };
    app.get('/api/v1/protected/read', requireAuth(authDeps, 'read'), (c) =>
      c.json({ ok: true, auth: getAuthContext(c) }),
    );
    app.post('/api/v1/protected/write', requireAuth(authDeps, 'write'), (c) =>
      c.json({ ok: true, auth: getAuthContext(c) }),
    );
  });

  afterEach(() => {
    dbHandle.close();
  });

  it('hashes and verifies passwords with scrypt and never accepts plaintext stored values', async () => {
    expect(adminPasswordHash.startsWith('scrypt:')).toBe(true);
    expect(await verifyPassword(ADMIN_PASSWORD, adminPasswordHash)).toBe(true);
    expect(await verifyPassword('wrong-password', adminPasswordHash)).toBe(false);
    expect(await verifyPassword(ADMIN_PASSWORD, ADMIN_PASSWORD)).toBe(false);
    expect(await verifyPassword('', adminPasswordHash)).toBe(false);

    // Random salt guarantees distinct hashes for identical passwords
    const secondHash = await hashPassword(ADMIN_PASSWORD);
    expect(secondHash).not.toBe(adminPasswordHash);
    expect(await verifyPassword(ADMIN_PASSWORD, secondHash)).toBe(true);
  });

  it('enforces brute-force login rate limiting with 429 + Retry-After and resets after window expiry', async () => {
    for (let i = 0; i < 3; i += 1) {
      const badRes = await app.request('/api/v1/auth/login', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Forwarded-For': '203.0.113.10',
        },
        body: JSON.stringify({ password: 'wrong' }),
      });
      expect(badRes.status).toBe(401);
    }

    // 4th attempt within window is immediately blocked with 429 + Retry-After
    const throttledRes = await app.request('/api/v1/auth/login', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-For': '203.0.113.10',
      },
      body: JSON.stringify({ password: ADMIN_PASSWORD }),
    });
    expect(throttledRes.status).toBe(429);
    const retryAfter = Number(throttledRes.headers.get('retry-after'));
    expect(Number.isInteger(retryAfter)).toBe(true);
    expect(retryAfter).toBeGreaterThanOrEqual(1);

    // A different client IP is not blocked
    const otherIpRes = await app.request('/api/v1/auth/login', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-For': '203.0.113.11',
      },
      body: JSON.stringify({ password: ADMIN_PASSWORD }),
    });
    expect(otherIpRes.status).toBe(200);

    // Advancing clock past rate-limit window unlocks the original IP
    nowMs += 61_000;
    const recoveredRes = await app.request('/api/v1/auth/login', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-For': '203.0.113.10',
      },
      body: JSON.stringify({ password: ADMIN_PASSWORD }),
    });
    expect(recoveredRes.status).toBe(200);
  });

  it('prevents concurrent login burst bypasses (Promise.all 10 wrong attempts -> exactly 3x 401 and 7x 429)', async () => {
    const responses = await Promise.all(
      Array.from({ length: 10 }, () =>
        app.request('/api/v1/auth/login', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Forwarded-For': '203.0.113.99',
          },
          body: JSON.stringify({ password: 'wrong-concurrent-password' }),
        }),
      ),
    );

    const statuses = responses.map((res) => res.status);
    const count401 = statuses.filter((s) => s === 401).length;
    const count429 = statuses.filter((s) => s === 429).length;

    expect(count401).toBe(3);
    expect(count429).toBe(7);

    for (const res of responses.filter((r) => r.status === 429)) {
      const retryAfter = Number(res.headers.get('retry-after'));
      expect(Number.isInteger(retryAfter)).toBe(true);
      expect(retryAfter).toBeGreaterThanOrEqual(1);
    }
  });

  it('issues HttpOnly SameSite=Lax Secure session cookies, stores only hashed tokens, handles /me, logout, and expiry', async () => {
    // Unauthenticated /me returns explicit unauthenticated status without 4xx noise
    const unauthMe = await app.request('/api/v1/auth/me');
    expect(unauthMe.status).toBe(200);
    expect(await unauthMe.json()).toEqual({ authenticated: false, providers: [] });

    // Unauthenticated protected endpoints return 401
    expect((await app.request('/api/v1/tokens')).status).toBe(401);
    expect((await app.request('/api/v1/protected/read')).status).toBe(401);

    // Login issues hardened cookie and stores only hashed token in SQLite sessions table
    const loginRes = await app.request('/api/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: ADMIN_PASSWORD }),
    });
    expect(loginRes.status).toBe(200);
    expect(loginRes.headers.get('cache-control')).toBe('no-store');

    const setCookie = loginRes.headers.get('set-cookie');
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('SameSite=Lax');
    expect(setCookie).toContain('Path=/');
    expect(setCookie).toContain('Secure');

    const cookieHeader = extractCookiePair(setCookie);
    const rawSessionValue = cookieHeader.slice(`${SESSION_COOKIE_NAME}=`.length);
    const storedSession = dbHandle.sqlite
      .prepare<[], { readonly token_hash: string; readonly expires_at: number }>(
        'SELECT token_hash, expires_at FROM sessions',
      )
      .get();
    expect(storedSession).toBeDefined();
    expect(storedSession?.token_hash).not.toBe(rawSessionValue);
    expect(storedSession?.token_hash).toHaveLength(64);

    // Authenticated /me returns scopes and expiresAt
    const authMe = await app.request('/api/v1/auth/me', {
      headers: { Cookie: cookieHeader },
    });
    expect(authMe.status).toBe(200);
    expect(await authMe.json()).toEqual({
      authenticated: true,
      scopes: ['read', 'write', 'admin'],
      expiresAt: storedSession?.expires_at,
    });

    // Web session can access both read and write protected routes
    expect(
      (await app.request('/api/v1/protected/read', { headers: { Cookie: cookieHeader } })).status,
    ).toBe(200);
    expect(
      (
        await app.request('/api/v1/protected/write', {
          method: 'POST',
          headers: { Cookie: cookieHeader },
        })
      ).status,
    ).toBe(200);

    // Logout deletes session row and invalidates the old cookie immediately
    const logoutRes = await app.request('/api/v1/auth/logout', {
      method: 'POST',
      headers: { Cookie: cookieHeader },
    });
    expect(logoutRes.status).toBe(200);
    expect(logoutRes.headers.get('set-cookie')).toContain('Max-Age=0');

    expect(
      (await app.request('/api/v1/tokens', { headers: { Cookie: cookieHeader } })).status,
    ).toBe(401);
    expect(
      (await app.request('/api/v1/protected/read', { headers: { Cookie: cookieHeader } })).status,
    ).toBe(401);
    expect(
      await (await app.request('/api/v1/auth/me', { headers: { Cookie: cookieHeader } })).json(),
    ).toEqual({ authenticated: false, providers: [] });

    // Expired session returns 401 and gets lazily deleted from SQLite
    const loginRes2 = await app.request('/api/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: ADMIN_PASSWORD }),
    });
    const cookieHeader2 = extractCookiePair(loginRes2.headers.get('set-cookie'));

    nowMs += 8 * 86_400_000;
    expect(
      (await app.request('/api/v1/protected/read', { headers: { Cookie: cookieHeader2 } })).status,
    ).toBe(401);
    const remainingSessions = dbHandle.sqlite
      .prepare<[], { readonly cnt: number }>('SELECT COUNT(*) AS cnt FROM sessions')
      .get();
    expect(remainingSessions?.cnt).toBe(0);
  });

  it('enforces token CRUD via admin session only, scope separation, last_used_at tracking, and immediate revocation', async () => {
    const loginRes = await app.request('/api/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: ADMIN_PASSWORD }),
    });
    const sessionCookie = extractCookiePair(loginRes.headers.get('set-cookie'));

    // Creating a token with disallowed scope ("admin") is rejected with 400
    const badScopeRes = await app.request('/api/v1/tokens', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: sessionCookie },
      body: JSON.stringify({ name: 'Escalated', scopes: ['admin'] }),
    });
    expect(badScopeRes.status).toBe(400);

    // Create a read-only token and a read+write token
    const createReadRes = await app.request('/api/v1/tokens', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: sessionCookie },
      body: JSON.stringify({ name: 'External Agent Read', scopes: ['read'] }),
    });
    expect(createReadRes.status).toBe(201);
    expect(createReadRes.headers.get('cache-control')).toBe('no-store');
    const readCreated = (await createReadRes.json()) as {
      token: { id: string; tokenPrefix: string; scopes: string[]; lastUsedAt: number | null };
      plainToken: string;
    };
    expect(readCreated.plainToken.startsWith(API_TOKEN_PREFIX)).toBe(true);
    expect(readCreated.token.tokenPrefix).toBe(readCreated.plainToken.slice(0, 10));

    // Confirm database stores only SHA-256 hash, never plaintext
    const storedRow = dbHandle.sqlite
      .prepare<[string], { readonly token_hash: string }>(
        'SELECT token_hash FROM api_tokens WHERE id = ?',
      )
      .get(readCreated.token.id);
    expect(storedRow?.token_hash).toBe(hashApiToken(readCreated.plainToken));
    expect(storedRow?.token_hash).not.toBe(readCreated.plainToken);

    const createWriteRes = await app.request('/api/v1/tokens', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: sessionCookie },
      body: JSON.stringify({ name: 'Android App', scopes: ['read', 'write'] }),
    });
    expect(createWriteRes.status).toBe(201);
    const writeCreated = (await createWriteRes.json()) as {
      token: { id: string };
      plainToken: string;
    };

    // GET /api/v1/tokens returns sanitized summaries without plainToken or tokenHash
    const listRes = await app.request('/api/v1/tokens', {
      headers: { Cookie: sessionCookie },
    });
    expect(listRes.status).toBe(200);
    const listRaw = await listRes.text();
    expect(listRaw).not.toContain(readCreated.plainToken);
    expect(listRaw).not.toContain(writeCreated.plainToken);
    expect(listRaw).not.toContain(hashApiToken(readCreated.plainToken));

    // Read-only Bearer token can call read route (updating last_used_at), but gets 403 on write route
    nowMs += 5_000;
    const readAllowed = await app.request('/api/v1/protected/read', {
      headers: { Authorization: `Bearer ${readCreated.plainToken}` },
    });
    expect(readAllowed.status).toBe(200);

    const readWriteDenied = await app.request('/api/v1/protected/write', {
      method: 'POST',
      headers: { Authorization: `Bearer ${readCreated.plainToken}` },
    });
    expect(readWriteDenied.status).toBe(403);

    // Verify last_used_at was updated on successful Bearer auth
    const listAfterUse = (await (
      await app.request('/api/v1/tokens', { headers: { Cookie: sessionCookie } })
    ).json()) as { items: Array<{ id: string; lastUsedAt: number | null }> };
    const readEntry = listAfterUse.items.find((t) => t.id === readCreated.token.id);
    expect(readEntry?.lastUsedAt).toBe(nowMs);

    // Write Bearer token can call write route, but is BLOCKED with 403 on /api/v1/tokens
    const writeAllowed = await app.request('/api/v1/protected/write', {
      method: 'POST',
      headers: { Authorization: `Bearer ${writeCreated.plainToken}` },
    });
    expect(writeAllowed.status).toBe(200);

    const writeTokenListDenied = await app.request('/api/v1/tokens', {
      headers: { Authorization: `Bearer ${writeCreated.plainToken}` },
    });
    expect(writeTokenListDenied.status).toBe(403);

    const writeTokenCreateDenied = await app.request('/api/v1/tokens', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${writeCreated.plainToken}`,
      },
      body: JSON.stringify({ name: 'Self Escalate', scopes: ['write'] }),
    });
    expect(writeTokenCreateDenied.status).toBe(403);

    // Revoking non-existent token returns 404
    const missingDelete = await app.request('/api/v1/tokens/nonexistent_id', {
      method: 'DELETE',
      headers: { Cookie: sessionCookie },
    });
    expect(missingDelete.status).toBe(404);

    // Revoking write token takes effect IMMEDIATELY -> subsequent requests get 401
    nowMs += 1_000;
    const revokeRes = await app.request(`/api/v1/tokens/${writeCreated.token.id}`, {
      method: 'DELETE',
      headers: { Cookie: sessionCookie },
    });
    expect(revokeRes.status).toBe(200);
    expect(await revokeRes.json()).toEqual({
      id: writeCreated.token.id,
      revokedAt: nowMs,
    });

    expect(
      (
        await app.request('/api/v1/protected/write', {
          method: 'POST',
          headers: { Authorization: `Bearer ${writeCreated.plainToken}` },
        })
      ).status,
    ).toBe(401);

    // Revoked Bearer token hitting /api/v1/tokens returns 401 (not 403)
    expect(
      (
        await app.request('/api/v1/tokens', {
          headers: { Authorization: `Bearer ${writeCreated.plainToken}` },
        })
      ).status,
    ).toBe(401);
  });
});
