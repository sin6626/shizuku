import type { PublicMediaDTO } from '@shizuku/shared';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ImgHTMLAttributes } from 'react';

import type { RectBox, Side } from '../lib/lightbox-math';
import type { PUBLIC_IMAGE_CORS } from '../lib/public-image';
import { decodeThumbHashDataUrl } from '../lib/thumbhash';

type Cors = typeof PUBLIC_IMAGE_CORS | undefined;

/** How a picture looks: its opacity, and how much blue and white lies over its colour. */
export interface Look {
  readonly opacity: number;
  readonly shade: number;
}

/** Only the picture on show has its colour; the ones around it are blue and white. */
export const lookOf = (side: Side): Look =>
  side === 0 ? { opacity: 1, shade: 0 } : { opacity: 0.46, shade: 1 };

/**
 * Whether this page already holds `url` decoded, asked for the way the viewer will ask for it: a CORS copy and a plain
 * one are two entries. A picture the browser holds is complete the moment its address is set. One it does not hold
 * starts loading, which the viewer is about to do anyway.
 */
export function inMemory(url: string, crossOrigin: Cors): boolean {
  const probe = new Image();
  if (crossOrigin) {
    probe.crossOrigin = crossOrigin;
  }
  probe.src = url;
  return probe.complete && probe.naturalWidth > 0;
}

/** How one image in the viewer stands: asked for with or without CORS, and whether it has loaded or failed. */
export interface ImgLoad {
  readonly cors: Cors;
  readonly state: 'loading' | 'loaded' | 'failed';
}

/**
 * A CORS request that fails is made once more without CORS: a copy cached before the bucket answered with CORS
 * headers fails every CORS request for that address, while the plain request still loads it. A plain one that fails
 * has failed.
 */
export function imgAfter(load: ImgLoad, event: 'load' | 'error'): ImgLoad {
  if (event === 'load') {
    return { ...load, state: 'loaded' };
  }
  return load.cors ? { cors: undefined, state: 'loading' } : { ...load, state: 'failed' };
}

/** What the rendered `<img>` is currently committed to showing. */
export interface ShownImg {
  readonly src: string | undefined;
  /** The `crossOrigin` prop `src` was requested for (before any CORS-to-plain fallback). */
  readonly requestedCors: Cors;
  readonly cors: Cors;
  readonly state: 'loading' | 'loaded' | 'failed';
}

export interface PreloadResult {
  readonly src: string;
  readonly cors: Cors;
}

/** Whether a prop change on `Img` targets a different `src` or requested `crossOrigin` mode. */
export function needsImgReload(
  shown: ShownImg,
  src: string | undefined,
  crossOrigin: Cors,
): boolean {
  return shown.src !== src || shown.requestedCors !== crossOrigin;
}

/**
 * Preloads `src` off-screen with the same CORS-then-plain fallback as `imgAfter`, awaiting `decode()` before
 * committing so a visible `<img>` can swap directly to an already-decoded replacement with zero blank frame.
 */
export function preloadViewerImage(
  src: string,
  requestedCors: Cors,
  onReady: (result: PreloadResult) => void,
  onFailed?: () => void,
): () => void {
  let cancelled = false;
  let activeProbe: HTMLImageElement | null = null;

  const detach = (probe: HTMLImageElement | null) => {
    if (!probe) {
      return;
    }
    probe.onload = null;
    probe.onerror = null;
  };

  const attempt = (cors: Cors) => {
    if (cancelled) {
      return;
    }
    const probe = new Image();
    activeProbe = probe;
    let settled = false;

    const finishLoad = () => {
      if (settled || cancelled) {
        return;
      }
      settled = true;
      detach(probe);
      const decoded =
        typeof probe.decode === 'function'
          ? probe.decode().catch(() => undefined)
          : Promise.resolve();
      void decoded.then(() => {
        if (!cancelled) {
          onReady({ src, cors });
        }
      });
    };

    const finishError = () => {
      if (settled || cancelled) {
        return;
      }
      settled = true;
      detach(probe);
      const next = imgAfter({ cors, state: 'loading' }, 'error');
      if (next.state === 'loading') {
        attempt(next.cors);
      } else {
        onFailed?.();
      }
    };

    if (cors) {
      probe.crossOrigin = cors;
    }
    probe.decoding = 'async';
    probe.onload = finishLoad;
    probe.onerror = finishError;
    probe.src = src;
    if (probe.complete && probe.naturalWidth > 0) {
      finishLoad();
    }
  };

  attempt(requestedCors);

  return () => {
    cancelled = true;
    detach(activeProbe);
    activeProbe = null;
  };
}

