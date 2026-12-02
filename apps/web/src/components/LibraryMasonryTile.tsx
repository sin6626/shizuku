import type { AdminMediaDTO } from '@shizuku/shared';
import { Check, Eye, Link2, MoreHorizontal, RotateCcw, Trash2 } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';

import { copyTextToClipboard } from '../lib/clipboard';
import { useLightboxVisibility } from '../lib/lightbox-context';
import type { RectBox } from '../lib/lightbox-math';
import { createPanelTransition, useReducedMotionFlag } from '../lib/motion';
import { decodeThumbHashDataUrl } from '../lib/thumbhash';
import { Icon } from './Icon';

export interface LibraryMasonryTileProps {
  readonly item: AdminMediaDTO;
  readonly onOpenLightbox: (item: AdminMediaDTO, originRect: RectBox) => void;
  readonly onActionError: (message: string) => void;
  readonly selected?: boolean;
  readonly selectionMode?: boolean;
  readonly isTrashView?: boolean;
  readonly onToggleSelect?: (item: AdminMediaDTO, shiftKey: boolean) => void;
  readonly onRestoreItem?: (item: AdminMediaDTO) => void;
  readonly onRequestPurgeItem?: (item: AdminMediaDTO) => void;
}

export function LibraryMasonryTile({
  item,
  onOpenLightbox,
  onActionError,
  selected = false,
  selectionMode = false,
  isTrashView = false,
  onToggleSelect,
  onRestoreItem,
  onRequestPurgeItem,
}: LibraryMasonryTileProps) {
  const reducedMotion = useReducedMotionFlag();
  const panelTransition = createPanelTransition(reducedMotion);
  const { hiddenMediaId } = useLightboxVisibility();
  const hiddenByLightbox = hiddenMediaId === item.id;

  const tileLinkRef = useRef<HTMLAnchorElement>(null);
  const thumbImgRef = useRef<HTMLImageElement>(null);
  const menuContainerRef = useRef<HTMLDivElement>(null);
  const menuBtnRef = useRef<HTMLButtonElement>(null);
  const copyTimerRef = useRef<number | null>(null);

  const [thumbLoaded, setThumbLoaded] = useState(false);
  const [gifActive, setGifActive] = useState(false);
  const [gifReady, setGifReady] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  const thumbhashDataUrl = useMemo(
    () => decodeThumbHashDataUrl(item.thumbhash),
    [item.thumbhash],
  );

  useEffect(() => {
    const el = thumbImgRef.current;
    if (el && el.complete && el.naturalWidth > 0) {
      setThumbLoaded(true);
    }
  }, [item.thumbUrl]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!menuOpen) {
      return;
    }
    const handlePointerDown = (event: PointerEvent) => {
      if (
        menuContainerRef.current &&
        event.target instanceof Node &&
        !menuContainerRef.current.contains(event.target)
      ) {
        setMenuOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        setMenuOpen(false);
        requestAnimationFrame(() => menuBtnRef.current?.focus({ preventScroll: true }));
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [menuOpen]);

  const isGif = item.mediaType === 'gif';

  const triggerOpenLightbox = () => {
    const rect = tileLinkRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) {
      return;
    }
    onOpenLightbox(item, {
      left: rect.left,
      top: rect.top,
      width: rect.width,
      height: rect.height,
    });
  };

  const handleTileClick = (event: React.MouseEvent<HTMLAnchorElement>) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey) {
      return;
    }
    if (onToggleSelect && (event.shiftKey || selectionMode)) {
      event.preventDefault();
      onToggleSelect(item, event.shiftKey);
      return;
    }
    event.preventDefault();
    triggerOpenLightbox();
  };

  const handleCopyPublicLink = async () => {
    setMenuOpen(false);
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    const shareUrl = `${origin}/m/${encodeURIComponent(item.id)}`;
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    try {
      await copyTextToClipboard(shareUrl);
      setCopiedLink(true);
      copyTimerRef.current = window.setTimeout(() => setCopiedLink(false), 1800);
    } catch (err: unknown) {
      onActionError(err instanceof Error ? err.message : '复制公开链接失败，请手动复制');
    }
  };

  return (
    <article
      className={`group relative w-full ${hiddenByLightbox ? 'invisible' : ''}`}
      data-testid={`library-card-${item.id}`}
      data-media-visibility={item.visibility}
      data-selected={selected ? 'true' : 'false'}
      data-lightbox-hidden={hiddenByLightbox ? 'true' : 'false'}
      onMouseEnter={() => {
        if (isGif) {
          setGifActive(true);
        }
      }}
      onMouseLeave={() => {
        if (isGif) {
          setGifActive(false);
          setGifReady(false);
        }
      }}
      onFocus={() => {
        if (isGif) {
          setGifActive(true);
        }
      }}
      onBlur={(event) => {
        if (isGif && !event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setGifActive(false);
          setGifReady(false);
        }
      }}
    >
      <div className="relative">
        <Link
          ref={tileLinkRef}
          to={`/m/${encodeURIComponent(item.id)}`}
          onClick={handleTileClick}
          data-testid={`media-tile-${item.id}`}
          data-has-thumbhash={thumbhashDataUrl ? 'true' : 'false'}
          aria-label={item.title ?? '查看图片'}
          className={`shizuku-tile-frame block w-full focus-visible:outline-2 focus-visible:outline-[#1D4ED8] ${
            selected ? 'ring-2 ring-[#1D4ED8] ring-offset-2' : ''
          }`}
          style={{
            aspectRatio: `${item.width} / ${item.height}`,
            backgroundColor: item.dominantColor ?? '#F5F5F7',
            ...(thumbhashDataUrl
              ? {
                  backgroundImage: `url("${thumbhashDataUrl}")`,
                  backgroundSize: 'cover',
                  backgroundPosition: 'center',
                }
              : {}),
          }}
        >
          <img
            ref={thumbImgRef}
            src={item.thumbUrl}
            alt={item.title ?? ''}
            width={item.width}
            height={item.height}
            loading="lazy"
            decoding="async"
            onLoad={() => setThumbLoaded(true)}
            className={`block h-full w-full object-contain transition-opacity duration-200 ${
              thumbLoaded ? 'opacity-100' : 'opacity-0'
            }`}
          />

          {isGif && gifActive && (
            <img
              src={item.displayUrl}
              alt=""
              aria-hidden="true"
              data-testid="gif-animated-layer"
              decoding="async"
              onLoad={() => setGifReady(true)}
              className={`pointer-events-none absolute inset-0 z-[1] block h-full w-full object-contain transition-opacity duration-150 ${
                gifReady ? 'opacity-100' : 'opacity-0'
              }`}
            />
          )}

          {/* Bottom-right pure-white pill with cobalt dot for public items (zero overlap with top-left select box) */}
          {item.visibility === 'public' && !isTrashView && (
            <span
              data-testid={`library-public-badge-${item.id}`}
              className="pointer-events-none absolute right-3 bottom-3 z-[3] inline-flex items-center gap-1.5 rounded-full bg-[#FFFFFF] px-2.5 py-1 text-[12px] font-medium leading-none text-[#181818] ring-1 ring-[rgba(24,24,24,0.08)] shadow-[0_2px_8px_rgba(24,24,24,0.06)]"
            >
              <span className="h-2 w-2 rounded-full bg-[#1D4ED8]" />
              <span>已公开</span>
            </span>
          )}

          {isGif && (
            <span
              data-testid={`gif-badge-${item.id}`}
              className="pointer-events-none absolute bottom-3 left-3 z-[3] inline-flex items-center rounded-[8px] bg-[rgba(24,24,24,0.72)] px-2 py-1 font-mono text-[11px] font-semibold leading-none tracking-[0.06em] text-[#FFFFFF]"
            >
              GIF
            </span>
          )}
        </Link>

        {/* Top-left multi-select checkbox */}
        {onToggleSelect && (
          <button
            type="button"
            aria-pressed={selected}
            aria-label={selected ? '取消选择' : '选择图片'}
            data-testid={`library-select-btn-${item.id}`}
            data-pinned={selected || selectionMode ? 'true' : 'false'}
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              onToggleSelect(item, event.shiftKey);
            }}
            className={`shizuku-tile-action !left-3 !right-auto !top-3 ${
              selected
                ? '!bg-[#1D4ED8] !text-[#FFFFFF] !shadow-none'
                : '!bg-[#FFFFFF] !text-[#181818]'
            }`}
          >
            {selected ? (
              <Icon icon={Check} />
            ) : (
              <span className="h-3.5 w-3.5 rounded-[4px] border border-[rgba(24,24,24,0.32)]" />
            )}
          </button>
        )}

        {/* Top-right intent-revealed secondary action + solid #FFFFFF popover */}
        <div ref={menuContainerRef} className="absolute top-3 right-3 z-10">
          <button
            ref={menuBtnRef}
            type="button"
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              setMenuOpen((prev) => !prev);
            }}
            data-testid={`library-tile-action-${item.id}`}
            data-pinned={menuOpen || copiedLink ? 'true' : 'false'}
            aria-label="更多操作"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            className="shizuku-tile-action !static"
          >
            <Icon icon={copiedLink ? Check : MoreHorizontal} />
          </button>

          <AnimatePresence>
            {menuOpen && (
              <motion.div
                role="menu"
                aria-label="图片操作"
                data-testid={`library-tile-menu-${item.id}`}
                initial={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: -4 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: -4 }}
                transition={panelTransition}
                style={{ transformOrigin: 'top right' }}
                className="absolute top-10 right-0 z-30 w-[168px] rounded-[16px] bg-[#FFFFFF] p-2 ring-1 ring-[rgba(24,24,24,0.08)] shadow-[0_4px_16px_rgba(24,24,24,0.06)]"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    triggerOpenLightbox();
                  }}
                  className="flex h-9 w-full items-center gap-2 rounded-[8px] px-3 text-[14px] text-[#181818] hover:bg-[#F5F5F7]"
                >
                  <Icon icon={Eye} className="text-[#6A6A6A]" />
                  <span>查看大图</span>
                </button>
                {item.visibility === 'public' && !isTrashView && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={handleCopyPublicLink}
                    className="flex h-9 w-full items-center gap-2 rounded-[8px] px-3 text-[14px] text-[#181818] hover:bg-[#F5F5F7]"
                  >
                    <Icon icon={Link2} className="text-[#6A6A6A]" />
                    <span>复制公开链接</span>
                  </button>
                )}
                {isTrashView && onRestoreItem && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      onRestoreItem(item);
                    }}
                    className="flex h-9 w-full items-center gap-2 rounded-[8px] px-3 text-[14px] text-[#1D4ED8] hover:bg-[#F5F5F7]"
                  >
                    <Icon icon={RotateCcw} />
                    <span>恢复图片</span>
                  </button>
                )}
                {isTrashView && onRequestPurgeItem && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      onRequestPurgeItem(item);
                    }}
                    className="flex h-9 w-full items-center gap-2 rounded-[8px] px-3 text-[14px] text-[#DC2626] hover:bg-[rgba(220,38,38,0.08)]"
                  >
                    <Icon icon={Trash2} />
                    <span>彻底删除</span>
                  </button>
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>

      {/* Direct one-click trash actions below each card in trash view */}
      {isTrashView && (onRestoreItem || onRequestPurgeItem) && (
        <div className="mt-2 flex items-center gap-2">
          {onRestoreItem && (
            <button
              type="button"
              onClick={() => onRestoreItem(item)}
              data-testid={`trash-restore-btn-${item.id}`}
              className="inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-[8px] bg-[#F5F5F7] px-2.5 text-[13px] font-medium whitespace-nowrap text-[#181818] transition-colors hover:bg-[rgba(24,24,24,0.09)]"
            >
              <Icon icon={RotateCcw} />
              <span>恢复</span>
            </button>
          )}
          {onRequestPurgeItem && (
            <button
              type="button"
              onClick={() => onRequestPurgeItem(item)}
              data-testid={`trash-purge-btn-${item.id}`}
              className="inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-[8px] bg-[#F5F5F7] px-2.5 text-[13px] font-medium whitespace-nowrap text-[#DC2626] transition-colors hover:bg-[rgba(220,38,38,0.1)]"
            >
              <Icon icon={Trash2} />
              <span>彻底删除</span>
            </button>
          )}
        </div>
      )}
    </article>
  );
}
