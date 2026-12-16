import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import {
  AdminOwnerResponseSchema,
  ApiErrorResponseSchema,
  PublicCollectionsResponseSchema,
} from '@shizuku/shared';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createApp } from '../../app.js';
import { hashPassword } from '../../auth/password.js';
import { createSession } from '../../auth/session.js';
import { createApiToken } from '../../auth/tokens.js';
import { createDatabase, type DatabaseHandle } from '../../db/connection.js';
import { singleStorageRouter } from '../../storage/registry.js';
import { LocalS3MockAdapter } from '../../storage/local-mock.js';
import { storeOwnerAvatar } from '../service.js';

const SESSION_SECRET = 'owner-test-session-secret-0123456789abcdef0123456789abcdef';
const SITE_BASE_URL = 'http://127.0.0.1:4190';
const NOW = 1_764_691_200_000;

describe('Owner admin API (/api/v1/owner) and the public owner', () => {
  let tmpDir: string;
  let db: DatabaseHandle;
  let storage: LocalS3MockAdapter;
  let app: ReturnType<typeof createApp>;
  let cookie: string;

  beforeEach(async () => {
    tmpDir = await mkdtemp(path.join(os.tmpdir(), 'shizuku-owner-'));
    db = createDatabase(':memory:');
    storage = new LocalS3MockAdapter({
      rootDir: path.join(tmpDir, 'mock-s3'),
      baseUrl: SITE_BASE_URL,
      publicBaseUrl: `${SITE_BASE_URL}/_mock-s3/public`,
      signingSecret: SESSION_SECRET,
    });
    app = createApp({
      sqlite: db.sqlite,
      storage,
      adminPasswordHash: await hashPassword('owner-admin-pass'),
      sessionSecret: SESSION_SECRET,
      siteBaseUrl: SITE_BASE_URL,
      now: () => NOW,
    });
    cookie = `shizuku_session=${createSession(db.sqlite, { sessionSecret: SESSION_SECRET, nowMs: NOW }).rawToken}`;
  });

  afterEach(async () => {
    db.close();
    await rm(tmpDir, { recursive: true, force: true });
  });

  const patch = (body: unknown, headers: Record<string, string> = { Cookie: cookie }) =>
    app.request('/api/v1/owner', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    });

  async function publicOwner() {
    const res = await app.request('/api/v1/public/collections');
    expect(res.status).toBe(200);
    const raw = (await res.json()) as { owner: Record<string, unknown> };
    expect(Object.keys(raw.owner).sort()).toEqual(['avatarUrl', 'name']);
    return PublicCollectionsResponseSchema.parse(raw).owner;
  }

  it('lets only an admin session in; API tokens, even admin-looking ones, are turned away', async () => {
    const token = createApiToken(db.sqlite, { name: 'Writer', scopes: ['read', 'write'] }, NOW);
    const inits: { headers?: Record<string, string> }[] = [
      {},
      { headers: { Authorization: `Bearer ${token.plainToken}` } },
      { headers: { Authorization: 'Bearer shz_not_a_real_token' } },
      { headers: { Cookie: 'shizuku_session=forged' } },
    ];
    for (const init of inits) {
      const get = await app.request('/api/v1/owner', init);
      expect([401, 403]).toContain(get.status);
      expect(ApiErrorResponseSchema.safeParse(await get.json()).success).toBe(true);
      const put = await patch({ customName: 'Mallory' }, init.headers ?? {});
      expect([401, 403]).toContain(put.status);
    }
    const withToken = await app.request('/api/v1/owner', {
      headers: { Authorization: `Bearer ${token.plainToken}` },
    });
    expect(withToken.status).toBe(403);
    expect((await publicOwner()).name).toBeNull();
  });

  it('starts empty, overrides the sign-in name, and follows it again on null', async () => {
    const empty = await app.request('/api/v1/owner', { headers: { Cookie: cookie } });
    expect(empty.headers.get('cache-control')).toBe('no-store');
    expect(AdminOwnerResponseSchema.parse(await empty.json())).toEqual({
      name: null,
      loginName: null,
      customName: null,
      avatarUrl: null,
      provider: null,
    });
    expect(await publicOwner()).toEqual({ name: null, avatarUrl: null });

    db.sqlite.prepare("INSERT INTO site_owner (id, login_name) VALUES (1, 'sin6626')").run();
    const renamed = await patch({ customName: '  雫的墙  ' });
    expect(renamed.status).toBe(200);
    expect(AdminOwnerResponseSchema.parse(await renamed.json())).toMatchObject({
      name: '雫的墙',
      loginName: 'sin6626',
      customName: '雫的墙',
    });
    expect((await publicOwner()).name).toBe('雫的墙');

    const followed = AdminOwnerResponseSchema.parse(await (await patch({ customName: null })).json());
    expect(followed).toMatchObject({ name: 'sin6626', customName: null });
    expect((await publicOwner()).name).toBe('sin6626');
  });

  it.each([
    ['a blank name', { customName: '   ' }],
    ['a name over 40 characters', { customName: 'x'.repeat(41) }],
    ['a missing field', {}],
    ['an extra field', { customName: 'Sin', email: 'owner@example.com' }],
    ['a body that is not JSON', '{nope'],
  ])('refuses %s and keeps the name', async (_label, body) => {
    await patch({ customName: 'Sin' });
    const res = await patch(body);
    expect(res.status).toBe(400);
    expect(ApiErrorResponseSchema.parse(await res.json()).error.code).toBe('VALIDATION_ERROR');
    expect((await publicOwner()).name).toBe('Sin');
  });

  it('shows the stored face from the built-in public bucket and drops the face it replaces', async () => {
    const router = singleStorageRouter(storage);
    const face = (r: number) =>
      sharp({ create: { width: 300, height: 200, channels: 3, background: { r, g: 120, b: 220 } } })
        .png()
        .toBuffer();
    await storeOwnerAvatar(db.sqlite, router, await face(10), 'github', NOW);
    const first = (await publicOwner()).avatarUrl ?? '';
    expect(first).toMatch(/^http:\/\/127\.0\.0\.1:4190\/_mock-s3\/public\/site\/owner-[0-9a-f]{12}\.webp$/);
    const firstKey = first.slice(`${SITE_BASE_URL}/_mock-s3/public/`.length);
    const head = await storage.headObject('public', firstKey);
    expect(head).toMatchObject({ exists: true, contentType: 'image/webp', cacheControl: 'public, max-age=3600' });
    const stored = await storage.getObjectBuffer('public', firstKey);
    expect(await sharp(stored).metadata()).toMatchObject({ width: 128, height: 128, format: 'webp' });

    await storeOwnerAvatar(db.sqlite, router, await face(200), 'google', NOW);
    const second = (await publicOwner()).avatarUrl ?? '';
    expect(second).not.toBe(first);
    expect((await storage.headObject('public', firstKey)).exists).toBe(false);
    const admin = AdminOwnerResponseSchema.parse(
      await (await app.request('/api/v1/owner', { headers: { Cookie: cookie } })).json(),
    );
    expect(admin).toMatchObject({ avatarUrl: second, provider: 'google' });
  });
});
