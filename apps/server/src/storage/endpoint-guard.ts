import dns, { type LookupAddress, type LookupOneOptions, type LookupAllOptions } from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { BlockList, isIP } from 'node:net';

export const ENDPOINT_BLOCKED_ERROR_CODE = 'ESTORAGE_ENDPOINT_BLOCKED' as const;

export class StorageEndpointBlockedError extends Error {
  readonly code = ENDPOINT_BLOCKED_ERROR_CODE;

  constructor(message = 'Storage endpoint resolves to a blocked private or link-local address') {
    super(message);
    this.name = 'StorageEndpointBlockedError';
  }
}

export function isEndpointBlockedError(err: unknown): boolean {
  const seen = new Set<unknown>();
  let current: unknown = err;
  while (typeof current === 'object' && current !== null && !seen.has(current)) {
    seen.add(current);
    if (current instanceof StorageEndpointBlockedError) {
      return true;
    }
    const record = current as { readonly code?: unknown; readonly cause?: unknown };
    if (record.code === ENDPOINT_BLOCKED_ERROR_CODE) {
      return true;
    }
    current = record.cause;
  }
  return false;
}

const LINK_LOCAL_BLOCKLIST = (() => {
  const list = new BlockList();
  // Cloud metadata & link-local addresses are ALWAYS blocked, even with allowPrivate=true.
  list.addSubnet('169.254.0.0', 16, 'ipv4');
  list.addSubnet('fe80::', 10, 'ipv6');
  return list;
})();

const PRIVATE_AND_SPECIAL_BLOCKLIST = (() => {
  const list = new BlockList();
  list.addSubnet('0.0.0.0', 8, 'ipv4');
  list.addSubnet('10.0.0.0', 8, 'ipv4');
  list.addSubnet('100.64.0.0', 10, 'ipv4');
  list.addSubnet('127.0.0.0', 8, 'ipv4');
  list.addSubnet('169.254.0.0', 16, 'ipv4');
  list.addSubnet('172.16.0.0', 12, 'ipv4');
  list.addSubnet('192.0.0.0', 24, 'ipv4');
  list.addSubnet('192.168.0.0', 16, 'ipv4');
  list.addSubnet('198.18.0.0', 15, 'ipv4');
  list.addSubnet('224.0.0.0', 4, 'ipv4');
  list.addSubnet('240.0.0.0', 4, 'ipv4');

  list.addSubnet('::', 128, 'ipv6');
  list.addSubnet('::1', 128, 'ipv6');
  list.addSubnet('64:ff9b::', 96, 'ipv6');
  list.addSubnet('fc00::', 7, 'ipv6');
  list.addSubnet('fe80::', 10, 'ipv6');
  list.addSubnet('ff00::', 8, 'ipv6');
  return list;
})();

function stripIpBracketsAndZone(raw: string): string {
  let host = raw.trim();
  if (host.startsWith('[') && host.endsWith(']')) {
    host = host.slice(1, -1);
  }
  const zoneIndex = host.indexOf('%');
  if (zoneIndex !== -1) {
    host = host.slice(0, zoneIndex);
  }
  return host;
}

export function isBlockedIpAddress(
  rawAddress: string,
  options: { readonly allowPrivate?: boolean } = {},
): boolean {
  const address = stripIpBracketsAndZone(rawAddress);
  const ipVersion = isIP(address);
  if (ipVersion === 0) {
    return false;
  }
  const family: 'ipv4' | 'ipv6' = ipVersion === 4 ? 'ipv4' : 'ipv6';
  if (LINK_LOCAL_BLOCKLIST.check(address, family)) {
    return true;
  }
  if (options.allowPrivate) {
    return false;
  }
  return PRIVATE_AND_SPECIAL_BLOCKLIST.check(address, family);
}

export type EndpointValidationResult =
  | { readonly ok: true; readonly normalizedUrl: string; readonly url: URL }
  | { readonly ok: false; readonly reason: 'ENDPOINT_INVALID' | 'ENDPOINT_BLOCKED' };

