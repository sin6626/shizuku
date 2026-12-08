import type { AdminMediaDTO } from '@shizuku/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  clearAllLibraryFilters,
  hasActiveLibraryFilter,
} from '../components/LibraryFilterMenu';
import { ApiClientError, apiClient } from '../lib/api';
import {
  ensureAdminAuth,
  getAdminAuthSnapshot,
  markAdminAuthenticated,
  markAdminUnauthenticated,
  resetAdminAuthStoreForTest,
} from '../lib/auth-store';
import {
  areSnapshotsEquivalent,
  buildLibraryQueryKey,
  clearLibraryCache,
  getLibrarySnapshot,
  invalidateLibraryCache,
  optimisticRemoveFromSnapshot,
  optimisticRestoreToSnapshot,
  setLibrarySnapshot,
  type LibraryViewSnapshot,
} from '../lib/library-cache';
import {
  clearDecodedMediaForTest,
  getLastDecodedMediaUrl,
  isMediaUrlDecoded,
  markMediaUrlDecoded,
} from '../lib/loaded-media';
import { canAcceptGlobalDrop, canAcceptGlobalPaste } from '../lib/use-uploads';

function makeMedia(id: string, overrides: Partial<AdminMediaDTO> = {}): AdminMediaDTO {
  return {
    id,
    sha256: 'a'.repeat(64),
    mediaType: 'image',
    mimeType: 'image/webp',
    sizeBytes: 1024,
    width: 800,
    height: 600,
    durationMs: null,
    thumbUrl: `http://127.0.0.1:4190/_mock-s3/private/thumbs/${id}.webp?expires=9999&sig=stable`,
    displayUrl: `http://127.0.0.1:4190/_mock-s3/private/display/${id}.webp?expires=9999&sig=stable`,
    thumbhash: '1QcSHQRnh493V4dIh4eXh1h4kJUI',
    dominantColor: '#0A53BE',
    title: `Title ${id}`,
    note: null,
    sourceUrl: null,
    sourceApp: 'web',
    ingestSource: 'upload',
    ocrText: '',
    ocrStatus: 'done',
    agentSummary: '',
    extMetadata: {},
    visibility: 'private',
    publicSynced: false,
    tags: [],
    collectionIds: [],
    createdAt: 1_764_691_200_000,
    updatedAt: 1_764_691_200_000,
    deletedAt: null,
    ...overrides,
  };
}

function makeSnapshot(
  items: AdminMediaDTO[],
  overrides: Partial<LibraryViewSnapshot> = {},
): LibraryViewSnapshot {
  const key = overrides.key ?? buildLibraryQueryKey({ scope: 'all' });
  return {
    key,
    scope: 'all',
    arrangement: 'days',
    query: '',
    filtered: false,
    onlyPublic: false,
    items,
    nextCursor: null,
    total: items.length,
    fetchedAt: 1_764_691_200_000,
    ...overrides,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  resetAdminAuthStoreForTest();
  clearLibraryCache();
  clearDecodedMediaForTest();
});

