#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, realpathSync } from 'node:fs';
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

export const DEFAULT_FAKE_S3_HOST = '127.0.0.1';
export const DEFAULT_FAKE_S3_PORT = 4192;

const MAX_OBJECT_BYTES = 32 * 1024 * 1024;

function escapeXml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function buildErrorXml(code, message) {
  return `<?xml version="1.0" encoding="UTF-8"?><Error><Code>${escapeXml(code)}</Code><Message>${escapeXml(message)}</Message></Error>`;
}

function buildCorsHeaders(req, options) {
  if (options.corsEnabled === false) {
    return {};
  }
  const origin = req.headers.origin;
  const allowOrigin =
    typeof options.corsAllowOrigin === 'string'
      ? options.corsAllowOrigin
      : typeof origin === 'string' && origin.length > 0
        ? origin
        : '*';
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, PUT, HEAD, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'content-type, content-length, x-amz-copy-source, x-amz-metadata-directive, authorization',
    'Access-Control-Max-Age': '3600',
    Vary: 'Origin',
  };
}

function decodeKeySegments(raw) {
  const segments = raw.split('/');
  const decoded = [];
  for (const segment of segments) {
    if (segment.length === 0) {
      return null;
    }
    let part;
    try {
      part = decodeURIComponent(segment);
    } catch {
      return null;
    }
    if (part === '.' || part === '..' || part.includes('/') || part.includes('\\') || part.includes('\0')) {
      return null;
    }
    decoded.push(part);
  }
  return decoded.join('/');
}

function parseBucketAndKey(pathname) {
  const trimmed = pathname.replace(/^\/+/, '');
  const slashIndex = trimmed.indexOf('/');
  if (slashIndex <= 0 || slashIndex === trimmed.length - 1) {
    return null;
  }
  const bucket = decodeURIComponent(trimmed.slice(0, slashIndex));
  const key = decodeKeySegments(trimmed.slice(slashIndex + 1));
  if (!bucket || bucket === '.' || bucket === '..' || bucket.includes('/') || !key) {
    return null;
  }
  return { bucket, key };
}

function readRequestBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buf.byteLength;
      if (total > MAX_OBJECT_BYTES) {
        req.destroy(new Error('EntityTooLarge'));
        return;
      }
      chunks.push(buf);
    });
    req.on('end', () => resolve(Buffer.concat(chunks, total)));
    req.on('error', reject);
  });
}

function computeEtag(buffer) {
  return `"${createHash('md5').update(buffer).digest('hex')}"`;
}

/**
 * Starts a minimal zero-dependency path-style S3 HTTP server for vitest & verify runs.
 * Supports PUT, GET, HEAD, DELETE, `x-amz-copy-source`, CORS OPTIONS, 404 XML, and `/_health`.
 */