function isLocalhostName(hostname: string): boolean {
  const normalized = hostname.toLowerCase().replace(/\.+$/, '');
  return normalized === 'localhost' || normalized.endsWith('.localhost');
}

/**
 * Validates and normalizes an S3 endpoint or public base URL statically (Layer 1 SSRF defense).
 * Enforces `https:` (or `http:` when `allowPrivate=true`), rejects userinfo/query/hash,
 * removes trailing slashes, and rejects blocked IP literals or `localhost`.
 */
export function validateAndNormalizeStorageUrl(
  rawUrl: string,
  options: { readonly allowPrivate?: boolean } = {},
): EndpointValidationResult {
  const trimmed = rawUrl.trim();
  if (trimmed.length === 0 || trimmed.includes('?') || trimmed.includes('#')) {
    return { ok: false, reason: 'ENDPOINT_INVALID' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, reason: 'ENDPOINT_INVALID' };
  }

  const allowedProtocol = options.allowPrivate
    ? parsed.protocol === 'https:' || parsed.protocol === 'http:'
    : parsed.protocol === 'https:';
  if (!allowedProtocol) {
    return { ok: false, reason: 'ENDPOINT_INVALID' };
  }

  if (parsed.username !== '' || parsed.password !== '' || parsed.search !== '' || parsed.hash !== '') {
    return { ok: false, reason: 'ENDPOINT_INVALID' };
  }

  // Reject empty userinfo like `https://@example.com` where parsed.username is empty.
  const afterScheme = trimmed.slice(parsed.protocol.length + 2);
  const authority = afterScheme.split('/')[0] ?? '';
  if (authority.includes('@')) {
    return { ok: false, reason: 'ENDPOINT_INVALID' };
  }

  const hostWithoutBrackets = stripIpBracketsAndZone(parsed.hostname);
  if (hostWithoutBrackets.length === 0) {
    return { ok: false, reason: 'ENDPOINT_INVALID' };
  }

  const ipVersion = isIP(hostWithoutBrackets);
  if (ipVersion !== 0) {
    if (isBlockedIpAddress(hostWithoutBrackets, options)) {
      return { ok: false, reason: 'ENDPOINT_BLOCKED' };
    }
  } else if (!options.allowPrivate && isLocalhostName(hostWithoutBrackets)) {
    return { ok: false, reason: 'ENDPOINT_BLOCKED' };
  }

  const normalizedPathname = parsed.pathname.replace(/\/+$/, '');
  const normalizedUrl = `${parsed.origin}${normalizedPathname}`;
  return { ok: true, normalizedUrl, url: new URL(normalizedUrl) };
}

export type DnsLookupAllFn = (
  hostname: string,
  options: LookupAllOptions,
  callback: (err: NodeJS.ErrnoException | null, addresses: LookupAddress[]) => void,
) => void;

type SocketLookupFn = NonNullable<http.AgentOptions['lookup']>;

type LookupCallback = (
  err: NodeJS.ErrnoException | null,
  address: string | LookupAddress[],
  family?: number,
) => void;

/**
 * Creates a Node socket `lookup` hook (Layer 2 SSRF / DNS-rebinding defense)
 * that inspects every resolved IP address right before establishing a TCP connection.
 * Supports both single-address callbacks and `{ all: true }` callbacks (Node 24 autoSelectFamily).
 */
