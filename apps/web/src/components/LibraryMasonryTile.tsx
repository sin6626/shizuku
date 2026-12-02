import type { AdminMediaDTO } from '@shizuku/shared';
import { Check, Eye, Link2, MoreHorizontal } from 'lucide-react';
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
}

export function LibraryMasonryTile({
  item,
  onOpenLightbox,
  onActionError,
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
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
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
      <Link
        ref={tileLinkRef}
        to={`/m/${encodeURIComponent(item.id)}`}
        onClick={handleTileClick}
        data-testid={`media-tile-${item.id}`}
        data-has-thumbhash={thumbhashDataUrl ? 'true' : 'false'}
        aria-label={item.title ?? '查看图片'}
        className="shizuku-tile-frame block w-full focus-visible:outline-2 focus-visible:outline-[#1D4ED8]"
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

        {/* Top-left pure-white pill with cobalt dot for public items */}
        {item.visibility === 'public' && (
          <span
            data-testid={`library-public-badge-${item.id}`}
            className="pointer-events-none absolute top-3 left-3 z-[3] inline-flex items-center gap-2 rounded-full bg-[#FFFFFF] px-3 py-1 text-[12px] font-medium leading-none text-[#181818] ring-1 ring-[rgba(24,24,24,0.08)] shadow-[0_2px_8px_rgba(24,24,24,0.06)]"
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
              {item.visibility === 'public' && (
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
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </article>
  );
}
