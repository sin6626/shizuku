import { randomBytes } from 'node:crypto';
import http from 'node:http';
import https from 'node:https';

import {
  StorageTestResultSchema,
  type StorageCheckId,
  type StorageCheckItem,
  type StorageCheckReason,
  type StorageTestResult,
} from '@shizuku/shared';
import { ulid } from 'ulid';

import {
  createGuardedHttpAgents,
  isEndpointBlockedError,
  validateAndNormalizeStorageUrl,
  type DnsLookupAllFn,
} from './endpoint-guard.js';
import type { StorageAdapter } from './types.js';

export const PROBE_CONNECT_TIMEOUT_MS = 5_000;
export const PROBE_REQUEST_TIMEOUT_MS = 10_000;
export const PROBE_OVERALL_TIMEOUT_MS = 25_000;

const PROBE_MAX_RESPONSE_BYTES = 64 * 1024;
const ALL_CHECK_IDS: readonly StorageCheckId[] = [
  'endpoint',
  'privateWrite',
  'privateRead',
  'publicCopy',
  'publicUrl',
  'cors',
  'cleanup',
];

export interface ProbeHttpRequestInput {
  readonly method: 'GET' | 'OPTIONS';
  readonly url: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly timeoutMs: number;
  readonly signal?: AbortSignal;
  readonly httpAgent?: http.Agent;
  readonly httpsAgent?: https.Agent;
}

export interface ProbeHttpResponse {
  readonly statusCode: number;
  readonly headers: Readonly<Record<string, string | undefined>>;
  readonly body: Buffer;
}

export type ProbeHttpRequestFn = (input: ProbeHttpRequestInput) => Promise<ProbeHttpResponse>;

export interface StorageProbeCustomConfig {
  readonly endpoint: string;
  readonly publicBaseUrl: string;
  readonly allowPrivateEndpoints: boolean;
  readonly dnsLookup?: DnsLookupAllFn;
}

export interface StorageProbeOptions {
  readonly adapter: StorageAdapter;
  readonly siteBaseUrl: string;
  /** Present for custom S3 profiles; omitted for built-in `.env` storage. */
  readonly custom?: StorageProbeCustomConfig;
  /** Injectable HTTP transport for tests; defaults to node:http/https without following redirects. */
  readonly httpRequest?: ProbeHttpRequestFn;
  readonly now?: () => number;
  readonly overallTimeoutMs?: number;
}

const TLS_ERROR_CODES = new Set([
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'CERT_HAS_EXPIRED',
  'CERT_NOT_YET_VALID',
  'ERR_TLS_CERT_ALTNAME_INVALID',
  'UNABLE_TO_GET_ISSUER_CERT',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'ERR_TLS_HANDSHAKE_TIMEOUT',
  'HOSTNAME_MISMATCH',
]);

const DNS_ERROR_CODES = new Set(['ENOTFOUND', 'EAI_AGAIN', 'EAI_NONAME']);

const TIMEOUT_ERROR_CODES = new Set([
  'ETIMEDOUT',
  'ESOCKETTIMEDOUT',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'ERR_HTTP_REQUEST_TIMEOUT',
]);

const CONNECTION_ERROR_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'EPIPE',
  'ECONNABORTED',
  'EAI_FAIL',
  'ENETDOWN',
  'EHOSTDOWN',
]);

function collectErrorChain(err: unknown): readonly Record<string, unknown>[] {
  const chain: Record<string, unknown>[] = [];
  const seen = new Set<unknown>();
  let current: unknown = err;
  while (typeof current === 'object' && current !== null && !seen.has(current)) {
    seen.add(current);
    const rec = current as Record<string, unknown>;
    chain.push(rec);
    current = rec.cause;
  }
  return chain;
}

/**
 * Maps AWS SDK v3 S3 errors and Node transport errors to stable `StorageCheckReason` codes.
 * Never returns raw upstream response bodies or error text.
 */
