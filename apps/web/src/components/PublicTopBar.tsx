import type { PublicCollectionDTO } from '@shizuku/shared';
import { Lock } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { Link } from 'react-router';

import type { ParsedPublicSearch } from '../lib/search';
import type { ViewMode } from '../lib/view-mode';
import { Icon } from './Icon';
import { PublicSearch } from './PublicSearch';
import { ThemeToggle } from './ThemeMenu';
import { Glide } from './ui/glide';
import { Tip } from './ui/tooltip';
import { ViewSwitch } from './ViewSwitch';

export interface PublicTopBarProps {
  readonly collections: readonly PublicCollectionDTO[];
  /** Every picture on the public wall; null until the server has said. */
  readonly wallCount: number | null;
  readonly activeSlug: string | null;
  readonly searchQuery: string;
  readonly searchTag: string;
  /** How many pictures the search found; null while nothing is being searched for. */
  readonly found: string | null;
  readonly suggestedTags: readonly string[];
  readonly viewMode: ViewMode;
  /** There is no picture here at all, so nothing to search or to hang another way. */
  readonly bare: boolean;
  readonly onViewModeChange: (next: ViewMode) => void;
  readonly onSearch: (next: ParsedPublicSearch) => void;
}

/** A white pill under the collection on show; it flows to the next one. */
function Here({ on }: { readonly on: boolean }) {
  return on ? <Glide layoutId="sz-name-here" className="sz-name-here" /> : null;
}

/** Collection names that do not fit scroll sideways. Whichever end has more to show fades out. */
function CollectionNames({
  collections,
  activeSlug,
  wallCount,
}: Pick<PublicTopBarProps, 'collections' | 'activeSlug' | 'wallCount'>) {
  const ref = useRef<HTMLElement>(null);

  useEffect(() => {
    const nav = ref.current!;
    const sync = () => {
      const left = nav.scrollWidth - nav.clientWidth - nav.scrollLeft;
      nav.style.setProperty('--fade-start', nav.scrollLeft > 1 ? '32px' : '0px');
      nav.style.setProperty('--fade-end', left > 1 ? '32px' : '0px');
    };
    nav.querySelector('[aria-current]')?.scrollIntoView({ inline: 'center', block: 'nearest' });
    sync();
    nav.addEventListener('scroll', sync, { passive: true });
    const observer = new ResizeObserver(sync);
    observer.observe(nav);
    return () => {
      nav.removeEventListener('scroll', sync);
      observer.disconnect();
    };
  }, [activeSlug, collections]);

  return (
    <nav ref={ref} aria-label="公开合集" className="sz-names no-scrollbar">
      <Link
        to="/"
        data-testid="collection-pill-__all__"
        aria-current={activeSlug === null ? 'page' : undefined}
      >
        <Here on={activeSlug === null} />
        <span>全部</span>
        {wallCount !== null && <sup>{wallCount}</sup>}
      </Link>
      {collections.map((col) => (
        <Link
          key={col.id}
          to={`/c/${encodeURIComponent(col.slug)}`}
          data-testid={`collection-pill-${col.id}`}
          aria-current={activeSlug === col.slug ? 'page' : undefined}
        >
          <Here on={activeSlug === col.slug} />
          <span>{col.name}</span>
          <sup>{col.publicMediaCount}</sup>
        </Link>
      ))}
    </nav>
  );
}

/** Collection names are both the navigation and the only headline on the wall. */
export function PublicTopBar({
  collections,
  wallCount,
  activeSlug,
  searchQuery,
  searchTag,
  found,
  suggestedTags,
  viewMode,
  bare,
  onViewModeChange,
  onSearch,
}: PublicTopBarProps) {
  const here = collections.find((col) => col.slug === activeSlug);
  const searching = searchQuery.length > 0 || searchTag.length > 0;

  return (
    <header data-testid="public-topbar" data-searching={searching && !bare} className="sz-top">
      <Link to="/" className="sz-brand" aria-label="Shizuku 首页">
        <img src="/icon-light.svg" alt="" width={32} height={32} />
      </Link>

      {collections.length > 0 && (
        <CollectionNames collections={collections} activeSlug={activeSlug} wallCount={wallCount} />
      )}

      {!bare && (
        <PublicSearch
          searchQuery={searchQuery}
          searchTag={searchTag}
          found={found}
          suggestedTags={suggestedTags}
          within={here?.name}
          onSearch={onSearch}
        />
      )}

      <div className="sz-acts">
        {!bare && <ViewSwitch mode={viewMode} onChange={onViewModeChange} />}
        <ThemeToggle />
        <Tip label="进入私库">
          <Link
            to="/library"
            data-testid="enter-library-link"
            aria-label="进入私库"
            className="sz-icon-btn"
          >
            <Icon icon={Lock} />
          </Link>
        </Tip>
      </div>
    </header>
  );
}
