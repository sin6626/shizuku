import {
  AdminCollectionDTOSchema,
  AdminCollectionsResponseSchema,
  AdminMediaDetailResponseSchema,
  AdminMediaDTOSchema,
  AdminOwnerResponseSchema,
  ApiErrorResponseSchema,
  ApiTokensListResponseSchema,
  AuthMeResponseSchema,
  CreateApiTokenResponseSchema,
  HealthResponseSchema,
  MediaBatchResponseSchema,
  MediaCountsResponseSchema,
  MediaListResponseSchema,
  PublicCollectionDetailResponseSchema,
  PublicCollectionsResponseSchema,
  PublicMediaDetailResponseSchema,
  PublicWallResponseSchema,
  StorageProfileActivateResponseSchema,
  StorageProfileDeleteResponseSchema,
  StorageProfileMutationResponseSchema,
  StorageProfilesListResponseSchema,
  StorageTestResultSchema,
  TagsListResponseSchema,
  UploadCompleteResponseSchema,
  UploadInitResponseSchema,
  type AdminCollectionDTO,
  type AdminCollectionsResponse,
  type AdminMediaDetailResponse,
  type AdminMediaDTO,
  type AdminOwnerResponse,
  type ApiErrorCode,
  type ApiTokensListResponse,
  type AuthMeResponse,
  type CollectionCreateInput,
  type CollectionUpdateInput,
  type CreateApiTokenInput,
  type CreateApiTokenResponse,
  type HealthResponse,
  type MediaBatchRequest,
  type MediaBatchResponse,
  type MediaCountsResponse,
  type MediaListResponse,
  type MediaType,
  type MediaUpdateInput,
  type OwnerUpdateInput,
  type PublicCollectionDetailResponse,
  type PublicCollectionsResponse,
  type PublicMediaDetailResponse,
  type PublicWallResponse,
  type CreateStorageProfileInput,
  type StorageProfileActivateResponse,
  type StorageProfileDeleteResponse,
  type StorageProfileMutationResponse,
  type StorageProfilesListResponse,
  type StorageTestResult,
  type TestStorageProfileInput,
  type UpdateStorageProfileInput,
  type TagsListResponse,
  type UploadCompleteInput,
  type UploadCompleteResponse,
  type UploadInitInput,
  type UploadInitResponse,
} from '@shizuku/shared';

import { ApiClientError, formatApiErrorMessage } from './api-error';
import { markAdminAuthenticated, markAdminUnauthenticated } from './auth-store';

export { ApiClientError, formatApiErrorMessage };

export type HttpMethod = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';

export interface ResponseSchema<TResponse> {
  safeParse(input: unknown): { readonly success: true; readonly data: TResponse } | { readonly success: false };
}

export interface ApiRequestOptions<TResponse> {
  readonly method?: HttpMethod;
  readonly path: string;
  readonly params?: Record<string, string | number | boolean | undefined>;
  readonly body?: unknown;
  readonly headers?: Record<string, string>;
  readonly schema?: ResponseSchema<TResponse>;
  readonly signal?: AbortSignal;
  /** Lets the request finish after the page is gone. */
  readonly keepalive?: boolean;
}

/**
 * Maps login failures strictly by HTTP status so non-401 failures (network, 5xx, 413, 429)
 * are never misreported as an incorrect password.
 */
export function formatLoginErrorMessage(err: unknown): string {
  if (err instanceof ApiClientError) {
    if (err.status === 401) {
      return '口令不正确';
    }
    if (err.status === 429) {
      return '尝试次数过多，请稍后再试';
    }
    if (err.status === 0 || err.code === 'NETWORK_ERROR') {
      return '无法连接服务器，请检查网络后重试';
    }
    if (err.status === 413) {
      return '请求内容超出大小限制';
    }
    if (err.status >= 500) {
      return '服务暂时不可用，请稍后重试';
    }
    return '登录请求异常，请稍后重试';
  }
  return '登录失败，请稍后重试';
}

