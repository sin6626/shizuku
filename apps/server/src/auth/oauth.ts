import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

import {
  OAuthProviderSchema,
  createApiErrorResponse,
  type OAuthLoginError,
  type OAuthProvider,
} from '@shizuku/shared';
import { Hono, type Context } from 'hono';
import { deleteCookie, getSignedCookie, setSignedCookie } from 'hono/cookie';
import { z } from 'zod';

import type { OAuthConfig } from '../config.js';
import type { SqliteClient } from '../db/connection.js';
import { captureOwnerProfile, type OwnerProfile } from '../owner/service.js';
import type { StorageRouter } from '../storage/registry.js';
import { createSession, setSessionCookie } from './session.js';

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

interface ProviderSpec {
  readonly authorizeUrl: string;
  readonly tokenUrl: string;
  readonly scope: string;
  /**
   * Emails the provider says the account owns and has verified (never unverified ones), and a way
   * to read the account's name and face, asked only once the account is known to be the admin.
   */
  readonly identify: (
    accessToken: string,
    fetchImpl: FetchLike,
  ) => Promise<{ emails: string[]; profile: () => Promise<OwnerProfile> }>;
}

const STATE_COOKIE_NAME = 'shizuku_oauth';
const STATE_COOKIE_PATH = '/api/v1/auth/oauth';
const STATE_TTL_SECONDS = 600;
const PROVIDER_TIMEOUT_MS = 10_000;

/** A provider round trip went wrong; the message is safe to log (no codes, tokens or secrets). */
class OAuthFailure extends Error {
  override readonly name = 'OAuthFailure';
}

async function requestJson<S extends z.ZodTypeAny>(
  fetchImpl: FetchLike,
  url: string,
  init: RequestInit,
  schema: S,
  what: string,
): Promise<z.infer<S>> {
  let res: Response;
  try {
    res = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS) });
  } catch (err) {
    const reason = err instanceof Error ? err.name : 'unknown error';
    throw new OAuthFailure(`${what} did not complete (${reason})`, { cause: err });
  }
  if (!res.ok) {
    throw new OAuthFailure(`${what} returned HTTP ${res.status}`);
  }
  const parsed = schema.safeParse(await res.json().catch(() => undefined));
  if (!parsed.success) {
    throw new OAuthFailure(`${what} returned an unexpected body`);
  }
  return parsed.data;
}

const GitHubEmailsSchema = z.array(z.object({ email: z.string(), verified: z.boolean() }));
const GitHubUserSchema = z.object({
  login: z.string(),
  name: z.string().nullish(),
  avatar_url: z.string().nullish(),
});
const GoogleUserInfoSchema = z.object({
  email: z.string().optional(),
  email_verified: z.boolean().optional(),
  name: z.string().nullish(),
  picture: z.string().nullish(),
});

/** Blank names and addresses count as missing. */
function present(value: string | null | undefined): string | null {
  const trimmed = value?.trim() ?? '';
  return trimmed.length > 0 ? trimmed : null;
}
const TokenResponseSchema = z.object({
  access_token: z.string().min(1).optional(),
  error: z.string().optional(),
});
const StateCookieSchema = z.object({
  provider: OAuthProviderSchema,
  state: z.string(),
  verifier: z.string(),
  issuedAt: z.number(),
});