export function createGuardedLookup(
  options: {
    readonly allowPrivate?: boolean;
    readonly dnsLookup?: DnsLookupAllFn;
  } = {},
): SocketLookupFn {
  const allowPrivate = options.allowPrivate ?? false;
  const resolveAll: DnsLookupAllFn =
    options.dnsLookup ??
    ((hostname, lookupOpts, cb) => {
      dns.lookup(hostname, lookupOpts, cb);
    });

  const guardedLookup = (
    hostname: string,
    lookupOptionsOrCallback: number | LookupOneOptions | LookupAllOptions | LookupCallback,
    maybeCallback?: LookupCallback,
  ): void => {
    let opts: { readonly all?: boolean; readonly family?: number | string } = {};
    let callback: LookupCallback;

    if (typeof lookupOptionsOrCallback === 'function') {
      callback = lookupOptionsOrCallback;
    } else {
      callback = maybeCallback as LookupCallback;
      if (typeof lookupOptionsOrCallback === 'number') {
        opts = { family: lookupOptionsOrCallback };
      } else if (lookupOptionsOrCallback && typeof lookupOptionsOrCallback === 'object') {
        opts = lookupOptionsOrCallback;
      }
    }

    const wantsAll = opts.all === true;
    const requestedFamily =
      opts.family === 4 || opts.family === 'IPv4'
        ? 4
        : opts.family === 6 || opts.family === 'IPv6'
          ? 6
          : 0;

    const cleanHost = stripIpBracketsAndZone(hostname);
    const literalVersion = isIP(cleanHost);
    if (literalVersion !== 0) {
      if (isBlockedIpAddress(cleanHost, { allowPrivate })) {
        callback(new StorageEndpointBlockedError(), '');
        return;
      }
      if (wantsAll) {
        callback(null, [{ address: cleanHost, family: literalVersion }]);
      } else {
        callback(null, cleanHost, literalVersion);
      }
      return;
    }

    if (!allowPrivate && isLocalhostName(cleanHost)) {
      callback(new StorageEndpointBlockedError(), '');
      return;
    }

    resolveAll(cleanHost, { all: true, verbatim: true }, (err, addresses) => {
      if (err) {
        callback(err, '');
        return;
      }
      if (!Array.isArray(addresses) || addresses.length === 0) {
        const notFound = Object.assign(new Error(`getaddrinfo ENOTFOUND ${cleanHost}`), {
          code: 'ENOTFOUND',
          hostname: cleanHost,
        });
        callback(notFound, '');
        return;
      }

      // Check EVERY returned record so dual-stack responses with any private IP are rejected.
      for (const entry of addresses) {
        if (isBlockedIpAddress(entry.address, { allowPrivate })) {
          callback(new StorageEndpointBlockedError(), '');
          return;
        }
      }

      const filtered =
        requestedFamily === 0
          ? addresses
          : addresses.filter((entry) => entry.family === requestedFamily);

      if (filtered.length === 0) {
        const notFound = Object.assign(new Error(`getaddrinfo ENOTFOUND ${cleanHost}`), {
          code: 'ENOTFOUND',
          hostname: cleanHost,
        });
        callback(notFound, '');
        return;
      }

      if (wantsAll) {
        callback(null, filtered);
      } else {
        const first = filtered[0]!;
        callback(null, first.address, first.family);
      }
    });
  };

  return guardedLookup as unknown as SocketLookupFn;
}

export interface GuardedHttpAgents {
  readonly httpAgent: http.Agent;
  readonly httpsAgent: https.Agent;
  destroy(): void;
}

export function createGuardedHttpAgents(
  options: {
    readonly allowPrivate?: boolean;
    readonly dnsLookup?: DnsLookupAllFn;
    readonly keepAlive?: boolean;
    readonly timeoutMs?: number;
  } = {},
): GuardedHttpAgents {
  const lookup = createGuardedLookup({
    allowPrivate: options.allowPrivate,
    dnsLookup: options.dnsLookup,
  });
  const keepAlive = options.keepAlive ?? true;

  const httpAgent = new http.Agent({
    keepAlive,
    lookup,
    timeout: options.timeoutMs,
  });
  const httpsAgent = new https.Agent({
    keepAlive,
    lookup,
    timeout: options.timeoutMs,
  });

  return {
    httpAgent,
    httpsAgent,
    destroy() {
      httpAgent.destroy();
      httpsAgent.destroy();
    },
  };
}
