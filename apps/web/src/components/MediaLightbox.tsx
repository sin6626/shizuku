import type { PublicMediaDTO } from '@shizuku/shared';
import { Check, ChevronLeft, ChevronRight, Copy, Info, LayoutGrid, X } from 'lucide-react';
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { Link } from 'react-router';

import { useLightboxVisibility } from '../lib/lightbox-context';
import {
  computeFlipDelta,
  isRectWithinViewport,
  LABEL_BESIDE_MIN_WIDTH,
  LABEL_WIDTH,
  LIGHTBOX_MIN_ZOOM,
  standAt,
  type RectBox,
} from '../lib/lightbox-math';
import { MOTION_CURVE_CSS, MOTION_DURATIONS, useReducedMotionFlag } from '../lib/motion';
import { decodeThumbHashDataUrl } from '../lib/thumbhash';
import { useCopyImage } from '../lib/use-copy-image';
import { useViewport } from '../lib/use-viewport';
import { REST, useWallGestures, type Direction, type Lens } from '../lib/use-wall-gestures';
import { Icon } from './Icon';
import { LightboxInspector } from './LightboxInspector';
import { Toast } from './Toast';

export interface MediaLightboxProps {
  readonly mode: 'modal' | 'page';
  readonly media: PublicMediaDTO;
  readonly items?: readonly PublicMediaDTO[];
  /** The feed goes on after `items`. */
  readonly hasMore?: boolean;
  readonly activeIndex?: number;
  readonly originRect?: RectBox | null;
  readonly onSelectIndex?: (nextIndex: number) => void;
  readonly onClose?: () => void;
  readonly metaError?: string | null;
  readonly onRetryMeta?: () => void;
  readonly backTo?: string;
  /** The owner's editable title and note. */
  readonly adminSlot?: ReactNode;
  /** What the copy button puts on the clipboard: the original for the owner, the display image otherwise. */
  readonly copyUrl?: string;
}

type Phase = 'opening' | 'open' | 'closing';

/** Where a picture is on screen right now, also halfway through a move, a drag or a closer look. */
interface Pose {
  readonly rect: RectBox;
  readonly opacity: number;
}

const CLICK_ZOOM = 2;
const ARROWS_IDLE_MS = 2400;
/** The second half of a double click must not undo, or go past, what the first half did. */
const DOUBLE_CLICK_MS = 500;
/** How small a picture gets while it is pulled down. */
const PULL_SHRINK = 0.18;

