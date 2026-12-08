import type { ApiTokenSummary, StorageProfilesListResponse } from '@shizuku/shared';

import { apiClient } from './api';

/**
 * The last answers the settings page got. Coming back shows them at once while fresh ones load,
 * so the sections never open empty and then jump when the server answers.
 */
export const settingsCache: {
  storage: StorageProfilesListResponse | null;
  tokens: ApiTokenSummary[] | null;
} = { storage: null, tokens: null };

let warming = false;

/** The pointer or focus is on its way to 设置: ask now, the answer usually lands before the click. */
export function warmSettings(): void {
  if (warming || (settingsCache.storage && settingsCache.tokens)) {
    return;
  }
  warming = true;
  Promise.all([apiClient.library.storage.list(), apiClient.library.tokens()])
    .then(([storage, tokens]) => {
      settingsCache.storage ??= storage;
      settingsCache.tokens ??= tokens.items;
    })
    // The page asks again on its own and shows any error there; this was only a head start
    .catch((err: unknown) => console.warn('[settings warm-up]', err))
    .finally(() => {
      warming = false;
    });
}
