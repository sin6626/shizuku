export interface R2CorsRule {
  readonly AllowedOrigins: readonly string[];
  readonly AllowedMethods: readonly ('GET' | 'PUT' | 'HEAD' | 'POST' | 'DELETE')[];
  readonly AllowedHeaders?: readonly string[];
  readonly ExposeHeaders?: readonly string[];
  readonly MaxAgeSeconds?: number;
}

export interface R2DualBucketCorsConfig {
  readonly privateBucket: readonly R2CorsRule[];
  readonly publicBucket: readonly R2CorsRule[];
}

export interface R2CorsValidationResult {
  readonly valid: boolean;
  readonly errors: readonly string[];
}

export const MOCK_S3_ALLOWED_METHODS = 'GET, PUT, HEAD, OPTIONS';
export const MOCK_S3_ALLOWED_HEADERS = 'Content-Type, Content-Length';
export const MOCK_S3_EXPOSE_HEADERS = 'Content-Length, Content-Type, Cache-Control, ETag';
export const MOCK_S3_MAX_AGE_SECONDS = '86400';

/**
 * Generates production Cloudflare R2 CORS rules for private (direct browser PUT/GET)
 * and public (cross-origin image display + fetch-to-clipboard copy) buckets.
 */
export function buildR2CorsPolicies(options: {
  readonly siteOrigins: readonly string[];
  readonly publicAllowAnyOrigin?: boolean;
}): R2DualBucketCorsConfig {
  const normalizedOrigins = Array.from(
    new Set(
      options.siteOrigins
        .map((origin) => origin.trim().replace(/\/+$/, ''))
        .filter((origin) => origin.length > 0),
    ),
  );

  return {
    privateBucket: [
      {
        AllowedOrigins: normalizedOrigins,
        AllowedMethods: ['PUT', 'GET', 'HEAD'],
        AllowedHeaders: ['Content-Type', 'Content-Length'],
        ExposeHeaders: ['ETag', 'Content-Length', 'Content-Type'],
        MaxAgeSeconds: 3600,
      },
    ],
    publicBucket: [
      {
        AllowedOrigins:
          options.publicAllowAnyOrigin === false && normalizedOrigins.length > 0
            ? normalizedOrigins
            : ['*'],
        AllowedMethods: ['GET', 'HEAD'],
        AllowedHeaders: ['Content-Type'],
        ExposeHeaders: ['ETag', 'Content-Length', 'Content-Type', 'Cache-Control'],
        MaxAgeSeconds: 86400,
      },
    ],
  };
}

/**
 * Validates that a dual-bucket R2 CORS configuration satisfies browser presigned PUT,
 * private downloads, and public fetch-to-clipboard requirements without over-exposing private PUT.
 */
export function validateR2CorsConfig(config: R2DualBucketCorsConfig): R2CorsValidationResult {
  const errors: string[] = [];

  const privatePutRule = config.privateBucket.find(
    (rule) =>
      rule.AllowedMethods.includes('PUT') &&
      rule.AllowedMethods.includes('GET') &&
      rule.AllowedMethods.includes('HEAD'),
  );
  if (privatePutRule === undefined) {
    errors.push('Private bucket CORS must allow PUT, GET, and HEAD');
  } else {
    if (privatePutRule.AllowedOrigins.length === 0) {
      errors.push('Private bucket CORS must specify at least one explicit AllowedOrigin');
    }
    if (privatePutRule.AllowedOrigins.includes('*')) {
      errors.push('Private bucket PUT CORS must not use wildcard "*" origin');
    }
    const headersLower = new Set(
      (privatePutRule.AllowedHeaders ?? []).map((header) => header.toLowerCase()),
    );
    if (!headersLower.has('content-type') || !headersLower.has('content-length')) {
      errors.push('Private bucket CORS must allow Content-Type and Content-Length headers');
    }
  }

  const publicReadRule = config.publicBucket.find(
    (rule) => rule.AllowedMethods.includes('GET') && rule.AllowedMethods.includes('HEAD'),
  );
  if (publicReadRule === undefined) {
    errors.push('Public bucket CORS must allow GET and HEAD for browser fetch/copy');
  } else if (publicReadRule.AllowedOrigins.length === 0) {
    errors.push('Public bucket CORS must specify at least one AllowedOrigin');
  }

  const publicWrites = config.publicBucket.some(
    (rule) =>
      rule.AllowedMethods.includes('PUT') ||
      rule.AllowedMethods.includes('POST') ||
      rule.AllowedMethods.includes('DELETE'),
  );
  if (publicWrites) {
    errors.push('Public bucket CORS must be read-only (no PUT/POST/DELETE)');
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}

export function resolveMockCorsOrigin(
  requestOrigin: string | undefined,
  allowedOrigins?: readonly string[],
): string {
  if (!allowedOrigins || allowedOrigins.length === 0 || allowedOrigins.includes('*')) {
    return requestOrigin && requestOrigin.length > 0 ? requestOrigin : '*';
  }
  if (requestOrigin && allowedOrigins.includes(requestOrigin)) {
    return requestOrigin;
  }
  return allowedOrigins[0] ?? '*';
}

export function buildMockCorsHeaders(
  requestOrigin: string | undefined,
  allowedOrigins?: readonly string[],
): Record<string, string> {
  const origin = resolveMockCorsOrigin(requestOrigin, allowedOrigins);
  const headers: Record<string, string> = {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': MOCK_S3_ALLOWED_METHODS,
    'Access-Control-Allow-Headers': MOCK_S3_ALLOWED_HEADERS,
    'Access-Control-Expose-Headers': MOCK_S3_EXPOSE_HEADERS,
    'Access-Control-Max-Age': MOCK_S3_MAX_AGE_SECONDS,
  };
  if (origin !== '*') {
    headers.Vary = 'Origin';
  }
  return headers;
}
