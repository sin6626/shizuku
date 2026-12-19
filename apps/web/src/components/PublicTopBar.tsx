import type { PublicCollectionDTO, PublicOwnerDTO } from '@shizuku/shared';
import { Lock } from 'kubai-icons-react/line';
import { useEffect, useRef, type MouseEvent } from 'react';
import { Link, useLocation } from 'react-router';

import { backToStart } from '../lib/back-to-start';
import { useReducedMotionFlag } from '../lib/motion';
import type { ParsedPublicSearch } from '../lib/search';
import { useTurnLink } from '../lib/use-turn-link';
import type { ViewMode } from '../lib/view-mode';
import { BrandMark, WaterLine } from './BrandMark';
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
  /** Who keeps the wall, from the same answer as the collections; null until it is in. */
  readonly owner: PublicOwnerDTO | null;
  /** How much of this page's feed is loaded, 0 to 1: the water under the bar rises to it as the wall is seen. */
  readonly seen: number;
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
        <span>
          全部
          {wallCount !== null && <small className="sz-figures">{wallCount}</small>}
        </span>
      </Link>
      {collections.map((col) => (
        <Link
          key={col.id}
          to={`/c/${encodeURIComponent(col.slug)}`}
          data-testid={`collection-pill-${col.id}`}
          aria-current={activeSlug === col.slug ? 'page' : undefined}
        >
          <Here on={activeSlug === col.slug} />
          <span>
            {col.name}
            <small className="sz-figures">{col.publicMediaCount}</small>
          </span>
        </Link>
      ))}
    </nav>
  );
}

/**
 * Who keeps the wall, once the server has said: their face in its own colours, their name, and how many pictures the
 * wall holds in oldstyle figures. Whatever is unknown is left out; with nothing to say, nothing is drawn.
 */
function Byline({ owner, count }: { readonly owner: PublicOwnerDTO; readonly count: number }) {
  if (owner.avatarUrl === null && owner.name === null && count === 0) {
    return null;
  }
  return (
    <p className="sz-top-by" data-testid="public-me">
      {owner.avatarUrl !== null && (
        <span className="sz-top-face">
          <img src={owner.avatarUrl} alt="" draggable={false} />
        </span>
      )}
      {owner.name !== null && <b className="sz-top-name">{owner.name}</b>}
      {count > 0 && (
        <span className="sz-top-total" data-testid="public-me-total">
          <span className="sz-figures">{count}</span>
          <small>张</small>
        </span>
      )}
    </p>
  );
}

/**
 * The public wall's one bar, in three parts: who keeps it on the left, the collections in the middle (centred on the
 * bar while there is room, scrolling sideways when there is not), the tools on the right.
 */
export function PublicTopBar({
  collections,
  wallCount,
  owner,
  seen,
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
  const enterLibrary = useTurnLink('/library', 'in');
  const location = useLocation();
  const reduced = useReducedMotionFlag();
  // Already on the whole wall, the name has nowhere to go: it takes the visitor back to where the wall starts
  const goHome = (event: MouseEvent<HTMLAnchorElement>) => {
    const home = location.pathname === '/' && location.search === '';
    if (!home || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      return;
    }
    event.preventDefault();
    backToStart(reduced);
  };
  const here = collections.find((col) => col.slug === activeSlug);
  const searching = searchQuery.length > 0 || searchTag.length > 0;

  return (
    <header
      data-testid="public-topbar"
      data-searching={searching && !bare}
      data-collections={collections.length > 0}
      className="sz-top"
    >
      <div className="sz-top-left">
        <Link to="/" className="sz-brand" aria-label="Shizuku 首页" data-testid="brand-home" onClick={goHome}>
          <BrandMark />
        </Link>
        {owner !== null && wallCount !== null && <Byline owner={owner} count={wallCount} />}
      </div>

      <div className="sz-top-mid">
        {collections.length > 0 && (
          <CollectionNames collections={collections} activeSlug={activeSlug} wallCount={wallCount} />
        )}
      </div>

      <div className="sz-top-right">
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
              onClick={enterLibrary}
              aria-label="进入私库"
              className="sz-icon-btn"
            >
              <Icon icon={Lock} />
            </Link>
          </Tip>
        </div>
      </div>
      <WaterLine seen={seen} />
    </header>
  );
}