export function buildQueryUrl(
  path: string,
  params?: Record<string, string | number | boolean | undefined>,
): { readonly url: string; readonly cleanParams: Record<string, string | number | boolean> } {
  const cleanParams: Record<string, string | number | boolean> = {};
  if (!params) {
    return { url: path, cleanParams };
  }

  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined) {
      continue;
    }
    cleanParams[key] = value;
    search.set(key, String(value));
  }

  const query = search.toString();
  return {
    url: query.length > 0 ? `${path}?${query}` : path,
    cleanParams,
  };
}

const SECRET_BODY_KEYS = ['password', 'secretAccessKey'] as const;

/** What the dev console may see of a request body: never a password or a storage secret. */
export function sanitizeLoggedBody(body: unknown): unknown {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return body;
  }
  const clone: Record<string, unknown> = { ...(body as Record<string, unknown>) };
  for (const key of SECRET_BODY_KEYS) {
    if (key in clone) {
      clone[key] = '[REDACTED]';
    }
  }
  return clone;
}

function sanitizeLoggedHeaders(headers: Record<string, string>): Record<string, string> {
  const sanitized: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    sanitized[key] = key.toLowerCase() === 'authorization' ? '[REDACTED]' : value;
  }
  return sanitized;
}

function shouldLogDevApi(): boolean {
  if (typeof import.meta === 'undefined' || !import.meta.env) {
    return false;
  }
  return Boolean(import.meta.env.DEV) && import.meta.env.VITE_SILENT_API_LOG !== '1';
}

function logDevApiExchange(entry: {
  readonly statusCode: number;
  readonly method: HttpMethod;
  readonly url: string;
  readonly params: Record<string, string | number | boolean>;
  readonly headers: Record<string, string>;
  readonly body?: unknown;
  readonly response: unknown;
}): void {
  if (!shouldLogDevApi()) {
    return;
  }
  const fullUrl =
    typeof window !== 'undefined' && entry.url.startsWith('/')
      ? `${window.location.origin}${entry.url}`
      : entry.url;
  console.debug('[shizuku:api]', {
    statusCode: entry.statusCode,
    method: entry.method,
    url: fullUrl,
    params: entry.params,
    headers: sanitizeLoggedHeaders(entry.headers),
    ...(entry.body !== undefined ? { body: sanitizeLoggedBody(entry.body) } : {}),
    response: entry.response,
  });
}

