import type { AdminCollectionDTO, MediaCountsResponse, TagSummary } from '@shizuku/shared';
import type { SetStateAction } from 'react';

/**
 * The last sidebar meta the library received. Returning from the public wall shows collections,
 * counts, and the colophon on the first frame while fresh values load in the background.
 */
export const libraryMetaCache: {
  collections: AdminCollectionDTO[] | null;
  tags: TagSummary[] | null;
  counts: MediaCountsResponse | null;
} = { collections: null, tags: null, counts: null };

export function applyCachedCollectionsUpdate(
  prev: AdminCollectionDTO[],
  action: SetStateAction<AdminCollectionDTO[]>,
): AdminCollectionDTO[] {
  const next = typeof action === 'function' ? action(prev) : action;
  libraryMetaCache.collections = next;
  return next;
}

export function applyCachedCountsUpdate(
  prev: MediaCountsResponse | null,
  action: SetStateAction<MediaCountsResponse | null>,
): MediaCountsResponse | null {
  const next = typeof action === 'function' ? action(prev) : action;
  libraryMetaCache.counts = next;
  return next;
}

/** Signed out: nothing of the last session may show up for whoever signs in next. */
export function clearLibraryMetaCache(): void {
  libraryMetaCache.collections = null;
  libraryMetaCache.tags = null;
  libraryMetaCache.counts = null;
}
