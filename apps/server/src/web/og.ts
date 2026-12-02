import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';

export interface OpenGraphMeta {
  readonly title: string;
  readonly description: string;
  readonly siteName: string;
  readonly url?: string;
  readonly image?: string;
  readonly type?: 'website' | 'article';
  readonly noIndex?: boolean;
}

export const DEFAULT_FALLBACK_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Shizuku</title>
    <!--shizuku-og-->
  </head>
  <body style="margin:0;background:#ffffff;color:#181818;font-family:-apple-system,BlinkMacSystemFont,sans-serif;">
    <div id="root"></div>
  </body>
</html>
`;

const HTML_ESCAPE_MAP: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (ch) => HTML_ESCAPE_MAP[ch] ?? ch);
}

function normalizeMetaText(value: string): string {
  return value.replace(/[\r\n\t]+/g, ' ').replace(/\p{Cc}/gu, '').trim();
}

export function resolveAbsoluteUrl(baseUrl: string, target: string): string {
  const trimmed = target.trim();
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }
  const normalizedBase = baseUrl.trim().replace(/\/+$/, '');
  const normalizedPath = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  return `${normalizedBase}${normalizedPath}`;
}

export function buildSiteDefaultOgImage(baseUrl: string): string {
  return resolveAbsoluteUrl(baseUrl, '/shizuku-icon-light-1024.png');
}

function stripExistingMetaTags(html: string): string {
  return html
    .replace(/<!--\s*shizuku-og\s*-->\s*/gi, '')
    .replace(
      /<meta\b[^>]*(?:property=["']og:[^"']*["']|name=["'](?:twitter:[^"']*|description|robots)["'])[^>]*>\s*/gi,
      '',
    );
}

function buildMetaTagsBlock(meta: OpenGraphMeta): string {
  const escapedTitle = escapeHtml(normalizeMetaText(meta.title));
  const escapedDescription = escapeHtml(normalizeMetaText(meta.description));
  const escapedSiteName = escapeHtml(normalizeMetaText(meta.siteName));
  const ogType = meta.type ?? 'website';

  const lines: string[] = [
    `    <meta name="description" content="${escapedDescription}" />`,
    `    <meta property="og:site_name" content="${escapedSiteName}" />`,
    `    <meta property="og:type" content="${escapeHtml(ogType)}" />`,
    `    <meta property="og:title" content="${escapedTitle}" />`,
    `    <meta property="og:description" content="${escapedDescription}" />`,
  ];

  if (meta.url) {
    lines.push(`    <meta property="og:url" content="${escapeHtml(meta.url)}" />`);
  }

  if (meta.image) {
    const escapedImage = escapeHtml(meta.image);
    lines.push(`    <meta property="og:image" content="${escapedImage}" />`);
    lines.push('    <meta name="twitter:card" content="summary_large_image" />');
    lines.push(`    <meta name="twitter:image" content="${escapedImage}" />`);
  } else {
    lines.push('    <meta name="twitter:card" content="summary" />');
  }

  lines.push(`    <meta name="twitter:title" content="${escapedTitle}" />`);
  lines.push(`    <meta name="twitter:description" content="${escapedDescription}" />`);

  if (meta.noIndex) {
    lines.push('    <meta name="robots" content="noindex, nofollow" />');
  }

  return lines.join('\n');
}

/**
 * Injects HTML-escaped title and OpenGraph/Twitter meta tags into an SPA HTML template.
 * Always uses callback replacements to prevent `$` replacement-pattern injection.
 */
export function injectOpenGraph(htmlTemplate: string, meta: OpenGraphMeta): string {
  const baseTemplate = /<\/head>/i.test(htmlTemplate) ? htmlTemplate : DEFAULT_FALLBACK_HTML;
  const cleaned = stripExistingMetaTags(baseTemplate);
  const escapedTitle = escapeHtml(normalizeMetaText(meta.title));

  let withTitle: string;
  if (/<title\b[^>]*>[\s\S]*?<\/title>/i.test(cleaned)) {
    withTitle = cleaned.replace(
      /<title\b[^>]*>[\s\S]*?<\/title>/i,
      () => `<title>${escapedTitle}</title>`,
    );
  } else {
    withTitle = cleaned.replace(
      /<\/head>/i,
      () => `    <title>${escapedTitle}</title>\n  </head>`,
    );
  }

  const metaBlock = buildMetaTagsBlock(meta);
  return withTitle.replace(/<\/head>/i, () => `${metaBlock}\n  </head>`);
}

interface CachedTemplate {
  readonly filePath: string;
  readonly mtimeMs: number;
  readonly html: string;
}

export class SpaTemplateLoader {
  private readonly indexPath: string | null;
  private cache: CachedTemplate | null = null;

  constructor(webDistDir?: string) {
    this.indexPath =
      webDistDir && webDistDir.trim().length > 0
        ? path.join(path.resolve(webDistDir), 'index.html')
        : null;
  }

  load(): string {
    if (this.indexPath === null) {
      return DEFAULT_FALLBACK_HTML;
    }

    try {
      const stats = statSync(this.indexPath);
      if (!stats.isFile()) {
        this.cache = null;
        return DEFAULT_FALLBACK_HTML;
      }

      if (
        this.cache !== null &&
        this.cache.filePath === this.indexPath &&
        this.cache.mtimeMs === stats.mtimeMs
      ) {
        return this.cache.html;
      }

      const html = readFileSync(this.indexPath, 'utf8');
      this.cache = {
        filePath: this.indexPath,
        mtimeMs: stats.mtimeMs,
        html,
      };
      return html;
    } catch {
      this.cache = null;
      return DEFAULT_FALLBACK_HTML;
    }
  }
}