type ImgProps = Omit<ImgHTMLAttributes<HTMLImageElement>, 'crossOrigin' | 'onLoad' | 'onError'> & {
  readonly crossOrigin: Cors;
  readonly onReady?: () => void;
  readonly onFailed?: () => void;
};

/**
 * An `<img>` that never shows the browser's broken-picture mark: hidden until it has loaded, gone once it has failed.
 * Once loaded, a changing `src` preloads off-screen while keeping the previous frame visible so URL refreshes never flash.
 */
function Img({ src, crossOrigin, onReady, onFailed, style, ...props }: ImgProps) {
  const ref = useRef<HTMLImageElement>(null);
  const callbacksRef = useRef({ onReady, onFailed });
  callbacksRef.current = { onReady, onFailed };

  const [shown, setShown] = useState<ShownImg>({
    src,
    requestedCors: crossOrigin,
    cors: crossOrigin,
    state: 'loading',
  });

  const on = (event: 'load' | 'error') => {
    const next = imgAfter({ cors: shown.cors, state: shown.state }, event);
    if (next.state === shown.state && next.cors === shown.cors) {
      return;
    }
    setShown((prev) =>
      prev.src === shown.src && prev.cors === shown.cors && prev.state === shown.state
        ? { ...prev, cors: next.cors, state: next.state }
        : prev,
    );
    if (next.state === 'loaded') {
      callbacksRef.current.onReady?.();
    } else if (next.state === 'failed') {
      callbacksRef.current.onFailed?.();
    }
  };
  const loaded = () => on('load');
  const failed = () => on('error');

  // Already decoded in this page: shown in the first frame, not a load event later
  useLayoutEffect(() => {
    if (shown.state === 'loading' && ref.current?.complete && ref.current.naturalWidth > 0) {
      loaded();
    }
    // Checked once for each committed src/cors pair while loading; the load event covers the rest.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown.src, shown.cors, shown.state]);

  // Handle incoming `src` / `crossOrigin` changes without hiding an already-visible frame
  useEffect(() => {
    if (!needsImgReload(shown, src, crossOrigin)) {
      return;
    }
    if (shown.state !== 'loaded' || !src) {
      setShown({ src, requestedCors: crossOrigin, cors: crossOrigin, state: 'loading' });
      return;
    }
    return preloadViewerImage(src, crossOrigin, (result) => {
      setShown({
        src: result.src,
        requestedCors: crossOrigin,
        cors: result.cors,
        state: 'loaded',
      });
      callbacksRef.current.onReady?.();
    });
  }, [src, crossOrigin, shown]);

  if (shown.state === 'failed') {
    return null;
  }
  return (
    <img
      key={shown.cors ?? 'plain'}
      ref={ref}
      {...props}
      src={shown.src}
      crossOrigin={shown.cors}
      style={{ ...style, visibility: shown.state === 'loaded' ? undefined : 'hidden' }}
      onLoad={loaded}
      onError={failed}
    />
  );
}

export interface PlateProps {
  readonly item: PublicMediaDTO;
  readonly rect: RectBox;
  /** 0 is the picture on show. The ones next to it show a slice at the edges, the ones after wait off screen. */
  readonly side: Side;
  readonly zoom: number;
  /** How far the picture on show is pulled down; the ones around it fade as it goes. */
  readonly pull: number;
  /** Public pictures load as CORS requests (lib/public-image.ts); the library's do not. */
  readonly crossOrigin: Cors;
}

/**
 * One picture in the viewer: its ThumbHash, the thumbnail until the display image is sharp, and the blue and white laid
 * over it. A display image the page already holds is there from the first frame, with no thumbnail fetched under it.
 * If the display image cannot be had at all, the picture on show says so and offers to try again.
 */
export function Plate({ item, rect, side, zoom, pull, crossOrigin }: PlateProps) {
  const onShow = side === 0;
  const look = lookOf(side);
  const still = item.mediaType === 'image';
  // The next still is fetched ahead, so it is sharp when its turn comes. GIFs are too heavy for that.
  const fetchesDisplay = onShow || (Math.abs(side) === 1 && still);
  const [held] = useState(() => fetchesDisplay && inMemory(item.displayUrl, crossOrigin));
  const [display, setDisplay] = useState<'waiting' | 'sharp' | 'failed'>(held ? 'sharp' : 'waiting');
  // Each try again is a fresh set of requests
  const [attempt, setAttempt] = useState(0);
  const sharp = fetchesDisplay && display === 'sharp';
  const thumbhashUrl = useMemo(() => decodeThumbHashDataUrl(item.thumbhash), [item.thumbhash]);

  return (
    <div
      data-plate={item.id}
      data-side={side}
      data-display={display}
      data-testid={onShow ? 'lightbox-stage-frame' : `lightbox-neighbour-${item.id}`}
      data-zoom={onShow ? zoom.toFixed(2) : undefined}
      className="sz-near"
      style={{
        ...rect,
        opacity: onShow ? look.opacity : look.opacity * (1 - pull),
        backgroundImage: thumbhashUrl ? `url("${thumbhashUrl}")` : undefined,
      }}
    >
      {!sharp && (
        <Img key={`thumb-${attempt}`} src={item.thumbUrl} alt="" draggable={false} crossOrigin={crossOrigin} />
      )}
      {fetchesDisplay && (
        <Img
          key={`display-${attempt}`}
          src={item.displayUrl}
          crossOrigin={crossOrigin}
          alt={onShow ? (item.title ?? '') : ''}
          data-testid={onShow ? 'lightbox-display-image' : undefined}
          draggable={false}
          decoding="async"
          fetchPriority={onShow ? 'high' : 'low'}
          onReady={() => setDisplay('sharp')}
          onFailed={() => setDisplay('failed')}
          style={{ opacity: sharp ? 1 : 0 }}
        />
      )}
      {/* lightbox.css lays the shade over every picture but the one on show; the lift around it gives a slice pointed at
          some colour back. Each has its own opacity, so a turn never fights the mouse. A still the page already held
          is shaded from that copy, so nothing else is fetched for it. */}
      <span className="sz-lift">
        <span className="sz-shade sz-cyan">
          <Img
            key={`shade-${attempt}`}
            src={held && still ? item.displayUrl : item.thumbUrl}
            alt=""
            draggable={false}
            crossOrigin={crossOrigin}
            className="sz-mono"
          />
        </span>
      </span>
      {onShow && display === 'failed' && (
        // Its own pointer: a press here is not a drag or a tap on the picture
        <div className="sz-plate-failed" role="alert" data-testid="lightbox-image-failed" onPointerDown={(event) => event.stopPropagation()}>
          <p>图片加载失败</p>
          <button
            type="button"
            className="sz-btn"
            data-testid="lightbox-image-retry"
            onClick={() => {
              setDisplay('waiting');
              setAttempt((n) => n + 1);
            }}
          >
            重试
          </button>
        </div>
      )}
    </div>
  );
}