const PROVIDERS: Readonly<Record<OAuthProvider, ProviderSpec>> = {
  github: {
    authorizeUrl: 'https://github.com/login/oauth/authorize',
    tokenUrl: 'https://github.com/login/oauth/access_token',
    scope: 'user:email',
    async identify(accessToken, fetchImpl) {
      const init = {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: 'application/vnd.github+json',
          'User-Agent': 'Shizuku',
        },
      };
      const emails = await requestJson(
        fetchImpl,
        'https://api.github.com/user/emails',
        init,
        GitHubEmailsSchema,
        'email request',
      );
      return {
        emails: emails.filter((entry) => entry.verified).map((entry) => entry.email),
        async profile() {
          const user = await requestJson(
            fetchImpl,
            'https://api.github.com/user',
            init,
            GitHubUserSchema,
            'profile request',
          );
          return { name: present(user.name) ?? present(user.login), avatarUrl: present(user.avatar_url) };
        },
      };
    },
  },
  google: {
    authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: 'https://oauth2.googleapis.com/token',
    scope: 'openid email profile',
    async identify(accessToken, fetchImpl) {
      const profile = await requestJson(
        fetchImpl,
        'https://openidconnect.googleapis.com/v1/userinfo',
        { headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' } },
        GoogleUserInfoSchema,
        'profile request',
      );
      return {
        emails: profile.email_verified === true && profile.email !== undefined ? [profile.email] : [],
        profile: () =>
          Promise.resolve({ name: present(profile.name), avatarUrl: present(profile.picture) }),
      };
    },
  },
};

/** Providers with credentials, in the order the login page shows them. */
export function configuredOAuthProviders(oauth: OAuthConfig): OAuthProvider[] {
  return OAuthProviderSchema.options.filter((provider) => oauth[provider] !== null);
}

/** Provider error codes are short identifiers; anything else is not worth echoing into logs. */
function safeCode(raw: string | undefined): string {
  return raw !== undefined && /^[a-z_]{1,64}$/.test(raw) ? raw : 'unrecognised';
}

function parseJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

