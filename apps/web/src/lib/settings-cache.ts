import type {
  AdminOwnerResponse,
  ApiTokenSummary,
  StorageProfilesListResponse,
} from '@shizuku/shared';

/**
 * The last answers the settings page got. Coming back shows them at once while fresh ones load,
 * so the sections never open empty and then jump when the server answers.
 */
export const settingsCache: {
  storage: StorageProfilesListResponse | null;
  tokens: ApiTokenSummary[] | null;
  owner: AdminOwnerResponse | null;
} = { storage: null, tokens: null, owner: null };

/** Signed out: nothing of the last session may show up for whoever signs in next. */
export function clearSettingsCache(): void {
  settingsCache.storage = null;
  settingsCache.tokens = null;
  settingsCache.owner = null;
}
