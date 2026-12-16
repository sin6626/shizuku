import { Hash, Search, X } from 'kubai-icons-react/line';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useRef, useState } from 'react';

import { MOTION_CURVE, MOTION_DURATIONS, SPRINGS, springOrFade, useReducedMotionFlag } from '../lib/motion';
import { parsePublicSearchInput, type ParsedPublicSearch } from '../lib/search';
import { useMedia } from '../lib/use-media';
import { Icon } from './Icon';
import { Tip } from './ui/tooltip';

const LIVE_SEARCH_DELAY_MS = 280;
const FIELD_WIDTH = 340;
/** Phones lay the open field over the whole bar instead of squeezing the collection names. */
const PHONE = '(max-width: 699px)';

export interface PublicSearchProps {
  readonly searchQuery: string;
  readonly searchTag: string;
  /** How many pictures the search found; null while nothing is being searched for. */
  readonly found: string | null;
  readonly suggestedTags: readonly string[];
  /** The collection on show, if any: the search stays inside it. */
  readonly within?: string;
  readonly onSearch: (next: ParsedPublicSearch) => void;
}

/**
 * A search icon that opens into a field with a spring, and a white panel of tags below it.
 * Esc or a click anywhere else folds it away; that click lands nowhere else.
 */
export function PublicSearch({
  searchQuery,
  searchTag,
  found,
  suggestedTags,
  within,
  onSearch,
}: PublicSearchProps) {
  const reduced = useReducedMotionFlag();
  const phone = useMedia(PHONE);
  const searching = searchQuery.length > 0 || searchTag.length > 0;
  const [open, setOpen] = useState(searching);
  const [panel, setPanel] = useState(false);
  const [draft, setDraft] = useState(searchQuery);
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const askedRef = useRef(searchQuery);
  /** Esc hands focus back to the icon once the field has folded into it, so its tooltip opens where it stays. */
  const refocusRef = useRef(false);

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

  const openSearch = () => {
    refocusRef.current = false;
    setOpen(true);
    setPanel(true);
    requestAnimationFrame(() => inputRef.current?.focus());
  };

  /** Focus goes back to the icon only for the keyboard; a tap should not light up its ring and tooltip. */
  const closeSearch = (returnFocus: boolean) => {
    setDraft('');
    setOpen(false);
    setPanel(false);
    ask({});
    refocusRef.current = returnFocus;
    if (!returnFocus) {
      inputRef.current?.blur();
    }
  };

  /** A click elsewhere folds the panel and lets go of the field; with nothing asked for, the field folds too. */
  const foldAway = () => {
    setPanel(false);
    inputRef.current?.blur();
    if (!draft.trim() && !searchTag) {
      setOpen(false);
    }
  };

  // The click that folds the panel still does what it was for: a picture opens on the first click.
  const foldRef = useRef(foldAway);
  foldRef.current = foldAway;
  useEffect(() => {
    if (!panel) {
      return;
    }
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) {
        foldRef.current();
      }
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    return () => window.removeEventListener('pointerdown', onPointerDown, true);
  }, [panel]);

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'Escape' && !event.nativeEvent.isComposing && event.keyCode !== 229) {
      event.preventDefault();
      event.stopPropagation();
      closeSearch(true);
    }
  };

  const allTags =
    !searchTag || suggestedTags.includes(searchTag) ? suggestedTags : [searchTag, ...suggestedTags];
  // Tags are offered on an empty field and while a `#tag` is typed. Plain words search pictures, and the panel
  // stays out of the results' way, even when the words happen to be a tag's name.
  const asked = draft.trim();
  const typed = asked.replace(/^#/, '').toLowerCase();
  const tags =
    asked === ''
      ? allTags
      : asked.startsWith('#')
        ? allTags.filter((tag) => tag === searchTag || tag.toLowerCase().includes(typed))
        : [];
  const spring = springOrFade(SPRINGS.dialog, reduced);

  // The field grows out of the icon and folds back into it. The icon floats over the field's left end, where the
  // field's own glyph sits `nudge` further right; on a phone the field hangs from the bar's right end, so it also
  // slides `x` over to the icon, whose right edge is the slot's.
  const iconWidth = phone ? 44 : 40;
  const nudge = phone ? 2 : 4;
  const fieldWidth = phone ? document.documentElement.clientWidth - 16 : FIELD_WIDTH;
  const atIcon = {
    width: iconWidth,
    x:
      phone && rootRef.current
        ? rootRef.current.getBoundingClientRect().right - (document.documentElement.clientWidth - 8)
        : 0,
  };
  const foldSeconds = (phone ? MOTION_DURATIONS.mobile : MOTION_DURATIONS.desktop).panelMs / 1000;
  // Fades only once it is nearly the icon's size, as the icon fades in on top of it
  const handOver = { duration: foldSeconds / 2, delay: foldSeconds / 2, ease: 'linear' } as const;

  return (
    <div ref={rootRef} className="sz-search-slot" data-open={open} onKeyDown={onKeyDown}>
      <AnimatePresence
        initial={false}
        onExitComplete={() => {
          if (refocusRef.current) {
            refocusRef.current = false;
            triggerRef.current?.focus();
          }
        }}
      >
        {open ? (
          <motion.form
            key="field"
            data-testid="public-search-form"
            className="sz-find"
            role="search"
            // A phone's field lies over the collection names, so it is solid from the start: nothing reads through it
            initial={reduced ? { width: fieldWidth, x: 0, opacity: 0 } : { ...atIcon, opacity: phone ? 1 : 0.4 }}
            animate={{ width: fieldWidth, x: 0, opacity: 1 }}
            exit={
              reduced
                ? { opacity: 0, transition: spring }
                : {
                    ...atIcon,
                    opacity: 0,
                    transition: { duration: foldSeconds, ease: MOTION_CURVE, opacity: handOver },
                  }
            }
            transition={spring}
            onSubmit={(event) => {
              event.preventDefault();
              const { q = '', tag = searchTag } = parsePublicSearchInput(draft);
              setDraft(q);
              ask({ q, tag });
              // Asked: the tags step out of the way of the results, and a phone puts its keyboard away
              setPanel(false);
              if (phone) {
                inputRef.current?.blur();
              }
            }}
          >
            <Icon icon={Search} />
            {searchTag && (
              <button
                type="button"
                className="sz-find-token"
                data-testid="active-tag-chip"
                aria-label={`去掉标签 ${searchTag}`}
                onClick={() => ask({ q: draft.trim(), tag: '' })}
              >
                {searchTag}
                <Icon icon={X} size={11} strokeWidth={2.2} />
              </button>
            )}
            <input
              ref={inputRef}
              type="search"
              value={draft}
              onChange={(event) => {
                setDraft(event.target.value);
                setPanel(true);
              }}
              onFocus={() => setPanel(true)}
              onClick={() => setPanel(true)}
              data-testid="public-search-input"
              placeholder={within ? `在「${within}」里找` : '标题，或 #标签'}
              aria-label={within ? `在「${within}」里搜索` : '搜索公开图墙'}
            />
            <AnimatePresence initial={false}>
              {found && (
                <motion.output
                  key={found}
                  data-testid="public-search-count"
                  className="tabular-nums"
                  initial={reduced ? { opacity: 0 } : { opacity: 0, y: -6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0 }}
                  transition={springOrFade(SPRINGS.pop, reduced)}
                >
                  {found}
                </motion.output>
              )}
            </AnimatePresence>
            <button
              type="button"
              // `detail` is 0 when Enter or Space pressed the button
              onClick={(event) => closeSearch(event.detail === 0)}
              data-testid="public-search-clear"
              aria-label="清除并关闭搜索"
              className="sz-icon-btn"
            >
              <Icon icon={X} />
            </button>
          </motion.form>
        ) : (
          <motion.span
            key="icon"
            initial={{ opacity: 0, x: reduced ? 0 : nudge }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: reduced ? 0 : nudge, transition: { duration: reduced ? 0.15 : 0.08 } }}
            transition={reduced ? spring : handOver}
            className="sz-search-icon"
          >
            <Tip label="搜索">
              <button
                ref={triggerRef}
                type="button"
                onClick={openSearch}
                data-testid="public-search-trigger"
                aria-label="搜索"
                className="sz-icon-btn"
              >
                <Icon icon={Search} />
              </button>
            </Tip>
          </motion.span>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {open && panel && tags.length > 0 && (
          <motion.div
            className="sz-search-panel"
            data-testid="public-search-panel"
            initial={reduced ? { opacity: 0 } : { opacity: 0, y: -8, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={reduced ? { opacity: 0 } : { opacity: 0, y: -6, transition: { duration: 0.14 } }}
            transition={springOrFade(SPRINGS.pop, reduced)}
          >
            <p className="sz-search-panel-title">
              <Icon icon={Hash} />
              按标签看
            </p>
            <div role="group" aria-label="标签" className="sz-tags">
              {tags.map((tag) => {
                const active = tag === searchTag;
                return (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => ask({ q: draft.trim(), tag: active ? '' : tag })}
                    aria-pressed={active}
                  >
                    {tag}
                  </button>
                );
              })}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
