import type { Context } from 'hono';

export interface LoginRateLimitConfig {
  readonly maxAttempts?: number;
  readonly windowMs?: number;
  readonly maxTrackedKeys?: number;
  readonly now?: () => number;
}

export interface RateLimitCheckResult {
  readonly allowed: boolean;
  readonly remaining: number;
  readonly retryAfterSeconds: number;
}

interface AttemptBucket {
  count: number;
  resetAt: number;
}

const DEFAULT_MAX_ATTEMPTS = 10;
const DEFAULT_WINDOW_MS = 15 * 60 * 1000;
const DEFAULT_MAX_TRACKED_KEYS = 10_000;

export class LoginRateLimiter {
  private readonly maxAttempts: number;
  private readonly windowMs: number;
  private readonly maxTrackedKeys: number;
  private readonly now: () => number;
  private readonly buckets = new Map<string, AttemptBucket>();

  constructor(config: LoginRateLimitConfig = {}) {
    this.maxAttempts = config.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
    this.windowMs = config.windowMs ?? DEFAULT_WINDOW_MS;
    this.maxTrackedKeys = config.maxTrackedKeys ?? DEFAULT_MAX_TRACKED_KEYS;
    this.now = config.now ?? (() => Date.now());
  }

  private pruneExpired(currentMs: number): void {
    for (const [key, bucket] of this.buckets) {
      if (bucket.resetAt <= currentMs) {
        this.buckets.delete(key);
      }
    }
  }

  private evictIfFull(currentMs: number): void {
    if (this.buckets.size < this.maxTrackedKeys) {
      return;
    }
    this.pruneExpired(currentMs);
    if (this.buckets.size >= this.maxTrackedKeys) {
      const oldestKey = this.buckets.keys().next().value;
      if (oldestKey !== undefined) {
        this.buckets.delete(oldestKey);
      }
    }
  }

  check(key: string): RateLimitCheckResult {
    const currentMs = this.now();
    const existing = this.buckets.get(key);
    if (existing === undefined || existing.resetAt <= currentMs) {
      if (existing !== undefined) {
        this.buckets.delete(key);
      }
      return {
        allowed: true,
        remaining: this.maxAttempts,
        retryAfterSeconds: 0,
      };
    }

    if (existing.count >= this.maxAttempts) {
      const retryAfterSeconds = Math.max(1, Math.ceil((existing.resetAt - currentMs) / 1000));
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds,
      };
    }

    return {
      allowed: true,
      remaining: Math.max(0, this.maxAttempts - existing.count),
      retryAfterSeconds: 0,
    };
  }

  /**
   * Synchronously checks and atomically reserves one attempt slot prior to async password
   * verification so concurrent requests cannot race past `maxAttempts`.
   */
  consume(key: string): RateLimitCheckResult {
    const currentMs = this.now();
    const existing = this.buckets.get(key);

    if (existing === undefined || existing.resetAt <= currentMs) {
      if (existing !== undefined) {
        this.buckets.delete(key);
      }
      this.evictIfFull(currentMs);
      const resetAt = currentMs + this.windowMs;
      if (this.maxAttempts <= 0) {
        return {
          allowed: false,
          remaining: 0,
          retryAfterSeconds: Math.max(1, Math.ceil(this.windowMs / 1000)),
        };
      }
      this.buckets.set(key, { count: 1, resetAt });
      const remaining = Math.max(0, this.maxAttempts - 1);
      return {
        allowed: true,
        remaining,
        retryAfterSeconds:
          remaining === 0 ? Math.max(1, Math.ceil((resetAt - currentMs) / 1000)) : 0,
      };
    }

    if (existing.count >= this.maxAttempts) {
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds: Math.max(1, Math.ceil((existing.resetAt - currentMs) / 1000)),
      };
    }

    existing.count += 1;
    const remaining = Math.max(0, this.maxAttempts - existing.count);
    return {
      allowed: true,
      remaining,
      retryAfterSeconds:
        remaining === 0 ? Math.max(1, Math.ceil((existing.resetAt - currentMs) / 1000)) : 0,
    };
  }

  recordFailure(key: string): RateLimitCheckResult {
    const currentMs = this.now();
    const existing = this.buckets.get(key);

    if (existing === undefined || existing.resetAt <= currentMs) {
      this.evictIfFull(currentMs);
      const bucket: AttemptBucket = { count: 1, resetAt: currentMs + this.windowMs };
      this.buckets.set(key, bucket);
      const allowed = bucket.count < this.maxAttempts;
      return {
        allowed,
        remaining: Math.max(0, this.maxAttempts - bucket.count),
        retryAfterSeconds: allowed
          ? 0
          : Math.max(1, Math.ceil((bucket.resetAt - currentMs) / 1000)),
      };
    }

    existing.count += 1;
    const blocked = existing.count >= this.maxAttempts;
    return {
      allowed: !blocked,
      remaining: Math.max(0, this.maxAttempts - existing.count),
      retryAfterSeconds: blocked
        ? Math.max(1, Math.ceil((existing.resetAt - currentMs) / 1000))
        : 0,
    };
  }

  reset(key: string): void {
    this.buckets.delete(key);
  }
}

export function resolveClientIp(
  c: Context,
  options: { readonly trustProxy?: boolean } = {},
): string {
  if (options.trustProxy === true) {
    const cfIp = c.req.header('cf-connecting-ip')?.trim();
    if (cfIp) {
      return cfIp;
    }
    const xff = c.req.header('x-forwarded-for');
    if (xff) {
      const first = xff.split(',')[0]?.trim();
      if (first) {
        return first;
      }
    }
  }

  const incoming = (c.env as { readonly incoming?: { readonly socket?: { readonly remoteAddress?: string } } } | undefined)
    ?.incoming;
  const remoteAddress = incoming?.socket?.remoteAddress?.trim();
  if (remoteAddress) {
    return remoteAddress;
  }

  return 'direct-client';
}
