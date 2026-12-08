import { readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';

import { SlugSchema } from '@shizuku/shared';
import { Hono, type Context } from 'hono';

import { findActiveSession, readSessionCookie } from '../auth/session.js';
import type { SqliteClient } from '../db/connection.js';
import {
  getLatestPublicWallOgImage,
  getPublicCollectionForOg,
  getPublicMediaDetail,
  hasActiveMediaRecord,
} from '../public/service.js';
import type { StorageRouter } from '../storage/registry.js';
import {
  SpaTemplateLoader,
  buildSiteDefaultOgImage,
  injectOpenGraph,
  resolveAbsoluteUrl,
  type OpenGraphMeta,
} from './og.js';

export interface WebRoutesConfig {
  readonly sqlite: SqliteClient;
  readonly storage: StorageRouter;
  readonly sessionSecret: string;
  readonly siteTitle: string;
  readonly siteDescription: string;
  readonly siteBaseUrl: string;
  readonly webDistDir?: string;
  readonly now?: () => number;
}

const MIME_TYPES: Readonly<Record<string, string>> = {
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};

const ROOT_STATIC_EXTENSIONS = new Set([
  '.ico',
  '.png',
  '.svg',
  '.webp',
  '.jpg',
  '.jpeg',
  '.txt',
  '.webmanifest',
  '.json',
]);

function renderHtml(
  c: Context,
  template: string,
  meta: OpenGraphMeta,
  status: 200 | 404,
  cacheControl: string,
): Response {
  const html = injectOpenGraph(template, meta);
  c.header('Content-Type', 'text/html; charset=utf-8');
  c.header('Cache-Control', cacheControl);
  if (meta.noIndex) {
    c.header('X-Robots-Tag', 'noindex, nofollow');
  }
  return c.body(html, status);
}

function decodeSafeRelativePath(rawPath: string): string | null {
  const stripped = rawPath.replace(/^\/+/, '');
  if (stripped.length === 0) {
    return null;
  }

  const segments = stripped.split('/');
  const decodedSegments: string[] = [];
  for (const segment of segments) {
    if (segment.length === 0) {
      return null;
    }
    let decoded: string;
    try {
      decoded = decodeURIComponent(segment);
    } catch {
      return null;
    }
    if (
      decoded.length === 0 ||
      decoded === '.' ||
      decoded === '..' ||
      decoded.includes('/') ||
      decoded.includes('\\') ||
      decoded.includes('\0')
    ) {
      return null;
    }
    decodedSegments.push(decoded);
  }

  return decodedSegments.join(path.sep);
}

async function tryServeStaticFile(
  c: Context,
  distRoot: string,
  requestPath: string,
  cacheControl: string,
): Promise<Response | null> {
  const relativePath = decodeSafeRelativePath(requestPath);
  if (relativePath === null) {
    return null;
  }

  const resolvedRoot = path.resolve(distRoot);
  const candidate = path.resolve(resolvedRoot, relativePath);
  if (!candidate.startsWith(`${resolvedRoot}${path.sep}`)) {
    return null;
  }

  // Never expose raw index.html through static file route; HTML must pass through OG/route handlers.
  if (path.relative(resolvedRoot, candidate).toLowerCase() === 'index.html') {
    return null;
  }

  try {
    const [realRoot, realCandidate] = await Promise.all([
      realpath(resolvedRoot),
      realpath(candidate),
    ]);
    if (!realCandidate.startsWith(`${realRoot}${path.sep}`)) {
      return null;
    }

    const fileStat = await stat(realCandidate);
    if (!fileStat.isFile()) {
      return null;
    }

    const ext = path.extname(realCandidate).toLowerCase();
    const contentType = MIME_TYPES[ext] ?? 'application/octet-stream';
    c.header('Content-Type', contentType);
    c.header('Content-Length', String(fileStat.size));
    c.header('Cache-Control', cacheControl);

    if (c.req.method === 'HEAD') {
      return c.body(null, 200);
    }

    const content = await readFile(realCandidate);
    return c.body(content, 200);
  } catch {
    return null;
  }
}

export function createWebRoutes(config: WebRoutesConfig): {
  readonly routes: Hono;
  readonly renderNotFound: (c: Context) => Response;
} {
  const app = new Hono();
  const templateLoader = new SpaTemplateLoader(config.webDistDir);
  const now = config.now ?? (() => Date.now());
  const siteBaseUrl = config.siteBaseUrl.replace(/\/+$/, '');
  const resolvedDistDir =
    config.webDistDir && config.webDistDir.trim().length > 0
      ? path.resolve(config.webDistDir)
      : null;

  const renderNotFound = (c: Context): Response =>
    renderHtml(
      c,
      templateLoader.load(),
      {
        title: `Not Found · ${config.siteTitle}`,
        description: config.siteDescription,
        siteName: config.siteTitle,
        noIndex: true,
      },
      404,
      'no-store',
    );

  const renderPrivateSpaShell = (c: Context): Response =>
    renderHtml(
      c,
      templateLoader.load(),
      {
        title: config.siteTitle,
        description: config.siteDescription,
        siteName: config.siteTitle,
        noIndex: true,
      },
      200,
      'no-store',
    );

  // Serve hashed build assets under /assets/* when web dist directory is present.
  app.on(['GET', 'HEAD'], '/assets/*', async (c) => {
    if (resolvedDistDir === null) {
      return renderNotFound(c);
    }
    const response = await tryServeStaticFile(
      c,
      resolvedDistDir,
      c.req.path,
      'public, max-age=31536000, immutable',
    );
    return response ?? renderNotFound(c);
  });

  // 1. Public gallery home `/`
  app.get('/', (c) => {
    const latestPublicImage = getLatestPublicWallOgImage(config.sqlite, config.storage);
    const ogImage = latestPublicImage
      ? resolveAbsoluteUrl(siteBaseUrl, latestPublicImage)
      : buildSiteDefaultOgImage(siteBaseUrl);

    return renderHtml(
      c,
      templateLoader.load(),
      {
        title: config.siteTitle,
        description: config.siteDescription,
        siteName: config.siteTitle,
        url: `${siteBaseUrl}/`,
        image: ogImage,
        type: 'website',
      },
      200,
      'no-cache',
    );
  });

  // 2. Public collection `/c/:slug`
  app.get('/c/:slug', (c) => {
    const slugParsed = SlugSchema.safeParse(c.req.param('slug'));
    if (!slugParsed.success) {
      return renderNotFound(c);
    }

    const found = getPublicCollectionForOg(config.sqlite, config.storage, slugParsed.data);
    if (found === null) {
      return renderNotFound(c);
    }

    const ogImage = found.ogImageUrl
      ? resolveAbsoluteUrl(siteBaseUrl, found.ogImageUrl)
      : buildSiteDefaultOgImage(siteBaseUrl);

    return renderHtml(
      c,
      templateLoader.load(),
      {
        title: `${found.collection.name} · ${config.siteTitle}`,
        description:
          found.collection.description.trim().length > 0
            ? found.collection.description
            : config.siteDescription,
        siteName: config.siteTitle,
        url: `${siteBaseUrl}/c/${encodeURIComponent(found.collection.slug)}`,
        image: ogImage,
        type: 'website',
      },
      200,
      'no-cache',
    );
  });

  // 3. Single media detail `/m/:id`
  app.get('/m/:id', (c) => {
    const mediaId = c.req.param('id');
    const publicDetail = getPublicMediaDetail(config.sqlite, config.storage, mediaId);

    if (publicDetail !== null) {
      const { media } = publicDetail;
      const title = media.title ? `${media.title} · ${config.siteTitle}` : config.siteTitle;
      const description =
        media.tags.length > 0
          ? media.tags.map((tag) => `#${tag}`).join(' ')
          : `${media.width}×${media.height} · ${config.siteDescription}`;

      return renderHtml(
        c,
        templateLoader.load(),
        {
          title,
          description,
          siteName: config.siteTitle,
          url: `${siteBaseUrl}/m/${encodeURIComponent(media.id)}`,
          image: resolveAbsoluteUrl(siteBaseUrl, media.displayUrl),
          type: 'article',
        },
        200,
        'no-cache',
      );
    }

    // Non-public media: allow 200 SPA shell with default site title ONLY for active admin session
    // and only if the media exists and is not soft-deleted. Never inject private metadata into HTML.
    const rawCookie = readSessionCookie(c);
    if (rawCookie) {
      const session = findActiveSession(config.sqlite, rawCookie, config.sessionSecret, now());
      if (session !== null && hasActiveMediaRecord(config.sqlite, mediaId)) {
        return renderPrivateSpaShell(c);
      }
    }

    return renderNotFound(c);
  });

  // 4-7. Production SPA shells for the 4 private routes (always 200, zero private data).
  app.get('/login', (c) => renderPrivateSpaShell(c));
  app.get('/library', (c) => renderPrivateSpaShell(c));
  app.get('/library/collections/:slug', (c) => renderPrivateSpaShell(c));
  app.get('/library/settings', (c) => renderPrivateSpaShell(c));

  // Root-level static files (e.g. /favicon-32.png, /apple-touch-icon.png, /icon-light.svg).
  app.on(['GET', 'HEAD'], '/:filename', async (c, next) => {
    if (resolvedDistDir === null) {
      await next();
      return;
    }

    const filename = c.req.param('filename');
    const ext = path.extname(filename).toLowerCase();
    if (!ROOT_STATIC_EXTENSIONS.has(ext)) {
      await next();
      return;
    }

    const response = await tryServeStaticFile(
      c,
      resolvedDistDir,
      `/${filename}`,
      'public, max-age=3600',
    );
    if (response !== null) {
      return response;
    }

    await next();
  });

  return {
    routes: app,
    renderNotFound,
  };
}