export function classifyStorageError(err: unknown): StorageCheckReason {
  if (isEndpointBlockedError(err)) {
    return 'ENDPOINT_BLOCKED';
  }

  const chain = collectErrorChain(err);

  for (const rec of chain) {
    const awsCode =
      typeof rec.Code === 'string'
        ? rec.Code
        : typeof rec.name === 'string'
          ? rec.name
          : typeof rec.code === 'string'
            ? rec.code
            : '';

    if (awsCode === 'InvalidAccessKeyId') {
      return 'INVALID_ACCESS_KEY';
    }
    if (awsCode === 'SignatureDoesNotMatch') {
      return 'SIGNATURE_MISMATCH';
    }
    if (awsCode === 'AccessDenied' || awsCode === 'Forbidden' || awsCode === 'AuthorizationHeaderMalformed') {
      return 'ACCESS_DENIED';
    }
    if (awsCode === 'NoSuchBucket') {
      return 'BUCKET_NOT_FOUND';
    }
  }

  for (const rec of chain) {
    const name = typeof rec.name === 'string' ? rec.name : '';
    const code = typeof rec.code === 'string' ? rec.code : '';
    const message = typeof rec.message === 'string' ? rec.message : '';

    if (
      name === 'TimeoutError' ||
      name === 'AbortError' ||
      TIMEOUT_ERROR_CODES.has(code) ||
      /timed?\s*out/i.test(message)
    ) {
      return 'TIMEOUT';
    }
    if (DNS_ERROR_CODES.has(code)) {
      return 'DNS_FAILED';
    }
    if (
      TLS_ERROR_CODES.has(code) ||
      code.startsWith('ERR_TLS_') ||
      code.startsWith('ERR_SSL_') ||
      code.startsWith('CERT_') ||
      (code === 'EPROTO' && /ssl|tls/i.test(message))
    ) {
      return 'TLS_FAILED';
    }
    if (CONNECTION_ERROR_CODES.has(code)) {
      return 'CONNECTION_FAILED';
    }
  }

  for (const rec of chain) {
    const metadata = rec.$metadata;
    if (typeof metadata === 'object' && metadata !== null) {
      const status = (metadata as { readonly httpStatusCode?: unknown }).httpStatusCode;
      if (status === 403) {
        return 'ACCESS_DENIED';
      }
      if (status === 404) {
        return 'BUCKET_NOT_FOUND';
      }
    }
  }

  return 'UNKNOWN';
}

/**
 * Low-level HTTP/HTTPS requester using `node:http`/`node:https` directly so redirects are
 * never followed and custom guarded agents (with socket lookup hooks) are always honored.
 */
export function defaultProbeHttpRequest(input: ProbeHttpRequestInput): Promise<ProbeHttpResponse> {
  return new Promise<ProbeHttpResponse>((resolve, reject) => {
    let parsed: URL;
    try {
      parsed = new URL(input.url);
    } catch {
      reject(new Error('Invalid probe request URL'));
      return;
    }

    const isHttps = parsed.protocol === 'https:';
    const transport = isHttps ? https : http;
    let settled = false;

    const finishError = (err: unknown) => {
      if (!settled) {
        settled = true;
        reject(err);
      }
    };

    const req = transport.request(
      parsed,
      {
        method: input.method,
        headers: input.headers,
        agent: isHttps ? input.httpsAgent : input.httpAgent,
        signal: input.signal,
        timeout: input.timeoutMs,
      },
      (res) => {
        const chunks: Buffer[] = [];
        let total = 0;

        res.on('data', (chunk: Buffer | Uint8Array | string) => {
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          total += buf.byteLength;
          if (total > PROBE_MAX_RESPONSE_BYTES) {
            res.destroy();
            if (!settled) {
              settled = true;
              const normalizedHeaders: Record<string, string | undefined> = {};
              for (const [k, v] of Object.entries(res.headers)) {
                normalizedHeaders[k.toLowerCase()] = Array.isArray(v) ? v.join(', ') : v;
              }
              resolve({
                statusCode: res.statusCode ?? 0,
                headers: normalizedHeaders,
                // Guaranteed mismatch against 16-byte probe payload without buffering unbounded bodies.
                body: Buffer.alloc(0),
              });
            }
            return;
          }
          chunks.push(buf);
        });

        res.on('end', () => {
          if (!settled) {
            settled = true;
            const normalizedHeaders: Record<string, string | undefined> = {};
            for (const [k, v] of Object.entries(res.headers)) {
              normalizedHeaders[k.toLowerCase()] = Array.isArray(v) ? v.join(', ') : v;
            }
            resolve({
              statusCode: res.statusCode ?? 0,
              headers: normalizedHeaders,
              body: Buffer.concat(chunks, total),
            });
          }
        });

        res.on('error', finishError);
      },
    );

    req.on('timeout', () => {
      const timeoutErr = Object.assign(new Error('Probe HTTP request timed out'), {
        name: 'TimeoutError',
        code: 'ETIMEDOUT',
      });
      req.destroy(timeoutErr);
    });

    req.on('error', finishError);
    req.end();
  });
}

function buildSkippedChecks(
  completed: readonly StorageCheckItem[],
  cleanupCheck: StorageCheckItem,
): StorageCheckItem[] {
  const byId = new Map<StorageCheckId, StorageCheckItem>();
  for (const item of completed) {
    byId.set(item.id, item);
  }
  byId.set('cleanup', cleanupCheck);

  return ALL_CHECK_IDS.map((id) => byId.get(id) ?? { id, status: 'skipped' });
}

function raceWithAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
    return Promise.reject(
      Object.assign(new Error('Storage probe timed out'), { name: 'TimeoutError', code: 'ETIMEDOUT' }),
    );
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      reject(
        Object.assign(new Error('Storage probe timed out'), {
          name: 'TimeoutError',
          code: 'ETIMEDOUT',
        }),
      );
    };
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (err) => {
        signal.removeEventListener('abort', onAbort);
        reject(err);
      },
    );
  });
}

function extractOrigin(rawUrl: string): string {
  try {
    return new URL(rawUrl).origin;
  } catch {
    return rawUrl;
  }
}

/**
 * Builds a short-circuited failed probe result when static endpoint validation fails
 * without issuing any network requests.
 */
export function buildEndpointFailedProbeResult(
  reason: 'ENDPOINT_INVALID' | 'ENDPOINT_BLOCKED',
  durationMs = 0,
): StorageTestResult {
  const checks = buildSkippedChecks(
    [{ id: 'endpoint', status: 'fail', reason }],
    { id: 'cleanup', status: 'skipped' },
  );
  return StorageTestResultSchema.parse({
    ok: false,
    durationMs: Math.max(0, Math.round(durationMs)),
    checks,
  });
}

/**
 * Executes the real end-to-end 7-step storage connectivity probe:
 * endpoint -> privateWrite -> privateRead -> publicCopy -> publicUrl -> cors (warn) -> cleanup (warn, finally).
 */
