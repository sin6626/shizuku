import type { MediaType } from '@shizuku/shared';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import {
  getLastDecodedMediaUrl,
  isMediaUrlDecoded,
  markMediaUrlDecoded,
} from '../lib/loaded-media';
import { developSlot } from '../lib/arrival-sweep';
import { PUBLIC_IMAGE_CORS } from '../lib/public-image';
import { decodeThumbHashDataUrl } from '../lib/thumbhash';

export interface PrintMedia {
  readonly id: string;
  readonly mediaType: MediaType;
  readonly width: number;
  readonly height: number;
  readonly thumbUrl: string;
  readonly displayUrl: string;
  readonly thumbhash: string;
  readonly title: string | null;
}

export interface MediaPrintProps {
  readonly item: PrintMedia;
  /** Rendered width in CSS pixels; decides whether the 640px thumbnail is sharp enough (public mode). */
  readonly renderedWidth: number;
  readonly gifPlaying?: boolean;
  /** Keep the blue-and-white picture underneath, for states that take colour away again. */
  readonly keepMono?: boolean;
  readonly eager?: boolean;
  /**
   * `public` (default) preserves the public gallery 900ms cyanotype develop and responsive srcSet.
   * `library` locks to `thumbUrl` (zero refetches while dragging density slider), renders cached
   * images synchronously on frame 0 with no blue flash, keeps the prior frame while decoding new
   * URLs, and uses a snappy 180ms develop for brand-new images.
   */
  readonly mode?: 'public' | 'library';
  readonly className?: string;
  readonly children?: ReactNode;
}

type Stage = 'waiting' | 'developing' | 'done';

/** Longer than any colour's return in the library (`--motion-develop` 180ms, the step back 220ms). */
const MONO_LINGER_MS = 600;

