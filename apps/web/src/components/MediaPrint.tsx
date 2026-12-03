import type { MediaType } from '@shizuku/shared';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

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
  /** Rendered width in CSS pixels; decides whether the 640px thumbnail is sharp enough. */
  readonly renderedWidth: number;
  readonly gifPlaying?: boolean;
  /** Keep the blue-and-white picture underneath, for states that take colour away again. */
  readonly keepMono?: boolean;
  readonly eager?: boolean;
  readonly className?: string;
  readonly children?: ReactNode;
}

type Stage = 'waiting' | 'developing' | 'done';

/** One picture: blue and white while it loads, then it develops into colour. */
export function MediaPrint({
  item,
  renderedWidth,
  gifPlaying = false,
  keepMono = false,
  eager = false,
  className = '',
  children,
}: MediaPrintProps) {
  const colorRef = useRef<HTMLImageElement>(null);
  const [stage, setStage] = useState<Stage>('waiting');
  const [gifReady, setGifReady] = useState(false);
  const placeholder = useMemo(() => decodeThumbHashDataUrl(item.thumbhash), [item.thumbhash]);

  useEffect(() => {
    // Already in the browser cache: show it as it is instead of developing it again.
    const el = colorRef.current;
    setStage(el?.complete && el.naturalWidth > 0 ? 'done' : 'waiting');
  }, [item.id]);

  useEffect(() => {
    if (!gifPlaying) {
      setGifReady(false);
    }
  }, [gifPlaying]);

  const monoSrc = stage === 'waiting' ? placeholder : item.thumbUrl;
  const isStill = item.mediaType === 'image';

  return (
    <div className={`sz-print sz-cyan ${className}`} data-stage={stage}>
      {monoSrc && (keepMono || stage !== 'done') && (
        <img src={monoSrc} alt="" aria-hidden="true" draggable={false} className="sz-mono" />
      )}
      <img
        ref={colorRef}
        src={item.thumbUrl}
        srcSet={isStill ? `${item.thumbUrl} 640w, ${item.displayUrl} 1920w` : undefined}
        sizes={isStill ? `${Math.round(renderedWidth * 1.15)}px` : undefined}
        alt={item.title ?? ''}
        draggable={false}
        loading={eager ? 'eager' : 'lazy'}
        decoding="async"
        onLoad={() => setStage((prev) => (prev === 'waiting' ? 'developing' : prev))}
        onTransitionEnd={() => setStage('done')}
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
