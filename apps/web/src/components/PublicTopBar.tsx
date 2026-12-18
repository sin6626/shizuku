import type { PublicCollectionDTO, PublicOwnerDTO } from '@shizuku/shared';
import { Lock } from 'kubai-icons-react/line';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';

import type { ParsedPublicSearch } from '../lib/search';
import { useTurnLink } from '../lib/use-turn-link';
import type { ViewMode } from '../lib/view-mode';
import { BrandMark } from './BrandMark';
import { DropNo } from './DropNo';
import { Icon } from './Icon';
import { PublicSearch } from './PublicSearch';
import { Saying } from './Saying';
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
  /** How much of this page's feed is loaded, 0 to 1: the drop in the icon fills up to it as the wall is seen. */
  readonly seen: number;
  /** The newest pictures here, for the little layouts in the view switch. */
  readonly thumbs: readonly string[];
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
          {wallCount !== null && <small className="sz-count">{wallCount}</small>}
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
            <small className="sz-count">{col.publicMediaCount}</small>
          </span>
        </Link>
      ))}
    </nav>
  );
}

const MET = 'shizuku:met';

function readMet(): boolean {
  try {
    return sessionStorage.getItem(MET) === '1';
  } catch {
    return false;
  }
}

/**
 * Who keeps this wall, when there are no collections to list: the face and name of the account the
 * owner signs in with (the name can be changed in settings). The face is blue and white like the
 * pictures until a pointer meets it; then it stays in colour for the rest of this tab's session.
 */
function Me({ count, owner }: { readonly count: number; readonly owner: PublicOwnerDTO }) {
  const [met, setMet] = useState(readMet);
  const meet = () => {
    if (met) return;
    setMet(true);
    try {
      sessionStorage.setItem(MET, '1');
    } catch (error) {
      console.warn('[shizuku] the face stays in colour only until this page is left', error);
    }
  };

  return (
    <div className="sz-me" data-testid="public-me" data-met={met} onPointerEnter={meet}>
      {owner.avatarUrl !== null && (
        <span className="sz-me-face sz-cyan">
          <img className="sz-mono" src={owner.avatarUrl} alt="" draggable={false} />
          <img className="sz-color" src={owner.avatarUrl} alt="" draggable={false} />
        </span>
      )}
      <span className="sz-me-who">
        {owner.name !== null && <b>{owner.name}</b>}
        <Saying />
        <DropNo n={count} said={`已攒 ${count} 滴`} />
      </span>
    </div>
  );
}

/** Collection names are both the navigation and the only headline on the wall. */
export function PublicTopBar({
  collections,
  wallCount,
  owner,
  seen,
  thumbs,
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
  const here = collections.find((col) => col.slug === activeSlug);
  const searching = searchQuery.length > 0 || searchTag.length > 0;

  return (
    <header data-testid="public-topbar" data-searching={searching && !bare} className="sz-top">
      <Link to="/" className="sz-brand" aria-label="Shizuku 首页">
        <BrandMark seen={seen} />
      </Link>

      {collections.length > 0 ? (
        <CollectionNames collections={collections} activeSlug={activeSlug} wallCount={wallCount} />
      ) : (
        // Collections and the count come in one answer: until it is in, nobody is named
        wallCount !== null && owner !== null && <Me count={wallCount} owner={owner} />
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
        {!bare && <ViewSwitch mode={viewMode} onChange={onViewModeChange} thumbs={searching ? [] : thumbs} />}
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
    </header>
  );
}
