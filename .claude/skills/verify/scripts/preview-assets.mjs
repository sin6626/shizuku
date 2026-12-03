import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';

const FORMATS = {
  '.jpg': { mediaType: 'image', mimeType: 'image/jpeg', extension: 'jpg' },
  '.jpeg': { mediaType: 'image', mimeType: 'image/jpeg', extension: 'jpg' },
  '.png': { mediaType: 'image', mimeType: 'image/png', extension: 'png' },
  '.webp': { mediaType: 'image', mimeType: 'image/webp', extension: 'webp' },
  '.gif': { mediaType: 'gif', mimeType: 'image/gif', extension: 'gif' },
};

const DAY_MS = 86_400_000;

async function readManifest(dir) {
  try {
    return JSON.parse(await readFile(path.join(dir, 'manifest.json'), 'utf8'));
  } catch (err) {
    if (err?.code === 'ENOENT') {
      return {};
    }
    throw err;
  }
}

/**
 * Turns a local folder of pictures into seed data for a human preview (`PREVIEW_ASSET_DIR`).
 * Nothing in the folder is copied into the repository.
 *
 * An optional `manifest.json` describes the pictures:
 *   { "collections": [{ "slug", "name", "description", "visibility", "cover": "file.webp" }],
 *     "media": { "file.webp": { "title", "note", "ocrText", "sourceUrl", "tags", "collections": ["slug"],
 *                                "visibility", "daysAgo", "trashedDaysAgo" } } }
 * Manifest order is wall order, newest first. Pictures it does not mention follow by file name.
 */
export async function loadPreviewAssets(dir, now = Date.now()) {
  const manifest = await readManifest(dir);
  const described = Object.keys(manifest.media ?? {});
  const files = (await readdir(dir))
    .filter((name) => path.extname(name).toLowerCase() in FORMATS)
    .sort((a, b) => a.localeCompare(b));
  const missing = described.filter((name) => !files.includes(name));
  if (missing.length > 0) {
    throw new Error(`manifest.json names files that are not in ${dir}: ${missing.join(', ')}`);
  }
  const ordered = [...described, ...files.filter((name) => !described.includes(name))];
  if (ordered.length === 0) {
    throw new Error(`PREVIEW_ASSET_DIR has no jpg, png, webp or gif files: ${dir}`);
  }

  const idOf = (name) =>
    `PREVIEW${createHash('sha256').update(name).digest('hex').slice(0, 19).toUpperCase()}`;

  const artworks = await Promise.all(
    ordered.map(async (name, index) => {
      const meta = manifest.media?.[name] ?? {};
      const createdAt = now - (meta.daysAgo ?? 0) * DAY_MS - index * 1000;
      return {
        id: idOf(name),
        signature: FORMATS[path.extname(name).toLowerCase()],
        buffer: await readFile(path.join(dir, name)),
        title: meta.title ?? path.parse(name).name,
        note: meta.note ?? '',
        ocrText: meta.ocrText ?? '',
        agentSummary: '',
        sourceUrl: meta.sourceUrl ?? null,
        tags: meta.tags ?? [],
        collections: (meta.collections ?? []).map((slug) => `col_${slug}`),
        visibility: meta.visibility ?? 'public',
        createdAt,
        deletedAt: meta.trashedDaysAgo === undefined ? null : now - meta.trashedDaysAgo * DAY_MS,
      };
    }),
  );

  const collections = (manifest.collections ?? []).map((col, index) => ({
    id: `col_${col.slug}`,
    slug: col.slug,
    name: col.name,
    description: col.description ?? '',
    coverMediaId: col.cover ? idOf(col.cover) : null,
    visibility: col.visibility ?? 'public',
    sortOrder: index + 1,
  }));

  return { artworks, collections };
}
