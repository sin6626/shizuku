import { createHash, randomBytes } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { loadPreviewAssets } from './preview-assets.mjs';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, '../../../..');
const SERVER_PKG_JSON = path.join(REPO_ROOT, 'apps/server/package.json');
const SERVER_DIST_INDEX = path.join(REPO_ROOT, 'apps/server/dist/index.js');

const requireFromServer = createRequire(SERVER_PKG_JSON);
const sharp = requireFromServer('sharp');

function buildArtworkSvg(spec) {
  const { width, height, bg, accent, accent2, shapes } = spec;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <rect width="${width}" height="${height}" fill="${bg}" />
  ${shapes
    .map((shape) => {
      const fill =
        shape.fill === 'accent' ? accent : shape.fill === 'accent2' ? accent2 : shape.fill;
      if (shape.kind === 'circle') {
        return `<circle cx="${shape.cx}" cy="${shape.cy}" r="${shape.r}" fill="${fill}" />`;
      }
      return `<rect x="${shape.x}" y="${shape.y}" width="${shape.w}" height="${shape.h}" rx="${shape.rx ?? 0}" fill="${fill}" />`;
    })
    .join('\n  ')}
</svg>`;
}

async function buildAnimatedGifBuffer(width, height) {
  const frameOffsets = [220, 400, 580];
  const rawFrames = [];

  for (const cx of frameOffsets) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <rect width="${width}" height="${height}" fill="#F3F6FD" />
  <rect x="80" y="100" width="${width - 160}" height="${height - 200}" rx="24" fill="#FFFFFF" />
  <rect x="140" y="294" width="${width - 280}" height="12" rx="6" fill="#DBEAFE" />
  <circle cx="${cx}" cy="300" r="84" fill="#1D4ED8" />
</svg>`;
    const raw = await sharp(Buffer.from(svg, 'utf8')).ensureAlpha().raw().toBuffer();
    rawFrames.push(raw);
  }

  const combined = Buffer.concat(rawFrames);
  return sharp(combined, {
    raw: {
      width,
      height: height * frameOffsets.length,
      channels: 4,
      pageHeight: height,
    },
  })
    .gif({
      delay: [360, 360, 360],
      loop: 0,
    })
    .toBuffer();
}

/** The oldest pictures: enough of them that the wall and the library are taller than one screen. */
const BACKGROUND_ARTWORKS = [
  [1200, 900],
  [900, 1200],
  [1000, 1000],
  [1500, 1000],
  [800, 1200],
  [1600, 900],
].map(([width, height], index) => ({
  id: `01JSHIZUKUPUB00000000000${20 + index}`,
  mediaType: 'image',
  visibility: 'public',
  title: `Background Study ${index + 1}`,
  note: 'PRIVATE_NOTE_BACKGROUND',
  ocrText: '',
  agentSummary: '',
  tags: ['background'],
  collections: [],
  width,
  height,
  bg: '#EEF2FA',
  accent: '#1D4ED8',
  accent2: '#BFDBFE',
  shapes: [
    { kind: 'rect', x: 120, y: 120, w: width - 240, h: height - 240, rx: 16, fill: 'accent2' },
    { kind: 'circle', cx: width / 2, cy: height / 2, r: 90 + index * 20, fill: 'accent' },
  ],
}));

/**
 * The oldest three, at the end of the wall: shapes too wide or too narrow to give up a corner to the wall label, and a
 * phone screenshot that gives one up until the details take room from it on a phone.
 */