export async function apiRequest<TResponse>(
  options: ApiRequestOptions<TResponse>,
): Promise<TResponse> {
  const method: HttpMethod = options.method ?? 'GET';
  const { url, cleanParams } = buildQueryUrl(options.path, options.params);
  const requestHeaders: Record<string, string> = {
    Accept: 'application/json',
    ...options.headers,
  };

  let serializedBody: string | undefined;
  if (options.body !== undefined) {
    requestHeaders['Content-Type'] = requestHeaders['Content-Type'] ?? 'application/json';
    serializedBody = JSON.stringify(options.body);
  }

  let res: Response;
  try {
    res = await fetch(url, {
      method,
      headers: requestHeaders,
      body: serializedBody,
      credentials: 'same-origin',
      signal: options.signal,
      keepalive: options.keepalive,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Network request failed';
    throw new ApiClientError(0, 'NETWORK_ERROR', message);
  }

  let parsedBody: unknown = null;
  const contentType = res.headers.get('content-type') ?? '';
  if (contentType.includes('application/json')) {
    try {
      parsedBody = await res.json();
    } catch {
      parsedBody = null;
    }
  }

  logDevApiExchange({
    statusCode: res.status,
    method,
    url,
    params: cleanParams,
    headers: requestHeaders,
    body: options.body,
    response: parsedBody,
  });

  if (!res.ok) {
    if (res.status === 401 && options.path !== '/api/v1/auth/login') {
      markAdminUnauthenticated();
    }
    const apiErr = ApiErrorResponseSchema.safeParse(parsedBody);
    if (apiErr.success) {
      throw new ApiClientError(
        res.status,
        apiErr.data.error.code,
        apiErr.data.error.message,
        apiErr.data.error.details,
      );
    }
    throw new ApiClientError(res.status, 'INTERNAL_ERROR', `HTTP ${res.status}`);
  }

  if (options.schema) {
    const validated = options.schema.safeParse(parsedBody);
    if (!validated.success) {
      throw new ApiClientError(res.status, 'INVALID_RESPONSE', 'Unexpected API response shape');
    }
    return validated.data;
  }

  return parsedBody as TResponse;
}

const AdminCollectionEnvelopeSchema: ResponseSchema<{
  readonly collection: AdminCollectionDTO;
}> = {
  safeParse(input: unknown) {
    if (typeof input !== 'object' || input === null || !('collection' in input)) {
      return { success: false };
    }
    const parsed = AdminCollectionDTOSchema.safeParse(
      (input as { readonly collection: unknown }).collection,
    );
    return parsed.success ? { success: true, data: { collection: parsed.data } } : { success: false };
  },
};

const AdminMediaEnvelopeSchema: ResponseSchema<{
  readonly media: AdminMediaDTO;
}> = {
  safeParse(input: unknown) {
    if (typeof input !== 'object' || input === null || !('media' in input)) {
      return { success: false };
    }
    const parsed = AdminMediaDTOSchema.safeParse((input as { readonly media: unknown }).media);
    return parsed.success ? { success: true, data: { media: parsed.data } } : { success: false };
  },
};

export interface DeleteMediaResponse {
  readonly id: string;
  readonly deleted: true;
  readonly permanent: boolean;
  readonly deletedAt?: number;
}

export interface DeleteCollectionResponse {
  readonly id: string;
  readonly deleted: true;
}

export interface RevokedApiTokenResponse {
  readonly id: string;
  readonly revokedAt: number;
}

const RevokedApiTokenResponseSchema: ResponseSchema<RevokedApiTokenResponse> = {
  safeParse(input: unknown) {
    if (typeof input !== 'object' || input === null) {
      return { success: false };
    }
    const record = input as { readonly id?: unknown; readonly revokedAt?: unknown };
    if (typeof record.id === 'string' && typeof record.revokedAt === 'number') {
      return { success: true, data: { id: record.id, revokedAt: record.revokedAt } };
    }
    return { success: false };
  },
};

export const apiClient = {
  public: {
    health(signal?: AbortSignal): Promise<HealthResponse> {
      return apiRequest({ path: '/api/health', schema: HealthResponseSchema, signal });
    },
    collections(signal?: AbortSignal): Promise<PublicCollectionsResponse> {
      return apiRequest({
        path: '/api/v1/public/collections',
        schema: PublicCollectionsResponseSchema,
        signal,
      });
    },
    wall(
      params?: { q?: string; tag?: string; cursor?: string; limit?: number },
      signal?: AbortSignal,
    ): Promise<PublicWallResponse> {
      return apiRequest({
        path: '/api/v1/public/wall',
        params,
        schema: PublicWallResponseSchema,
        signal,
      });
    },
    collectionDetail(
      slug: string,
      params?: { q?: string; tag?: string; cursor?: string; limit?: number },
      signal?: AbortSignal,
    ): Promise<PublicCollectionDetailResponse> {
      return apiRequest({
        path: `/api/v1/public/collections/${encodeURIComponent(slug)}`,
        params,
        schema: PublicCollectionDetailResponseSchema,
        signal,
      });
    },
    mediaDetail(id: string, signal?: AbortSignal): Promise<PublicMediaDetailResponse> {
      return apiRequest({
        path: `/api/v1/public/media/${encodeURIComponent(id)}`,
        schema: PublicMediaDetailResponseSchema,
        signal,
      });
    },
  },
  auth: {
    async me(signal?: AbortSignal): Promise<AuthMeResponse> {
      const res = await apiRequest({ path: '/api/v1/auth/me', schema: AuthMeResponseSchema, signal });
      if (res.authenticated) {
        markAdminAuthenticated();
      } else {
        markAdminUnauthenticated();
      }
      return res;
    },
    async login(password: string, signal?: AbortSignal): Promise<AuthMeResponse> {
      const res = await apiRequest({
        method: 'POST',
        path: '/api/v1/auth/login',
        body: { password },
        schema: AuthMeResponseSchema,
        signal,
      });
      if (res.authenticated) {
        markAdminAuthenticated();
      }
      return res;
    },
    async logout(signal?: AbortSignal): Promise<AuthMeResponse> {
      const res = await apiRequest({
        method: 'POST',
        path: '/api/v1/auth/logout',
        schema: AuthMeResponseSchema,
        signal,
      });
      markAdminUnauthenticated();
      return res;
    },
  },
  library: {
    counts(signal?: AbortSignal): Promise<MediaCountsResponse> {
      return apiRequest({
        path: '/api/v1/media/counts',
        schema: MediaCountsResponseSchema,
        signal,
      });
    },
    media(
      params?: {
        q?: string;
        collection?: string;
        tag?: string;
        mediaType?: MediaType;
        visibility?: 'private' | 'public';
        unorganized?: boolean;
        trash?: 'exclude' | 'only' | 'include';
        cursor?: string;
        limit?: number;
      },
      signal?: AbortSignal,
    ): Promise<MediaListResponse> {
      return apiRequest({
        path: '/api/v1/media',
        params,
        schema: MediaListResponseSchema,
        signal,
      });
    },
    mediaDetail(id: string, signal?: AbortSignal): Promise<AdminMediaDetailResponse> {
      return apiRequest({
        path: `/api/v1/media/${encodeURIComponent(id)}`,
        schema: AdminMediaDetailResponseSchema,
        signal,
      });
    },
    updateMedia(
      id: string,
      input: MediaUpdateInput,
      signal?: AbortSignal,
    ): Promise<AdminMediaDetailResponse> {
      return apiRequest({
        method: 'PATCH',
        path: `/api/v1/media/${encodeURIComponent(id)}`,
        body: input,
        schema: AdminMediaDetailResponseSchema,
        signal,
        keepalive: true,
      });
    },
    deleteMedia(
      id: string,
      options?: { readonly permanent?: boolean },
      signal?: AbortSignal,
    ): Promise<DeleteMediaResponse> {
      return apiRequest({
        method: 'DELETE',
        path: `/api/v1/media/${encodeURIComponent(id)}`,
        params: options?.permanent ? { permanent: true } : undefined,
        signal,
      });
    },
    restoreMedia(
      id: string,
      signal?: AbortSignal,
    ): Promise<{ readonly media: AdminMediaDTO }> {
      return apiRequest({
        method: 'POST',
        path: `/api/v1/media/${encodeURIComponent(id)}/restore`,
        schema: AdminMediaEnvelopeSchema,
        signal,
      });
    },
    batchMedia(input: MediaBatchRequest, signal?: AbortSignal): Promise<MediaBatchResponse> {
      return apiRequest({
        method: 'POST',
        path: '/api/v1/media/batch',
        body: input,
        schema: MediaBatchResponseSchema,
        signal,
      });
    },
    collections(signal?: AbortSignal): Promise<AdminCollectionsResponse> {
      return apiRequest({
        path: '/api/v1/collections',
        schema: AdminCollectionsResponseSchema,
        signal,
      });
    },
    createCollection(
      input: Partial<CollectionCreateInput> & { readonly name: string },
      signal?: AbortSignal,
    ): Promise<{ readonly collection: AdminCollectionDTO }> {
      return apiRequest({
        method: 'POST',
        path: '/api/v1/collections',
        body: input,
        schema: AdminCollectionEnvelopeSchema,
        signal,
      });
    },
    updateCollection(
      id: string,
      input: CollectionUpdateInput,
      signal?: AbortSignal,
    ): Promise<{ readonly collection: AdminCollectionDTO }> {
      return apiRequest({
        method: 'PATCH',
        path: `/api/v1/collections/${encodeURIComponent(id)}`,
        body: input,
        schema: AdminCollectionEnvelopeSchema,
        signal,
      });
    },
    deleteCollection(id: string, signal?: AbortSignal): Promise<DeleteCollectionResponse> {
      return apiRequest({
        method: 'DELETE',
        path: `/api/v1/collections/${encodeURIComponent(id)}`,
        signal,
      });
    },
    tags(signal?: AbortSignal): Promise<TagsListResponse> {
      return apiRequest({
        path: '/api/v1/tags',
        schema: TagsListResponseSchema,
        signal,
      });
    },
    uploadsInit(input: UploadInitInput, signal?: AbortSignal): Promise<UploadInitResponse> {
      return apiRequest({
        method: 'POST',
        path: '/api/v1/uploads/init',
        body: input,
        schema: UploadInitResponseSchema,
        signal,
      });
    },
    uploadsComplete(
      input: UploadCompleteInput,
      signal?: AbortSignal,
    ): Promise<UploadCompleteResponse> {
      return apiRequest({
        method: 'POST',
        path: '/api/v1/uploads/complete',
        body: input,
        schema: UploadCompleteResponseSchema,
        signal,
      });
    },
    tokens(signal?: AbortSignal): Promise<ApiTokensListResponse> {
      return apiRequest({
        path: '/api/v1/tokens',
        schema: ApiTokensListResponseSchema,
        signal,
      });
    },
    createToken(
      input: CreateApiTokenInput,
      signal?: AbortSignal,
    ): Promise<CreateApiTokenResponse> {
      return apiRequest({
        method: 'POST',
        path: '/api/v1/tokens',
        body: input,
        schema: CreateApiTokenResponseSchema,
        signal,
      });
    },
    revokeToken(id: string, signal?: AbortSignal): Promise<RevokedApiTokenResponse> {
      return apiRequest({
        method: 'DELETE',
        path: `/api/v1/tokens/${encodeURIComponent(id)}`,
        schema: RevokedApiTokenResponseSchema,
        signal,
      });
    },
    owner(signal?: AbortSignal): Promise<AdminOwnerResponse> {
      return apiRequest({ path: '/api/v1/owner', schema: AdminOwnerResponseSchema, signal });
    },
    updateOwner(input: OwnerUpdateInput): Promise<AdminOwnerResponse> {
      return apiRequest({
        method: 'PATCH',
        path: '/api/v1/owner',
        body: input,
        schema: AdminOwnerResponseSchema,
      });
    },
    storage: {
      list(signal?: AbortSignal): Promise<StorageProfilesListResponse> {
        return apiRequest({
          path: '/api/v1/storage/profiles',
          schema: StorageProfilesListResponseSchema,
          signal,
        });
      },
      create(input: CreateStorageProfileInput): Promise<StorageProfileMutationResponse> {
        return apiRequest({
          method: 'POST',
          path: '/api/v1/storage/profiles',
          body: input,
          schema: StorageProfileMutationResponseSchema,
        });
      },
      update(id: string, input: UpdateStorageProfileInput): Promise<StorageProfileMutationResponse> {
        return apiRequest({
          method: 'PATCH',
          path: `/api/v1/storage/profiles/${encodeURIComponent(id)}`,
          body: input,
          schema: StorageProfileMutationResponseSchema,
        });
      },
      remove(id: string): Promise<StorageProfileDeleteResponse> {
        return apiRequest({
          method: 'DELETE',
          path: `/api/v1/storage/profiles/${encodeURIComponent(id)}`,
          schema: StorageProfileDeleteResponseSchema,
        });
      },
      activate(id: string): Promise<StorageProfileActivateResponse> {
        return apiRequest({
          method: 'POST',
          path: `/api/v1/storage/profiles/${encodeURIComponent(id)}/activate`,
          schema: StorageProfileActivateResponseSchema,
        });
      },
      testSaved(id: string): Promise<StorageTestResult> {
        return apiRequest({
          method: 'POST',
          path: `/api/v1/storage/profiles/${encodeURIComponent(id)}/test`,
          schema: StorageTestResultSchema,
        });
      },
      testDraft(input: TestStorageProfileInput): Promise<StorageTestResult> {
        return apiRequest({
          method: 'POST',
          path: '/api/v1/storage/test',
          body: input,
          schema: StorageTestResultSchema,
        });
      },
    },
  },
};
