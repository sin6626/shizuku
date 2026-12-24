import type { AdminCollectionDTO, MediaCountsResponse, TagSummary } from '@shizuku/shared';

/**
 * The last sidebar meta the library received. Returning from the public wall shows collections,
 * counts, and the colophon on the first frame while fresh values load in the background.
 */
export const libraryMetaCache: {
  collections: AdminCollectionDTO[] | null;
  tags: TagSummary[] | null;
  counts: MediaCountsResponse | null;
} = { collections: null, tags: null, counts: null };

/** Signed out: nothing of the last session may show up for whoever signs in next. */
export function clearLibraryMetaCache(): void {
  libraryMetaCache.collections = null;
  libraryMetaCache.tags = null;
  libraryMetaCache.counts = null;
}
