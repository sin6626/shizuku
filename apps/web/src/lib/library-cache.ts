import type { AdminMediaDTO, MediaType } from '@shizuku/shared';

export type LibraryScope = 'all' | 'unorganized' | 'trash' | 'collection';
export type LibraryArrangement = 'days' | 'flat' | 'search';

export interface LibraryQueryKeyInput {
  readonly scope: LibraryScope;
  readonly collectionSlug?: string;
  readonly visibility?: 'private' | 'public';
  readonly q?: string;
  readonly tag?: string;
  readonly mediaType?: MediaType;
}

/**
 * Atomic view snapshot binding query metadata, layout arrangement, items, pagination cursor, and total.
 * Keeping these fields together prevents stale items from ever being laid out with a new view's
 * arrangement (e.g. flat trash grid reordering non-trashed items during a tab switch).
 */
export interface LibraryViewSnapshot {
  readonly key: string;
  readonly scope: LibraryScope;
  readonly arrangement: LibraryArrangement;
  readonly query: string;
  readonly filtered: boolean;
  readonly onlyPublic: boolean;
  readonly items: AdminMediaDTO[];
  readonly nextCursor: string | null;
  readonly total: number;
  readonly fetchedAt: number;
}

export interface OptimisticRemovedEntry {
  readonly index: number;
  readonly item: AdminMediaDTO;
}

const MAX_CACHE_ENTRIES = 40;
const cache = new Map<string, LibraryViewSnapshot>();

export function buildLibraryQueryKey(input: LibraryQueryKeyInput): string {
  return JSON.stringify([
    input.scope,
    input.collectionSlug ?? '',
    input.visibility ?? '',
    (input.q ?? '').trim(),
    input.tag ?? '',
    input.mediaType ?? '',
  ]);
}

function areStringArraysEqual(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) {
      return false;
    }
  }
  return true;
}

function isMediaItemEquivalent(a: AdminMediaDTO, b: AdminMediaDTO): boolean {
  return (
    a.id === b.id &&
    a.updatedAt === b.updatedAt &&
    a.deletedAt === b.deletedAt &&
    a.visibility === b.visibility &&
    a.publicSynced === b.publicSynced &&
    a.thumbUrl === b.thumbUrl &&
    a.displayUrl === b.displayUrl &&
    a.title === b.title &&
    a.note === b.note &&
    a.ocrText === b.ocrText &&
    areStringArraysEqual(a.tags, b.tags) &&
    areStringArraysEqual(a.collectionIds, b.collectionIds)
  );
}

export function areSnapshotsEquivalent(
  prev: LibraryViewSnapshot | null,
  next: LibraryViewSnapshot,
): boolean {
  if (prev === null) {
    return false;
  }
  if (
    prev.key !== next.key ||
    prev.scope !== next.scope ||
    prev.arrangement !== next.arrangement ||
    prev.query !== next.query ||
    prev.filtered !== next.filtered ||
    prev.onlyPublic !== next.onlyPublic ||
    prev.nextCursor !== next.nextCursor ||
    prev.total !== next.total ||
    prev.items.length !== next.items.length
  ) {
    return false;
  }
  for (let i = 0; i < prev.items.length; i += 1) {
    if (!isMediaItemEquivalent(prev.items[i]!, next.items[i]!)) {
      return false;
    }
  }
  return true;
}

export function getLibrarySnapshot(key: string): LibraryViewSnapshot | null {
  const hit = cache.get(key);
  if (!hit) {
    return null;
  }
  // Touch LRU order
  cache.delete(key);
  cache.set(key, hit);
  return hit;
}

export function setLibrarySnapshot(snapshot: LibraryViewSnapshot): void {
  if (cache.has(snapshot.key)) {
    cache.delete(snapshot.key);
  }
  cache.set(snapshot.key, snapshot);
  while (cache.size > MAX_CACHE_ENTRIES) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey === undefined) {
      break;
    }
    cache.delete(oldestKey);
  }
}

export function invalidateLibraryCache(
  predicate?: (snapshot: LibraryViewSnapshot) => boolean,
): void {
  if (!predicate) {
    cache.clear();
    return;
  }
  for (const [key, entry] of cache.entries()) {
    if (predicate(entry)) {
      cache.delete(key);
    }
  }
}

export function clearLibraryCache(): void {
  cache.clear();
}

export function optimisticRemoveFromSnapshot(
  snapshot: LibraryViewSnapshot,
  idsToRemove: readonly string[],
): {
  readonly next: LibraryViewSnapshot;
  readonly removed: readonly OptimisticRemovedEntry[];
} {
  const removeSet = new Set(idsToRemove);
  const removed: OptimisticRemovedEntry[] = [];
  const remaining: AdminMediaDTO[] = [];

  for (let i = 0; i < snapshot.items.length; i += 1) {
    const item = snapshot.items[i]!;
    if (removeSet.has(item.id)) {
      removed.push({ index: i, item });
    } else {
      remaining.push(item);
    }
  }

  if (removed.length === 0) {
    return { next: snapshot, removed };
  }

  return {
    next: {
      ...snapshot,
      items: remaining,
      total: Math.max(0, snapshot.total - removed.length),
    },
    removed,
  };
}

export function optimisticRestoreToSnapshot(
  snapshot: LibraryViewSnapshot,
  removed: readonly OptimisticRemovedEntry[],
): LibraryViewSnapshot {
  if (removed.length === 0) {
    return snapshot;
  }
  const presentIds = new Set(snapshot.items.map((item) => item.id));
  const sorted = [...removed]
    .filter((entry) => !presentIds.has(entry.item.id))
    .sort((a, b) => a.index - b.index);
  if (sorted.length === 0) {
    return snapshot;
  }

  const nextItems = [...snapshot.items];
  for (const entry of sorted) {
    const targetIdx = Math.min(Math.max(0, entry.index), nextItems.length);
    nextItems.splice(targetIdx, 0, entry.item);
  }

  return {
    ...snapshot,
    items: nextItems,
    total: snapshot.total + sorted.length,
  };
}
