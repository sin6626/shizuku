import type { PublicMediaDTO } from '@shizuku/shared';
import { AlertCircle, Check, Link2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';

import { copyTextToClipboard } from '../lib/clipboard';
import { useLightboxVisibility } from '../lib/lightbox-context';
import type { RectBox } from '../lib/lightbox-math';
import { decodeThumbHashDataUrl } from '../lib/thumbhash';
import { Icon } from './Icon';

export interface PublicMasonryTileProps {
  readonly item: PublicMediaDTO;
  readonly onActionError?: (message: string) => void;
  readonly onOpenLightbox?: (item: PublicMediaDTO, originRect: RectBox) => void;
}

type CopyState = 'idle' | 'copied' | 'error';

/**
 * Pure-image masonry tile:
 * - Zero text intro cards, strict original aspect ratio (zero cropping), 12px radius + 1px hairline ring.
 * - Instant ThumbHash placeholder background fading smoothly to sharp WebP (zero loading spinner).
 * - GIF rests on static first-frame 640w WebP with bottom-left high-contrast monospace `GIF` badge;
 *   desktop hover/focus seamlessly overlays original animated `displayUrl` and unloads on leave.
 * - Top-right intent-revealed action copies the public share URL with explicit success/error feedback.
 */
export function PublicMasonryTile({
  item,
  onActionError,
  onOpenLightbox,
}: PublicMasonryTileProps) {
  const tileLinkRef = useRef<HTMLAnchorElement>(null);
  const thumbImgRef = useRef<HTMLImageElement>(null);
  const copyTimerRef = useRef<number | null>(null);
  const [thumbLoaded, setThumbLoaded] = useState(false);
  const [gifActive, setGifActive] = useState(false);
  const [gifReady, setGifReady] = useState(false);
  const [copyState, setCopyState] = useState<CopyState>('idle');
  const { hiddenMediaId } = useLightboxVisibility();
  const hiddenByLightbox = hiddenMediaId === item.id;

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

  const isGif = item.mediaType === 'gif';

  const activateGif = () => {
    if (!isGif) {
      return;
    }
    setGifActive(true);
  };

  const deactivateGif = () => {
    if (!isGif) {
      return;
    }
    setGifActive(false);
    setGifReady(false);
  };

  const handleCopyPublicLink = async (event: React.MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();

    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    const shareUrl = `${origin}/m/${encodeURIComponent(item.id)}`;

    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }

    try {
      await copyTextToClipboard(shareUrl);
      setCopyState('copied');
      copyTimerRef.current = window.setTimeout(() => {
        setCopyState('idle');
      }, 1800);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : '复制链接失败，请手动复制';
      setCopyState('error');
      onActionError?.(msg);
      copyTimerRef.current = window.setTimeout(() => {
        setCopyState('idle');
      }, 2400);
    }
  };

  const copyLabel =
    copyState === 'copied'
      ? '已复制公开链接'
      : copyState === 'error'
        ? '复制失败'
        : '复制公开链接';

  const handleTileClick = (event: React.MouseEvent<HTMLAnchorElement>) => {
    if (
      !onOpenLightbox ||
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }
    const rect = tileLinkRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) {
      return;
    }
    event.preventDefault();
    onOpenLightbox(item, {
      left: rect.left,
      top: rect.top,
      width: rect.width,
      height: rect.height,
    });
  };

  return (
    <article
      className={`group relative w-full ${hiddenByLightbox ? 'invisible' : ''}`}
      data-testid={`media-card-${item.id}`}
      data-media-type={item.mediaType}
      data-gif-playing={isGif && gifActive ? 'true' : 'false'}
      data-lightbox-hidden={hiddenByLightbox ? 'true' : 'false'}
      onMouseEnter={activateGif}
      onMouseLeave={deactivateGif}
      onFocus={activateGif}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          deactivateGif();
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

        {isGif && (
          <span
            data-testid={`gif-badge-${item.id}`}
            className="pointer-events-none absolute bottom-3 left-3 z-[3] inline-flex items-center rounded-[8px] bg-[rgba(24,24,24,0.72)] px-2 py-1 font-mono text-[11px] font-semibold leading-none tracking-[0.06em] text-[#FFFFFF]"
          >
            GIF
          </span>
        )}
      </Link>

      {/* Intent-revealed quick copy button: sibling of <Link> for valid HTML & keyboard focus */}
      <button
        type="button"
        onClick={handleCopyPublicLink}
        data-testid={`copy-link-btn-${item.id}`}
        data-copy-state={copyState}
        data-pinned={copyState !== 'idle' ? 'true' : 'false'}
        aria-label={copyLabel}
        title={copyLabel}
        className="shizuku-tile-action"
      >
        <Icon icon={copyState === 'copied' ? Check : copyState === 'error' ? AlertCircle : Link2} />
      </button>
    </article>
  );
}
