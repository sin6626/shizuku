import { mkdtemp, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { StorageEndpointBlockedError } from '../endpoint-guard.js';
import { LocalS3MockAdapter } from '../local-mock.js';
import { classifyStorageError, runStorageProbe, type ProbeHttpRequestFn } from '../probe.js';
import type { StorageAdapter } from '../types.js';

const SITE_BASE_URL = 'https://gallery.example.test';
const MOCK_BASE_URL = 'http://127.0.0.1:4190';

describe('storage/probe 7-step connectivity check and AWS error classification', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      if (fn) {
        await fn();
      }
    }
  });

  async function createMockWithHttpBridge() {
    const rootDir = await mkdtemp(path.join(os.tmpdir(), 'shizuku-probe-test-'));
    cleanups.push(() => rm(rootDir, { recursive: true, force: true }));

    const mock = new LocalS3MockAdapter({
      rootDir,
      baseUrl: MOCK_BASE_URL,
      publicBaseUrl: `${MOCK_BASE_URL}/_mock-s3/public`,
      signingSecret: 'probe-signing-secret',
      allowedOrigins: [SITE_BASE_URL],
    });
    const routes = mock.createRoutes();

    const httpRequest: ProbeHttpRequestFn = async (input) => {
      const parsed = new URL(input.url);
      const res = await routes.request(`${parsed.pathname}${parsed.search}`, {
        method: input.method,
        headers: input.headers,
      });
      const headers: Record<string, string | undefined> = {};
      res.headers.forEach((value, key) => {
        headers[key.toLowerCase()] = value;
      });
      return {
        statusCode: res.status,
        headers,
        body: Buffer.from(await res.arrayBuffer()),
      };
    };

    const listProbeFiles = async (bucket: 'private' | 'public'): Promise<string[]> => {
      const dir = path.join(rootDir, bucket, 'probe');
      try {
        return await readdir(dir);
      } catch {
        return [];
      }
    };

    return { mock, httpRequest, listProbeFiles };
  }

  it('passes all 7 checks on a healthy adapter and leaves zero probe/ objects behind', async () => {
    const { mock, httpRequest, listProbeFiles } = await createMockWithHttpBridge();

    const result = await runStorageProbe({
      adapter: mock,
      siteBaseUrl: SITE_BASE_URL,
      httpRequest,
    });

    expect(result.ok).toBe(true);
    expect(result.checks).toEqual([
      { id: 'endpoint', status: 'pass' },
      { id: 'privateWrite', status: 'pass' },
      { id: 'privateRead', status: 'pass' },
      { id: 'publicCopy', status: 'pass' },
      { id: 'publicUrl', status: 'pass' },
      { id: 'cors', status: 'pass' },
      { id: 'cleanup', status: 'pass' },
    ]);
    expect(await listProbeFiles('private')).toEqual([]);
    expect(await listProbeFiles('public')).toEqual([]);
  });

  it('short-circuits subsequent steps as skipped on failure while still running cleanup and leaving zero probe/ objects', async () => {
    // 1. Fail on privateWrite
    {
      const { mock, httpRequest, listProbeFiles } = await createMockWithHttpBridge();
      const failing: StorageAdapter = {
        ...mock,
        createPresignedPutUrl: (p) => mock.createPresignedPutUrl(p),
        createPresignedGetUrl: (p) => mock.createPresignedGetUrl(p),
        getObjectStream: (b, k) => mock.getObjectStream(b, k),
        getObjectBuffer: (b, k, m) => mock.getObjectBuffer(b, k, m),
        putObject: async () => {
          throw Object.assign(new Error('bad key'), { name: 'InvalidAccessKeyId' });
        },
        copyPrivateToPublic: (s, t, o) => mock.copyPrivateToPublic(s, t, o),
        deleteObject: (b, k) => mock.deleteObject(b, k),
        deleteObjects: (b, ks) => mock.deleteObjects(b, ks),
        headObject: (b, k) => mock.headObject(b, k),
        getPublicUrl: (k) => mock.getPublicUrl(k),
      };

      const res = await runStorageProbe({ adapter: failing, siteBaseUrl: SITE_BASE_URL, httpRequest });
      expect(res.ok).toBe(false);
      expect(res.checks).toEqual([
        { id: 'endpoint', status: 'pass' },
        { id: 'privateWrite', status: 'fail', reason: 'INVALID_ACCESS_KEY' },
        { id: 'privateRead', status: 'skipped' },
        { id: 'publicCopy', status: 'skipped' },
        { id: 'publicUrl', status: 'skipped' },
        { id: 'cors', status: 'skipped' },
        { id: 'cleanup', status: 'pass' },
      ]);
      expect(await listProbeFiles('private')).toEqual([]);
      expect(await listProbeFiles('public')).toEqual([]);
    }

    // 2. Fail on privateRead (corrupted read) -> cleanup still deletes the written private probe object
    {
      const { mock, httpRequest, listProbeFiles } = await createMockWithHttpBridge();
      const failingRead: StorageAdapter = {
        createPresignedPutUrl: (p) => mock.createPresignedPutUrl(p),
        createPresignedGetUrl: (p) => mock.createPresignedGetUrl(p),
        getObjectStream: (b, k) => mock.getObjectStream(b, k),
        getObjectBuffer: async () => Buffer.from('corrupted-bytes!'),
        putObject: (b, k, body, ct, cc) => mock.putObject(b, k, body, ct, cc),
        copyPrivateToPublic: (s, t, o) => mock.copyPrivateToPublic(s, t, o),
        deleteObject: (b, k) => mock.deleteObject(b, k),
        deleteObjects: (b, ks) => mock.deleteObjects(b, ks),
        headObject: (b, k) => mock.headObject(b, k),
        getPublicUrl: (k) => mock.getPublicUrl(k),
      };

      const res = await runStorageProbe({
        adapter: failingRead,
        siteBaseUrl: SITE_BASE_URL,
        httpRequest,
      });
      expect(res.ok).toBe(false);
      expect(res.checks[2]).toEqual({ id: 'privateRead', status: 'fail', reason: 'UNKNOWN' });
      expect(res.checks[3]).toEqual({ id: 'publicCopy', status: 'skipped' });
      expect(res.checks[6]).toEqual({ id: 'cleanup', status: 'pass' });
      expect(await listProbeFiles('private')).toEqual([]);
    }

    // 3. Fail on publicCopy -> cleanup removes private probe object
    {
      const { mock, httpRequest, listProbeFiles } = await createMockWithHttpBridge();
      const failingCopy: StorageAdapter = {
        createPresignedPutUrl: (p) => mock.createPresignedPutUrl(p),
        createPresignedGetUrl: (p) => mock.createPresignedGetUrl(p),
        getObjectStream: (b, k) => mock.getObjectStream(b, k),
        getObjectBuffer: (b, k, m) => mock.getObjectBuffer(b, k, m),
        putObject: (b, k, body, ct, cc) => mock.putObject(b, k, body, ct, cc),
        copyPrivateToPublic: async () => {
          throw Object.assign(new Error('missing bucket'), { name: 'NoSuchBucket' });
        },
        deleteObject: (b, k) => mock.deleteObject(b, k),
        deleteObjects: (b, ks) => mock.deleteObjects(b, ks),
        headObject: (b, k) => mock.headObject(b, k),
        getPublicUrl: (k) => mock.getPublicUrl(k),
      };

      const res = await runStorageProbe({
        adapter: failingCopy,
        siteBaseUrl: SITE_BASE_URL,
        httpRequest,
      });
      expect(res.ok).toBe(false);
      expect(res.checks[3]).toEqual({ id: 'publicCopy', status: 'fail', reason: 'BUCKET_NOT_FOUND' });
      expect(res.checks[4]).toEqual({ id: 'publicUrl', status: 'skipped' });
      expect(res.checks[6]).toEqual({ id: 'cleanup', status: 'pass' });
      expect(await listProbeFiles('private')).toEqual([]);
      expect(await listProbeFiles('public')).toEqual([]);
    }
  });

  it('classifies publicUrl 403, 404, 3xx redirect, and body mismatch accurately and cleans up both buckets', async () => {
    const cases: Array<{
      readonly label: string;
      readonly response: { statusCode: number; body: Buffer };
      readonly expectedReason: string;
    }> = [
      { label: '403', response: { statusCode: 403, body: Buffer.from('Forbidden') }, expectedReason: 'PUBLIC_URL_DENIED' },
      { label: '404', response: { statusCode: 404, body: Buffer.from('Not Found') }, expectedReason: 'PUBLIC_URL_NOT_FOUND' },
      { label: '302', response: { statusCode: 302, body: Buffer.alloc(0) }, expectedReason: 'PUBLIC_URL_UNREACHABLE' },
      { label: 'mismatch', response: { statusCode: 200, body: Buffer.from('wrong-bucket-body') }, expectedReason: 'PUBLIC_URL_MISMATCH' },
    ];

    for (const testCase of cases) {
      const { mock, listProbeFiles } = await createMockWithHttpBridge();
      const fakeHttp: ProbeHttpRequestFn = async () => ({
        statusCode: testCase.response.statusCode,
        headers: {},
        body: testCase.response.body,
      });

      const res = await runStorageProbe({
        adapter: mock,
        siteBaseUrl: SITE_BASE_URL,
        httpRequest: fakeHttp,
      });

      expect(res.ok, testCase.label).toBe(false);
      expect(res.checks[4], testCase.label).toEqual({
        id: 'publicUrl',
        status: 'fail',
        reason: testCase.expectedReason,
      });
      expect(res.checks[5], testCase.label).toEqual({ id: 'cors', status: 'skipped' });
      expect(res.checks[6], testCase.label).toEqual({ id: 'cleanup', status: 'pass' });
      expect(await listProbeFiles('private')).toEqual([]);
      expect(await listProbeFiles('public')).toEqual([]);
    }
  });

  it('treats CORS failure and cleanup failure as warnings while keeping overall ok === true', async () => {
    const { mock, httpRequest } = await createMockWithHttpBridge();

    const noCorsHttp: ProbeHttpRequestFn = async (input) => {
      if (input.method === 'OPTIONS') {
        return { statusCode: 403, headers: {}, body: Buffer.alloc(0) };
      }
      return httpRequest(input);
    };

    const corsWarnRes = await runStorageProbe({
      adapter: mock,
      siteBaseUrl: SITE_BASE_URL,
      httpRequest: noCorsHttp,
    });
    expect(corsWarnRes.ok).toBe(true);
    expect(corsWarnRes.checks[5]).toEqual({
      id: 'cors',
      status: 'warn',
      reason: 'CORS_NOT_ALLOWED',
    });
    expect(corsWarnRes.checks[6]).toEqual({ id: 'cleanup', status: 'pass' });

    const failingCleanupAdapter: StorageAdapter = {
      createPresignedPutUrl: (p) => mock.createPresignedPutUrl(p),
      createPresignedGetUrl: (p) => mock.createPresignedGetUrl(p),
      getObjectStream: (b, k) => mock.getObjectStream(b, k),
      getObjectBuffer: (b, k, m) => mock.getObjectBuffer(b, k, m),
      putObject: (b, k, body, ct, cc) => mock.putObject(b, k, body, ct, cc),
      copyPrivateToPublic: (s, t, o) => mock.copyPrivateToPublic(s, t, o),
      deleteObject: async () => {
        throw new Error('delete blocked');
      },
      deleteObjects: (b, ks) => mock.deleteObjects(b, ks),
      headObject: (b, k) => mock.headObject(b, k),
      getPublicUrl: (k) => mock.getPublicUrl(k),
    };

    const cleanupWarnRes = await runStorageProbe({
      adapter: failingCleanupAdapter,
      siteBaseUrl: SITE_BASE_URL,
      httpRequest,
    });
    expect(cleanupWarnRes.ok).toBe(true);
    expect(cleanupWarnRes.checks[6]).toEqual({
      id: 'cleanup',
      status: 'warn',
      reason: 'CLEANUP_FAILED',
    });
  });

  it('maps every AWS SDK and Node transport error category cleanly', () => {
    expect(classifyStorageError(new StorageEndpointBlockedError())).toBe('ENDPOINT_BLOCKED');
    expect(classifyStorageError({ name: 'InvalidAccessKeyId' })).toBe('INVALID_ACCESS_KEY');
    expect(classifyStorageError({ Code: 'SignatureDoesNotMatch' })).toBe('SIGNATURE_MISMATCH');
    expect(classifyStorageError({ name: 'AccessDenied' })).toBe('ACCESS_DENIED');
    expect(classifyStorageError({ name: 'NoSuchBucket' })).toBe('BUCKET_NOT_FOUND');
    expect(classifyStorageError({ $metadata: { httpStatusCode: 403 } })).toBe('ACCESS_DENIED');
    expect(classifyStorageError({ $metadata: { httpStatusCode: 404 } })).toBe('BUCKET_NOT_FOUND');
    expect(classifyStorageError({ code: 'ENOTFOUND' })).toBe('DNS_FAILED');
    expect(classifyStorageError({ code: 'ECONNREFUSED' })).toBe('CONNECTION_FAILED');
    expect(classifyStorageError({ code: 'DEPTH_ZERO_SELF_SIGNED_CERT' })).toBe('TLS_FAILED');
    expect(classifyStorageError({ code: 'CERT_HAS_EXPIRED' })).toBe('TLS_FAILED');
    expect(classifyStorageError({ name: 'TimeoutError' })).toBe('TIMEOUT');
    expect(classifyStorageError({ cause: { code: 'ETIMEDOUT' } })).toBe('TIMEOUT');
    expect(classifyStorageError(new Error('something unexpected'))).toBe('UNKNOWN');
  });
});