const PANORAMA_ID = '01JSHIZUKUPUB0000000000030';
const TALL_ID = '01JSHIZUKUPUB0000000000031';
const PHONE_SHOT_ID = '01JSHIZUKUPUB0000000000032';
const EXTREME_ARTWORKS = [
  {
    id: PANORAMA_ID,
    title: 'Harbour Panorama',
    width: 2700,
    height: 300,
    shapes: [
      { kind: 'rect', x: 0, y: 180, w: 2700, h: 120, rx: 0, fill: 'accent2' },
      { kind: 'circle', cx: 2100, cy: 110, r: 60, fill: 'accent' },
      { kind: 'rect', x: 240, y: 120, w: 900, h: 80, rx: 12, fill: '#FFFFFF' },
    ],
  },
  {
    id: TALL_ID,
    title: 'Long Chat Screenshot',
    width: 540,
    height: 3240,
    shapes: Array.from({ length: 12 }, (_, i) => ({
      kind: 'rect',
      x: i % 2 ? 180 : 40,
      y: 80 + i * 260,
      w: 320,
      h: 180,
      rx: 24,
      fill: i % 2 ? 'accent' : 'accent2',
    })),
  },
  {
    id: PHONE_SHOT_ID,
    title: 'Phone Screenshot',
    width: 1170,
    height: 2532,
    shapes: [
      { kind: 'rect', x: 0, y: 0, w: 1170, h: 180, rx: 0, fill: 'accent2' },
      ...Array.from({ length: 6 }, (_, i) => ({
        kind: 'rect',
        x: i % 2 ? 420 : 60,
        y: 280 + i * 360,
        w: 690,
        h: 260,
        rx: 40,
        fill: i % 2 ? 'accent' : 'accent2',
      })),
    ],
  },
].map((art) => ({
  mediaType: 'image',
  visibility: 'public',
  note: 'PRIVATE_NOTE_EXTREME',
  ocrText: '',
  agentSummary: '',
  tags: ['background'],
  collections: [],
  bg: '#EEF2FA',
  accent: '#1D4ED8',
  accent2: '#BFDBFE',
  ...art,
}));

