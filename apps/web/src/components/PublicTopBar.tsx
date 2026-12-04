import type { PublicCollectionDTO } from '@shizuku/shared';
import { Lock, Search, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';

import { parsePublicSearchInput, type ParsedPublicSearch } from '../lib/search';
import type { ViewMode } from '../lib/view-mode';
import { Icon } from './Icon';
import { ViewSwitch } from './ViewSwitch';

const LIVE_SEARCH_DELAY_MS = 280;

export interface PublicTopBarProps {
  readonly collections: readonly PublicCollectionDTO[];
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

/** Collection names that do not fit scroll sideways. Whichever end has more to show fades out. */
function CollectionNames({
  collections,
  activeSlug,
}: Pick<PublicTopBarProps, 'collections' | 'activeSlug'>) {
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
        全部
      </Link>
      {collections.map((col) => (
        <Link
          key={col.id}
          to={`/c/${encodeURIComponent(col.slug)}`}
          data-testid={`collection-pill-${col.id}`}
          aria-current={activeSlug === col.slug ? 'page' : undefined}
        >
          {col.name}
          <sup>{col.publicMediaCount}</sup>
        </Link>
      ))}
    </nav>
  );
}

/** Collection names are both the navigation and the only headline on the wall. */
export function PublicTopBar({
  collections,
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
  const searching = searchQuery.length > 0 || searchTag.length > 0;
  const [open, setOpen] = useState(searching);
  const [draft, setDraft] = useState(searchQuery);
  const inputRef = useRef<HTMLInputElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const askedRef = useRef(searchQuery);

  // Follow the URL (back button, "clear search") without overwriting what is being typed.
  useEffect(() => {
    if (searchQuery !== askedRef.current) {
      askedRef.current = searchQuery;
      setDraft(searchQuery);
    }
  }, [searchQuery]);
  useEffect(() => {
    if (searching) {
      setOpen(true);
    }
  }, [searching]);

  const ask = ({ q = '', tag = '' }: ParsedPublicSearch) => {
    if (q !== searchQuery || tag !== searchTag) {
      askedRef.current = q;
      onSearch({ q, tag });
    }
  };

  useEffect(() => {
    // A #tag counts once it is finished, with Enter.
    if (!open || draft.includes('#')) {
      return;
    }
    const timer = window.setTimeout(
      () => ask({ q: draft.trim(), tag: searchTag }),
      LIVE_SEARCH_DELAY_MS,
    );
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft, open, searchTag]);

  const submit = () => {
    const { q = '', tag = searchTag } = parsePublicSearchInput(draft);
    setDraft(q);
    ask({ q, tag });
  };

  const openSearch = () => {
    setOpen(true);
    requestAnimationFrame(() => inputRef.current?.focus());
  };

  const closeSearch = () => {
    setDraft('');
    setOpen(false);
    ask({});
    requestAnimationFrame(() => triggerRef.current?.focus());
  };

  const here = collections.find((col) => col.slug === activeSlug);
  const tags =
    !searchTag || suggestedTags.includes(searchTag) ? suggestedTags : [searchTag, ...suggestedTags];

  return (
    <header data-testid="public-topbar" data-searching={open && !bare} className="sz-top">
      <Link to="/" className="sz-brand" aria-label="Shizuku 首页">
        <img src="/icon-light.svg" alt="" width={32} height={32} />
      </Link>

      {collections.length > 0 && (
        <CollectionNames collections={collections} activeSlug={activeSlug} />
      )}

      {!bare && open && tags.length > 0 && (
        <div role="group" aria-label="标签" className="sz-tags no-scrollbar">
          {tags.map((tag) => {
            const active = tag === searchTag;
            return (
              <button
                key={tag}
                type="button"
                onClick={() => ask({ q: draft.trim(), tag: active ? '' : tag })}
                data-testid={active ? 'active-tag-chip' : undefined}
                aria-pressed={active}
              >
                {tag}
              </button>
            );
          })}
        </div>
      )}

      {!bare &&
        (open ? (
          <form
            data-testid="public-search-form"
            className="sz-find"
            onSubmit={(event) => {
              event.preventDefault();
              submit();
            }}
          >
            <Icon icon={Search} />
            <input
              ref={inputRef}
              type="search"
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  event.preventDefault();
                  closeSearch();
                }
              }}
              data-testid="public-search-input"
              placeholder={here ? `在「${here.name}」里找` : '标题，或 #标签'}
              aria-label={here ? `在「${here.name}」里搜索` : '搜索公开图墙'}
            />
            {found && (
              <output data-testid="public-search-count" className="tabular-nums">
                {found}
              </output>
            )}
            <button
              type="button"
              onClick={closeSearch}
              data-testid="public-search-clear"
              aria-label="清除并关闭搜索"
              title="关闭（Esc）"
              className="sz-icon-btn"
            >
              <Icon icon={X} />
            </button>
          </form>
        ) : (
          <button
            ref={triggerRef}
            type="button"
            onClick={openSearch}
            data-testid="public-search-trigger"
            aria-label="搜索"
            title="搜索"
            className="sz-icon-btn"
          >
            <Icon icon={Search} />
          </button>
        ))}

      <div className="sz-acts">
        {!bare && <ViewSwitch mode={viewMode} onChange={onViewModeChange} />}
        <Link
          to="/library"
          data-testid="enter-library-link"
          aria-label="进入私库"
          title="进入私库"
          className="sz-icon-btn"
        >
          <Icon icon={Lock} />
        </Link>
      </div>
    </header>
  );
}