/** The picture on the page behind that this one grew out of, if it is still there. */
function querySourceTileElement(mediaId: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-flip-id="${CSS.escape(mediaId)}"]`);
}

function readElementRect(el: Element | null | undefined): RectBox | null {
  const rect = el?.getBoundingClientRect();
  return rect && rect.width > 0
    ? { left: rect.left, top: rect.top, width: rect.width, height: rect.height }
    : null;
}

/** Brings a picture back on screen on the page behind, if it has left it, and returns it. */
function showOnPage(mediaId: string): HTMLElement | null {
  const source = querySourceTileElement(mediaId);
  const rect = readElementRect(source);
  if (rect && !isRectWithinViewport(rect, window.innerWidth, window.innerHeight)) {
    source!.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
  }
  return source;
}

/** Pictures come out from under the bar of the page behind, and go back under it. */
function coveredByBar(): string {
  const bar = readElementRect(document.querySelector('.sz-top, .sz-library-top'));
  return `inset(${bar ? Math.max(0, bar.top + bar.height) : 0}px 0px 0px)`;
}

interface PlateProps {
  readonly item: PublicMediaDTO;
  readonly rect: RectBox;
  /** 0 is the picture on show. The others wait on either side and stay invisible until they are needed. */
  readonly side: -1 | 0 | 1;
  readonly zoom: number;
}

function Plate({ item, rect, side, zoom }: PlateProps) {
  const onShow = side === 0;
  const displayRef = useRef<HTMLImageElement>(null);
  const [sharp, setSharp] = useState(false);
  const thumbhashUrl = useMemo(() => decodeThumbHashDataUrl(item.thumbhash), [item.thumbhash]);

  // Already in the browser cache: the sharp picture is there from the first frame.
  useLayoutEffect(() => {
    if (displayRef.current?.complete && displayRef.current.naturalWidth > 0) {
      setSharp(true);
    }
  }, []);

  return (
    <div
      data-plate={item.id}
      data-side={side}
      data-testid={onShow ? 'lightbox-stage-frame' : undefined}
      data-zoom={onShow ? zoom.toFixed(2) : undefined}
      className="sz-near"
      style={{ ...rect, backgroundImage: thumbhashUrl ? `url("${thumbhashUrl}")` : undefined }}
    >
      <img src={item.thumbUrl} alt="" draggable={false} />
      {/* The next still is fetched ahead, so it is sharp when its turn comes. GIFs are too heavy for that. */}
      {(onShow || item.mediaType === 'image') && (
        <img
          ref={displayRef}
          src={item.displayUrl}
          alt={onShow ? (item.title ?? '') : ''}
          data-testid={onShow ? 'lightbox-display-image' : undefined}
          draggable={false}
          decoding="async"
          fetchPriority={onShow ? 'high' : 'low'}
          onLoad={() => setSharp(true)}
          style={{ opacity: sharp ? 1 : 0 }}
        />
      )}
    </div>
  );
}

export function MediaLightbox({
  mode,
  media,
  items = [],
  hasMore = false,
  activeIndex = -1,
  originRect = null,
  onSelectIndex,
  onClose,
  metaError,
  onRetryMeta,
  backTo = '/',
  adminSlot,
  copyUrl = media.displayUrl,
}: MediaLightboxProps) {
  const isModal = mode === 'modal';
  const reducedMotion = useReducedMotionFlag();
  const viewport = useViewport();
  const { setHiddenMediaId, requestFocusOnReveal } = useLightboxVisibility();
  const copyImage = useCopyImage(media.id, copyUrl);

  const rootRef = useRef<HTMLDivElement>(null);
  const backdropRef = useRef<HTMLDivElement>(null);
  const stripRef = useRef<HTMLDivElement>(null);
  const labelRef = useRef<HTMLDivElement>(null);

  const phaseRef = useRef<Phase>(isModal ? 'opening' : 'open');
  const runningRef = useRef<Animation[]>([]);
  /** Set right before the picture or its place changes; the next matching commit flies from here. */
  const departureRef = useRef<{
    readonly poses: ReadonlyMap<string, Pose>;
    readonly from: string;
    readonly to: string;
  } | null>(null);
  const clickedAtRef = useRef(performance.now());

  const [infoOpen, setInfoOpen] = useState(false);
  const [awake, setAwake] = useState(false);
  const [view, setView] = useState({ id: media.id, lens: REST });
  // A new picture always starts at rest, in the same commit that shows it.
  const lens = view.id === media.id ? view.lens : REST;
  const setLens = (next: Lens) => setView({ id: media.id, lens: next });

  const frame = standAt(media, viewport, infoOpen);
  const beside = viewport.width >= LABEL_BESIDE_MIN_WIDTH;

  /** The picture on show with the ones before and after it, side by side like a strip of film. */
  const plates = ([-1, 0, 1] as const).flatMap((side) => {
    const item = side === 0 ? media : activeIndex >= 0 ? items[activeIndex + side] : undefined;
    if (!item) {
      return [];
    }
    const rect = side === 0 ? frame : standAt(item, viewport, infoOpen);
    const gap = beside ? 96 + (infoOpen && side > 0 ? LABEL_WIDTH : 0) : 24;
    const left = { '-1': frame.left - gap - rect.width, 0: rect.left, 1: frame.left + frame.width + gap };
    return [{ item, side, rect: { ...rect, left: left[side] } }];
  });
  const hasPrevious = plates.some((plate) => plate.side < 0);
  const hasNext = plates.some((plate) => plate.side > 0);

  const plateNodes = () => [
    ...(stripRef.current?.querySelectorAll<HTMLElement>('[data-plate]') ?? []),
  ];

  const readPoses = (): ReadonlyMap<string, Pose> =>
    new Map(
      plateNodes().flatMap((node) => {
        const rect = readElementRect(node);
        const opacity = Number(getComputedStyle(node).opacity);
        return rect ? [[node.dataset.plate!, { rect, opacity }]] : [];
      }),
    );

  const stopRunning = () => {
    for (const animation of runningRef.current) {
      animation.cancel();
    }
    runningRef.current = [];
  };

  /** Moves every picture from where it was to where `to` puts it. Left out, that is its own place on the strip. */
  const fly = (
    from: ReadonlyMap<string, Pose>,
    duration: number,
    to?: (id: string) => Pose,
  ): Animation[] =>
    plateNodes().flatMap((node) => {
      const plate = plates.find(({ item }) => item.id === node.dataset.plate);
      const start = plate && from.get(plate.item.id);
      if (!plate || !start) {
        return [];
      }
      const end = to?.(plate.item.id) ?? { rect: plate.rect, opacity: plate.side === 0 ? 1 : 0 };
      const keyframe = ({ rect, opacity }: Pose): Keyframe => ({
        transform: computeFlipDelta(rect, plate.rect)?.transform,
        opacity,
      });
      return [
        node.animate([keyframe(start), keyframe(end)], {
          duration,
          easing: MOTION_CURVE_CSS,
          fill: 'both',
        }),
      ];
    });

  /** Words, and at first the controls, only appear once the picture has nearly arrived. */
  const appearAfter = (duration: number, selector: string): Animation[] =>
    [...(rootRef.current?.querySelectorAll(selector) ?? [])].map((el) =>
      el.animate([{ opacity: 0 }, {}], {
        delay: duration * 0.6,
        duration: duration * 0.4,
        fill: 'backwards',
      }),
    );

  const run = (animations: Animation[], done: () => void) => {
    runningRef.current = animations;
    const [first] = animations;
    if (first) {
      first.onfinish = done;
    } else {
      done();
    }
  };

  const settle = () => {
    if (phaseRef.current !== 'closing') {
      phaseRef.current = 'open';
      stopRunning();
    }
  };

  // Hide the picture on the page behind (prevents a ghost double image) and lock that page's scroll.
  useLayoutEffect(() => {
    if (!isModal) {
      return;
    }
    setHiddenMediaId(media.id);
    return () => setHiddenMediaId(null);
  }, [isModal, media.id, setHiddenMediaId]);

  useEffect(() => {
    if (!isModal) {
      return;
    }
    const html = document.documentElement;
    const { body } = document;
    const previousOverflow = html.style.overflow;
    const previousPadding = body.style.paddingRight;
    const widthBefore = body.clientWidth;
    html.style.overflow = 'hidden';
    // Only browsers that drop the stable scrollbar gutter need this.
    const widened = body.clientWidth - widthBefore;
    if (widened > 0) {
      body.style.paddingRight = `${(Number.parseFloat(getComputedStyle(body).paddingRight) || 0) + widened}px`;
    }
    return () => {
      html.style.overflow = previousOverflow;
      body.style.paddingRight = previousPadding;
    };
  }, [isModal]);

  // Browser back takes the viewer away without closing it. The page must still show the picture last looked at.
  const lastShownRef = useRef(media.id);
  lastShownRef.current = media.id;
  useLayoutEffect(
    () => (isModal ? () => void showOnPage(lastShownRef.current) : undefined),
    [isModal],
  );

  // The picture comes over from its place on the wall, before the first paint.
  useLayoutEffect(() => {
    const root = rootRef.current;
    const strip = stripRef.current;
    if (phaseRef.current !== 'opening' || !root || !strip) {
      return;
    }
    stopRunning();
    if (reducedMotion) {
      run(
        [
          root.animate([{ opacity: 0 }, { opacity: 1 }], {
            duration: MOTION_DURATIONS.reducedFadeMs,
            fill: 'both',
          }),
        ],
        settle,
      );
      return;
    }
    const duration = MOTION_DURATIONS.desktop.lightboxMs;
    const timing = { duration, easing: MOTION_CURVE_CSS } as const;
    const origin = originRect ?? readElementRect(querySourceTileElement(media.id));
    const start = { rect: origin ?? frame, opacity: origin ? 1 : 0 };
    const animations = [...fly(new Map([[media.id, start]]), duration), ...appearAfter(duration, '[data-chrome]')];
    // The white wall is on its own: turning to the next picture before it has arrived must not finish it early.
    backdropRef.current!.animate([{ opacity: 0 }, {}], timing);
    strip.animate([{ clipPath: coveredByBar() }, { clipPath: 'inset(0px)' }], timing);
    run(animations, settle);
    // Runs once; everything it reads belongs to the first render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Turning to another picture, or making room for the label. Checked on every commit, acts on the matching one.
  useLayoutEffect(() => {
    const departure = departureRef.current;
    if (!departure || departure.to !== media.id) {
      return;
    }
    departureRef.current = null;
    settle();
    if (reducedMotion) {
      return;
    }
    const turned = departure.from !== media.id;
    const duration = turned
      ? MOTION_DURATIONS.desktop.lightboxMs
      : MOTION_DURATIONS.desktop.panelMs;
    run([...fly(departure.poses, duration), ...(turned ? appearAfter(duration, '.sz-caption, .sz-label-area') : [])], settle);
  });

  // Keep the keyboard inside the viewer: on opening, and when the control that had it is gone.
  useEffect(() => {
    const root = rootRef.current;
    if (isModal && !root?.contains(document.activeElement)) {
      root?.focus({ preventScroll: true });
    }
  }, [isModal, media.id]);

  const depart = (to: string) => {
    departureRef.current = { poses: readPoses(), from: media.id, to };
  };

  const step = (direction: Direction) => {
    const target = activeIndex >= 0 ? items[activeIndex + direction] : undefined;
    if (phaseRef.current === 'closing' || !target || !onSelectIndex) {
      return false;
    }
    depart(target.id);
    onSelectIndex(activeIndex + direction);
    return true;
  };

  const toggleInfo = () => {
    depart(media.id);
    setLens(REST);
    setInfoOpen((open) => !open);
  };

  const backToRest = () => {
    depart(media.id);
    setLens(REST);
  };

  const requestClose = () => {
    const root = rootRef.current;
    const strip = stripRef.current;
    if (!isModal || phaseRef.current === 'closing' || !root || !strip) {
      return;
    }
    phaseRef.current = 'closing';
    const home = readElementRect(showOnPage(media.id));
    const finish = () => {
      requestFocusOnReveal(media.id);
      setHiddenMediaId(null);
      onClose?.();
    };
    if (reducedMotion) {
      run(
        [root.animate({ opacity: 0 }, { duration: MOTION_DURATIONS.reducedFadeMs, fill: 'both' })],
        finish,
      );
      return;
    }

    const poses = readPoses();
    const interrupted = runningRef.current;
    strip.style.transform = 'none';
    const duration = MOTION_DURATIONS.desktop.lightboxMs - 40;
    const timing = { duration, easing: MOTION_CURVE_CSS, fill: 'both' } as const;
    const animations = fly(poses, duration, (id) =>
      id === media.id && home
        ? { rect: home, opacity: 1 }
        : { rect: poses.get(id)!.rect, opacity: 0 },
    );
    strip.animate([{ clipPath: 'inset(0px)' }, { clipPath: coveredByBar() }], timing);
    // Starts from what is on screen, so an interrupted fade never jumps.
    backdropRef.current!.animate({ opacity: 0 }, timing);
    for (const el of root.querySelectorAll('[data-chrome]')) {
      el.animate({ opacity: 0 }, { duration: 100, fill: 'both' });
    }
    run(animations, finish);
    for (const animation of interrupted) {
      animation.cancel();
    }
  };

  /** One thing at a time: a closer look goes back to the whole picture before the picture goes back to the wall. */
  const stepBack = () => (lens.zoom > LIGHTBOX_MIN_ZOOM ? backToRest() : requestClose());

  const { zoomAt, pointerProps } = useWallGestures({
    rootRef,
    labelRef,
    frame,
    lens,
    setLens,
    // Zooming hides the label, and with it the field being written in.
    isOpen: () =>
      phaseRef.current === 'open' && !(document.activeElement instanceof HTMLTextAreaElement),
    onStep: step,
    onPull: () => {
      requestClose();
      return isModal;
    },
    onRest: backToRest,
    onTap: (clientX, clientY) => {
      const strip = stripRef.current;
      const now = performance.now();
      if (!strip || now - clickedAtRef.current < DOUBLE_CLICK_MS) {
        return;
      }
      clickedAtRef.current = now;
      if (isModal || lens.zoom > LIGHTBOX_MIN_ZOOM) {
        stepBack();
      } else {
        const { transform } = getComputedStyle(strip);
        zoomAt(clientX, clientY, CLICK_ZOOM);
        if (!reducedMotion) {
          strip.animate([{ transform }, {}], {
            duration: MOTION_DURATIONS.desktop.panelMs,
            easing: MOTION_CURVE_CSS,
          });
        }
      }
    },
  });

  // While the owner is writing, a click on the wall only puts the pen down.
  const penDownRef = useRef(false);
  const handlePointerDownCapture = (event: ReactPointerEvent<HTMLElement>) => {
    const field = document.activeElement;
    penDownRef.current =
      field instanceof HTMLTextAreaElement &&
      !(event.target as Element).closest('.sz-label-area, button, a');
    if (penDownRef.current) {
      clickedAtRef.current = performance.now();
      event.stopPropagation();
      (field as HTMLTextAreaElement).blur();
    }
  };
  const handleClickCapture = (event: ReactMouseEvent<HTMLElement>) => {
    if (penDownRef.current) {
      penDownRef.current = false;
      event.stopPropagation();
    }
  };

  // The window listener subscribes once and always calls the newest handlers.
  const handlers = { stepBack, step, toggleInfo };
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const act = handlersRef.current;
      const target = event.target instanceof HTMLElement ? event.target : null;
      const field = target?.closest<HTMLElement>('input, textarea, select, [contenteditable]');
      if (event.key === 'Escape' && !event.isComposing) {
        event.preventDefault();
        if (field) {
          field.blur();
        } else {
          act.stepBack();
        }
        return;
      }
      if (
        phaseRef.current === 'closing' ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        field
      ) {
        return;
      }
      if (event.key.toLowerCase() === 'i') {
        act.toggleInfo();
      } else if (event.key === ' ' && !target?.closest('button, a')) {
        // Space closes like a quick look, unless a focused control wants it.
        event.preventDefault();
        act.stepBack();
      } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault();
        act.step(event.key === 'ArrowLeft' ? -1 : 1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // The arrows are there while the mouse moves, and leave the picture alone while it rests.
  useEffect(() => {
    let timer = 0;
    const onMove = (event: PointerEvent) => {
      if (event.pointerType !== 'mouse') {
        return;
      }
      setAwake(true);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setAwake(false), ARROWS_IDLE_MS);
    };
    window.addEventListener('pointermove', onMove);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.clearTimeout(timer);
    };
  }, []);

  const atRest = lens.zoom === LIGHTBOX_MIN_ZOOM && lens.x === 0 && lens.y === 0;
  const zoomed = lens.zoom > LIGHTBOX_MIN_ZOOM;
  const pull = zoomed ? 0 : Math.min(1, lens.y / (viewport.height / 2));
  const scale = lens.zoom * (1 - pull * PULL_SHRINK);

  return (
    <div
      ref={rootRef}
      role={isModal ? 'dialog' : undefined}
      aria-modal={isModal ? 'true' : undefined}
      aria-label={media.title ?? '看图'}
      tabIndex={-1}
      data-testid={isModal ? 'media-lightbox' : 'media-detail-page'}
      data-lightbox-mode={mode}
      data-active-media-id={media.id}
      data-info={infoOpen}
      data-zoomed={zoomed}
      data-pulled={pull > 0}
      data-awake={awake}
      onPointerDownCapture={handlePointerDownCapture}
      onClickCapture={handleClickCapture}
      className="sz-lightbox"
      style={
        {
          '--label-width': `${LABEL_WIDTH}px`,
          '--frame-top': `${frame.top}px`,
          '--frame-right': `${frame.left + frame.width}px`,
          '--frame-bottom': `${frame.top + frame.height}px`,
        } as CSSProperties
      }
    >
      <div
        ref={backdropRef}
        data-testid="lightbox-backdrop"
        className="sz-lightbox-wall"
        style={{ opacity: 1 - pull }}
      />

      <div {...pointerProps} className="sz-stage">
        <div
          ref={stripRef}
          data-turning={!zoomed && lens.x !== 0}
          className="sz-strip"
          style={{
            transform: atRest
              ? undefined
              : `translate3d(${lens.x}px, ${lens.y}px, 0) scale(${scale})`,
            transformOrigin: `${frame.left + frame.width / 2}px ${frame.top + frame.height / 2}px`,
          }}
        >
          {plates.map(({ item, side, rect }) => (
            <Plate key={item.id} item={item} side={side} rect={rect} zoom={lens.zoom} />
          ))}
        </div>
      </div>

      <div
        ref={labelRef}
        data-chrome
        className="sz-label-area"
        style={lens.x !== 0 ? { translate: `${lens.x}px` } : undefined}
      >
        <LightboxInspector
          media={media}
          metaError={metaError}
          onRetryMeta={onRetryMeta}
          adminSlot={adminSlot}
        />
      </div>

      <p data-chrome className="sz-caption">
        {media.title && !infoOpen && <span>{media.title}</span>}
        {items.length > 1 && activeIndex >= 0 && (
          <i data-testid="lightbox-count" className="tabular-nums">
            {activeIndex + 1} / {items.length}
            {hasMore && '+'}
          </i>
        )}
      </p>

      {hasPrevious && onSelectIndex && (
        <button
          type="button"
          data-chrome
          onClick={() => step(-1)}
          data-testid="lightbox-prev-btn"
          aria-label="上一张"
          title="上一张（←）"
          className="sz-turn sz-turn-back"
        >
          <Icon icon={ChevronLeft} />
        </button>
      )}
      {hasNext && onSelectIndex && (
        <button
          type="button"
          data-chrome
          onClick={() => step(1)}
          data-testid="lightbox-next-btn"
          aria-label="下一张"
          title="下一张（→）"
          className="sz-turn sz-turn-on"
        >
          <Icon icon={ChevronRight} />
        </button>
      )}

      <div data-chrome className="sz-tools">
        <button
          type="button"
          onClick={toggleInfo}
          data-testid="lightbox-info-toggle"
          aria-label="详细"
          aria-expanded={infoOpen}
          title="详细（I）"
        >
          <Icon icon={Info} />
        </button>
        <button
          type="button"
          onClick={() => void copyImage.copy()}
          disabled={copyImage.state === 'busy'}
          data-testid="lightbox-copy-image-btn"
          data-copy-state={copyImage.state}
          aria-label="复制图片"
          title="复制图片"
        >
          <Icon icon={copyImage.state === 'copied' ? Check : Copy} />
        </button>
        {isModal ? (
          <button
            type="button"
            onClick={requestClose}
            data-testid="lightbox-close-btn"
            aria-label="关闭"
            title="关闭（Esc）"
          >
            <Icon icon={X} />
          </button>
        ) : (
          <Link to={backTo} data-testid="lightbox-close-btn" aria-label="去图墙" title="去图墙">
            <Icon icon={LayoutGrid} />
          </Link>
        )}
      </div>

      <Toast message={copyImage.notice} thumbUrl={media.thumbUrl} />
    </div>
  );
}
