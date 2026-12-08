import http from 'node:http';
import type { AddressInfo } from 'node:net';

import { afterEach, describe, expect, it } from 'vitest';

import {
  ENDPOINT_BLOCKED_ERROR_CODE,
  createGuardedHttpAgents,
  createGuardedLookup,
  isBlockedIpAddress,
  isEndpointBlockedError,
  validateAndNormalizeStorageUrl,
  type DnsLookupAllFn,
} from '../endpoint-guard.js';

describe('storage/endpoint-guard SSRF static validation and socket lookup guard', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      if (fn) {
        await fn();
      }
    }
  });

  it.each([
    'https://127.0.0.1',
    'https://127.0.0.1:9000',
    'https://10.0.0.5',
    'https://172.16.0.1',
    'https://192.168.1.1',
    'https://169.254.169.254',
    'https://100.64.0.1',
    'https://[::1]',
    'https://[fe80::1]',
    'https://[::ffff:127.0.0.1]',
    'https://[fd00::1]',
    'https://localhost',
    'https://sub.localhost',
    'https://localhost.',
  ])('blocks private, loopback, link-local, or localhost endpoint %s by default', (rawUrl) => {
    const result = validateAndNormalizeStorageUrl(rawUrl, { allowPrivate: false });
    expect(result).toEqual({ ok: false, reason: 'ENDPOINT_BLOCKED' });
  });

  it('rejects http://, userinfo, query, hash, and non-URLs statically by default', () => {
    const invalidUrls = [
      'http://s3.example.com',
      'https://user:pass@s3.example.com',
      'https://@s3.example.com',
      'https://s3.example.com?foo=bar',
      'https://s3.example.com?',
      'https://s3.example.com#frag',
      'https://s3.example.com#',
      'ftp://s3.example.com',
      'not-a-url',
      '',
    ];

    for (const rawUrl of invalidUrls) {
      expect(validateAndNormalizeStorageUrl(rawUrl, { allowPrivate: false })).toEqual({
        ok: false,
        reason: 'ENDPOINT_INVALID',
      });
    }
  });

  it('normalizes valid public https endpoints by stripping trailing slashes', () => {
    const res1 = validateAndNormalizeStorageUrl('  https://acc.r2.cloudflarestorage.com///  ');
    expect(res1.ok).toBe(true);
    if (res1.ok) {
      expect(res1.normalizedUrl).toBe('https://acc.r2.cloudflarestorage.com');
    }

    const res2 = validateAndNormalizeStorageUrl('https://cdn.example.com/media/');
    expect(res2.ok).toBe(true);
    if (res2.ok) {
      expect(res2.normalizedUrl).toBe('https://cdn.example.com/media');
    }
  });

  it('allows http://127.0.0.1 when allowPrivate=true, while still blocking 169.254.169.254 and fe80::1', () => {
    const allowed = validateAndNormalizeStorageUrl('http://127.0.0.1:4192/', {
      allowPrivate: true,
    });
    expect(allowed.ok).toBe(true);
    if (allowed.ok) {
      expect(allowed.normalizedUrl).toBe('http://127.0.0.1:4192');
    }

    expect(
      validateAndNormalizeStorageUrl('http://169.254.169.254/latest/meta-data', {
        allowPrivate: true,
      }),
    ).toEqual({ ok: false, reason: 'ENDPOINT_BLOCKED' });

    expect(
      validateAndNormalizeStorageUrl('https://[fe80::1]', { allowPrivate: true }),
    ).toEqual({ ok: false, reason: 'ENDPOINT_BLOCKED' });

    expect(isBlockedIpAddress('::ffff:169.254.169.254', { allowPrivate: true })).toBe(true);
    expect(isBlockedIpAddress('127.0.0.1', { allowPrivate: true })).toBe(false);
  });

  it('blocks DNS rebinding at connect time and supports both all:true and single-address lookup callback forms', async () => {
    let requestCount = 0;
    const server = http.createServer((_req, res) => {
      requestCount += 1;
      res.writeHead(200);
      res.end('ok');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;
    cleanups.push(async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    });

    // Fake DNS that resolves a public-looking hostname to 127.0.0.1 (DNS rebinding simulation).
    const rebindDns: DnsLookupAllFn = (_host, _opts, cb) => {
      cb(null, [{ address: '127.0.0.1', family: 4 }]);
    };

    // 1. Direct lookup check for single-address callback form
    const guardedLookup = createGuardedLookup({ allowPrivate: false, dnsLookup: rebindDns });
    const singleErr = await new Promise<NodeJS.ErrnoException | null>((resolve) => {
      (guardedLookup as unknown as (
        host: string,
        opts: { family?: number },
        cb: (err: NodeJS.ErrnoException | null, address?: string, family?: number) => void,
      ) => void)('rebind.example.com', {}, (err) => resolve(err));
    });
    expect(singleErr).not.toBeNull();
    expect(singleErr?.code).toBe(ENDPOINT_BLOCKED_ERROR_CODE);
    expect(isEndpointBlockedError(singleErr)).toBe(true);

    // 2. Direct lookup check for { all: true } callback form (Node 24 autoSelectFamily)
    const allErr = await new Promise<NodeJS.ErrnoException | null>((resolve) => {
      (guardedLookup as unknown as (
        host: string,
        opts: { all: true },
        cb: (err: NodeJS.ErrnoException | null, addresses?: unknown) => void,
      ) => void)('rebind.example.com', { all: true }, (err) => resolve(err));
    });
    expect(allErr).not.toBeNull();
    expect(allErr?.code).toBe(ENDPOINT_BLOCKED_ERROR_CODE);

    // 3. Safe public DNS resolves cleanly under both callback forms
    const publicDns: DnsLookupAllFn = (_host, _opts, cb) => {
      cb(null, [
        { address: '93.184.216.34', family: 4 },
        { address: '2606:2800:220:1:248:1893:25c8:1946', family: 6 },
      ]);
    };
    const safeLookup = createGuardedLookup({ allowPrivate: false, dnsLookup: publicDns });

    const singleSafe = await new Promise<{ address: string; family: number }>((resolve, reject) => {
      (safeLookup as unknown as (
        host: string,
        opts: Record<string, never>,
        cb: (err: NodeJS.ErrnoException | null, address: string, family: number) => void,
      ) => void)('public.example.com', {}, (err, address, family) => {
        if (err) reject(err);
        else resolve({ address, family });
      });
    });
    expect(singleSafe).toEqual({ address: '93.184.216.34', family: 4 });

    const allSafe = await new Promise<Array<{ address: string; family: number }>>(
      (resolve, reject) => {
        (safeLookup as unknown as (
          host: string,
          opts: { all: true },
          cb: (
            err: NodeJS.ErrnoException | null,
            addresses: Array<{ address: string; family: number }>,
          ) => void,
        ) => void)('public.example.com', { all: true }, (err, addresses) => {
          if (err) reject(err);
          else resolve(addresses);
        });
      },
    );
    expect(allSafe).toHaveLength(2);
    expect(allSafe[0]?.address).toBe('93.184.216.34');

    // 4. Actual http.request using createGuardedHttpAgents refuses connection before hitting server
    const agents = createGuardedHttpAgents({
      allowPrivate: false,
      dnsLookup: rebindDns,
      keepAlive: false,
    });
    cleanups.push(async () => agents.destroy());

    const reqErr = await new Promise<unknown>((resolve) => {
      const req = http.request(
        {
          hostname: 'rebind.example.com',
          port,
          path: '/',
          method: 'GET',
          agent: agents.httpAgent,
        },
        () => resolve(null),
      );
      req.on('error', (err) => resolve(err));
      req.end();
    });

    expect(isEndpointBlockedError(reqErr)).toBe(true);
    expect(requestCount).toBe(0);

    // 5. Dual-stack response with 1 public + 1 metadata IP is rejected even when allowPrivate=true
    const mixedMetadataDns: DnsLookupAllFn = (_host, _opts, cb) => {
      cb(null, [
        { address: '127.0.0.1', family: 4 },
        { address: '169.254.169.254', family: 4 },
      ]);
    };
    const allowPrivateAgents = createGuardedHttpAgents({
      allowPrivate: true,
      dnsLookup: mixedMetadataDns,
      keepAlive: false,
    });
    cleanups.push(async () => allowPrivateAgents.destroy());

    const metaErr = await new Promise<unknown>((resolve) => {
      const req = http.request(
        {
          hostname: 'meta.example.com',
          port,
          path: '/',
          method: 'GET',
          agent: allowPrivateAgents.httpAgent,
        },
        () => resolve(null),
      );
      req.on('error', (err) => resolve(err));
      req.end();
    });
    expect(isEndpointBlockedError(metaErr)).toBe(true);
    expect(requestCount).toBe(0);
  });
});
