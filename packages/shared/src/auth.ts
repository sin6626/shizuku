import { z } from 'zod';

export const TokenScopeSchema = z.enum(['read', 'write', 'admin']);
export type TokenScope = z.infer<typeof TokenScopeSchema>;

export const ApiTokenScopeSchema = z.enum(['read', 'write']);
export type ApiTokenScope = z.infer<typeof ApiTokenScopeSchema>;

export const LoginInputSchema = z
  .object({
    password: z.string().min(1).max(256),
  })
  .strict();
export type LoginInput = z.infer<typeof LoginInputSchema>;

/** Third-party accounts the owner can sign in with. */
export const OAuthProviderSchema = z.enum(['github', 'google']);
export type OAuthProvider = z.infer<typeof OAuthProviderSchema>;

/**
 * Why an OAuth sign-in came back to `/login?error=<reason>` instead of the library:
 * `denied` the account has no verified email on the admin list, `cancelled` the person
 * declined on the provider's page, `failed` anything else (expired state, provider error).
 */
export const OAuthLoginErrorSchema = z.enum(['denied', 'cancelled', 'failed']);
export type OAuthLoginError = z.infer<typeof OAuthLoginErrorSchema>;

export const AuthMeResponseSchema = z
  .object({
    authenticated: z.boolean(),
    scopes: z.array(TokenScopeSchema).optional(),
    expiresAt: z.number().int().positive().optional(),
    /** Providers the server is configured for; the login page offers exactly these. */
    providers: z.array(OAuthProviderSchema).optional(),
  })
  .strict();
export type AuthMeResponse = z.infer<typeof AuthMeResponseSchema>;

export const ApiTokenSummarySchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1).max(120),
    tokenPrefix: z.string().min(1).max(32),
    scopes: z.array(ApiTokenScopeSchema).min(1),
    lastUsedAt: z.number().int().nonnegative().nullable(),
    createdAt: z.number().int().nonnegative(),
    revokedAt: z.number().int().nonnegative().nullable(),
  })
  .strict();
export type ApiTokenSummary = z.infer<typeof ApiTokenSummarySchema>;

export const ApiTokensListResponseSchema = z
  .object({
    items: z.array(ApiTokenSummarySchema),
  })
  .strict();
export type ApiTokensListResponse = z.infer<typeof ApiTokensListResponseSchema>;

export const CreateApiTokenInputSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    scopes: z
      .array(ApiTokenScopeSchema)
      .min(1)
      .refine((scopes) => new Set(scopes).size === scopes.length, 'Duplicate scopes are not allowed'),
  })
  .strict();
export type CreateApiTokenInput = z.infer<typeof CreateApiTokenInputSchema>;

export const CreateApiTokenResponseSchema = z
  .object({
    token: ApiTokenSummarySchema,
    plainToken: z.string().min(1),
  })
  .strict();
export type CreateApiTokenResponse = z.infer<typeof CreateApiTokenResponseSchema>;

export const HealthResponseSchema = z
  .object({
    ok: z.boolean(),
    db: z.enum(['ok', 'error']),
    storage: z.enum(['ok', 'error']),
    version: z.string().min(1),
  })
  .strict();
export type HealthResponse = z.infer<typeof HealthResponseSchema>;
