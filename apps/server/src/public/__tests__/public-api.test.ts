import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import {
  HealthResponseSchema,
  PRIVATE_MEDIA_FORBIDDEN_KEYS,
  PublicCollectionDetailResponseSchema,
  PublicCollectionsResponseSchema,
  PublicMediaDetailResponseSchema,
  PublicWallResponseSchema,
  type Visibility,
} from '@shizuku/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createApp } from '../../app.js';
import { hashPassword } from '../../auth/password.js';
import { createDatabase, type DatabaseHandle } from '../../db/connection.js';
import { rebuildMediaFts } from '../../db/fts.js';
import { LocalS3MockAdapter } from '../../storage/local-mock.js';

const SESSION_SECRET = 'test-session-secret-0123456789abcdef0123456789abcdef';
const SITE_BASE_URL = 'http://127.0.0.1:4190';

interface SeedMediaInput {
  readonly id: string;
  readonly visibility: Visibility;
  readonly title: string | null;
  readonly note?: string | null;
  readonly ocrText?: string;
  readonly agentSummary?: string;
  readonly tags?: readonly string[];
  readonly sizeBytes?: number;
  readonly createdAt: number;
  readonly deletedAt?: number | null;
  readonly mediaType?: 'image' | 'gif';
}

function sha256Of(label: string): string {
  return createHash('sha256').update(label).digest('hex');
}

function seedMedia(db: DatabaseHandle, input: SeedMediaInput): void {
  const mediaType = input.mediaType ?? 'image';
  const mimeType = mediaType === 'gif' ? 'image/gif' : 'image/png';
  const displayKey =
    mediaType === 'gif' ? `display/2026/12/${input.id}.gif` : `display/2026/12/${input.id}_1920.webp`;
  const thumbKey = `thumbs/2026/12/${input.id}_640.webp`;
  const originalKey = `originals/2026/12/${input.id}.${mediaType === 'gif' ? 'gif' : 'png'}`;

  db.sqlite
    .prepare(
      `INSERT INTO media (
        id, sha256, media_type, mime_type, size_bytes, width, height, duration_ms,
        original_key, display_key, thumb_key, poster_key, public_synced, thumbhash,
        dominant_color, title, note, source_url, source_app, ingest_source, ocr_text,
        ocr_status, agent_summary, ext_metadata, visibility, created_at, updated_at, deleted_at
      ) VALUES (
        ?, ?, ?, ?, ?, ?, ?, NULL,
        ?, ?, ?, NULL, ?, ?,
        ?, ?, ?, ?, ?, 'upload', ?,
        'done', ?, '{}', ?, ?, ?, ?
      )`,
    )
    .run(
      input.id,
      sha256Of(input.id),
      mediaType,
      mimeType,
      input.sizeBytes ?? 123_456,
      1600,
      1200,
      originalKey,
      displayKey,
      thumbKey,
      input.visibility === 'public' && !input.deletedAt ? 1 : 0,
      '1QcSHQRnh493V4dIh4eXh1h4kJUI',
      '#1D4ED8',
      input.title,
      input.note ?? null,
      'https://example.com/source',
      'web',
      input.ocrText ?? '',
      input.agentSummary ?? '',
      input.visibility,
      input.createdAt,
      input.createdAt,
      input.deletedAt ?? null,
    );

  if (input.tags) {
    for (const tagName of input.tags) {
      const tagId = `tag_${sha256Of(tagName).slice(0, 12)}`;
      db.sqlite
        .prepare('INSERT OR IGNORE INTO tags (id, name, created_at) VALUES (?, ?, ?)')
        .run(tagId, tagName, input.createdAt);
      db.sqlite
        .prepare('INSERT OR IGNORE INTO media_tags (media_id, tag_id) VALUES (?, ?)')
        .run(input.id, tagId);
    }
  }

  rebuildMediaFts(db.sqlite, input.id);
}