/** One picture: blue and white while it loads, then it develops into colour. */
export function MediaPrint({
  item,
  renderedWidth,
  gifPlaying = false,
  keepMono = false,
  eager = false,
  mode = 'public',
  className = '',
  children,
}: MediaPrintProps) {
  const isLibrary = mode === 'library';
  const crossOrigin = isLibrary ? undefined : PUBLIC_IMAGE_CORS;
  const targetSrc = item.thumbUrl;
  const colorRef = useRef<HTMLImageElement>(null);
  const printRef = useRef<HTMLDivElement>(null);
  // When this picture's turn comes in the arrival sweep (0 = now)
  const slot = useRef(0);
  const holdTimer = useRef(0);

  const [shownSrc, setShownSrc] = useState<string>(() => {
    if (!isLibrary) {
      return targetSrc;
    }
    if (isMediaUrlDecoded(targetSrc)) {
      return targetSrc;
    }
    return getLastDecodedMediaUrl(item.id) ?? targetSrc;
  });

  const [stage, setStage] = useState<Stage>(() => {
    if (!isLibrary) {
      return 'waiting';
    }
    if (isMediaUrlDecoded(targetSrc) || isMediaUrlDecoded(getLastDecodedMediaUrl(item.id) ?? '')) {
      return 'done';
    }
    return 'waiting';
  });

  const [instant, setInstant] = useState<boolean>(() => {
    if (!isLibrary) {
      return false;
    }
    return (
      isMediaUrlDecoded(targetSrc) || isMediaUrlDecoded(getLastDecodedMediaUrl(item.id) ?? '')
    );
  });

  const [gifReady, setGifReady] = useState(false);
  // Leaving the blue and white (choosing ends, a picture comes back from the trash), the colour fades back in over
  // it. The blue and white stays underneath until the colour is whole, or the tile shows its bare backing meanwhile.
  const [keptMono, setKeptMono] = useState(keepMono);
  const [monoLingers, setMonoLingers] = useState(false);
  if (keptMono !== keepMono) {
    setKeptMono(keepMono);
    setMonoLingers(keptMono);
  }
  const holdsMono = keepMono || monoLingers;
  useEffect(() => {
    if (!monoLingers) {
      return;
    }
    // A colour already whole, or one under reduced motion, has no transition to wait for
    const timer = window.setTimeout(() => setMonoLingers(false), MONO_LINGER_MS);
    return () => window.clearTimeout(timer);
  }, [monoLingers]);
  const placeholder = useMemo(
    () => (stage === 'done' && !keepMono ? null : decodeThumbHashDataUrl(item.thumbhash)),
    [item.thumbhash, keepMono, stage],
  );

  /** Develop now, or when this picture's turn in the arrival sweep comes, whichever is later. */
  const developWhenDue = () => {
    const develop = () => setStage((prev) => (prev === 'waiting' ? 'developing' : prev));
    const wait = slot.current - performance.now();
    window.clearTimeout(holdTimer.current);
    if (wait > 0) {
      holdTimer.current = window.setTimeout(develop, wait);
    } else {
      develop();
    }
  };

  useLayoutEffect(() => {
    if (printRef.current) {
      slot.current = developSlot(printRef.current);
    }
    return () => window.clearTimeout(holdTimer.current);
  }, [isLibrary, item.id]);

  // Public gallery: a picture already in memory develops at its turn; the rest develop as they load
  useEffect(() => {
    if (isLibrary) {
      return;
    }
    const el = colorRef.current;
    setStage('waiting');
    if (el?.complete && el.naturalWidth > 0) {
      developWhenDue();
    }
  }, [isLibrary, item.id]);

  // Library mode: check browser memory cache before first paint so cached thumbs never flash blurry.
  useLayoutEffect(() => {
    if (!isLibrary) {
      return;
    }
    if (isMediaUrlDecoded(targetSrc)) {
      setShownSrc(targetSrc);
      setInstant(true);
      setStage('done');
      return;
    }
    const el = colorRef.current;
    if (el && el.currentSrc === targetSrc && el.complete && el.naturalWidth > 0) {
      markMediaUrlDecoded(targetSrc, item.id);
      setShownSrc(targetSrc);
      setInstant(true);
      setStage('done');
    }
  }, [isLibrary, item.id, targetSrc]);

  // Library mode: when targetSrc changes (e.g. across a 30m bucket boundary), keep showing the
  // previous decoded frame until the new URL finishes decode(), so `.sz-cyan` blue never flashes.
  useEffect(() => {
    if (!isLibrary) {
      setShownSrc(targetSrc);
      return;
    }
    if (shownSrc === targetSrc) {
      return;
    }
    if (isMediaUrlDecoded(targetSrc)) {
      setShownSrc(targetSrc);
      setInstant(true);
      setStage('done');
      return;
    }

    // If nothing is visible yet, load directly on the <img> element.
    if (!isMediaUrlDecoded(shownSrc)) {
      setShownSrc(targetSrc);
      return;
    }

    let cancelled = false;
    // Library pictures only (returned above for the public wall), which load without CORS like the <img> below. A
    // public picture fetched here without CORS would be a second cached copy beside the CORS one (lib/public-image.ts).
    const preloader = new Image();
    preloader.decoding = 'async';
    preloader.src = targetSrc;

    const commit = () => {
      if (cancelled) {
        return;
      }
      markMediaUrlDecoded(targetSrc, item.id);
      setShownSrc(targetSrc);
      setInstant(true);
      setStage('done');
    };

    if (typeof preloader.decode === 'function') {
      preloader
        .decode()
        .then(commit)
        .catch(() => {
          if (!cancelled) {
            setShownSrc(targetSrc);
          }
        });
    } else {
      preloader.onload = commit;
      preloader.onerror = () => {
        if (!cancelled) {
          setShownSrc(targetSrc);
        }
      };
    }

    return () => {
      cancelled = true;
    };
  }, [isLibrary, item.id, shownSrc, targetSrc]);

  useEffect(() => {
    if (!gifPlaying) {
      setGifReady(false);
    }
  }, [gifPlaying]);

  const effectiveSrc = isLibrary ? shownSrc : item.thumbUrl;
  const monoSrc = stage === 'waiting' ? placeholder : effectiveSrc;
  const isStill = item.mediaType === 'image';
  const useResponsiveSrcSet = !isLibrary && isStill;

  return (
    <div
      ref={printRef}
      className={`sz-print sz-cyan ${className}`}
      data-stage={stage}
      data-mode={isLibrary ? 'library' : undefined}
      data-instant={isLibrary && instant ? 'true' : undefined}
      data-keep-mono={holdsMono ? 'true' : undefined}
    >
      {monoSrc && (holdsMono || stage !== 'done') && (
        <img src={monoSrc} alt="" aria-hidden="true" draggable={false} crossOrigin={crossOrigin} className="sz-mono" />
      )}
      <img
        ref={colorRef}
        src={effectiveSrc}
        crossOrigin={crossOrigin}
        srcSet={useResponsiveSrcSet ? `${item.thumbUrl} 640w, ${item.displayUrl} 1920w` : undefined}
        sizes={useResponsiveSrcSet ? `${Math.round(renderedWidth * 1.15)}px` : undefined}
        alt={item.title ?? ''}
        draggable={false}
        loading={eager ? 'eager' : 'lazy'}
        decoding="async"
        onLoad={() => {
          if (isLibrary) {
            markMediaUrlDecoded(effectiveSrc, item.id);
          }
          developWhenDue();
        }}
        onTransitionEnd={(event) => {
          if (event.propertyName === 'opacity') {
            setStage('done');
            setMonoLingers(false);
          }
        }}
        data-developed={stage !== 'waiting'}
        className="sz-color"
      />
      {gifPlaying && (
        <img
          src={item.displayUrl}
          alt=""
          aria-hidden="true"
          draggable={false}
          data-testid="gif-animated-layer"
          crossOrigin={crossOrigin}
          decoding="async"
          onLoad={() => setGifReady(true)}
          style={{ opacity: gifReady ? 1 : 0 }}
        />
      )}
      {item.mediaType === 'gif' && (
        <span data-testid={`gif-badge-${item.id}`} className="sz-gif">
          GIF
        </span>
      )}
      {children}
    </div>
  );
}
