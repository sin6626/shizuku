import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import {
  computeShiftSelectionRange,
  formatTimestampLabel,
  isMediaEffectivelyPublic,
  parseTagInput,
} from '../lib/admin-helpers';
import { apiClient } from '../lib/api';

describe('T12 admin management helpers & API contract', () => {
  it('computes effective public visibility accurately (never true when trashed)', () => {
    expect(
      isMediaEffectivelyPublic({ visibility: 'public', deletedAt: null }, []),
    ).toBe(true);

    expect(
      isMediaEffectivelyPublic({ visibility: 'private', deletedAt: null }, [
        { visibility: 'private' },
      ]),
    ).toBe(false);

    expect(
      isMediaEffectivelyPublic({ visibility: 'private', deletedAt: null }, [
        { visibility: 'private' },
        { visibility: 'public' },
      ]),
    ).toBe(true);

    expect(
      isMediaEffectivelyPublic({ visibility: 'public', deletedAt: 1700000000000 }, [
        { visibility: 'public' },
      ]),
    ).toBe(false);
  });

  it('computes Shift+Click selection ranges in both directions', () => {
    const ids = ['m1', 'm2', 'm3', 'm4', 'm5'];
    expect(computeShiftSelectionRange(ids, 'm2', 'm4')).toEqual(['m2', 'm3', 'm4']);
    expect(computeShiftSelectionRange(ids, 'm4', 'm2')).toEqual(['m2', 'm3', 'm4']);
    expect(computeShiftSelectionRange(ids, null, 'm3')).toEqual(['m3']);
    expect(computeShiftSelectionRange(ids, 'm2', 'missing')).toEqual([]);
  });

  it('parses and deduplicates tag input with mixed separators and # prefixes', () => {
    expect(parseTagInput(' #设计, 建筑，#设计   UI ')).toEqual(['设计', '建筑', 'UI']);
    expect(parseTagInput('   ###  ')).toEqual([]);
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

  it('lazy-loads /login and /library/* routes to keep the public gallery bundle light', () => {
    const appSource = readFileSync(path.resolve(__dirname, '../App.tsx'), 'utf8');
    expect(appSource).toContain("import('./routes/LoginPage')");
    expect(appSource).toContain("import('./routes/LibraryPage')");
    expect(appSource).toContain("import('./routes/LibraryCollectionPage')");
    expect(appSource).toContain("import('./routes/LibrarySettingsPage')");
    expect(appSource).toContain('<Suspense');
  });
});