function seedCollection(
  db: DatabaseHandle,
  input: {
    readonly id: string;
    readonly slug: string;
    readonly name: string;
    readonly description?: string;
    readonly visibility: Visibility;
    readonly sortOrder?: number;
    readonly coverMediaId?: string | null;
    readonly createdAt: number;
  },
): void {
  db.sqlite
    .prepare(
      `INSERT INTO collections (
        id, slug, name, description, cover_media_id, visibility, sort_order, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      input.id,
      input.slug,
      input.name,
      input.description ?? '',
      input.coverMediaId ?? null,
      input.visibility,
      input.sortOrder ?? 0,
      input.createdAt,
      input.createdAt,
    );
}

function attachToCollection(
  db: DatabaseHandle,
  collectionId: string,
  mediaId: string,
  addedAt: number,
): void {
  db.sqlite
    .prepare('INSERT INTO collection_media (collection_id, media_id, added_at) VALUES (?, ?, ?)')
    .run(collectionId, mediaId, addedAt);
}

function assertStrictPublicSanitization(
  mediaObj: Record<string, unknown>,
  forbiddenSecrets: readonly string[],
): void {
  expect(typeof mediaObj.sizeBytes).toBe('number');
  expect(mediaObj.sizeBytes as number).toBeGreaterThan(0);

  for (const key of PRIVATE_MEDIA_FORBIDDEN_KEYS) {
    expect(mediaObj).not.toHaveProperty(key);
  }

  const serialized = JSON.stringify(mediaObj);
  expect(serialized).not.toContain('originals/');
  expect(serialized).not.toContain('sig=');
  for (const secret of forbiddenSecrets) {
    expect(serialized).not.toContain(secret);
  }
}

describe('Public read-only APIs, health check, and search privacy isolation', () => {
  let tmpDir: string;
  let db: DatabaseHandle;
  let storage: LocalS3MockAdapter;
  let adminHash: string;

  beforeEach(async () => {
    tmpDir = await mkdtemp(path.join(os.tmpdir(), 'shizuku-public-api-'));
    db = createDatabase(path.join(tmpDir, 'test.db'));
    storage = new LocalS3MockAdapter({
      rootDir: path.join(tmpDir, 'mock-s3'),
      baseUrl: SITE_BASE_URL,
      publicBaseUrl: `${SITE_BASE_URL}/_mock-s3/public`,
      signingSecret: SESSION_SECRET,
    });
    adminHash = await hashPassword('test-admin-pass-123');
  });

  afterEach(async () => {
    db.close();
    await rm(tmpDir, { recursive: true, force: true });
  });

  it('GET /api/health reports WAL DB and storage readiness without leaking secrets', async () => {
    const app = createApp({
      sqlite: db.sqlite,
      storage,
      adminPasswordHash: adminHash,
      sessionSecret: SESSION_SECRET,
      siteBaseUrl: SITE_BASE_URL,
      version: '0.1.0',
    });

    const res = await app.request('/api/health');
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');

    const body = HealthResponseSchema.parse(await res.json());
    expect(body).toEqual({
      ok: true,
      db: 'ok',
      storage: 'ok',
      version: '0.1.0',
    });

    const serialized = JSON.stringify(body);
    expect(serialized).not.toContain(tmpDir);
    expect(serialized).not.toContain(SESSION_SECRET);

    const unhealthyApp = createApp({
      sqlite: db.sqlite,
      storage,
      adminPasswordHash: adminHash,
      sessionSecret: SESSION_SECRET,
      siteBaseUrl: SITE_BASE_URL,
      checkStorage: () => false,
    });
    const unhealthyRes = await unhealthyApp.request('/api/health');
    expect(unhealthyRes.status).toBe(503);
    expect(HealthResponseSchema.parse(await unhealthyRes.json())).toEqual({
      ok: false,
      db: 'ok',
      storage: 'error',
      version: '0.1.0',
    });
  });

  it('GET /api/v1/public/collections lists only public collections in sort order with safe cover fallback', async () => {
    seedMedia(db, {
      id: 'm_pub_cover',
      visibility: 'public',
      title: 'Cobalt Sky',
      createdAt: 1000,
    });
    seedMedia(db, {
      id: 'm_priv_outside',
      visibility: 'private',
      title: 'Secret Private Only',
      createdAt: 1500,
    });
    seedMedia(db, {
      id: 'm_col_member',
      visibility: 'private',
      title: 'Member Inside Public Collection',
      createdAt: 2000,
    });
    seedMedia(db, {
      id: 'm_col_trashed',
      visibility: 'public',
      title: 'Trashed Member',
      createdAt: 2500,
      deletedAt: 2600,
    });

    seedCollection(db, {
      id: 'col_pub_2',
      slug: 'cobalt-zines',
      name: 'Cobalt Zines',
      description: 'Editorial prints',
      visibility: 'public',
      sortOrder: 2,
      coverMediaId: 'm_priv_outside', // Not effectively public; must fall back safely!
      createdAt: 1000,
    });
    attachToCollection(db, 'col_pub_2', 'm_col_member', 2100);
    attachToCollection(db, 'col_pub_2', 'm_col_trashed', 2200);

    seedCollection(db, {
      id: 'col_pub_1',
      slug: 'architecture',
      name: 'Architecture',
      description: 'Clean white light',
      visibility: 'public',
      sortOrder: 1,
      coverMediaId: 'm_pub_cover',
      createdAt: 900,
    });
    attachToCollection(db, 'col_pub_1', 'm_pub_cover', 1100);

    seedCollection(db, {
      id: 'col_priv',
      slug: 'secret-vault',
      name: 'Secret Vault',
      description: 'Never visible publicly',
      visibility: 'private',
      sortOrder: 0,
      createdAt: 3000,
    });

    const app = createApp({
      sqlite: db.sqlite,
      storage,
      adminPasswordHash: adminHash,
      sessionSecret: SESSION_SECRET,
      siteBaseUrl: SITE_BASE_URL,
    });

    const res = await app.request('/api/v1/public/collections');
    expect(res.status).toBe(200);
    const body = PublicCollectionsResponseSchema.parse(await res.json());

    expect(body.items.map((c) => c.slug)).toEqual(['architecture', 'cobalt-zines']);
    expect(body.items[0]).toMatchObject({
      id: 'col_pub_1',
      slug: 'architecture',
      name: 'Architecture',
      description: 'Clean white light',
      publicMediaCount: 1,
      sortOrder: 1,
    });
    expect(body.items[0]?.coverThumbUrl).toBe(
      `${SITE_BASE_URL}/_mock-s3/public/thumbs/2026/12/m_pub_cover_640.webp`,
    );

    // Must NOT leak m_priv_outside as cover; must fall back to m_col_member and exclude trashed from count
    expect(body.items[1]?.coverThumbUrl).toBe(
      `${SITE_BASE_URL}/_mock-s3/public/thumbs/2026/12/m_col_member_640.webp`,
    );
    expect(body.items[1]?.coverThumbUrl).not.toContain('m_priv_outside');
    expect(body.items[1]?.publicMediaCount).toBe(1);
    expect(body.wallCount).toBe(1);
    // Nobody has signed in with GitHub / Google yet: nobody is named
    expect(body.owner).toEqual({ name: null, avatarUrl: null });
  });

  it('GET /api/v1/public/wall strictly sanitizes PublicMediaDTO (with sizeBytes) and isolates private fields from q/tag search', async () => {
    const secretNoteShort = '密约';
    const secretNoteLong = '绝密内部备忘录Alpha99';
    const secretOcrShort = '暗码';
    const secretOcrLong = '银行卡密码OCR文本7788';
    const secretSummary = '内部代理画面总结SecretAgent';

    seedMedia(db, {
      id: 'm_pub_1',
      visibility: 'public',
      title: '蓝白海岸画册',
      note: `${secretNoteShort} ${secretNoteLong}`,
      ocrText: `${secretOcrShort} ${secretOcrLong}`,
      agentSummary: secretSummary,
      tags: ['摄影', 'cobalt'],
      sizeBytes: 512_000,
      createdAt: 3000,
    });
    seedMedia(db, {
      id: 'm_pub_2',
      visibility: 'public',
      title: '清晨玻璃光影',
      note: '私密随笔',
      ocrText: '私密识别文字',
      agentSummary: '私密总结',
      tags: ['极简'],
      sizeBytes: 256_000,
      createdAt: 2000,
    });
    seedMedia(db, {
      id: 'm_pub_deleted',
      visibility: 'public',
      title: '已删除公开图 蓝白海岸画册',
      tags: ['cobalt'],
      createdAt: 4000,
      deletedAt: 4100,
    });
    seedMedia(db, {
      id: 'm_priv_only',
      visibility: 'private',
      title: '私密草稿 蓝白海岸画册',
      tags: ['cobalt'],
      createdAt: 5000,
    });

    const app = createApp({
      sqlite: db.sqlite,
      storage,
      adminPasswordHash: adminHash,
      sessionSecret: SESSION_SECRET,
      siteBaseUrl: SITE_BASE_URL,
    });

    // Pagination + DTO whitelist check
    const page1Res = await app.request('/api/v1/public/wall?limit=1');
    expect(page1Res.status).toBe(200);
    const page1 = PublicWallResponseSchema.parse(await page1Res.json());
    expect(page1.items).toHaveLength(1);
    expect(page1.items[0]?.id).toBe('m_pub_1');
    expect(page1.items[0]?.sizeBytes).toBe(512_000);
    expect(page1.nextCursor).not.toBeNull();
    expect(page1.total).toBe(2);
    assertStrictPublicSanitization(page1.items[0] as unknown as Record<string, unknown>, [
      secretNoteShort,
      secretNoteLong,
      secretOcrShort,
      secretOcrLong,
      secretSummary,
    ]);

    const page2Res = await app.request(`/api/v1/public/wall?limit=1&cursor=${page1.nextCursor}`);
    expect(page2Res.status).toBe(200);
    const page2 = PublicWallResponseSchema.parse(await page2Res.json());
    expect(page2.items.map((item) => item.id)).toEqual(['m_pub_2']);
    expect(page2.nextCursor).toBeNull();
    expect(page2.total).toBe(2);

    // Positive public searches: 1-2 char Chinese, 3+ char trigram, tag filter
    for (const query of ['q=蓝白', 'q=蓝白海岸', 'q=cobalt', 'tag=摄影']) {
      const hitRes = await app.request(`/api/v1/public/wall?${query}`);
      expect(hitRes.status).toBe(200);
      const hit = PublicWallResponseSchema.parse(await hitRes.json());
      expect(hit.items.map((item) => item.id)).toEqual(['m_pub_1']);
      expect(hit.total).toBe(1);
    }

    // Privacy isolation: searching private note / ocr_text / agent_summary MUST return 0 rows
    const privateQueries = [
      secretNoteShort,
      secretNoteLong,
      secretOcrShort,
      secretOcrLong,
      secretSummary,
      '密',
      '暗',
    ];
    for (const q of privateQueries) {
      const isoRes = await app.request(`/api/v1/public/wall?q=${encodeURIComponent(q)}`);
      expect(isoRes.status).toBe(200);
      const iso = PublicWallResponseSchema.parse(await isoRes.json());
      expect(iso.items).toEqual([]);
      // The count must not give away a private match either
      expect(iso.total).toBe(0);
    }

    // Reject unknown private query params and malformed cursor
    expect((await app.request('/api/v1/public/wall?visibility=private')).status).toBe(400);
    expect((await app.request('/api/v1/public/wall?trash=only')).status).toBe(400);
    expect((await app.request('/api/v1/public/wall?cursor=not_valid_base64_payload')).status).toBe(400);
  });

  it('GET /api/v1/public/collections/:slug returns 404 for private/missing and isolates private search inside public collection', async () => {
    seedMedia(db, {
      id: 'm_c_1',
      visibility: 'private', // Effectively public via public collection membership
      title: '东京建筑立面',
      note: '私密笔记XYZ888',
      ocrText: '机密识别码OCR456',
      agentSummary: '代理私有分析AgentOnly',
      tags: ['建筑', 'tokyo'],
      sizeBytes: 888_000,
      createdAt: 3000,
    });
    seedMedia(db, {
      id: 'm_c_2',
      visibility: 'public',
      title: '京都雨巷',
      note: '私密',
      ocrText: '雨巷私密OCR',
      tags: ['京都'],
      sizeBytes: 444_000,
      createdAt: 2000,
    });
    seedMedia(db, {
      id: 'm_c_trashed',
      visibility: 'public',
      title: '东京建筑立面 回收站',
      tags: ['建筑'],
      createdAt: 4000,
      deletedAt: 4500,
    });

    seedCollection(db, {
      id: 'col_pub',
      slug: 'japan-trip',
      name: 'Japan Trip',
      description: 'Light and shadow',
      visibility: 'public',
      createdAt: 1000,
    });
    attachToCollection(db, 'col_pub', 'm_c_1', 3100);
    attachToCollection(db, 'col_pub', 'm_c_2', 2100);
    attachToCollection(db, 'col_pub', 'm_c_trashed', 4100);

    seedCollection(db, {
      id: 'col_priv',
      slug: 'private-diary',
      name: 'Private Diary',
      visibility: 'private',
      createdAt: 1000,
    });
    attachToCollection(db, 'col_priv', 'm_c_1', 3200);

    const app = createApp({
      sqlite: db.sqlite,
      storage,
      adminPasswordHash: adminHash,
      sessionSecret: SESSION_SECRET,
      siteBaseUrl: SITE_BASE_URL,
    });

    // Private / missing / invalid slug -> 404
    expect((await app.request('/api/v1/public/collections/private-diary')).status).toBe(404);
    expect((await app.request('/api/v1/public/collections/no-such-slug')).status).toBe(404);
    expect((await app.request('/api/v1/public/collections/Invalid_Slug!')).status).toBe(404);

    // Public collection pagination + strict sanitization
    const res1 = await app.request('/api/v1/public/collections/japan-trip?limit=1');
    expect(res1.status).toBe(200);
    const body1 = PublicCollectionDetailResponseSchema.parse(await res1.json());
    expect(body1.collection.slug).toBe('japan-trip');
    expect(body1.collection.publicMediaCount).toBe(2);
    expect(body1.items.map((item) => item.id)).toEqual(['m_c_1']);
    expect(body1.items[0]?.sizeBytes).toBe(888_000);
    expect(body1.nextCursor).not.toBeNull();
    assertStrictPublicSanitization(body1.items[0] as unknown as Record<string, unknown>, [
      '私密笔记XYZ888',
      '机密识别码OCR456',
      '代理私有分析AgentOnly',
    ]);

    const res2 = await app.request(
      `/api/v1/public/collections/japan-trip?limit=1&cursor=${body1.nextCursor}`,
    );
    expect(res2.status).toBe(200);
    const body2 = PublicCollectionDetailResponseSchema.parse(await res2.json());
    expect(body2.items.map((item) => item.id)).toEqual(['m_c_2']);
    expect(body2.nextCursor).toBeNull();

    // Positive public q/tag search inside collection
    const hitShort = PublicCollectionDetailResponseSchema.parse(
      await (await app.request('/api/v1/public/collections/japan-trip?q=东京')).json(),
    );
    expect(hitShort.items.map((item) => item.id)).toEqual(['m_c_1']);
    expect(hitShort.total).toBe(1);

    const hitTrigram = PublicCollectionDetailResponseSchema.parse(
      await (await app.request('/api/v1/public/collections/japan-trip?q=东京建筑立')).json(),
    );
    expect(hitTrigram.items.map((item) => item.id)).toEqual(['m_c_1']);

    const hitTag = PublicCollectionDetailResponseSchema.parse(
      await (await app.request('/api/v1/public/collections/japan-trip?tag=京都')).json(),
    );
    expect(hitTag.items.map((item) => item.id)).toEqual(['m_c_2']);

    // Privacy isolation inside public collection
    for (const secretTerm of ['私密', '私密笔记XYZ888', '机密识别码OCR456', 'AgentOnly', '雨巷私密OCR']) {
      const isoRes = await app.request(
        `/api/v1/public/collections/japan-trip?q=${encodeURIComponent(secretTerm)}`,
      );
      expect(isoRes.status).toBe(200);
      const isoBody = PublicCollectionDetailResponseSchema.parse(await isoRes.json());
      expect(isoBody.items).toEqual([]);
      expect(isoBody.total).toBe(0);
    }
  });

  it('GET /api/v1/public/media/:id enforces effectivePublic, omits private collections, and returns 404 on private/trashed/missing', async () => {
    seedMedia(db, {
      id: 'm_direct_pub',
      visibility: 'public',
      title: 'Direct Public Photo',
      note: 'TopSecretNote',
      ocrText: 'TopSecretOCR',
      agentSummary: 'TopSecretSummary',
      tags: ['gallery'],
      sizeBytes: 321_000,
      createdAt: 1000,
    });
    seedMedia(db, {
      id: 'm_via_pub_col',
      visibility: 'private',
      title: 'Shared Via Public Collection',
      note: 'HiddenNote',
      sizeBytes: 654_000,
      createdAt: 2000,
    });
    seedMedia(db, {
      id: 'm_pure_private',
      visibility: 'private',
      title: 'Strictly Private',
      createdAt: 3000,
    });
    seedMedia(db, {
      id: 'm_trashed_pub',
      visibility: 'public',
      title: 'Trashed Public',
      createdAt: 4000,
      deletedAt: 4100,
    });

    seedCollection(db, {
      id: 'col_pub',
      slug: 'featured',
      name: 'Featured',
      visibility: 'public',
      createdAt: 1000,
    });
    seedCollection(db, {
      id: 'col_priv',
      slug: 'hidden-box',
      name: 'Hidden Box',
      visibility: 'private',
      createdAt: 1000,
    });

    attachToCollection(db, 'col_pub', 'm_direct_pub', 1100);
    attachToCollection(db, 'col_priv', 'm_direct_pub', 1200);
    attachToCollection(db, 'col_pub', 'm_via_pub_col', 2100);
    attachToCollection(db, 'col_priv', 'm_pure_private', 3100);

    const app = createApp({
      sqlite: db.sqlite,
      storage,
      adminPasswordHash: adminHash,
      sessionSecret: SESSION_SECRET,
      siteBaseUrl: SITE_BASE_URL,
    });

    const pubRes = await app.request('/api/v1/public/media/m_direct_pub');
    expect(pubRes.status).toBe(200);
    const pubDetail = PublicMediaDetailResponseSchema.parse(await pubRes.json());
    expect(pubDetail.media.sizeBytes).toBe(321_000);
    expect(pubDetail.collections.map((c) => c.slug)).toEqual(['featured']);
    assertStrictPublicSanitization(pubDetail.media as unknown as Record<string, unknown>, [
      'TopSecretNote',
      'TopSecretOCR',
      'TopSecretSummary',
    ]);

    const viaColRes = await app.request('/api/v1/public/media/m_via_pub_col');
    expect(viaColRes.status).toBe(200);
    const viaColDetail = PublicMediaDetailResponseSchema.parse(await viaColRes.json());
    expect(viaColDetail.media.sizeBytes).toBe(654_000);
    assertStrictPublicSanitization(viaColDetail.media as unknown as Record<string, unknown>, [
      'HiddenNote',
    ]);

    expect((await app.request('/api/v1/public/media/m_pure_private')).status).toBe(404);
    expect((await app.request('/api/v1/public/media/m_trashed_pub')).status).toBe(404);
    expect((await app.request('/api/v1/public/media/m_nonexistent')).status).toBe(404);
  });
});