export async function runStorageProbe(options: StorageProbeOptions): Promise<StorageTestResult> {
  const now = options.now ?? (() => Date.now());
  const startedAt = now();
  const overallTimeoutMs = options.overallTimeoutMs ?? PROBE_OVERALL_TIMEOUT_MS;
  const overallSignal = AbortSignal.timeout(overallTimeoutMs);
  const httpRequest = options.httpRequest ?? defaultProbeHttpRequest;

  const completed: StorageCheckItem[] = [];

  // Step 1: endpoint static validation (custom profiles only)
  if (options.custom !== undefined) {
    const endpointCheck = validateAndNormalizeStorageUrl(options.custom.endpoint, {
      allowPrivate: options.custom.allowPrivateEndpoints,
    });
    if (!endpointCheck.ok) {
      return buildEndpointFailedProbeResult(endpointCheck.reason, now() - startedAt);
    }
    const publicCheck = validateAndNormalizeStorageUrl(options.custom.publicBaseUrl, {
      allowPrivate: options.custom.allowPrivateEndpoints,
    });
    if (!publicCheck.ok) {
      return buildEndpointFailedProbeResult(publicCheck.reason, now() - startedAt);
    }
  }
  completed.push({ id: 'endpoint', status: 'pass' });

  const guardedAgents =
    options.custom !== undefined
      ? createGuardedHttpAgents({
          allowPrivate: options.custom.allowPrivateEndpoints,
          dnsLookup: options.custom.dnsLookup,
          keepAlive: false,
          timeoutMs: PROBE_REQUEST_TIMEOUT_MS,
        })
      : null;

  const probeKey = `probe/${ulid(startedAt)}.png`;
  const payload = randomBytes(16);
  let endpointBlockedDuringWrite = false;
  let cleanupCheck: StorageCheckItem = { id: 'cleanup', status: 'skipped' };

  try {
    // Step 2: privateWrite
    let failed = false;
    try {
      await raceWithAbort(
        options.adapter.putObject('private', probeKey, payload, 'image/png'),
        overallSignal,
      );
      completed.push({ id: 'privateWrite', status: 'pass' });
    } catch (err) {
      const reason = classifyStorageError(err);
      if (reason === 'ENDPOINT_BLOCKED') {
        endpointBlockedDuringWrite = true;
      }
      completed.push({ id: 'privateWrite', status: 'fail', reason });
      failed = true;
    }

    // Step 3: privateRead
    if (!failed) {
      try {
        const readBack = await raceWithAbort(
          options.adapter.getObjectBuffer('private', probeKey, 1024),
          overallSignal,
        );
        if (!readBack.equals(payload)) {
          completed.push({ id: 'privateRead', status: 'fail', reason: 'UNKNOWN' });
          failed = true;
        } else {
          completed.push({ id: 'privateRead', status: 'pass' });
        }
      } catch (err) {
        completed.push({ id: 'privateRead', status: 'fail', reason: classifyStorageError(err) });
        failed = true;
      }
    }

    // Step 4: publicCopy
    if (!failed) {
      try {
        await raceWithAbort(
          options.adapter.copyPrivateToPublic(probeKey, probeKey, { contentType: 'image/png' }),
          overallSignal,
        );
        completed.push({ id: 'publicCopy', status: 'pass' });
      } catch (err) {
        completed.push({ id: 'publicCopy', status: 'fail', reason: classifyStorageError(err) });
        failed = true;
      }
    }

    // Step 5: publicUrl GET (no redirect following)
    if (!failed) {
      try {
        const publicUrl = options.adapter.getPublicUrl(probeKey);
        const res = await raceWithAbort(
          httpRequest({
            method: 'GET',
            url: publicUrl,
            timeoutMs: PROBE_REQUEST_TIMEOUT_MS,
            signal: overallSignal,
            httpAgent: guardedAgents?.httpAgent,
            httpsAgent: guardedAgents?.httpsAgent,
          }),
          overallSignal,
        );

        if (res.statusCode === 403) {
          completed.push({ id: 'publicUrl', status: 'fail', reason: 'PUBLIC_URL_DENIED' });
          failed = true;
        } else if (res.statusCode === 404) {
          completed.push({ id: 'publicUrl', status: 'fail', reason: 'PUBLIC_URL_NOT_FOUND' });
          failed = true;
        } else if (res.statusCode !== 200) {
          completed.push({ id: 'publicUrl', status: 'fail', reason: 'PUBLIC_URL_UNREACHABLE' });
          failed = true;
        } else if (!res.body.equals(payload)) {
          completed.push({ id: 'publicUrl', status: 'fail', reason: 'PUBLIC_URL_MISMATCH' });
          failed = true;
        } else {
          completed.push({ id: 'publicUrl', status: 'pass' });
        }
      } catch (err) {
        const classified = classifyStorageError(err);
        const reason: StorageCheckReason =
          classified === 'ENDPOINT_BLOCKED' ||
          classified === 'TIMEOUT' ||
          classified === 'DNS_FAILED' ||
          classified === 'TLS_FAILED'
            ? classified
            : 'PUBLIC_URL_UNREACHABLE';
        completed.push({ id: 'publicUrl', status: 'fail', reason });
        failed = true;
      }
    }

    // Step 6: cors preflight (warn only; does not fail overall ok)
    if (!failed) {
      try {
        const siteOrigin = extractOrigin(options.siteBaseUrl);
        const putUrl = await raceWithAbort(
          options.adapter.createPresignedPutUrl({
            bucket: 'private',
            key: probeKey,
            contentType: 'image/png',
            contentLength: payload.byteLength,
            expiresInSeconds: 120,
          }),
          overallSignal,
        );
        const corsRes = await raceWithAbort(
          httpRequest({
            method: 'OPTIONS',
            url: putUrl,
            headers: {
              Origin: siteOrigin,
              'Access-Control-Request-Method': 'PUT',
              'Access-Control-Request-Headers': 'content-type',
            },
            timeoutMs: PROBE_REQUEST_TIMEOUT_MS,
            signal: overallSignal,
            httpAgent: guardedAgents?.httpAgent,
            httpsAgent: guardedAgents?.httpsAgent,
          }),
          overallSignal,
        );
        const allowOrigin = corsRes.headers['access-control-allow-origin']?.trim();
        const statusOk = corsRes.statusCode >= 200 && corsRes.statusCode < 300;
        const originOk = allowOrigin === '*' || allowOrigin === siteOrigin;
        if (statusOk && originOk) {
          completed.push({ id: 'cors', status: 'pass' });
        } else {
          completed.push({ id: 'cors', status: 'warn', reason: 'CORS_NOT_ALLOWED' });
        }
      } catch {
        completed.push({ id: 'cors', status: 'warn', reason: 'CORS_NOT_ALLOWED' });
      }
    }
  } finally {
    // Step 7: cleanup (runs even when steps 2-6 fail, except when blocked at connect time)
    if (!endpointBlockedDuringWrite) {
      let cleanupFailed = false;
      try {
        await options.adapter.deleteObject('public', probeKey);
      } catch {
        cleanupFailed = true;
      }
      try {
        await options.adapter.deleteObject('private', probeKey);
      } catch {
        cleanupFailed = true;
      }
      cleanupCheck = cleanupFailed
        ? { id: 'cleanup', status: 'warn', reason: 'CLEANUP_FAILED' }
        : { id: 'cleanup', status: 'pass' };
    }
    guardedAgents?.destroy();
  }

  return StorageTestResultSchema.parse({
    ok: completed.every((item) => item.status !== 'fail'),
    durationMs: Math.max(0, Math.round(now() - startedAt)),
    checks: buildSkippedChecks(completed, cleanupCheck),
  });
}