export async function startFakeS3Server(options = {}) {
  const host = options.host ?? DEFAULT_FAKE_S3_HOST;
  const port = options.port ?? 0;
  const dataDir = options.dataDir ? path.resolve(options.dataDir) : null;
  const allowedBuckets = options.allowedBuckets ? new Set(options.allowedBuckets) : null;

  if (dataDir !== null) {
    mkdirSync(dataDir, { recursive: true });
  }

  /** @type {Map<string, Map<string, { body: Buffer, contentType: string, cacheControl: string, etag: string }>>} */
  const buckets = new Map();
  /** @type {Array<{ method: string, url: string }>} */
  const requests = [];

  function resolveDiskPath(bucket, key) {
    if (dataDir === null) {
      return null;
    }
    const bucketRoot = path.resolve(dataDir, bucket);
    const full = path.resolve(bucketRoot, key);
    if (!full.startsWith(`${bucketRoot}${path.sep}`)) {
      return null;
    }
    return full;
  }

  function getBucketMap(bucket) {
    let map = buckets.get(bucket);
    if (!map) {
      map = new Map();
      buckets.set(bucket, map);
    }
    return map;
  }

  async function putStoredObject(bucket, key, record) {
    getBucketMap(bucket).set(key, record);
    const diskPath = resolveDiskPath(bucket, key);
    if (diskPath !== null) {
      await mkdir(path.dirname(diskPath), { recursive: true });
      await writeFile(diskPath, record.body);
    }
  }

  async function getStoredObject(bucket, key) {
    const inMemory = buckets.get(bucket)?.get(key);
    if (inMemory) {
      return inMemory;
    }
    const diskPath = resolveDiskPath(bucket, key);
    if (diskPath !== null && existsSync(diskPath)) {
      const body = await readFile(diskPath);
      const loaded = {
        body,
        contentType: 'application/octet-stream',
        cacheControl: 'public, max-age=3600',
        etag: computeEtag(body),
      };
      getBucketMap(bucket).set(key, loaded);
      return loaded;
    }
    return null;
  }

  async function deleteStoredObject(bucket, key) {
    buckets.get(bucket)?.delete(key);
    const diskPath = resolveDiskPath(bucket, key);
    if (diskPath !== null) {
      await unlink(diskPath).catch(() => undefined);
    }
  }

  function sendXmlError(res, status, code, message, corsHeaders, isHead = false) {
    const xml = buildErrorXml(code, message);
    res.writeHead(status, {
      ...corsHeaders,
      'Content-Type': 'application/xml; charset=utf-8',
      'Content-Length': String(Buffer.byteLength(xml, 'utf8')),
    });
    res.end(isHead ? undefined : xml);
  }

  const server = http.createServer(async (req, res) => {
    const method = (req.method ?? 'GET').toUpperCase();
    const rawUrl = req.url ?? '/';
    const parsedUrl = new URL(rawUrl, 'http://localhost');
    requests.push({ method, url: rawUrl });

    const corsHeaders = buildCorsHeaders(req, options);

    if (parsedUrl.pathname === '/_health') {
      const body = JSON.stringify({ ok: true });
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': String(Buffer.byteLength(body, 'utf8')),
      });
      res.end(method === 'HEAD' ? undefined : body);
      return;
    }

    if (method === 'OPTIONS') {
      res.writeHead(204, corsHeaders);
      res.end();
      return;
    }

    const target = parseBucketAndKey(parsedUrl.pathname);
    if (target === null) {
      sendXmlError(res, 404, 'NoSuchKey', 'Invalid bucket or key path', corsHeaders, method === 'HEAD');
      return;
    }

    const { bucket, key } = target;
    if (allowedBuckets !== null && !allowedBuckets.has(bucket)) {
      sendXmlError(
        res,
        404,
        'NoSuchBucket',
        `Bucket "${bucket}" does not exist`,
        corsHeaders,
        method === 'HEAD',
      );
      return;
    }

    try {
      if (method === 'PUT') {
        const copySourceHeader = req.headers['x-amz-copy-source'];
        if (typeof copySourceHeader === 'string' && copySourceHeader.trim().length > 0) {
          const normalizedCopy = copySourceHeader.trim().replace(/^\/+/, '');
          const sourceTarget = parseBucketAndKey(`/${normalizedCopy}`);
          if (sourceTarget === null) {
            sendXmlError(res, 400, 'InvalidArgument', 'Invalid x-amz-copy-source header', corsHeaders);
            return;
          }
          if (allowedBuckets !== null && !allowedBuckets.has(sourceTarget.bucket)) {
            sendXmlError(res, 404, 'NoSuchBucket', 'Source bucket does not exist', corsHeaders);
            return;
          }
          const sourceObj = await getStoredObject(sourceTarget.bucket, sourceTarget.key);
          if (sourceObj === null) {
            sendXmlError(res, 404, 'NoSuchKey', 'Source object does not exist', corsHeaders);
            return;
          }

          const replaceMeta =
            String(req.headers['x-amz-metadata-directive'] ?? '').toUpperCase() === 'REPLACE';
          const contentType =
            replaceMeta && typeof req.headers['content-type'] === 'string'
              ? req.headers['content-type']
              : sourceObj.contentType;
          const cacheControl =
            replaceMeta && typeof req.headers['cache-control'] === 'string'
              ? req.headers['cache-control']
              : sourceObj.cacheControl;

          const copied = {
            body: Buffer.from(sourceObj.body),
            contentType,
            cacheControl,
            etag: sourceObj.etag,
          };
          await putStoredObject(bucket, key, copied);

          const xml = `<?xml version="1.0" encoding="UTF-8"?><CopyObjectResult><ETag>${escapeXml(copied.etag)}</ETag><LastModified>${new Date().toISOString()}</LastModified></CopyObjectResult>`;
          res.writeHead(200, {
            ...corsHeaders,
            'Content-Type': 'application/xml; charset=utf-8',
            'Content-Length': String(Buffer.byteLength(xml, 'utf8')),
            ETag: copied.etag,
          });
          res.end(xml);
          return;
        }

        const body = await readRequestBody(req);
        const contentType =
          typeof req.headers['content-type'] === 'string'
            ? req.headers['content-type']
            : 'application/octet-stream';
        const cacheControl =
          typeof req.headers['cache-control'] === 'string'
            ? req.headers['cache-control']
            : 'private, max-age=3600';
        const etag = computeEtag(body);

        await putStoredObject(bucket, key, { body, contentType, cacheControl, etag });
        res.writeHead(200, {
          ...corsHeaders,
          ETag: etag,
          'Content-Length': '0',
        });
        res.end();
        return;
      }

      if (method === 'GET' || method === 'HEAD') {
        const existing = await getStoredObject(bucket, key);
        if (existing === null) {
          sendXmlError(
            res,
            404,
            'NoSuchKey',
            'The specified key does not exist.',
            corsHeaders,
            method === 'HEAD',
          );
          return;
        }

        const responseDisposition = parsedUrl.searchParams.get('response-content-disposition');
        const headers = {
          ...corsHeaders,
          'Content-Type': existing.contentType,
          'Content-Length': String(existing.body.byteLength),
          'Cache-Control': existing.cacheControl,
          ETag: existing.etag,
          ...(responseDisposition ? { 'Content-Disposition': responseDisposition } : {}),
        };
        res.writeHead(200, headers);
        res.end(method === 'HEAD' ? undefined : existing.body);
        return;
      }

      if (method === 'DELETE') {
        await deleteStoredObject(bucket, key);
        res.writeHead(204, corsHeaders);
        res.end();
        return;
      }

      sendXmlError(res, 405, 'MethodNotAllowed', `Method ${method} not allowed`, corsHeaders);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Internal error';
      sendXmlError(res, 500, 'InternalError', msg, corsHeaders, method === 'HEAD');
    }
  });

  const actualPort = await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      const addr = server.address();
      resolve(typeof addr === 'object' && addr !== null ? addr.port : port);
    });
  });

  const endpoint = `http://${host}:${actualPort}`;
  let closing = null;

  return {
    host,
    port: actualPort,
    endpoint,
    dataDir,
    requests,
    async hasObject(bucket, key) {
      return (await getStoredObject(bucket, key)) !== null;
    },
    async listKeys(bucket) {
      return Array.from(buckets.get(bucket)?.keys() ?? []).sort();
    },
    async close() {
      if (closing !== null) {
        return closing;
      }
      closing = new Promise((resolve, reject) => {
        server.closeIdleConnections?.();
        server.close((err) => {
          if (err) reject(err);
          else resolve();
        });
      });
      return closing;
    },
  };
}

