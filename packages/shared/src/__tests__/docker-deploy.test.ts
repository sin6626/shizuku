import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseDocument } from 'yaml';

// @ts-expect-error ESM script without .d.ts declarations
import { checkFileContent } from '../../../../scripts/check-file-lines.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');

function readRepoFile(relPath: string): string {
  return readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
}

interface ComposeService {
  build?: string | Record<string, unknown>;
  image?: string;
  container_name?: string;
  restart?: string;
  ports?: string[];
  env_file?: string[];
  environment?: Record<string, string>;
  volumes?: string[];
  mem_limit?: string;
}

interface ComposeDoc {
  services?: Record<string, ComposeService>;
}

describe('Docker production deployment and SQLite backup configuration', () => {
  it('defines a multi-stage node:22-bookworm-slim Dockerfile with pnpm 12, non-root runner, and healthcheck', () => {
    const relPath = 'Dockerfile';
    const raw = readRepoFile(relPath);
    const rootPkg = JSON.parse(readRepoFile('package.json')) as {
      packageManager?: string;
      scripts?: Record<string, string>;
    };

    expect(checkFileContent(relPath, raw)).toEqual([]);
    expect(rootPkg.packageManager).toBe('pnpm@12.6.0');
    expect(rootPkg.scripts?.['backup:db']).toBe('node scripts/backup-sqlite.mjs');

    expect(raw).toContain('FROM node:22-bookworm-slim AS base');
    expect(raw).toContain('FROM node:22-bookworm-slim AS runner');
    expect(raw).toContain('corepack enable && corepack prepare pnpm@12.6.0 --activate');
    expect(raw).toContain('pnpm install --frozen-lockfile');
    expect(raw).toContain('pnpm build');
    expect(raw).toContain('pnpm install --prod --frozen-lockfile');
    expect(raw).toContain('NODE_ENV=production');
    expect(raw).toContain('HOST=0.0.0.0');
    expect(raw).toContain('PORT=4180');
    expect(raw).toContain('WEB_DIST_DIR=/app/apps/web/dist');
    expect(raw).toContain('DATABASE_PATH=/app/data/shizuku.db');
    expect(raw).toContain('USER node');
    expect(raw).toContain('/app/data');
    expect(raw).toContain('scripts/backup-sqlite.mjs');
    expect(raw).toContain('HEALTHCHECK');
    expect(raw).toContain('/api/health');
    expect(raw).toContain('CMD ["node", "apps/server/dist/server.js"]');
  });

  it('excludes secrets, local data, git metadata, and Android sources in .dockerignore', () => {
    const raw = readRepoFile('.dockerignore');
    const lines = raw
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.length > 0 && !line.startsWith('#'));

    expect(lines).toContain('.git');
    expect(lines).toContain('node_modules');
    expect(lines).toContain('.env');
    expect(lines).toContain('.env.*');
    expect(lines).toContain('data');
    expect(lines).toContain('*.db');
    expect(lines).toContain('apps/android');
  });

  it('defines a sanitized, memory-capped docker-compose.prod.yml bound to 127.0.0.1:4180', () => {
    const relPath = 'docker-compose.prod.yml';
    const raw = readRepoFile(relPath);
    expect(checkFileContent(relPath, raw)).toEqual([]);

    const parsed = parseDocument(raw, { strict: true });
    expect(parsed.errors).toEqual([]);
    expect(parsed.warnings).toEqual([]);

    const doc = parsed.toJS() as ComposeDoc;
    const svc = doc.services?.shizuku;
    expect(svc).toBeDefined();
    expect(svc?.build).toBe('.');
    expect(svc?.image).toBe('shizuku:latest');
    expect(svc?.container_name).toBe('shizuku');
    expect(svc?.restart).toBe('unless-stopped');
    expect(svc?.ports).toEqual(['127.0.0.1:4180:4180']);
    expect(svc?.env_file).toEqual(['.env']);
    expect(svc?.volumes).toEqual(['./data:/app/data']);
    expect(svc?.mem_limit).toBe('512m');
    expect(svc?.environment).toMatchObject({
      NODE_ENV: 'production',
      HOST: '0.0.0.0',
      PORT: '4180',
      WEB_DIST_DIR: '/app/apps/web/dist',
      DATABASE_PATH: '/app/data/shizuku.db',
    });
  });
});