const SAMPLE_ARTWORKS = [
  ...EXTREME_ARTWORKS,
  ...BACKGROUND_ARTWORKS,
  {
    id: '01JSHIZUKUPUB0000000000008',
    mediaType: 'image',
    visibility: 'public',
    title: 'Vertical Courtyard',
    note: 'PRIVATE_NOTE_COURTYARD',
    ocrText: '',
    agentSummary: '',
    tags: ['architecture', 'minimal'],
    collections: ['col_pub_quiet'],
    width: 900,
    height: 1350,
    bg: '#F5F7FB',
    accent: '#1D4ED8',
    accent2: '#DBEAFE',
    shapes: [
      { kind: 'rect', x: 140, y: 140, w: 620, h: 480, rx: 20, fill: '#FFFFFF' },
      { kind: 'rect', x: 140, y: 680, w: 620, h: 520, rx: 20, fill: 'accent2' },
      { kind: 'circle', cx: 450, cy: 940, r: 120, fill: 'accent' },
    ],
  },
  {
    id: '01JSHIZUKUPUB0000000000009',
    mediaType: 'image',
    visibility: 'public',
    title: 'Cobalt Pillar Grid',
    note: 'PRIVATE_NOTE_PILLAR',
    ocrText: '',
    agentSummary: '',
    tags: ['cobalt', 'architecture'],
    collections: ['col_pub_cobalt'],
    width: 960,
    height: 1280,
    bg: '#F8FAFC',
    accent: '#1E40AF',
    accent2: '#BFDBFE',
    shapes: [
      { kind: 'rect', x: 120, y: 160, w: 220, h: 960, rx: 16, fill: 'accent2' },
      { kind: 'rect', x: 380, y: 160, w: 220, h: 960, rx: 16, fill: '#FFFFFF' },
      { kind: 'rect', x: 640, y: 160, w: 200, h: 960, rx: 16, fill: 'accent' },
    ],
  },
  {
    id: '01JSHIZUKUPUB0000000000001',
    mediaType: 'image',
    visibility: 'public',
    title: 'Cobalt Window Light',
    note: 'SECRET_VERIFY_NOTE_ONLY_ADMIN',
    ocrText: 'VERIFY_SECRET_OCR_ALPHA',
    agentSummary: 'VERIFY_SECRET_AGENT_SUMMARY',
    tags: ['cobalt', 'architecture'],
    collections: ['col_pub_cobalt'],
    width: 900,
    height: 1200,
    bg: '#F3F6FD',
    accent: '#1D4ED8',
    accent2: '#DBEAFE',
    shapes: [
      { kind: 'rect', x: 140, y: 160, w: 620, h: 520, rx: 24, fill: 'accent2' },
      { kind: 'circle', cx: 560, cy: 360, r: 150, fill: 'accent' },
      { kind: 'rect', x: 140, y: 740, w: 380, h: 280, rx: 16, fill: '#FFFFFF' },
    ],
  },
  {
    id: '01JSHIZUKUPUB0000000000002',
    mediaType: 'image',
    visibility: 'public',
    title: 'White Paper Study',
    note: 'PRIVATE_NOTE_WHITE_PAPER',
    ocrText: 'PRIVATE_OCR_WHITE_PAPER',
    agentSummary: 'Minimal white sheet for 1px hairline verification',
    tags: ['minimal', 'white'],
    collections: ['col_pub_quiet'],
    width: 1000,
    height: 1250,
    bg: '#FFFFFF',
    accent: '#1D4ED8',
    accent2: '#F5F5F7',
    shapes: [
      { kind: 'rect', x: 160, y: 200, w: 680, h: 640, rx: 16, fill: 'accent2' },
      { kind: 'circle', cx: 500, cy: 520, r: 96, fill: 'accent' },
    ],
  },
  {
    id: '01JSHIZUKUPUB0000000000003',
    mediaType: 'image',
    visibility: 'public',
    title: 'Horizon Line',
    note: 'PRIVATE_NOTE_HORIZON',
    ocrText: '',
    agentSummary: '',
    tags: ['cobalt', 'landscape'],
    collections: ['col_pub_cobalt'],
    width: 1440,
    height: 960,
    bg: '#EEF2FA',
    accent: '#1D4ED8',
    accent2: '#BFDBFE',
    shapes: [
      { kind: 'rect', x: 0, y: 540, w: 1440, h: 420, rx: 0, fill: 'accent2' },
      { kind: 'circle', cx: 1020, cy: 330, r: 130, fill: 'accent' },
      { kind: 'rect', x: 160, y: 420, w: 540, h: 220, rx: 20, fill: '#FFFFFF' },
    ],
  },
  {
    id: '01JSHIZUKUPUB0000000000004',
    mediaType: 'image',
    visibility: 'public',
    title: 'Square Porcelain',
    note: 'PRIVATE_NOTE_SQUARE',
    ocrText: '',
    agentSummary: '',
    tags: ['minimal', 'ceramic'],
    collections: ['col_pub_quiet'],
    width: 1080,
    height: 1080,
    bg: '#F5F5F7',
    accent: '#1E40AF',
    accent2: '#FFFFFF',
    shapes: [
      { kind: 'circle', cx: 540, cy: 540, r: 340, fill: 'accent2' },
      { kind: 'circle', cx: 540, cy: 540, r: 140, fill: 'accent' },
    ],
  },
  {
    id: '01JSHIZUKUPRV0000000000005',
    mediaType: 'image',
    visibility: 'private',
    title: 'CONFIDENTIAL_PRIVATE_DROP',
    note: 'CONFIDENTIAL_NOTE_TOKEN_777',
    ocrText: 'CONFIDENTIAL_OCR_CHINESE_私密发票',
    agentSummary: 'CONFIDENTIAL_SUMMARY_PRIVATE',
    tags: ['private-draft'],
    collections: ['col_priv_vault'],
    width: 960,
    height: 1200,
    bg: '#E8EEF9',
    accent: '#181818',
    accent2: '#FFFFFF',
    shapes: [{ kind: 'rect', x: 200, y: 260, w: 560, h: 680, rx: 24, fill: 'accent2' }],
  },
  {
    id: '01JSHIZUKUPUB0000000000006',
    mediaType: 'image',
    visibility: 'public',
    title: 'Gallery Atrium',
    note: 'PRIVATE_NOTE_ATRIUM',
    ocrText: '',
    agentSummary: '',
    tags: ['architecture', 'minimal'],
    collections: ['col_pub_quiet'],
    width: 920,
    height: 1320,
    bg: '#F7F8FA',
    accent: '#1D4ED8',
    accent2: '#E2E8F0',
    shapes: [
      { kind: 'rect', x: 120, y: 120, w: 680, h: 420, rx: 20, fill: '#FFFFFF' },
      { kind: 'rect', x: 120, y: 580, w: 320, h: 620, rx: 20, fill: 'accent2' },
      { kind: 'rect', x: 480, y: 580, w: 320, h: 400, rx: 20, fill: 'accent' },
    ],
  },
  {
    id: '01JSHIZUKUGIF0000000000007',
    mediaType: 'gif',
    visibility: 'public',
    title: 'Cobalt Pulse Loop',
    note: 'PRIVATE_NOTE_GIF_ONLY',
    ocrText: 'VERIFY_SECRET_GIF_OCR',
    agentSummary: 'Animated cobalt dot study',
    tags: ['cobalt', 'gif'],
    collections: ['col_pub_cobalt'],
    width: 800,
    height: 600,
  },
];

const OWNER_NAME = 'Sin';
const OWNER_FACE = {
  width: 256,
  height: 256,
  bg: '#E0F2FE',
  accent: '#2563EB',
  accent2: '#F59E0B',
  shapes: [
    { kind: 'circle', cx: 128, cy: 104, r: 52, fill: 'accent' },
    { kind: 'rect', x: 48, y: 172, w: 160, h: 120, rx: 60, fill: 'accent2' },
  ],
};

