import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import type { AdminMediaDTO } from '@shizuku/shared';
import type { Location } from 'react-router';

import { chosenDropNumbers, dropNumber } from '../components/DropNo';
import {
  computeShiftSelectionRange,
  formatTimestampLabel,
  libraryViewerState,
  newerRecord,
  parseTagInput,
  searchTotalFor,
  shownByCollections,
  trashDaysLeft,
  viewerAfterTrash,
} from '../lib/admin-helpers';
import { apiClient } from '../lib/api';

describe('T12 admin management helpers & API contract', () => {
  it('computes Shift+Click selection ranges in both directions', () => {
    const ids = ['m1', 'm2', 'm3', 'm4', 'm5'];
    expect(computeShiftSelectionRange(ids, 'm2', 'm4')).toEqual(['m2', 'm3', 'm4']);
    expect(computeShiftSelectionRange(ids, 'm4', 'm2')).toEqual(['m2', 'm3', 'm4']);
    expect(computeShiftSelectionRange(ids, null, 'm3')).toEqual(['m3']);
    expect(computeShiftSelectionRange(ids, 'm2', 'missing')).toEqual([]);
  });

  it('counts the days a picture has left in the trash, and says the last three in red', () => {
    const day = 86_400_000;
    const now = Date.UTC(2026, 11, 18);
    expect(trashDaysLeft(now, now)).toEqual({ days: 30, urgent: false });
    expect(trashDaysLeft(now - 26.5 * day, now)).toEqual({ days: 4, urgent: false });
    expect(trashDaysLeft(now - 27 * day, now)).toEqual({ days: 3, urgent: true });
    expect(trashDaysLeft(now - 29.9 * day, now)).toEqual({ days: 1, urgent: true });
    expect(trashDaysLeft(now - 31 * day, now)).toEqual({ days: 0, urgent: true });
  });

  it('parses and deduplicates tag input with mixed separators and # prefixes', () => {
    expect(parseTagInput(' #设计, 建筑，#设计   UI ')).toEqual(['设计', '建筑', 'UI']);
    expect(parseTagInput('   ###  ')).toEqual([]);
  });

  it('says a private picture in a public collection is seen by visitors, in one set of words', () => {
    const open = { name: '久遠真', visibility: 'public' } as const;
    const shut = { name: '私藏草稿', visibility: 'private' } as const;
    expect(shownByCollections('private', [shut])).toBeNull();
    expect(shownByCollections('private', [shut, open])).toBe('随公开合集「久遠真」对外可见');
    expect(shownByCollections('private', [open, { ...open, name: '日常拾遗' }])).toBe(
      '随公开合集「久遠真」等 2 个对外可见',
    );
    expect(shownByCollections('public', [open])).toBeNull();
  });

  it('formats timestamps gracefully with empty fallback', () => {
    expect(formatTimestampLabel(null)).toBe('未使用');
    expect(formatTimestampLabel(undefined, '从未')).toBe('从未');
    expect(formatTimestampLabel(Date.UTC(2026, 0, 15, 8, 30))).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
  });

  it('exposes complete T12 apiClient.library mutation methods and invokes expected endpoints', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/api/v1/media/batch') && init?.method === 'POST') {
        return new Response(JSON.stringify({ affectedCount: 2 }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.endsWith('/api/v1/tokens') && init?.method === 'POST') {
        return new Response(
          JSON.stringify({
            token: {
              id: 'tok_1',
              name: 'Reader',
              tokenPrefix: 'shz_abcd',
              scopes: ['read'],
              lastUsedAt: null,
              createdAt: 1700000000000,
              revokedAt: null,
            },
            plainToken: 'shz_abcd1234567890',
          }),
          {
            status: 201,
            headers: { 'content-type': 'application/json' },
          },
        );
      }
      if (url.endsWith('/api/v1/tokens/tok_1') && init?.method === 'DELETE') {
        return new Response(
          JSON.stringify({
            id: 'tok_1',
            revokedAt: 1700000005000,
          }),
          {
            status: 200,
            headers: { 'content-type': 'application/json' },
          },
        );
      }
      return new Response(JSON.stringify({ id: 'm1', deleted: true, permanent: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });

    vi.stubGlobal('fetch', fetchMock);
    try {
      const batchRes = await apiClient.library.batchMedia({
        ids: ['m1', 'm2'],
        action: 'add_tags',
        payload: { tags: ['design'] },
      });
      expect(batchRes.affectedCount).toBe(2);

      const created = await apiClient.library.createToken({ name: 'Reader', scopes: ['read'] });
      expect(created.plainToken).toBe('shz_abcd1234567890');
      expect(created.token.scopes).toEqual(['read']);

      const revoked = await apiClient.library.revokeToken('tok_1');
      expect(revoked.revokedAt).toBe(1700000005000);

      const purged = await apiClient.library.deleteMedia('m1', { permanent: true });
      expect(purged.permanent).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('lazy-loads /login and groups /library/* under persistent nested LibraryLayout without full-screen sub-route suspense', () => {
    const appSource = readFileSync(path.resolve(__dirname, '../App.tsx'), 'utf8');
    expect(appSource).toContain("import('./routes/LoginPage')");
    expect(appSource).toContain('<Route path="/library" element={<LibraryLayout />}>');
    expect(appSource).toContain('<Route index element={<LibraryPage />} />');
    expect(appSource).toContain('<Route path="collections/:slug" element={<LibraryCollectionPage />} />');
    expect(appSource).toContain('<Route path="settings" element={<LibrarySettingsPage />} />');
    expect(appSource).not.toContain("import('./routes/LibraryPage')");
    expect(appSource).not.toContain("import('./routes/LibraryCollectionPage')");
    expect(appSource).not.toContain("import('./routes/LibrarySettingsPage')");
    expect(appSource).toContain('<Suspense');
  });
});

function libraryPicture(id: string): AdminMediaDTO {
  return {
    id,
    sha256: id,
    mediaType: 'image',
    mimeType: 'image/png',
    sizeBytes: 1,
    width: 4,
    height: 3,
    durationMs: null,
    thumbUrl: `http://127.0.0.1:4190/_mock-s3/private/${id}.webp`,
    displayUrl: `http://127.0.0.1:4190/_mock-s3/private/${id}.webp`,
    thumbhash: '',
    dominantColor: '#0b4f9e',
    title: null,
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
    createdAt: 0,
    updatedAt: 0,
    deletedAt: null,
  };
}

describe('Drop numbers in the library', () => {
  it('numbers a picture the same in the viewer and in the batch bar when the list is longer than one page', () => {
    // 60 pictures in the library, the first page of 48 loaded
    const items = Array.from({ length: 48 }, (_, i) => libraryPicture(`m${i}`));
    const here = { pathname: '/library' } as Location;
    for (const [opened, expected] of [[items[0]!, 60], [items[47]!, 13]] as const) {
      const state = libraryViewerState({ items, total: 60, opened, originRect: null, backgroundLocation: here });
      const inViewer = dropNumber(state.initialIndex!, state.total, state.items!.length);
      expect(inViewer).toBe(expected);
      expect(chosenDropNumbers(items, new Set([opened.id]), 60)).toEqual([inViewer]);
    }
  });
});

describe("The owner's record in the library viewer", () => {
  it('reaches the viewer with the pictures, so the sheet is filled before the viewer asks for it', () => {
    const items = [libraryPicture('m1'), { ...libraryPicture('m2'), note: 'a note', visibility: 'public' as const }];
    const state = libraryViewerState({
      items,
      total: 2,
      opened: items[1]!,
      originRect: null,
      backgroundLocation: { pathname: '/library' } as Location,
    });
    const listed = state.owned?.find((entry) => entry.id === state.triggerMediaId);
    expect(listed?.note).toBe('a note');
    expect(listed?.visibility).toBe('public');
    // One list for both: history holds each record once
    expect(state.items).toBe(state.owned);
  });

  it('keeps a save over the viewer fetch that answers after it, and the original address over the save', () => {
    const fetched = { ...libraryPicture('m1'), title: 'old', updatedAt: 10, originalUrl: 'http://x/original.png' };
    const saved = { ...libraryPicture('m1'), title: 'new', updatedAt: 20 };
    // The save answers first, the fetch made before it answers last
    const afterSave = newerRecord(undefined, saved);
    const afterFetch = newerRecord(afterSave, fetched);
    expect(afterFetch.title).toBe('new');
    expect(afterFetch.originalUrl).toBe('http://x/original.png');
    // The fetch first, then the save
    const thenSaved = newerRecord(newerRecord(undefined, fetched), saved);
    expect(thenSaved.title).toBe('new');
    expect(thenSaved.originalUrl).toBe('http://x/original.png');
  });
});

describe('The library viewer after a picture goes to the trash', () => {
  const opened = (count: number, at: number) => {
    const items = Array.from({ length: count }, (_, i) => libraryPicture(`m${i}`));
    return libraryViewerState({
      items,
      total: count,
      opened: items[at]!,
      originRect: { left: 0, top: 0, width: 10, height: 10 },
      backgroundLocation: { pathname: '/library' } as Location,
    });
  };

  it('shows the next picture in its place, one fewer in the list, the strip and the count', () => {
    const after = viewerAfterTrash(opened(18, 1), 'm1')!;
    expect(after.items).toHaveLength(17);
    expect(after.items!.some((entry) => entry.id === 'm1')).toBe(false);
    expect(after.total).toBe(17);
    expect(after.triggerMediaId).toBe('m2');
    // Second of 17 now, and the one before it is the first, never the picture just trashed
    expect(after.initialIndex).toBe(1);
    expect(after.items![after.initialIndex! - 1]!.id).toBe('m0');
    // Still one list for the pictures and the owner's records
    expect(after.owned).toBe(after.items);
    expect(after.originRect).toBeUndefined();
  });

  it('falls back to the one before when the last goes, and closes when the only one goes', () => {
    const after = viewerAfterTrash(opened(3, 2), 'm2')!;
    expect(after.triggerMediaId).toBe('m1');
    expect(after.initialIndex).toBe(1);
    expect(after.total).toBe(2);
    expect(viewerAfterTrash(opened(1, 0), 'm0')).toBeNull();
  });

  it('keeps the count of a longer library, and counts down only for a picture it knew', () => {
    const state = { ...opened(48, 0), total: 60 };
    expect(viewerAfterTrash(state, 'm0')!.total).toBe(59);
    expect(viewerAfterTrash(state, 'gone')!.total).toBe(60);
  });
});

describe('The library search box', () => {
  const allPictures = { key: 'all', query: '', total: 18 };

  it('says nothing while it waits to ask, or while the question is on its way', () => {
    // Typed, not asked yet: the answer on screen is still the whole library's
    expect(searchTotalFor(allPictures, 'all', 'Cobalt')).toBeUndefined();
    // Asked: the view moved on to the new words, the old answer is not theirs
    expect(searchTotalFor(allPictures, 'q=Cobalt', 'Cobalt')).toBeUndefined();
  });

  it('says how many it found once the answer is to the words in the box', () => {
    const cobalt = { key: 'q=Cobalt', query: 'Cobalt', total: 4 };
    expect(searchTotalFor(cobalt, 'q=Cobalt', 'Cobalt ')).toBe(4);
    // One more letter typed: that answer is no longer to what is in the box
    expect(searchTotalFor(cobalt, 'q=Cobalt', 'Cobalts')).toBeUndefined();
    expect(searchTotalFor(null, 'q=Cobalt', 'Cobalt')).toBeUndefined();
  });
});