function sameString(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

export interface OAuthRoutesConfig {
  readonly sqlite: SqliteClient;
  /** Where the admin's face is kept: the built-in storage's public bucket. */
  readonly storage: StorageRouter;
  readonly oauth: OAuthConfig;
  readonly sessionSecret: string;
  readonly sessionTtlDays?: number;
  readonly secureCookie?: boolean;
  readonly fetchImpl?: FetchLike;
  readonly now?: () => number;
  readonly logger?: Pick<Console, 'error'>;
}

/**
 * `GET /api/v1/auth/oauth/:provider` starts an authorization-code + PKCE round trip;
 * `GET /api/v1/auth/oauth/:provider/callback` finishes it and opens an admin session
 * only for an account with a verified email on `oauth.adminEmails`.
 */
export function createOAuthRoutes(config: OAuthRoutesConfig): Hono {
  const app = new Hono();
  const now = config.now ?? (() => Date.now());
  const fetchImpl: FetchLike = config.fetchImpl ?? ((url, init) => fetch(url, init));
  const logger = config.logger ?? console;
  const secureCookie = config.secureCookie ?? process.env.NODE_ENV === 'production';
  const stateCookieOptions = {
    httpOnly: true,
    sameSite: 'Lax',
    path: STATE_COOKIE_PATH,
    secure: secureCookie,
  } as const;

  const resolveProvider = (c: Context) => {
    const parsed = OAuthProviderSchema.safeParse(c.req.param('provider'));
    if (!parsed.success) {
      return null;
    }
    const client = config.oauth[parsed.data];
    return client === null ? null : { id: parsed.data, spec: PROVIDERS[parsed.data], client };
  };
  const redirectUri = (provider: OAuthProvider) =>
    `${config.oauth.callbackBaseUrl}/api/v1/auth/oauth/${provider}/callback`;
  const notFound = (c: Context) =>
    c.json(createApiErrorResponse('NOT_FOUND', 'Sign-in provider not found'), 404);
  const backToLogin = (c: Context, error: OAuthLoginError) =>
    c.redirect(`/login?error=${error}`, 302);

  app.use('/api/v1/auth/oauth/*', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    await next();
  });

  app.get('/api/v1/auth/oauth/:provider', async (c) => {
    const provider = resolveProvider(c);
    if (provider === null) {
      return notFound(c);
    }

    const state = randomBytes(32).toString('base64url');
    const verifier = randomBytes(32).toString('base64url');
    await setSignedCookie(
      c,
      STATE_COOKIE_NAME,
      JSON.stringify({ provider: provider.id, state, verifier, issuedAt: now() }),
      config.sessionSecret,
      { ...stateCookieOptions, maxAge: STATE_TTL_SECONDS },
    );

    const authorizeUrl = new URL(provider.spec.authorizeUrl);
    authorizeUrl.search = new URLSearchParams({
      client_id: provider.client.clientId,
      redirect_uri: redirectUri(provider.id),
      response_type: 'code',
      scope: provider.spec.scope,
      state,
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
    }).toString();
    return c.redirect(authorizeUrl.toString(), 302);
  });

  app.get('/api/v1/auth/oauth/:provider/callback', async (c) => {
    const provider = resolveProvider(c);
    if (provider === null) {
      return notFound(c);
    }

    const storedState = await getSignedCookie(c, config.sessionSecret, STATE_COOKIE_NAME);
    deleteCookie(c, STATE_COOKIE_NAME, stateCookieOptions);

    const providerError = c.req.query('error');
    if (providerError === 'access_denied') {
      return backToLogin(c, 'cancelled');
    }

    let readProfile: () => Promise<OwnerProfile>;
    try {
      if (providerError !== undefined) {
        throw new OAuthFailure(`provider returned error ${safeCode(providerError)}`);
      }
      if (storedState === undefined) {
        throw new OAuthFailure('state cookie missing');
      }
      if (storedState === false) {
        throw new OAuthFailure('state cookie signature invalid');
      }
      const stored = StateCookieSchema.safeParse(parseJson(storedState));
      if (!stored.success) {
        throw new OAuthFailure('state cookie unreadable');
      }
      if (stored.data.provider !== provider.id) {
        throw new OAuthFailure('state cookie belongs to another provider');
      }
      if (now() - stored.data.issuedAt > STATE_TTL_SECONDS * 1000) {
        throw new OAuthFailure('state cookie expired');
      }
      const returnedState = c.req.query('state');
      if (returnedState === undefined || !sameString(returnedState, stored.data.state)) {
        throw new OAuthFailure('state mismatch');
      }
      const code = c.req.query('code');
      if (code === undefined || code.length === 0) {
        throw new OAuthFailure('callback carried no code');
      }

      const token = await requestJson(
        fetchImpl,
        provider.spec.tokenUrl,
        {
          method: 'POST',
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: new URLSearchParams({
            grant_type: 'authorization_code',
            code,
            redirect_uri: redirectUri(provider.id),
            client_id: provider.client.clientId,
            client_secret: provider.client.clientSecret,
            code_verifier: stored.data.verifier,
          }).toString(),
        },
        TokenResponseSchema,
        'token request',
      );
      if (token.access_token === undefined) {
        throw new OAuthFailure(`token request was refused (${safeCode(token.error)})`);
      }

      const identity = await provider.spec.identify(token.access_token, fetchImpl);
      readProfile = identity.profile;
      if (!identity.emails.some((email) => config.oauth.adminEmails.includes(email.toLowerCase()))) {
        // The address itself stays out of the log; the reason is enough to know where to look
        logger.error(`[shizuku] ${provider.id} sign-in refused: no verified email on ADMIN_EMAILS`);
        return backToLogin(c, 'denied');
      }
    } catch (err) {
      if (!(err instanceof OAuthFailure)) {
        throw err;
      }
      logger.error(`[shizuku] ${provider.id} sign-in failed: ${err.message}`);
      return backToLogin(c, 'failed');
    }

    await captureOwnerProfile(
      { sqlite: config.sqlite, storage: config.storage, fetchImpl, logger, nowMs: now() },
      provider.id,
      readProfile,
    );

    const created = createSession(config.sqlite, {
      sessionSecret: config.sessionSecret,
      ttlDays: config.sessionTtlDays,
      nowMs: now(),
    });
    setSessionCookie(c, created.rawToken, {
      maxAgeSeconds: created.maxAgeSeconds,
      secure: secureCookie,
    });
    return c.redirect('/library', 302);
  });

  return app;
}
