import type { PublicCollectionDTO } from '@shizuku/shared';
import { Lock, Search, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';

import {
  formatPublicSearchInput,
  parsePublicSearchInput,
  type ParsedPublicSearch,
} from '../lib/search';
import type { ViewMode } from '../lib/view-mode';
import { Icon } from './Icon';
import { ViewSwitch } from './ViewSwitch';

const LIVE_SEARCH_DELAY_MS = 280;

export interface PublicTopBarProps {
  readonly collections: readonly PublicCollectionDTO[];
  readonly activeSlug: string | null;
  readonly searchQuery: string;
  readonly searchTag: string;
  readonly suggestedTags: readonly string[];
  readonly viewMode: ViewMode;
  readonly onViewModeChange: (next: ViewMode) => void;
  readonly onSearch: (parsed: ParsedPublicSearch) => void;
}

/** Collection names are both the navigation and the only headline on the wall. */
export function PublicTopBar({
  collections,
  activeSlug,
  searchQuery,
  searchTag,
  suggestedTags,
  viewMode,
  onViewModeChange,
  onSearch,
}: PublicTopBarProps) {
  const fromUrl = formatPublicSearchInput({ q: searchQuery, tag: searchTag });
  const [open, setOpen] = useState(fromUrl.length > 0);
  const [draft, setDraft] = useState(fromUrl);
  const inputRef = useRef<HTMLInputElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const submittedRef = useRef(fromUrl);

  // Follow the URL (back button, tag links) without overwriting what is being typed.
  useEffect(() => {
    if (fromUrl !== submittedRef.current) {
      submittedRef.current = fromUrl;
      setDraft(fromUrl);
    }
    if (fromUrl) {
      setOpen(true);
    }
  }, [fromUrl]);

  const submit = (text: string) => {
    const parsed = parsePublicSearchInput(text);
    const normalized = formatPublicSearchInput(parsed);
    if (normalized !== submittedRef.current) {
      submittedRef.current = normalized;
      onSearch(parsed);
    }
  };

  useEffect(() => {
    if (!open) {
      return;
    }
    const timer = window.setTimeout(() => submit(draft), LIVE_SEARCH_DELAY_MS);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft, open]);

  const openSearch = () => {
    setOpen(true);
    requestAnimationFrame(() => inputRef.current?.focus());
  };

  const closeSearch = () => {
    setDraft('');
    setOpen(false);
    submit('');
    requestAnimationFrame(() => triggerRef.current?.focus());
  };

  const pickTag = (tag: string | undefined) => {
    const text = formatPublicSearchInput({ q: parsePublicSearchInput(draft).q, tag });
    setDraft(text);
    submit(text);
  };

  const names = [
    { key: '__all__', label: '全部', count: null, to: '/', active: activeSlug === null },
    ...collections.map((col) => ({
      key: col.id,
      label: col.name,
      count: col.publicMediaCount,
      to: `/c/${encodeURIComponent(col.slug)}`,
      active: activeSlug === col.slug,
    })),
  ];

  return (
    <header data-testid="public-topbar" className="sz-top">
      <Link to="/" className="sz-brand" aria-label="Shizuku 首页">
        <img src="/icon-light.svg" alt="" width={32} height={32} />
      </Link>

      {open ? (
        <form
          data-testid="public-search-form"
          className="sz-find"
          onSubmit={(event) => {
            event.preventDefault();
            submit(draft);
          }}
        >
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
            placeholder="标题，或 #标签"
            aria-label="搜索公开图墙"
          />
          <div className="sz-tags no-scrollbar">
            {searchTag && (
              <button
                type="button"
                onClick={() => pickTag(undefined)}
                data-testid="active-tag-chip"
                aria-label={`清除标签筛选 ${searchTag}`}
                aria-pressed="true"
              >
                #{searchTag}
              </button>
            )}
            {suggestedTags
              .filter((tag) => tag !== searchTag)
              .map((tag) => (
                <button key={tag} type="button" onClick={() => pickTag(tag)}>
                  {tag}
                </button>
              ))}
          </div>
        </form>
      ) : (
        <nav aria-label="公开合集" className="sz-names no-scrollbar">
          {names.map((name) => (
            <Link
              key={name.key}
              to={name.to}
              data-testid={`collection-pill-${name.key}`}
              aria-current={name.active ? 'page' : undefined}
            >
              {name.label}
              {name.count !== null && <sup>{name.count}</sup>}
            </Link>
          ))}
        </nav>
      )}

      <div className="sz-acts">
        {open ? (
          <button
            type="button"
            onClick={closeSearch}
            data-testid="public-search-clear"
            aria-label="清除并关闭搜索"
            className="sz-icon-btn"
          >
            <Icon icon={X} />
          </button>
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
        )}
        <ViewSwitch mode={viewMode} onChange={onViewModeChange} />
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
