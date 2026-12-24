import type { PublicMediaDTO } from '@shizuku/shared';
import { Check, Copy } from 'kubai-icons-react/line';
import { useLayoutEffect, useRef, useState } from 'react';

import { sanitizeExternalUrl, type WordsPlace } from '../lib/lightbox-math';
import { MOTION_CURVE_CSS, useReducedMotionFlag } from '../lib/motion';
import { DropNo, formatDropDate } from './DropNo';
import { Icon } from './Icon';

/** One line after another, 60ms apart. */
const LINE_STEP_MS = 60;
const ENTER_MS = 420;
const LEAVE_MS = 180;

const ENTER_FROM: Keyframe = { opacity: 0, transform: 'translateY(8px)', filter: 'blur(6px)' };
const REST_FRAME: Keyframe = { opacity: 1, transform: 'translateY(0px)', filter: 'blur(0px)' };
const LEAVE_TO: Keyframe = { opacity: 0, transform: 'translateY(-4px)', filter: 'blur(4px)' };

export type WordsMotionPhase = 'hidden' | 'entering' | 'shown' | 'leaving';

export interface WordsAnimatable {
  animate(keyframes: Keyframe[], options?: KeyframeAnimationOptions): Animation;
}

export interface WordsSyncParams {
  readonly lines: readonly WordsAnimatable[];
  readonly open: boolean;
  readonly turned: boolean;
  readonly reduced: boolean;
  readonly shown: boolean;
  readonly turnDelayMs: number;
  readonly readFrame: (line: WordsAnimatable) => Keyframe;
  readonly setShown: (next: boolean) => void;
}

export interface WordsMotionController {
  readonly phase: WordsMotionPhase;
  readonly activeAnimations: readonly Animation[];
  sync(params: WordsSyncParams): () => void;
  /** Release finished `fill: 'forwards'` exit handles strictly after `data-shown="false"` commits. */
  releaseHidden(open: boolean, shown: boolean): void;
  dispose(): void;
}

/** Snapshot a line's live visual state before cancelling in-flight animations, so interruptions never jump. */
function readLineFrame(line: Element): Keyframe {
  const cs = getComputedStyle(line);
  const opacity = cs.opacity === '' ? 1 : Number(cs.opacity);
  return {
    opacity: Number.isFinite(opacity) ? opacity : 1,
    transform: !cs.transform || cs.transform === 'none' ? 'translateY(0px)' : cs.transform,
    filter: !cs.filter || cs.filter === 'none' ? 'blur(0px)' : cs.filter,
  };
}

/**
 * Coordinates the staggered WAAPI entrance and smooth exit of `ViewerWords` lines without exit flashes:
 * - Cancels in-flight entrance animations before starting exit (snapshotting each line's live frame first)
 *   so mid-entrance closes fade monotonically from where each line stands rather than popping in.
 * - Never cancels `fill: 'forwards'` exit animations inside `finished.then()` before React commits
 *   `data-shown="false"`; instead releases them in `releaseHidden()` after `visibility: hidden` lands on the DOM.
 */
export function createWordsMotionController(initialOpen = false): WordsMotionController {
  let phase: WordsMotionPhase = initialOpen ? 'shown' : 'hidden';
  let active: Animation[] = [];

  const cancelAll = () => {
    for (const animation of active) {
      animation.cancel();
    }
    active = [];
  };

  return {
    get phase() {
      return phase;
    },
    get activeAnimations() {
      return active;
    },
    sync({ lines, open, turned, reduced, shown, turnDelayMs, readFrame, setShown }) {
      if (open) {
        if (!turned && phase === 'shown') {
          return () => undefined;
        }
        const interruptedLeave = phase === 'leaving' && !turned;
        const fromFrames = interruptedLeave ? lines.map(readFrame) : null;
        cancelAll();
        setShown(true);
        if (reduced) {
          phase = 'shown';
          return () => undefined;
        }
        phase = 'entering';
        const entering = lines.map((line, k) =>
          line.animate([fromFrames?.[k] ?? ENTER_FROM, REST_FRAME], {
            delay: interruptedLeave ? 0 : (turned ? turnDelayMs : 0) + k * LINE_STEP_MS,
            duration: interruptedLeave ? LEAVE_MS : ENTER_MS,
            easing: MOTION_CURVE_CSS,
            fill: 'backwards',
          }),
        );
        active = entering;
        let live = true;
        void Promise.all(entering.map((a) => a.finished)).then(
          () => {
            if (live) {
              phase = 'shown';
              active = [];
            }
          },
          () => undefined,
        );
        return () => {
          live = false;
        };
      }

      if (reduced || !shown || turned) {
        if (shown) {
          // Keep current animations holding opacity until `data-shown="false"` commits and `releaseHidden` runs.
          setShown(false);
        } else {
          phase = 'hidden';
          cancelAll();
        }
        return () => undefined;
      }

      const fromFrames = lines.map(readFrame);
      if (fromFrames.length > 0 && fromFrames.every((frame) => Number(frame.opacity ?? 1) <= 0.001)) {
        // Every line is still completely transparent (e.g. closed during a turn's entrance delay): hide before paint.
        setShown(false);
        return () => undefined;
      }

      cancelAll();
      phase = 'leaving';
      const leaving = lines.map((line, k) =>
        line.animate([fromFrames[k] ?? REST_FRAME, LEAVE_TO], {
          duration: LEAVE_MS,
          easing: 'ease-in',
          fill: 'forwards',
        }),
      );
      active = leaving;
      let live = true;
      void Promise.all(leaving.map((a) => a.finished)).then(
        () => {
          if (live) {
            setShown(false);
          }
        },
        () => undefined,
      );
      return () => {
        live = false;
      };
    },
    releaseHidden(open, shown) {
      if (!open && !shown) {
        phase = 'hidden';
        cancelAll();
      }
    },
    dispose() {
      phase = 'hidden';
      cancelAll();
    },
  };
}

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
  const shownRef = useRef(shown);
  shownRef.current = shown;
  const lastIdRef = useRef(media.id);
  const controllerRef = useRef<WordsMotionController | null>(null);
  if (controllerRef.current === null) {
    controllerRef.current = createWordsMotionController(open);
  }
  const sourceUrl = sanitizeExternalUrl(media.sourceUrl);

  useLayoutEffect(() => () => controllerRef.current?.dispose(), []);

  useLayoutEffect(() => {
    controllerRef.current?.releaseHidden(open, shown);
  }, [open, shown]);

  useLayoutEffect(() => {
    const lines = [...(boxRef.current?.children ?? [])];
    const turned = lastIdRef.current !== media.id;
    lastIdRef.current = media.id;
    return controllerRef.current?.sync({
      lines,
      open,
      turned,
      reduced,
      shown: shownRef.current,
      turnDelayMs,
      readFrame: (line) => readLineFrame(line as Element),
      setShown,
    });
    // Runs when the words open or close, the picture changes, or reduced-motion flips; the rest is read as it is then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, media.id, reduced]);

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