function resolveComparablePath(targetPath) {
  try {
    return realpathSync(targetPath);
  } catch {
    return path.resolve(targetPath);
  }
}

async function main() {
  const host = process.env.FAKE_S3_HOST?.trim() || DEFAULT_FAKE_S3_HOST;
  const rawPort = process.env.FAKE_S3_PORT?.trim();
  const port = rawPort ? Number(rawPort) : DEFAULT_FAKE_S3_PORT;
  const dataDir = process.env.FAKE_S3_DATA_DIR?.trim() || undefined;

  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`Invalid FAKE_S3_PORT: ${String(rawPort)}`);
  }

  const started = await startFakeS3Server({ host, port, dataDir });
  console.log(
    `[fake-s3] Listening on ${started.endpoint}${started.dataDir ? ` (dataDir=${started.dataDir})` : ''}`,
  );

  let stopping = false;
  const shutdown = (signal) => {
    if (stopping) return;
    stopping = true;
    console.log(`[fake-s3] Received ${signal}, shutting down...`);
    started
      .close()
      .then(() => process.exit(0))
      .catch((err) => {
        console.error('[fake-s3] Shutdown error:', err);
        process.exit(1);
      });
  };
  process.once('SIGTERM', () => shutdown('SIGTERM'));
  process.once('SIGINT', () => shutdown('SIGINT'));
}

const isDirectExecution =
  process.argv[1] !== undefined &&
  resolveComparablePath(process.argv[1]) === resolveComparablePath(fileURLToPath(import.meta.url));

if (isDirectExecution) {
  main().catch((err) => {
    console.error('[fake-s3] Failed to start:', err);
    process.exit(1);
  });
}
