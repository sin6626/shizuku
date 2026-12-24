import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { AdminCollectionDTO, MediaCountsResponse } from '@shizuku/shared';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';

import { LibraryShell } from '../components/LibraryShell';
import { TooltipProvider } from '../components/ui/tooltip';
import {
  markAdminAuthenticated,
  markAdminUnauthenticated,
  resetAdminAuthStoreForTest,
} from '../lib/auth-store';
import {
  applyCachedCollectionsUpdate,
  applyCachedCountsUpdate,
  clearLibraryMetaCache,
  libraryMetaCache,
} from '../lib/library-meta-cache';
import { LibraryLayout } from '../routes/LibraryLayout';

const SAMPLE_COLLECTION: AdminCollectionDTO = {
  id: 'col_1',
  name: '晴空手帖',
  slug: 'clear-sky',
  description: '',
  visibility: 'public',
  coverMediaId: null,
  coverThumbUrl: null,
  sortOrder: 0,
  mediaCount: 12,
  createdAt: Date.UTC(2026, 11, 1),
  updatedAt: Date.UTC(2026, 11, 1),
};

function renderShell(counts: MediaCountsResponse | null | undefined): string {
  return renderToStaticMarkup(
    <TooltipProvider>
      <MemoryRouter initialEntries={['/library']}>
        <LibraryShell
          collections={[SAMPLE_COLLECTION]}
          counts={counts}
          activeNav="all"
          onOpenCreateCollection={() => undefined}
        >
          <div />
        </LibraryShell>
      </MemoryRouter>
    </TooltipProvider>,
  );
}

function renderLayoutFirstFrame(): string {
  return renderToStaticMarkup(
    <TooltipProvider>
      <MemoryRouter initialEntries={['/library']}>
        <Routes>
          <Route path="/library" element={<LibraryLayout />}>
            <Route index element={<div data-testid="child" />} />
          </Route>
        </Routes>
      </MemoryRouter>
    </TooltipProvider>,
  );
}

afterEach(() => {
  clearLibraryMetaCache();
  resetAdminAuthStoreForTest();
});

describe('library sidebar footer colophon slot (zero vertical jump)', () => {
  it('stays mounted with data-empty and aria-hidden while counts are null or zero', () => {
    for (const counts of [null, undefined, { all: 0, unorganized: 0, trash: 0 }]) {
      const html = renderShell(counts);
      const colophon = /<p class="sz-side-colophon"([^>]*)>([\s\S]*?)<\/p>/.exec(html);
      expect(colophon).not.toBeNull();
      expect(colophon![1]).toContain('data-empty=""');
      expect(colophon![1]).toContain('aria-hidden="true"');
      expect(colophon![2]).toBe('\u00A0');
      expect(colophon![2]).not.toContain('№');
    }
  });

  it('reveals DropNo without data-empty or aria-hidden when counts.all > 0', () => {
    const html = renderShell({ all: 40, unorganized: 5, trash: 2 });
    const colophon = /<p class="sz-side-colophon"([^>]*)>([\s\S]*?)<\/p>/.exec(html);
    expect(colophon).not.toBeNull();
    expect(colophon![1]).not.toContain('data-empty');
    expect(colophon![1]).not.toContain('aria-hidden');
    expect(colophon![2]).toContain('№ 001 — 040');
    expect(colophon![2]).toContain('私库里共 40 张');

    const singleHtml = renderShell({ all: 1, unorganized: 0, trash: 0 });
    expect(singleHtml).toContain('№ 001');
    expect(singleHtml).toContain('私库里共 1 张');
  });

  it('reserves a fixed 29px border-box slot (39px with 10px margin-top) and disables fade under reduced motion', () => {
    const css = readFileSync(path.resolve(__dirname, '../styles/library.css'), 'utf8');
    expect(css).toMatch(/\.sz-side-colophon\s*\{[^}]*min-height:\s*29px;[^}]*margin:\s*10px 0 0 2px;[^}]*padding-top:\s*10px;[^}]*border-top:\s*1px solid var\(--color-line\);[^}]*line-height:\s*18px;/s);
    expect(css).toMatch(/\.sz-side-colophon\[data-empty\]\s*\{[^}]*opacity:\s*0;[^}]*pointer-events:\s*none;/s);
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)\s*\{[\s\S]*\.sz-side-colophon\s*\{\s*transition:\s*none;\s*\}/);
  });
});

describe('libraryMetaCache SWR continuity and logout hygiene', () => {
  it('hydrates LibraryLayout on first frame across remounts, syncs mutations, and clears on markAdminUnauthenticated', () => {
    markAdminAuthenticated();

    // Cold mount: cache is empty, colophon slot stays mounted with data-empty
    const coldHtml = renderLayoutFirstFrame();
    expect(coldHtml).not.toContain('晴空手帖');
    expect(coldHtml).toMatch(/<p class="sz-side-colophon"[^>]*data-empty=""/);

    // Warm cache (simulating returning to /library from the public wall /)
    libraryMetaCache.collections = [SAMPLE_COLLECTION];
    libraryMetaCache.tags = [{ id: 't1', name: 'sky', mediaCount: 4 }];
    libraryMetaCache.counts = { all: 40, unorganized: 3, trash: 1 };

    const warmHtml = renderLayoutFirstFrame();
    expect(warmHtml).toContain('晴空手帖');
    expect(warmHtml).toContain('040');
    expect(warmHtml).toContain('№ 001 — 040');
    expect(warmHtml).not.toMatch(/<p class="sz-side-colophon"[^>]*data-empty/);

    // Optimistic mutation updates stay reflected in module cache
    const nextCounts = applyCachedCountsUpdate(libraryMetaCache.counts, (prev) =>
      prev ? { ...prev, all: prev.all - 1, trash: prev.trash + 1 } : prev,
    );
    expect(nextCounts).toEqual({ all: 39, unorganized: 3, trash: 2 });
    expect(libraryMetaCache.counts).toEqual({ all: 39, unorganized: 3, trash: 2 });

    const nextCols = applyCachedCollectionsUpdate(libraryMetaCache.collections, (prev) =>
      prev.map((col) => ({ ...col, name: '雨后晴空', mediaCount: col.mediaCount - 1 })),
    );
    expect(nextCols[0]?.name).toBe('雨后晴空');
    expect(libraryMetaCache.collections?.[0]?.mediaCount).toBe(11);

    // Signing out or hitting 401 wipes the module cache completely
    markAdminUnauthenticated();
    expect(libraryMetaCache.collections).toBeNull();
    expect(libraryMetaCache.tags).toBeNull();
    expect(libraryMetaCache.counts).toBeNull();

    // Next mount after sign-out leaks nothing from the previous session
    markAdminAuthenticated();
    const afterLogoutHtml = renderLayoutFirstFrame();
    expect(afterLogoutHtml).not.toContain('雨后晴空');
    expect(afterLogoutHtml).not.toContain('№ 001');
    expect(afterLogoutHtml).toMatch(/<p class="sz-side-colophon"[^>]*data-empty=""/);
  });
});
