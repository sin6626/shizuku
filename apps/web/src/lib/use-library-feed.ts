import type { AdminMediaDTO, MediaType } from '@shizuku/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';

import { ApiClientError, apiClient, formatApiErrorMessage } from './api';
import { markArrival } from './arrival-sweep';
import { markAdminUnauthenticated } from './auth-store';
import { FEED_PAGE_SIZE } from './gallery-layout';
import {
  areSnapshotsEquivalent,
  buildLibraryQueryKey,
  getLibrarySnapshot,
  invalidateLibraryCache,
  optimisticRemoveFromSnapshot,
  optimisticRestoreToSnapshot,
  setLibrarySnapshot,
  type LibraryArrangement,
  type LibraryScope,
  type LibraryViewSnapshot,
  type OptimisticRemovedEntry,
} from './library-cache';
import { useMorePages } from './use-more-pages';

export interface LibraryFeedParams {
  readonly scope: LibraryScope;
  readonly collectionSlug?: string;
  readonly visibility?: 'private' | 'public';
  readonly query: string;
  readonly tag?: string;
  readonly mediaType?: MediaType;
  readonly filtered: boolean;
  readonly onlyPublic: boolean;
  readonly arrangement: LibraryArrangement;
  readonly mutationVersion: number;
  readonly errorFallback: string;
}

export interface OptimisticTrashHandle {
  readonly removed: readonly OptimisticRemovedEntry[];
  readonly restoreOptimistic: () => void;
}

export interface LibraryFeedResult {
  /** Atomic snapshot of the currently rendered view (items + arrangement + view metadata bound together). */
  readonly snapshot: LibraryViewSnapshot | null;
  readonly activeKey: string;
  readonly isFetching: boolean;
  readonly error: string | null;
  readonly more: {
    readonly hasMore: boolean;
    readonly loading: boolean;
    readonly error: string | null;
    readonly load: () => void;
  };
  readonly retry: () => void;
  readonly optimisticRemove: (ids: readonly string[]) => OptimisticTrashHandle;
}

/**
 * Shared SWR + atomic snapshot feed hook for both `/library` and `/library/collections/:slug`.
 * - Cache hit: renders cached snapshot synchronously on frame 0 and silently revalidates in background.
 * - Cache miss: keeps previous atomic snapshot intact (never re-laying out old items with new arrangement)
 *   while flagging `isFetching` for a subtle top progress indicator.
 * - Rapid switching: AbortController + monotonic request sequence guarantees stale responses never overwrite.
 */
