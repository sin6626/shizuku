import type { PublicMediaDTO } from '@shizuku/shared';
import { Check, Copy } from 'kubai-icons-react/line';
import { useLayoutEffect, useRef, useState } from 'react';

import { sanitizeExternalUrl, type WordsPlace } from '../lib/lightbox-math';
import { MOTION_CURVE_CSS, useReducedMotionFlag } from '../lib/motion';
import { DropNo, formatDropDate } from './DropNo';
import { Icon } from './Icon';

/** One line after another, 60ms apart. */
const LINE_STEP_MS = 60;

export interface ViewerWordsProps {
  readonly media: PublicMediaDTO;
  readonly place: WordsPlace;
  readonly open: boolean;
  /** How long a picture turned to takes to nearly arrive; its words wait for it. */
  readonly turnDelayMs: number;
  readonly drop: number | null;
  readonly wall: number;
  readonly copyState: 'idle' | 'busy' | 'copied' | 'error';
  readonly onCopy: () => void;
}

/**
 * The public viewer's words: the drop number, the title, the day and size, and copying the picture. Their place is
 * kept whether they show or not (`roomFor`), so they only ever appear and leave where they stand: in, each line rises
 * 8px out of a 6px blur; out, they lift away in 180ms. A picture turned to brings its words in once it has nearly
 * arrived.
 */
export function ViewerWords({
  media,
  place,
  open,
  turnDelayMs,
  drop,
  wall,
  copyState,
  onCopy,
}: ViewerWordsProps) {
  const reduced = useReducedMotionFlag();
  const boxRef = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(open);
  const lastIdRef = useRef(media.id);
  const sourceUrl = sanitizeExternalUrl(media.sourceUrl);

  useLayoutEffect(() => {
    const lines = [...(boxRef.current?.children ?? [])];
    const turned = lastIdRef.current !== media.id;
    lastIdRef.current = media.id;
    if (open) {
      setShown(true);
      if (!reduced) {
        lines.forEach((line, k) =>
          line.animate(
            [
              { opacity: 0, transform: 'translateY(8px)', filter: 'blur(6px)' },
              { opacity: 1, transform: 'none', filter: 'blur(0px)' },
            ],
            {
              delay: (turned ? turnDelayMs : 0) + k * LINE_STEP_MS,
              duration: 420,
              easing: MOTION_CURVE_CSS,
              fill: 'backwards',
            },
          ),
        );
      }
      return;
    }
    if (reduced) {
      setShown(false);
      return;
    }
    const leaving = lines.map((line) =>
      line.animate([{}, { opacity: 0, transform: 'translateY(-4px)', filter: 'blur(4px)' }], {
        duration: 180,
        easing: 'ease-in',
        fill: 'forwards',
      }),
    );
    let live = true;
    void Promise.all(leaving.map((a) => a.finished)).then(
      () => {
        if (live) {
          setShown(false);
          leaving.forEach((a) => a.cancel());
        }
      },
      () => undefined,
    );
    return () => {
      live = false;
      leaving.forEach((a) => a.cancel());
    };
    // Runs when the words open or close, or the picture changes; the rest is read as it is then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, media.id]);

  return (
    <div
      ref={boxRef}
      data-chrome
      data-testid="lightbox-words"
      data-beside={place.beside}
      data-shown={shown}
      aria-hidden={!shown}
      className="sz-caption"
      style={{ left: place.left, top: place.top, width: place.width, height: place.height }}
    >
      {drop !== null && <DropNo n={drop} said={`第 ${drop} 滴，共 ${wall} 滴`} testId="lightbox-count" />}
      {media.title && (
        <h2 className="sz-caption-title" data-testid="lightbox-title">
          {media.title}
        </h2>
      )}
      {place.beside && <span className="sz-caption-rule" />}
      <p className="sz-caption-meta" data-testid="lightbox-tech-meta">
        <span>{formatDropDate(media.createdAt)}</span>
        {' · '}
        <span>
          {media.width} × {media.height}
        </span>
        {sourceUrl && (
          <>
            {' · '}
            <a href={sourceUrl} target="_blank" rel="noopener noreferrer" data-testid="lightbox-source-link">
              {new URL(sourceUrl).hostname}
            </a>
          </>
        )}
      </p>
      <span className="sz-caption-acts">
        <button
          type="button"
          onClick={onCopy}
          disabled={copyState === 'busy' || !shown}
          data-testid="lightbox-copy-image-btn"
          data-copy-state={copyState}
        >
          <Icon icon={copyState === 'copied' ? Check : Copy} />
          {copyState === 'copied' ? '已复制' : '复制图片'}
        </button>
      </span>
    </div>
  );
}
