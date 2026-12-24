import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { AdminCollectionDTO, MediaCountsResponse } from '@shizuku/shared';
import { StrictMode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { LibraryShell } from '../components/LibraryShell';
import { TooltipProvider } from '../components/ui/tooltip';
import {
  markAdminAuthenticated,
  markAdminUnauthenticated,
  resetAdminAuthStoreForTest,
} from '../lib/auth-store';
import { clearLibraryMetaCache, libraryMetaCache } from '../lib/library-meta-cache';
import {
  useLibraryWorkspace,
  type LibraryWorkspaceContextValue,
} from '../lib/library-workspace-context';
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

function renderLayoutFirstFrame(onWorkspace?: (ctx: LibraryWorkspaceContextValue) => void): string {
  function Probe() {
    onWorkspace?.(useLibraryWorkspace());
    return <div data-testid="child" />;
  }

  return renderToStaticMarkup(
    <StrictMode>
      <TooltipProvider>
        <MemoryRouter initialEntries={['/library']}>
          <Routes>
            <Route path="/library" element={<LibraryLayout />}>
              <Route index element={<Probe />} />
            </Route>
          </Routes>
        </MemoryRouter>
      </TooltipProvider>
    </StrictMode>,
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
  it('hydrates LibraryLayout on first frame, syncs consecutive workspace mutations outside React updaters, and clears on logout', () => {
    markAdminAuthenticated();

    // Cold mount: cache is empty, colophon slot stays mounted with data-empty
    const coldHtml = renderLayoutFirstFrame();
    expect(coldHtml).not.toContain('晴空手帖');
    expect(coldHtml).toMatch(/<p class="sz-side-colophon"[^>]*data-empty=""/);

    // Warm cache (simulating returning to /library from the public wall /)
    libraryMetaCache.collections = [SAMPLE_COLLECTION];
    libraryMetaCache.tags = [{ id: 't1', name: 'sky', mediaCount: 4 }];
    libraryMetaCache.counts = { all: 40, unorganized: 3, trash: 1 };

    let workspace: LibraryWorkspaceContextValue | null = null;
    const warmHtml = renderLayoutFirstFrame((ctx) => {
      workspace = ctx;
    });
    expect(warmHtml).toContain('晴空手帖');
    expect(warmHtml).toContain('040');
    expect(warmHtml).toContain('№ 001 — 040');
    expect(warmHtml).not.toMatch(/<p class="sz-side-colophon"[^>]*data-empty/);
    expect(workspace).not.toBeNull();

    // Drive real workspace.setCounts with consecutive functional updaters (must run exactly once each and chain via ref)
    const countUpdater = vi.fn((prev: MediaCountsResponse | null) =>
      prev ? { ...prev, all: prev.all - 1, trash: prev.trash + 1 } : prev,
    );
    workspace!.setCounts(countUpdater);
    workspace!.setCounts(countUpdater);
    expect(countUpdater).toHaveBeenCalledTimes(2);
    expect(libraryMetaCache.counts).toEqual({ all: 38, unorganized: 3, trash: 3 });

    // Drive real workspace.setCollections with consecutive functional updaters (rename + decrement count)
    const colUpdater1 = vi.fn((prev: AdminCollectionDTO[]) =>
      prev.map((col) => ({ ...col, name: '雨后晴空', mediaCount: col.mediaCount - 1 })),
    );
    const colUpdater2 = vi.fn((prev: AdminCollectionDTO[]) =>
      prev.map((col) => ({ ...col, mediaCount: col.mediaCount - 1 })),
    );
    workspace!.setCollections(colUpdater1);
    workspace!.setCollections(colUpdater2);
    expect(colUpdater1).toHaveBeenCalledTimes(1);
    expect(colUpdater2).toHaveBeenCalledTimes(1);
    expect(libraryMetaCache.collections?.[0]).toMatchObject({ name: '雨后晴空', mediaCount: 10 });

    // Remounting LibraryLayout immediately renders the mutated cache on the first frame
    const remountHtml = renderLayoutFirstFrame();
    expect(remountHtml).toContain('雨后晴空');
    expect(remountHtml).toContain('038');
    expect(remountHtml).toContain('№ 001 — 038');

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