export function useLibraryFeed(params: LibraryFeedParams): LibraryFeedResult {
  const navigate = useNavigate();
  const {
    scope,
    collectionSlug,
    visibility,
    query,
    tag,
    mediaType,
    filtered,
    onlyPublic,
    arrangement,
    mutationVersion,
    errorFallback,
  } = params;

  const activeKey = buildLibraryQueryKey({
    scope,
    collectionSlug,
    visibility,
    q: query,
    tag,
    mediaType,
  });

  const [snapshot, setSnapshot] = useState<LibraryViewSnapshot | null>(() =>
    getLibrarySnapshot(activeKey),
  );
  // Synchronously surface a cached target view on frame 0 without waiting for an effect tick;
  // on a cache miss, retain the previous atomic snapshot intact so layout never tears.
  const cachedForActive = getLibrarySnapshot(activeKey);
  const displayedSnapshot =
    snapshot?.key === activeKey ? snapshot : (cachedForActive ?? snapshot);

  const [isFetching, setIsFetching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [retryTick, setRetryTick] = useState(0);

  const snapshotRef = useRef(displayedSnapshot);
  snapshotRef.current = displayedSnapshot;
  const requestSeqRef = useRef(0);

  const fetchPage = useCallback(
    (cursor: string | undefined, signal: AbortSignal) =>
      apiClient.library.media(
        {
          q: query || undefined,
          collection: collectionSlug,
          tag,
          mediaType,
          unorganized: scope === 'unorganized' ? true : undefined,
          visibility,
          trash: scope === 'trash' ? 'only' : 'exclude',
          cursor,
          limit: FEED_PAGE_SIZE,
        },
        signal,
      ),
    [collectionSlug, mediaType, query, scope, tag, visibility],
  );

  // Bridge useMorePages pagination directly onto the active atomic snapshot + SWR cache
  const items = displayedSnapshot?.items ?? [];
  const setItemsForMorePages = useCallback(
    (updater: AdminMediaDTO[] | ((prev: AdminMediaDTO[]) => AdminMediaDTO[])) => {
      setSnapshot((prev) => {
        if (!prev) {
          return prev;
        }
        const nextItems = typeof updater === 'function' ? updater(prev.items) : updater;
        const nextSnap: LibraryViewSnapshot = {
          ...prev,
          items: nextItems,
          total: Math.max(prev.total, nextItems.length),
        };
        setLibrarySnapshot(nextSnap);
        return nextSnap;
      });
    },
    [],
  );

  const fetchMorePage = useCallback(
    async (cursor: string, signal: AbortSignal) => {
      const page = await fetchPage(cursor, signal);
      setSnapshot((prev) => {
        if (!prev || prev.key !== activeKey) {
          return prev;
        }
        const updated: LibraryViewSnapshot = {
          ...prev,
          nextCursor: page.nextCursor,
          total: page.total ?? prev.total,
        };
        setLibrarySnapshot(updated);
        return updated;
      });
      return page;
    },
    [activeKey, fetchPage],
  );

  const { startAfter, ...more } = useMorePages(items, setItemsForMorePages, fetchMorePage);

  // Immediately serve cached snapshot on key switch so frame 0 renders target view with zero blank flash
  useEffect(() => {
    const cached = getLibrarySnapshot(activeKey);
    if (cached) {
      setSnapshot(cached);
      startAfter(cached.nextCursor);
      setError(null);
    }
  }, [activeKey, startAfter]);

  // Fetch / silently revalidate whenever activeKey, mutationVersion, or manual retry changes
  useEffect(() => {
    const controller = new AbortController();
    const seq = ++requestSeqRef.current;
    const cached = getLibrarySnapshot(activeKey);

    setError(null);
    // Only show top loading bar when there is no cached view or user explicitly searches/refreshes
    setIsFetching(!cached || query.length > 0);

    fetchPage(undefined, controller.signal)
      .then((res) => {
        if (controller.signal.aborted || seq !== requestSeqRef.current) {
          return;
        }
        const nextSnapshot: LibraryViewSnapshot = {
          key: activeKey,
          scope,
          arrangement,
          query,
          filtered,
          onlyPublic,
          items: res.items,
          nextCursor: res.nextCursor,
          total: res.total ?? res.items.length,
          fetchedAt: Date.now(),
        };

        setLibrarySnapshot(nextSnapshot);
        // The first pictures of a view that showed nothing yet develop in order, top-left to bottom-right
        if (snapshotRef.current === null) {
          markArrival();
        }
        if (!areSnapshotsEquivalent(snapshotRef.current, nextSnapshot)) {
          setSnapshot(nextSnapshot);
        }
        startAfter(res.nextCursor);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted || seq !== requestSeqRef.current) {
          return;
        }
        if (err instanceof ApiClientError && err.status === 401) {
          markAdminUnauthenticated();
          void navigate('/login', { replace: true });
          return;
        }
        setError(formatApiErrorMessage(err, errorFallback));
      })
      .finally(() => {
        if (!controller.signal.aborted && seq === requestSeqRef.current) {
          setIsFetching(false);
        }
      });

    return () => controller.abort();
  }, [
    activeKey,
    arrangement,
    errorFallback,
    fetchPage,
    filtered,
    mutationVersion,
    navigate,
    onlyPublic,
    query,
    retryTick,
    scope,
    startAfter,
  ]);

  const retry = useCallback(() => {
    setRetryTick((prev) => prev + 1);
  }, []);

  const optimisticRemove = useCallback((ids: readonly string[]): OptimisticTrashHandle => {
    const current = snapshotRef.current;
    if (!current || ids.length === 0) {
      return { removed: [], restoreOptimistic: () => undefined };
    }
    const { next, removed } = optimisticRemoveFromSnapshot(current, ids);
    if (removed.length === 0) {
      return { removed: [], restoreOptimistic: () => undefined };
    }
    setLibrarySnapshot(next);
    setSnapshot(next);
    // Invalidate other view buckets (e.g. trash/unorganized/collections) while preserving current bucket
    invalidateLibraryCache((entry) => entry.key !== current.key);

    const originKey = current.key;
    let restored = false;

    return {
      removed,
      restoreOptimistic: () => {
        if (restored) {
          return;
        }
        restored = true;
        const cachedOrigin = getLibrarySnapshot(originKey);
        if (cachedOrigin) {
          const restoredCached = optimisticRestoreToSnapshot(cachedOrigin, removed);
          setLibrarySnapshot(restoredCached);
          if (snapshotRef.current?.key === originKey) {
            setSnapshot(restoredCached);
          }
        }
        invalidateLibraryCache((entry) => entry.key !== originKey);
      },
    };
  }, []);

  return {
    snapshot: displayedSnapshot,
    activeKey,
    isFetching,
    error,
    more,
    retry,
    optimisticRemove,
  };
}
