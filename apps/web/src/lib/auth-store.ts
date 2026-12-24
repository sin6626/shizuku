import { formatApiErrorMessage } from './api-error';
import { clearLibraryCache } from './library-cache';
import { clearLibraryMetaCache } from './library-meta-cache';
import { clearSettingsCache } from './settings-cache';

export type AdminAuthStatus =
  | 'unknown'
  | 'checking'
  | 'authenticated'
  | 'unauthenticated'
  | 'error';

export interface AdminAuthSnapshot {
  readonly status: AdminAuthStatus;
  readonly errorMessage: string | null;
}

type AuthListener = () => void;

let snapshot: AdminAuthSnapshot = { status: 'unknown', errorMessage: null };
let inFlightCheck: Promise<AdminAuthSnapshot> | null = null;
const listeners = new Set<AuthListener>();

function emit(next: AdminAuthSnapshot): void {
  if (snapshot.status === next.status && snapshot.errorMessage === next.errorMessage) {
    return;
  }
  snapshot = next;
  for (const listener of listeners) {
    listener();
  }
}

export function getAdminAuthSnapshot(): AdminAuthSnapshot {
  return snapshot;
}

export function subscribeAdminAuth(listener: AuthListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function markAdminAuthenticated(): void {
  emit({ status: 'authenticated', errorMessage: null });
}

export function markAdminUnauthenticated(): void {
  inFlightCheck = null;
  clearLibraryCache();
  clearLibraryMetaCache();
  clearSettingsCache();
  emit({ status: 'unauthenticated', errorMessage: null });
}

/**
 * Deduplicated session probe shared across all /library/* routes.
 * Once authenticated, subsequent route switches resolve synchronously with zero network calls
 * until logout or any 401 response resets the store.
 */
export function ensureAdminAuth(
  fetchMe: () => Promise<{ readonly authenticated: boolean }>,
  options: { readonly force?: boolean } = {},
): Promise<AdminAuthSnapshot> {
  if (!options.force && snapshot.status === 'authenticated') {
    return Promise.resolve(snapshot);
  }
  if (!options.force && inFlightCheck !== null) {
    return inFlightCheck;
  }

  emit({ status: 'checking', errorMessage: null });
  const request = fetchMe()
    .then((res): AdminAuthSnapshot => {
      if (res.authenticated) {
        markAdminAuthenticated();
      } else {
        markAdminUnauthenticated();
      }
      return snapshot;
    })
    .catch((err: unknown): AdminAuthSnapshot => {
      const status =
        typeof err === 'object' && err !== null && 'status' in err
          ? (err as { readonly status?: unknown }).status
          : undefined;
      if (status === 401) {
        markAdminUnauthenticated();
        return snapshot;
      }
      emit({
        status: 'error',
        errorMessage: formatApiErrorMessage(err, '无法校验登录状态，请稍后重试'),
      });
      return snapshot;
    })
    .finally(() => {
      if (inFlightCheck === request) {
        inFlightCheck = null;
      }
    });

  inFlightCheck = request;
  return request;
}

export function resetAdminAuthStoreForTest(): void {
  inFlightCheck = null;
  snapshot = { status: 'unknown', errorMessage: null };
  for (const listener of listeners) {
    listener();
  }
}
