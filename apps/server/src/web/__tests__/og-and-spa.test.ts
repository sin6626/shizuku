import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createApp } from '../../app.js';
import { hashPassword } from '../../auth/password.js';
import { createSession, SESSION_COOKIE_NAME } from '../../auth/session.js';
import { createApiToken } from '../../auth/tokens.js';
import { createDatabase, type DatabaseHandle } from '../../db/connection.js';
import { rebuildMediaFts } from '../../db/fts.js';
import { LocalS3MockAdapter } from '../../storage/local-mock.js';

const SESSION_SECRET = 'og-test-session-secret-0123456789abcdef0123456789abcdef';
const SITE_BASE_URL = 'https://gallery.example.com';
const SITE_TITLE = 'Shizuku Gallery';
const SITE_DESCRIPTION = 'Light blue-and-white personal photo curation';

function sha256Of(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function seedMedia(
  db: DatabaseHandle,
  input: {
    readonly id: string;
    readonly visibility: 'private' | 'public';
    readonly title: string | null;
    readonly note?: string | null;
    readonly ocrText?: string;
    readonly tags?: readonly string[];
    readonly createdAt: number;
    readonly deletedAt?: number | null;
  },
): void {
  db.sqlite
    .prepare(
      `INSERT INTO media (
        id, sha256, media_type, mime_type, size_bytes, width, height, duration_ms,
        original_key, display_key, thumb_key, poster_key, public_synced, thumbhash,
        dominant_color, title, note, source_url, source_app, ingest_source, ocr_text,
        ocr_status, agent_summary, ext_metadata, visibility, created_at, updated_at, deleted_at
      ) VALUES (
        ?, ?, 'image', 'image/png', 102400, 1200, 900, NULL,
        ?, ?, ?, NULL, ?, '1QcSHQRnh493V4dIh4eXh1h4kJUI',
        '#1D4ED8', ?, ?, NULL, 'web', 'upload', ?,
        'done', '', '{}', ?, ?, ?, ?
      )`,
    )
    .run(
      input.id,
      sha256Of(input.id),
      `originals/2026/12/${input.id}.png`,
      `display/2026/12/${input.id}_1920.webp`,
      `thumbs/2026/12/${input.id}_640.webp`,
      input.visibility === 'public' && !input.deletedAt ? 1 : 0,
      input.title,
      input.note ?? null,
      input.ocrText ?? '',
      input.visibility,
      input.createdAt,
      input.createdAt,
      input.deletedAt ?? null,
    );

  if (input.tags) {
    for (const tag of input.tags) {
      const tagId = `tag_${sha256Of(tag).slice(0, 12)}`;
      db.sqlite
        .prepare('INSERT OR IGNORE INTO tags (id, name, created_at) VALUES (?, ?, ?)')
        .run(tagId, tag, input.createdAt);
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
    readonly description: string;
    readonly visibility: 'private' | 'public';
    readonly coverMediaId?: string | null;
    readonly createdAt: number;
  },
): void {
  db.sqlite
    .prepare(
      `INSERT INTO collections (
        id, slug, name, description, cover_media_id, visibility, sort_order, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`,
    )
    .run(
      input.id,
      input.slug,
      input.name,
      input.description,
      input.coverMediaId ?? null,
      input.visibility,
      input.createdAt,
      input.createdAt,
    );
}

describe('Dynamic OpenGraph HTML injection, private SPA shells, static hosting, and strict 404', () => {
  let tmpDir: string;
  let db: DatabaseHandle;
  let storage: LocalS3MockAdapter;
  let adminHash: string;

  beforeEach(async () => {
    tmpDir = await mkdtemp(path.join(os.tmpdir(), 'shizuku-og-spa-'));
    db = createDatabase(':memory:');
    storage = new LocalS3MockAdapter({
      rootDir: path.join(tmpDir, 'mock-s3'),
      baseUrl: SITE_BASE_URL,
      publicBaseUrl: `${SITE_BASE_URL}/_mock-s3/public`,
      signingSecret: SESSION_SECRET,
    });
    adminHash = await hashPassword('admin-og-pass');
  });

  afterEach(async () => {
    db.close();
    await rm(tmpDir, { recursive: true, force: true });
  });

  it('serves built-in safe fallback HTML without dist/index.html, injects escaped OG tags, and blocks XSS', async () => {
    const xssTitle = 'Sunset "><script>alert(1)</script> & $& \'Blue\'';
    const xssColName = 'Curated <img src=x onerror=alert(2)> & $&';
    const xssColDesc = 'Desc "quoted" & <svg onload=alert(3)>';

    seedMedia(db, {
      id: 'm_pub_xss',
      visibility: 'public',
      title: xssTitle,
      note: 'TOP_SECRET_PRIVATE_NOTE',
      ocrText: 'TOP_SECRET_OCR_TEXT',
      tags: ['cobalt', 'sky'],
      createdAt: 2000,
    });
    seedCollection(db, {
      id: 'col_pub_xss',
      slug: 'cobalt-xss',
      name: xssColName,
      description: xssColDesc,
      visibility: 'public',
      coverMediaId: 'm_pub_xss',
      createdAt: 1000,
    });
    db.sqlite
      .prepare('INSERT INTO collection_media (collection_id, media_id, added_at) VALUES (?, ?, ?)')
      .run('col_pub_xss', 'm_pub_xss', 2100);

    const app = createApp({
      sqlite: db.sqlite,
      storage,
      adminPasswordHash: adminHash,
      sessionSecret: SESSION_SECRET,
      siteTitle: SITE_TITLE,
      siteDescription: SITE_DESCRIPTION,
      siteBaseUrl: SITE_BASE_URL,
      webDistDir: path.join(tmpDir, 'missing-dist'),
    });

    // `/` site-level OG
    const homeRes = await app.request('/');
    expect(homeRes.status).toBe(200);
    expect(homeRes.headers.get('content-type')).toContain('text/html');
    const homeHtml = await homeRes.text();
    expect(homeHtml).toContain(`<title>${SITE_TITLE}</title>`);
    expect(homeHtml).toContain(`<meta property="og:title" content="${SITE_TITLE}" />`);
    expect(homeHtml).toContain(`<meta property="og:description" content="${SITE_DESCRIPTION}" />`);
    expect(homeHtml).toContain(`<meta property="og:url" content="${SITE_BASE_URL}/" />`);
    expect(homeHtml).toContain(
      `<meta property="og:image" content="${SITE_BASE_URL}/_mock-s3/public/display/2026/12/m_pub_xss_1920.webp" />`,
    );

    // `/c/:slug` public collection OG with XSS escaping
    const colRes = await app.request('/c/cobalt-xss');
    expect(colRes.status).toBe(200);
    const colHtml = await colRes.text();
    expect(colHtml).not.toContain('<img src=x');
    expect(colHtml).not.toContain('<svg onload');
    expect(colHtml).toContain('&lt;img src=x onerror=alert(2)&gt; &amp; $&amp;');
    expect(colHtml).toContain('Desc &quot;quoted&quot; &amp; &lt;svg onload=alert(3)&gt;');
    expect(colHtml).toContain(`<meta property="og:url" content="${SITE_BASE_URL}/c/cobalt-xss" />`);
    expect(colHtml).toContain(
      `<meta property="og:image" content="${SITE_BASE_URL}/_mock-s3/public/display/2026/12/m_pub_xss_1920.webp" />`,
    );

    // `/m/:id` public media OG with XSS escaping and zero private note/OCR leak
    const mediaRes = await app.request('/m/m_pub_xss');
    expect(mediaRes.status).toBe(200);
    const mediaHtml = await mediaRes.text();
    expect(mediaHtml).not.toContain('<script>');
    expect(mediaHtml).not.toContain('TOP_SECRET_PRIVATE_NOTE');
    expect(mediaHtml).not.toContain('TOP_SECRET_OCR_TEXT');
    expect(mediaHtml).toContain(
      'Sunset &quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt; &amp; $&amp; &#39;Blue&#39;',
    );
    expect(mediaHtml).toContain(`<meta property="og:url" content="${SITE_BASE_URL}/m/m_pub_xss" />`);
    expect(mediaHtml).toContain(
      `<meta property="og:image" content="${SITE_BASE_URL}/_mock-s3/public/display/2026/12/m_pub_xss_1920.webp" />`,
    );
    expect(mediaHtml).toContain('#cobalt #sky');
  });

  it('enforces real HTTP 404 with zero leak on private/missing /c/:slug and /m/:id, and clean 200 SPA shell for admin session on private /m/:id', async () => {
    const nowMs = 1_764_691_200_000;

    seedMedia(db, {
      id: 'm_secret_1',
      visibility: 'private',
      title: 'CONFIDENTIAL_PRIVATE_TITLE',
      note: 'CONFIDENTIAL_PRIVATE_NOTE',
      ocrText: 'CONFIDENTIAL_OCR',
      tags: ['confidential-tag'],
      createdAt: nowMs,
    });
    seedMedia(db, {
      id: 'm_trashed_1',
      visibility: 'public',
      title: 'TRASHED_MEDIA_TITLE',
      createdAt: nowMs,
      deletedAt: nowMs + 1000,
    });
    seedCollection(db, {
      id: 'col_secret',
      slug: 'top-secret-album',
      name: 'CONFIDENTIAL_COLLECTION_NAME',
      description: 'CONFIDENTIAL_COLLECTION_DESC',
      visibility: 'private',
      createdAt: nowMs,
    });

    const session = createSession(db.sqlite, {
      sessionSecret: SESSION_SECRET,
      nowMs,
    });
    const apiToken = createApiToken(
      db.sqlite,
      { name: 'Read Token', scopes: ['read'] },
      nowMs,
    );

    const app = createApp({
      sqlite: db.sqlite,
      storage,
      adminPasswordHash: adminHash,
      sessionSecret: SESSION_SECRET,
      siteTitle: SITE_TITLE,
      siteDescription: SITE_DESCRIPTION,
      siteBaseUrl: SITE_BASE_URL,
      now: () => nowMs + 5000,
    });

    // Private collection -> real 404 with zero leakage
    const privColRes = await app.request('/c/top-secret-album');
    expect(privColRes.status).toBe(404);
    const privColHtml = await privColRes.text();
    expect(privColHtml).not.toContain('CONFIDENTIAL_COLLECTION_NAME');
    expect(privColHtml).not.toContain('CONFIDENTIAL_COLLECTION_DESC');
    expect(privColHtml).not.toContain('top-secret-album');

    // Missing collection -> real 404
    expect((await app.request('/c/nonexistent-collection')).status).toBe(404);

    // Anonymous guest on private /m/:id -> real 404 with zero leakage
    const guestPrivRes = await app.request('/m/m_secret_1');
    expect(guestPrivRes.status).toBe(404);
    const guestPrivHtml = await guestPrivRes.text();
    expect(guestPrivHtml).not.toContain('CONFIDENTIAL_PRIVATE_TITLE');
    expect(guestPrivHtml).not.toContain('CONFIDENTIAL_PRIVATE_NOTE');
    expect(guestPrivHtml).not.toContain('m_secret_1');

    // API Bearer token (not Web Session) on private /m/:id -> still 404
    const bearerPrivRes = await app.request('/m/m_secret_1', {
      headers: { Authorization: `Bearer ${apiToken.plainToken}` },
    });
    expect(bearerPrivRes.status).toBe(404);

    // Active Admin Web Session on private /m/:id -> 200 SPA shell with default site title and ZERO private OG
    const adminPrivRes = await app.request('/m/m_secret_1', {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${session.rawToken}` },
    });
    expect(adminPrivRes.status).toBe(200);
    expect(adminPrivRes.headers.get('cache-control')).toBe('no-store');
    expect(adminPrivRes.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    const adminPrivHtml = await adminPrivRes.text();
    expect(adminPrivHtml).toContain(`<title>${SITE_TITLE}</title>`);
    expect(adminPrivHtml).not.toContain('property="og:image"');
    expect(adminPrivHtml).not.toContain('CONFIDENTIAL_PRIVATE_TITLE');
    expect(adminPrivHtml).not.toContain('CONFIDENTIAL_PRIVATE_NOTE');
    expect(adminPrivHtml).not.toContain('CONFIDENTIAL_OCR');
    expect(adminPrivHtml).not.toContain('confidential-tag');
    expect(adminPrivHtml).not.toContain('m_secret_1');

    // Trashed or missing /m/:id -> real 404 even with valid admin session
    const trashedAdminRes = await app.request('/m/m_trashed_1', {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${session.rawToken}` },
    });
    expect(trashedAdminRes.status).toBe(404);
    expect(await trashedAdminRes.text()).not.toContain('TRASHED_MEDIA_TITLE');

    const missingAdminRes = await app.request('/m/m_does_not_exist', {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${session.rawToken}` },
    });
    expect(missingAdminRes.status).toBe(404);
  });

  it('serves all 4 private SPA route shells with HTTP 200 & zero private data, hosts dist static assets safely, and returns real 404 on unknown paths', async () => {
    const distDir = path.join(tmpDir, 'web-dist');
    await mkdir(path.join(distDir, 'assets'), { recursive: true });
    await writeFile(
      path.join(distDir, 'index.html'),
      `<!doctype html><html><head><title>Placeholder</title><meta property="og:title" content="Old" /><script type="module" src="/assets/main-abc123.js"></script></head><body><div id="root"></div></body></html>`,
      'utf8',
    );
    await writeFile(path.join(distDir, 'assets', 'main-abc123.js'), 'console.log("shizuku");', 'utf8');
    await writeFile(path.join(distDir, 'favicon-32.png'), Buffer.from([137, 80, 78, 71]));
    await writeFile(path.join(tmpDir, 'outside-secret.txt'), 'DO_NOT_EXPOSE', 'utf8');

    seedMedia(db, {
      id: 'm_only_priv',
      visibility: 'private',
      title: 'PRIVATE_DB_RECORD_SHOULD_NOT_APPEAR',
      createdAt: 1000,
    });

    const app = createApp({
      sqlite: db.sqlite,
      storage,
      adminPasswordHash: adminHash,
      sessionSecret: SESSION_SECRET,
      siteTitle: SITE_TITLE,
      siteDescription: SITE_DESCRIPTION,
      siteBaseUrl: SITE_BASE_URL,
      webDistDir: distDir,
    });

    // 4 private SPA routes -> 200 with built dist script tag and zero private DB data
    const privateRoutes = [
      '/login',
      '/library',
      '/library/collections/my-private-album',
      '/library/settings',
    ];
    for (const route of privateRoutes) {
      const res = await app.request(route);
      expect(res.status, `Route ${route} must return 200`).toBe(200);
      expect(res.headers.get('cache-control')).toBe('no-store');
      const html = await res.text();
      expect(html).toContain('/assets/main-abc123.js');
      expect(html).toContain(`<title>${SITE_TITLE}</title>`);
      expect(html).not.toContain('Old');
      expect(html).not.toContain('PRIVATE_DB_RECORD_SHOULD_NOT_APPEAR');
      expect(html).not.toContain('my-private-album');
    }

    // Hashed asset + root favicon served cleanly
    const jsRes = await app.request('/assets/main-abc123.js');
    expect(jsRes.status).toBe(200);
    expect(jsRes.headers.get('content-type')).toContain('application/javascript');
    expect(jsRes.headers.get('cache-control')).toContain('immutable');
    expect(await jsRes.text()).toBe('console.log("shizuku");');

    const iconRes = await app.request('/favicon-32.png');
    expect(iconRes.status).toBe(200);
    expect(iconRes.headers.get('content-type')).toBe('image/png');

    // Path traversal, raw /index.html, missing assets, and unknown routes -> real 404
    const notFoundPaths = [
      '/does-not-exist',
      '/nested/unknown/route',
      '/index.html',
      '/assets/missing.js',
      '/assets/..%2F..%2Foutside-secret.txt',
    ];
    for (const p of notFoundPaths) {
      const res = await app.request(p);
      expect(res.status, `Path ${p} must return real 404`).toBe(404);
      const text = await res.text();
      expect(text).not.toContain('DO_NOT_EXPOSE');
    }

    // Unknown /api/* returns structured JSON 404
    const apiNotFound = await app.request('/api/v1/does-not-exist');
    expect(apiNotFound.status).toBe(404);
    expect(await apiNotFound.json()).toEqual({
      error: {
        code: 'NOT_FOUND',
        message: 'API route not found',
      },
    });
  });

  it('uses default OG fallback icon on empty wall, normalizes multiline descriptions, and revokes /m/:id when collection turns private', async () => {
    const app = createApp({
      sqlite: db.sqlite,
      storage,
      adminPasswordHash: adminHash,
      sessionSecret: SESSION_SECRET,
      siteTitle: SITE_TITLE,
      siteDescription: SITE_DESCRIPTION,
      siteBaseUrl: SITE_BASE_URL,
    });

    // Empty public wall falls back to shizuku-icon-light-1024.png
    const emptyHomeRes = await app.request('/');
    expect(emptyHomeRes.status).toBe(200);
    expect(await emptyHomeRes.text()).toContain(
      `<meta property="og:image" content="${SITE_BASE_URL}/shizuku-icon-light-1024.png" />`,
    );

    seedMedia(db, {
      id: 'm_col_shared',
      visibility: 'private',
      title: 'Gallery Print',
      note: 'NEVER_LEAK_THIS_NOTE',
      createdAt: 1000,
    });
    seedCollection(db, {
      id: 'col_multiline',
      slug: 'multiline-notes',
      name: 'Multiline Collection',
      description: 'Line one\nLine two\t"quoted"',
      visibility: 'public',
      createdAt: 1000,
    });
    db.sqlite
      .prepare('INSERT INTO collection_media (collection_id, media_id, added_at) VALUES (?, ?, ?)')
      .run('col_multiline', 'm_col_shared', 1100);

    const colRes = await app.request('/c/multiline-notes');
    expect(colRes.status).toBe(200);
    const colHtml = await colRes.text();
    expect(colHtml).toContain(
      '<meta property="og:description" content="Line one Line two &quot;quoted&quot;" />',
    );

    // Media effectively public via collection gets 200 + public OG without private note
    const sharedMediaRes = await app.request('/m/m_col_shared');
    expect(sharedMediaRes.status).toBe(200);
    const sharedMediaHtml = await sharedMediaRes.text();
    expect(sharedMediaHtml).toContain('<meta property="og:title" content="Gallery Print · Shizuku Gallery" />');
    expect(sharedMediaHtml).not.toContain('NEVER_LEAK_THIS_NOTE');

    // Turning the collection private immediately revokes both /c/:slug and /m/:id to real 404
    db.sqlite.prepare("UPDATE collections SET visibility = 'private' WHERE id = ?").run('col_multiline');
    expect((await app.request('/c/multiline-notes')).status).toBe(404);
    expect((await app.request('/m/m_col_shared')).status).toBe(404);
  });
});