async function main() {
  const verifyDir = process.env.VERIFY_DIR;
  if (!verifyDir) {
    throw new Error('VERIFY_DIR environment variable is required');
  }
  const apiPort = Number(process.env.API_PORT ?? 4190);
  const dbPath = path.join(verifyDir, 'shizuku.db');
  const mockS3Dir = path.join(verifyDir, 'mock-s3');
  const siteBaseUrl = `http://127.0.0.1:${apiPort}`;

  const serverMod = await import(pathToFileURL(SERVER_DIST_INDEX).href);
  const {
    createDatabase,
    LocalS3MockAdapter,
    hashPassword,
    processImageBuffer,
    rebuildMediaFts,
    singleStorageRouter,
    storeOwnerAvatar,
    syncPublicObjects,
  } = serverMod;

  const adminPassword = `verify-${randomBytes(8).toString('hex')}`;
  const adminPasswordHash = await hashPassword(adminPassword);
  const sessionSecret = randomBytes(32).toString('hex');

  const db = createDatabase(dbPath);
  const storage = new LocalS3MockAdapter({
    rootDir: mockS3Dir,
    baseUrl: siteBaseUrl,
    publicBaseUrl: `${siteBaseUrl}/_mock-s3/public`,
    signingSecret: sessionSecret,
  });
  const storageRouter = singleStorageRouter(storage);

  const baseNow = Date.now() - 60_000;
  // Real pictures for a human preview; unset, the deterministic verification set below is used.
  const preview = process.env.PREVIEW_ASSET_DIR
    ? await loadPreviewAssets(path.resolve(process.env.PREVIEW_ASSET_DIR))
    : null;
  const artworks = preview?.artworks ?? SAMPLE_ARTWORKS;

  try {
    const collections = preview?.collections ?? [
      {
        id: 'col_pub_cobalt',
        slug: 'cobalt-study',
        name: '蓝白研究',
        description: 'Pure light cobalt compositions',
        visibility: 'public',
        sortOrder: 1,
      },
      {
        id: 'col_pub_quiet',
        slug: 'quiet-frames',
        name: '静物构图',
        description: 'Whitespace and proportion',
        visibility: 'public',
        sortOrder: 2,
      },
      {
        id: 'col_priv_vault',
        slug: 'private-vault',
        name: 'CONFIDENTIAL_VAULT_COLLECTION',
        description: 'Private verification collection',
        visibility: 'private',
        sortOrder: 3,
      },
    ];

    for (const col of collections) {
      db.sqlite
        .prepare(
          `INSERT INTO collections (
            id, slug, name, description, cover_media_id, visibility, sort_order, created_at, updated_at
          ) VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?)`,
        )
        .run(
          col.id,
          col.slug,
          col.name,
          col.description,
          col.visibility,
          col.sortOrder,
          baseNow,
          baseNow,
        );
    }

    for (let index = 0; index < artworks.length; index += 1) {
      const art = artworks[index];
      const isGif = (art.signature?.mediaType ?? art.mediaType) === 'gif';
      const rawBuffer =
        art.buffer ??
        (isGif
          ? await buildAnimatedGifBuffer(art.width, art.height)
          : await sharp(Buffer.from(buildArtworkSvg(art), 'utf8')).png().toBuffer());

      const sha256 = createHash('sha256').update(rawBuffer).digest('hex');
      const signature =
        art.signature ??
        (isGif
          ? { mediaType: 'gif', mimeType: 'image/gif', extension: 'gif' }
          : { mediaType: 'image', mimeType: 'image/png', extension: 'png' });

      const processed = await processImageBuffer(rawBuffer, signature);

      const originalKey = `originals/2026/12/${art.id}.${signature.extension}`;
      const thumbKey = `thumbs/2026/12/${art.id}_640.webp`;
      const displayKey = isGif
        ? `display/2026/12/${art.id}.gif`
        : `display/2026/12/${art.id}_1920.webp`;

      await storage.putObject(
        'private',
        originalKey,
        rawBuffer,
        signature.mimeType,
        'private, max-age=3600',
      );
      await storage.putObject(
        'private',
        thumbKey,
        processed.thumbBuffer,
        processed.thumbMimeType,
        'private, max-age=3600',
      );
      await storage.putObject(
        'private',
        displayKey,
        processed.displayBuffer,
        processed.displayMimeType,
        'private, max-age=3600',
      );

      const createdAt = art.createdAt ?? baseNow + index * 1000;
      db.sqlite
        .prepare(
          `INSERT INTO media (
            id, sha256, media_type, mime_type, size_bytes, width, height, duration_ms,
            original_key, display_key, thumb_key, poster_key, public_synced, thumbhash,
            dominant_color, title, note, source_url, source_app, ingest_source, ocr_text,
            ocr_status, agent_summary, ext_metadata, visibility, created_at, updated_at, deleted_at
          ) VALUES (
            ?, ?, ?, ?, ?, ?, ?, NULL,
            ?, ?, ?, NULL, 0, ?,
            ?, ?, ?, ?, 'web', 'upload', ?,
            'done', ?, '{}', ?, ?, ?, ?
          )`,
        )
        .run(
          art.id,
          sha256,
          signature.mediaType,
          signature.mimeType,
          rawBuffer.byteLength,
          processed.width,
          processed.height,
          originalKey,
          displayKey,
          thumbKey,
          processed.thumbhash,
          processed.dominantColor,
          art.title,
          art.note,
          art.sourceUrl === undefined ? 'https://example.com/shizuku-study' : art.sourceUrl,
          art.ocrText,
          art.agentSummary,
          art.visibility,
          createdAt,
          createdAt,
          art.deletedAt ?? null,
        );

      for (const tagName of art.tags) {
        const tagId = `tag_${createHash('sha256').update(tagName).digest('hex').slice(0, 12)}`;
        db.sqlite
          .prepare('INSERT OR IGNORE INTO tags (id, name, created_at) VALUES (?, ?, ?)')
          .run(tagId, tagName, createdAt);
        db.sqlite
          .prepare('INSERT OR IGNORE INTO media_tags (media_id, tag_id) VALUES (?, ?)')
          .run(art.id, tagId);
      }

      for (const colId of art.collections) {
        db.sqlite
          .prepare('INSERT OR IGNORE INTO collection_media (collection_id, media_id, added_at) VALUES (?, ?, ?)')
          .run(colId, art.id, createdAt);
      }

      rebuildMediaFts(db.sqlite, art.id);
      await syncPublicObjects(db.sqlite, storageRouter, art.id);
    }

    // Who keeps the wall, as if the owner had signed in with GitHub: a name and a 128px face in the public bucket
    db.sqlite
      .prepare('INSERT INTO site_owner (id, login_name, updated_at) VALUES (1, ?, ?)')
      .run(OWNER_NAME, baseNow);
    const ownerFace = await sharp(Buffer.from(buildArtworkSvg(OWNER_FACE), 'utf8')).png().toBuffer();
    await storeOwnerAvatar(db.sqlite, storageRouter, ownerFace, 'github', baseNow);

    for (const col of collections) {
      if (col.coverMediaId) {
        db.sqlite
          .prepare('UPDATE collections SET cover_media_id = ? WHERE id = ?')
          .run(col.coverMediaId, col.id);
      }
    }

    const seedManifest = {
      preview: preview !== null,
      dbPath,
      mockS3Dir,
      siteBaseUrl,
      adminPassword,
      adminPasswordHash,
      sessionSecret,
      publicMediaIds: SAMPLE_ARTWORKS.filter((a) => a.visibility === 'public').map((a) => a.id),
      gifMediaId: '01JSHIZUKUGIF0000000000007',
      panoramaMediaId: PANORAMA_ID,
      tallMediaId: TALL_ID,
      phoneShotMediaId: PHONE_SHOT_ID,
      privateMediaId: '01JSHIZUKUPRV0000000000005',
      publicCollectionSlugs: ['cobalt-study', 'quiet-frames'],
      privateCollectionSlug: 'private-vault',
      privateCollectionName: 'CONFIDENTIAL_VAULT_COLLECTION',
      privateMediaTitle: 'CONFIDENTIAL_PRIVATE_DROP',
      privateSecretNote: 'SECRET_VERIFY_NOTE_ONLY_ADMIN',
      privateSecretOcr: 'VERIFY_SECRET_OCR_ALPHA',
      publicSearchKeyword: 'Horizon',
      publicSearchExpectedId: '01JSHIZUKUPUB0000000000003',
      publicTag: 'cobalt',
      ownerName: OWNER_NAME,
    };

    await writeFile(path.join(verifyDir, 'seed.json'), JSON.stringify(seedManifest, null, 2), 'utf8');
  } finally {
    db.close();
  }
}

main().catch((err) => {
  console.error('[verify:seed] Failed:', err);
  process.exit(1);
});