describe('Wave 1 core architecture: auth store, SWR atomic snapshots, decoded registry, and hard bug guards', () => {
  it('caches admin auth across route transitions, deduplicates concurrent probes, and clears cache on 401/logout', async () => {
    const fetchMe = vi.fn(async () => ({ authenticated: true }));

    // Concurrent calls share a single in-flight probe
    const [r1, r2] = await Promise.all([ensureAdminAuth(fetchMe), ensureAdminAuth(fetchMe)]);
    expect(r1.status).toBe('authenticated');
    expect(r2.status).toBe('authenticated');
    expect(fetchMe).toHaveBeenCalledTimes(1);

    // Subsequent route transitions hit cached auth with zero network calls
    const r3 = await ensureAdminAuth(fetchMe);
    expect(r3.status).toBe('authenticated');
    expect(fetchMe).toHaveBeenCalledTimes(1);

    // Seed SWR cache, then verify 401/unauthenticated clears both auth and library cache
    const key = buildLibraryQueryKey({ scope: 'all' });
    setLibrarySnapshot(makeSnapshot([makeMedia('m1')], { key }));
    expect(getLibrarySnapshot(key)).not.toBeNull();

    markAdminUnauthenticated();
    expect(getAdminAuthSnapshot().status).toBe('unauthenticated');
    expect(getLibrarySnapshot(key)).toBeNull();

    // Network error sets error state and allows forced retry
    const failingProbe = vi.fn(async () => {
      throw new ApiClientError(0, 'NETWORK_ERROR', 'offline');
    });
    const errSnap = await ensureAdminAuth(failingProbe, { force: true });
    expect(errSnap.status).toBe('error');
    expect(errSnap.errorMessage).toContain('网络连接失败');

    const recovered = await ensureAdminAuth(fetchMe, { force: true });
    expect(recovered.status).toBe('authenticated');
    expect(fetchMe).toHaveBeenCalledTimes(2);
  });

  it('syncs auth store automatically on apiClient login, 401 responses, logout, and parses /api/v1/media/counts', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/v1/auth/login')) {
        return new Response(JSON.stringify({ authenticated: true, providers: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.endsWith('/api/v1/media/counts')) {
        return new Response(JSON.stringify({ all: 12, unorganized: 4, trash: 2 }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.endsWith('/api/v1/media')) {
        return new Response(
          JSON.stringify({ error: { code: 'UNAUTHORIZED', message: 'Expired' } }),
          { status: 401, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.endsWith('/api/v1/auth/logout')) {
        return new Response(JSON.stringify({ authenticated: false, providers: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(null, { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    await apiClient.auth.login('secret');
    expect(getAdminAuthSnapshot().status).toBe('authenticated');

    const counts = await apiClient.library.counts();
    expect(counts).toEqual({ all: 12, unorganized: 4, trash: 2 });

    const key = buildLibraryQueryKey({ scope: 'all' });
    setLibrarySnapshot(makeSnapshot([makeMedia('m1')], { key }));

    await expect(apiClient.library.media()).rejects.toMatchObject({ status: 401 });
    expect(getAdminAuthSnapshot().status).toBe('unauthenticated');
    expect(getLibrarySnapshot(key)).toBeNull();

    markAdminAuthenticated();
    await apiClient.auth.logout();
    expect(getAdminAuthSnapshot().status).toBe('unauthenticated');
  });

  it('buckets SWR snapshots by full query tuple, avoids redundant re-renders, and supports optimistic trash + in-place undo', () => {
    const allKey = buildLibraryQueryKey({ scope: 'all' });
    const unorgKey = buildLibraryQueryKey({ scope: 'unorganized' });
    const trashKey = buildLibraryQueryKey({ scope: 'trash' });
    const colSearchKey = buildLibraryQueryKey({
      scope: 'collection',
      collectionSlug: 'illustrations',
      visibility: 'private',
      q: 'cat',
      tag: 'art',
      mediaType: 'gif',
    });

    expect(new Set([allKey, unorgKey, trashKey, colSearchKey]).size).toBe(4);

    const m1 = makeMedia('m1');
    const m2 = makeMedia('m2');
    const m3 = makeMedia('m3');
    const snap = makeSnapshot([m1, m2, m3], { key: allKey, total: 3 });
    setLibrarySnapshot(snap);
    setLibrarySnapshot(makeSnapshot([m3], { key: trashKey, scope: 'trash', arrangement: 'flat', total: 1 }));

    expect(getLibrarySnapshot(allKey)?.items.map((i) => i.id)).toEqual(['m1', 'm2', 'm3']);
    expect(getLibrarySnapshot(trashKey)?.arrangement).toBe('flat');

    // Equivalent revalidation payload matches so UI skips redundant state updates
    const identical = makeSnapshot([makeMedia('m1'), makeMedia('m2'), makeMedia('m3')], {
      key: allKey,
      total: 3,
      fetchedAt: 1_764_691_205_000,
    });
    expect(areSnapshotsEquivalent(snap, identical)).toBe(true);

    const changedVisibility = makeSnapshot([makeMedia('m1', { visibility: 'public' }), m2, m3], {
      key: allKey,
      total: 3,
    });
    expect(areSnapshotsEquivalent(snap, changedVisibility)).toBe(false);

    // Optimistic remove + restore places items back at their original indices without duplicates
    const { next: afterTrash, removed } = optimisticRemoveFromSnapshot(snap, ['m2', 'm1']);
    expect(afterTrash.items.map((i) => i.id)).toEqual(['m3']);
    expect(afterTrash.total).toBe(1);
    expect(removed.map((r) => [r.index, r.item.id])).toEqual([
      [0, 'm1'],
      [1, 'm2'],
    ]);

    const restored = optimisticRestoreToSnapshot(afterTrash, removed);
    expect(restored.items.map((i) => i.id)).toEqual(['m1', 'm2', 'm3']);
    expect(restored.total).toBe(3);

    // Re-applying restore is idempotent (no duplicate IDs)
    const restoredAgain = optimisticRestoreToSnapshot(restored, removed);
    expect(restoredAgain.items.map((i) => i.id)).toEqual(['m1', 'm2', 'm3']);

    // Selective invalidation keeps current bucket while dropping stale sibling buckets
    invalidateLibraryCache((entry) => entry.key !== allKey);
    expect(getLibrarySnapshot(allKey)).not.toBeNull();
    expect(getLibrarySnapshot(trashKey)).toBeNull();
  });

  it('tracks decoded media URLs per URL and mediaId for zero-flash library prints', () => {
    const urlV1 = 'http://127.0.0.1:4190/_mock-s3/private/thumbs/m1.webp?expires=1000&sig=v1';
    const urlV2 = 'http://127.0.0.1:4190/_mock-s3/private/thumbs/m1.webp?expires=2800&sig=v2';

    expect(isMediaUrlDecoded(urlV1)).toBe(false);
    expect(getLastDecodedMediaUrl('m1')).toBeNull();

    markMediaUrlDecoded(urlV1, 'm1');
    expect(isMediaUrlDecoded(urlV1)).toBe(true);
    expect(getLastDecodedMediaUrl('m1')).toBe(urlV1);

    markMediaUrlDecoded(urlV2, 'm1');
    expect(isMediaUrlDecoded(urlV2)).toBe(true);
    expect(getLastDecodedMediaUrl('m1')).toBe(urlV2);
  });

  it('BUG-01: blocks global paste and drop uploads in trash/settings, when a modal is open, or when typing in an input', () => {
    const emptyDoc = { querySelector: () => null };
    const modalDoc = {
      querySelector: (selector: string) =>
        selector.includes('role="dialog"') ? ({} as Element) : null,
    };

    // Disabled routes (Trash view, Settings page): always blocked
    expect(
      canAcceptGlobalPaste({
        enabled: false,
        eventTarget: null,
        activeElement: null,
        doc: emptyDoc,
      }),
    ).toBe(false);
    expect(canAcceptGlobalDrop({ enabled: false, doc: emptyDoc })).toBe(false);

    // Enabled view, but modal dialog/lightbox is open: blocked
    expect(
      canAcceptGlobalPaste({
        enabled: true,
        eventTarget: null,
        activeElement: null,
        doc: modalDoc,
      }),
    ).toBe(false);
    expect(canAcceptGlobalDrop({ enabled: true, doc: modalDoc })).toBe(false);

    // Enabled view, no modal, non-editable target: allowed
    expect(
      canAcceptGlobalPaste({
        enabled: true,
        eventTarget: null,
        activeElement: null,
        doc: emptyDoc,
      }),
    ).toBe(true);
    expect(canAcceptGlobalDrop({ enabled: true, doc: emptyDoc })).toBe(true);

    // Editable target check with minimal Element stub in node test runtime
    class FakeElement {
      tagName: string;
      isContentEditable: boolean;
      constructor(tagName: string, isContentEditable = false) {
        this.tagName = tagName;
        this.isContentEditable = isContentEditable;
      }
      closest(selector: string) {
        return this.isContentEditable && selector.includes('contenteditable') ? this : null;
      }
    }
    vi.stubGlobal('Element', FakeElement);
    vi.stubGlobal('HTMLElement', FakeElement);

    expect(
      canAcceptGlobalPaste({
        enabled: true,
        eventTarget: new FakeElement('INPUT') as unknown as EventTarget,
        activeElement: null,
        doc: emptyDoc,
      }),
    ).toBe(false);
    expect(
      canAcceptGlobalPaste({
        enabled: true,
        eventTarget: null,
        activeElement: new FakeElement('TEXTAREA') as unknown as Element,
        doc: emptyDoc,
      }),
    ).toBe(false);
    expect(
      canAcceptGlobalPaste({
        enabled: true,
        eventTarget: new FakeElement('DIV', true) as unknown as EventTarget,
        activeElement: null,
        doc: emptyDoc,
      }),
    ).toBe(false);
    expect(
      canAcceptGlobalPaste({
        enabled: true,
        eventTarget: new FakeElement('DIV', false) as unknown as EventTarget,
        activeElement: new FakeElement('BODY', false) as unknown as Element,
        doc: emptyDoc,
      }),
    ).toBe(true);
  });

  it('BUG-02: treats visibility!=all as active in mobile FilterSheet and clears visibility atomically', () => {
    // Only visibility=private selected (no mediaType/collection/tag)
    expect(hasActiveLibraryFilter({}, { value: 'private' }, true)).toBe(true);
    expect(hasActiveLibraryFilter({}, { value: 'public' }, true)).toBe(true);
    expect(hasActiveLibraryFilter({}, { value: 'all' }, true)).toBe(false);
    // Desktop menu omits visibility because Segmented control sits in the top bar
    expect(hasActiveLibraryFilter({}, { value: 'private' }, false)).toBe(false);

    // Atomic onClearAll path (single URL update)
    const onClearAll = vi.fn();
    const onChange = vi.fn();
    const onVisibilityChange = vi.fn();
    clearAllLibraryFilters({
      onChange,
      visibility: { value: 'private', onChange: onVisibilityChange },
      onClearAll,
    });
    expect(onClearAll).toHaveBeenCalledTimes(1);
    expect(onChange).not.toHaveBeenCalled();
    expect(onVisibilityChange).not.toHaveBeenCalled();

    // Fallback when onClearAll is not supplied: resets BOTH visibility and filter
    clearAllLibraryFilters({
      onChange,
      visibility: { value: 'private', onChange: onVisibilityChange },
    });
    expect(onVisibilityChange).toHaveBeenCalledWith('all');
    expect(onChange).toHaveBeenCalledWith({});
  });
});
