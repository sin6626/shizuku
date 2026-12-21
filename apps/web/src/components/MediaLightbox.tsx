import type { AdminMediaDTO, AdminMediaDetailResponse, PublicMediaDTO } from '@shizuku/shared';
import { X } from 'kubai-icons-react/line';
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { Link, useNavigate } from 'react-router';

import { useLightboxVisibility } from '../lib/lightbox-context';
import {
  computeFlipDelta,
  hangAround,
  isRectWithinViewport,
  LIGHTBOX_MIN_ZOOM,
  peekOf,
  roomFor,
  standOnTable,
  tableFor,
  type RectBox,
  type Side,
} from '../lib/lightbox-math';
import { MOTION_CURVE_CSS, MOTION_DURATIONS, useReducedMotionFlag } from '../lib/motion';
import { decodeThumbHashDataUrl } from '../lib/thumbhash';
import { useCopyImage } from '../lib/use-copy-image';
import { useViewport } from '../lib/use-viewport';
import { REST, useWallGestures, type Direction, type Lens } from '../lib/use-wall-gestures';
import { useViewMode } from '../lib/view-mode';
import { PUBLIC_IMAGE_CORS } from '../lib/public-image';
import { BrandMark } from './BrandMark';
import { dropNumber } from './DropNo';
import { Icon } from './Icon';
import { LibrarySheet } from './LibrarySheet';
import { LibraryStrip, LibraryTableBar } from './LibraryTable';
import { notify } from './ui/toaster';
import { ViewerWords } from './ViewerWords';
import { WaterCanvas } from './WaterCanvas';

export interface MediaLightboxProps {
  readonly mode: 'modal' | 'page';
  readonly media: PublicMediaDTO;
  readonly items?: readonly PublicMediaDTO[];
  /** Every picture in the feed, including the ones after `items` not loaded yet. */
  readonly total?: number;
  readonly activeIndex?: number;
  readonly originRect?: RectBox | null;
  readonly onSelectIndex?: (nextIndex: number) => void;
  readonly onClose?: () => void;
  readonly metaError?: string | null;
  readonly onRetryMeta?: () => void;
  readonly backTo?: string;
  /** The owner's record of the picture on show and what to do with a newer one; null while it is on its way. */
  readonly owner?: {
    readonly media: AdminMediaDTO | null;
    readonly onUpdated: (detail: AdminMediaDetailResponse) => void;
  };
  /** The library viewer's way to put the picture on show in the trash; the viewer moves on first. */
  readonly onTrash?: (media: PublicMediaDTO) => void;
  /** What the copy button puts on the clipboard: the original for the owner, the display image otherwise. */
  readonly copyUrl?: string;
  /**
   * `public`: a visitor's look, held up out of the wall's water (on the hall's and the index's own wall when opened from
   * them), the words kept in their own room and shown by a tap on the picture. `library`: the owner's, the picture on a
   * light table with the column's strip at its foot and a sheet to write on beside it.
   */
  readonly variant?: 'public' | 'library';
}

type Phase = 'opening' | 'open' | 'closing';

/** How a picture looks: its opacity, and how much blue and white lies over its colour. */
interface Look {
  readonly opacity: number;
  readonly shade: number;
}

/** Only the picture on show has its colour; the ones around it are blue and white. */
const lookOf = (side: Side): Look =>
  side === 0 ? { opacity: 1, shade: 0 } : { opacity: 0.46, shade: 1 };

/** Where a picture is on screen right now and how it looks, also halfway through a move, a drag or a closer look. */
interface Pose extends Look {
  readonly rect: RectBox;
}

const CLICK_ZOOM = 2;
/** The second half of a double click must not undo, or go past, what the first half did. */
const DOUBLE_CLICK_MS = 500;
/** How long a tap on the public viewer's picture waits for a second one before it shows or hides the words. */
const WORDS_TAP_WAIT_MS = 240;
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
  /** 0 is the picture on show. The ones next to it show a slice at the edges, the ones after wait off screen. */
  readonly side: Side;
  readonly zoom: number;
  /** How far the picture on show is pulled down; the ones around it fade as it goes. */
  readonly pull: number;
  /** Public pictures load as CORS requests (lib/public-image.ts); the library's do not. */
  readonly crossOrigin: typeof PUBLIC_IMAGE_CORS | undefined;
}

function Plate({ item, rect, side, zoom, pull, crossOrigin }: PlateProps) {
  const onShow = side === 0;
  const look = lookOf(side);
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
      data-testid={onShow ? 'lightbox-stage-frame' : `lightbox-neighbour-${item.id}`}
      data-zoom={onShow ? zoom.toFixed(2) : undefined}
      className="sz-near"
      style={{
        ...rect,
        opacity: onShow ? look.opacity : look.opacity * (1 - pull),
        backgroundImage: thumbhashUrl ? `url("${thumbhashUrl}")` : undefined,
      }}
    >
      <img src={item.thumbUrl} alt="" draggable={false} crossOrigin={crossOrigin} />
      {/* The next still is fetched ahead, so it is sharp when its turn comes. GIFs are too heavy for that. */}
      {(onShow || (Math.abs(side) === 1 && item.mediaType === 'image')) && (
        <img
          ref={displayRef}
          src={item.displayUrl}
          crossOrigin={crossOrigin}
          alt={onShow ? (item.title ?? '') : ''}
          data-testid={onShow ? 'lightbox-display-image' : undefined}
          draggable={false}
          decoding="async"
          fetchPriority={onShow ? 'high' : 'low'}
          onLoad={() => setSharp(true)}
          style={{ opacity: sharp ? 1 : 0 }}
        />
      )}
      {/* lightbox.css lays the shade over every picture but the one on show; the lift around it gives a slice pointed at
          some colour back. Each has its own opacity, so a turn never fights the mouse. */}
      <span className="sz-lift">
        <span className="sz-shade sz-cyan">
          <img src={item.thumbUrl} alt="" draggable={false} crossOrigin={crossOrigin} className="sz-mono" />
        </span>
      </span>
    </div>
  );
}

export function MediaLightbox({
  mode,
  media,
  items = [],
  total = 0,
  activeIndex = -1,
  originRect = null,
  onSelectIndex,
  onClose,
  metaError,
  onRetryMeta,
  backTo = '/',
  owner,
  onTrash,
  copyUrl = media.displayUrl,
  variant = 'library',
}: MediaLightboxProps) {
  const isModal = mode === 'modal';
  const isPublic = variant === 'public';
  const navigate = useNavigate();
  const [viewMode] = useViewMode();
  const onWater = isPublic && viewMode === 'wall';
  const reducedMotion = useReducedMotionFlag();
  const { setHiddenMediaId, requestFocusOnReveal } = useLightboxVisibility();
  const copyImage = useCopyImage(media.id, copyUrl);
  const copyFailed = copyImage.state === 'error';
  useEffect(() => {
    if (copyImage.notice) {
      notify({
        id: 'copy-image',
        kind: copyFailed ? 'error' : 'done',
        message: copyImage.notice,
        thumbUrl: media.thumbUrl,
        thumbCrossOrigin: isPublic ? PUBLIC_IMAGE_CORS : undefined,
        duration: copyFailed ? 5000 : 1800,
      });
    }
  }, [copyFailed, copyImage.notice, isPublic, media.thumbUrl]);

  const rootRef = useRef<HTMLDivElement>(null);
  const viewport = useViewport(rootRef);
  const backdropRef = useRef<HTMLDivElement>(null);
  const stripRef = useRef<HTMLDivElement>(null);

  const phaseRef = useRef<Phase>(isModal ? 'opening' : 'open');
  /** lightbox.css reads the phase too: the library keeps its table cut at the sheet's edge only while open. */
  const enter = (phase: Phase) => {
    phaseRef.current = phase;
    if (rootRef.current) {
      rootRef.current.dataset.phase = phase;
    }
  };
  const runningRef = useRef<Animation[]>([]);
  /** Set right before the picture or its place changes; the next matching commit flies from here. */
  const departureRef = useRef<{
    readonly poses: ReadonlyMap<string, Pose>;
    readonly from: string;
    readonly to: string;
  } | null>(null);
  const clickedAtRef = useRef(performance.now());

  const [wordsOpen, setWordsOpen] = useState(false);
  const wordsTimerRef = useRef(0);
  useEffect(() => () => window.clearTimeout(wordsTimerRef.current), []);
  const [view, setView] = useState({ id: media.id, lens: REST });
  // A new picture always starts at rest, in the same commit that shows it.
  const lens = view.id === media.id ? view.lens : REST;
  const setLens = (next: Lens) => setView({ id: media.id, lens: next });

  /** The picture on show, with the ones before and after it peeking in at the edges of the screen. */
  // The library's pictures wait just off the light table, under the sheet or past the screen's edge, not peeking in
  const plates = isPublic
    ? hangAround(media, items, activeIndex, viewport, (picture) => roomFor(picture, viewport).frame)
    : hangAround(
        media,
        items,
        activeIndex,
        { width: tableFor(viewport).width, height: viewport.height },
        (picture) => standOnTable(picture, viewport),
        { peek: 0, room: 48 },
      );
  const words = isPublic ? roomFor(media, viewport).words : null;
  const frame = plates[0]!.rect;
  const peeks = ([-1, 1] as const).flatMap((side) => {
    if (!isPublic) {
      return [];
    }
    const plate = plates.find((p) => p.side === side);
    return plate ? [{ ...plate, side }] : [];
  });
  const wall = Math.max(total, items.length);
  const drop = items.length > 1 && activeIndex >= 0 ? dropNumber(activeIndex, total, items.length) : null;
  const zoomed = lens.zoom > LIGHTBOX_MIN_ZOOM;
  const pull = zoomed ? 0 : Math.min(1, lens.y / (viewport.height / 2));

  const plateNodes = () => [
    ...(stripRef.current?.querySelectorAll<HTMLElement>('[data-plate]') ?? []),
  ];

  const readPoses = (): ReadonlyMap<string, Pose> =>
    new Map(
      plateNodes().flatMap((node) => {
        const rect = readElementRect(node);
        const opacity = Number(getComputedStyle(node).opacity);
        const shade = Number(getComputedStyle(node.querySelector('.sz-shade')!).opacity);
        return rect ? [[node.dataset.plate!, { rect, opacity, shade }]] : [];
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
      const end = to?.(plate.item.id) ?? { rect: plate.rect, ...lookOf(plate.side) };
      const keyframe = ({ rect, opacity }: Pose): Keyframe => ({
        transform: computeFlipDelta(rect, plate.rect)?.transform,
        opacity,
      });
      const timing = { duration, easing: MOTION_CURVE_CSS, fill: 'both' } as const;
      // The picture coming to the front takes its colour on the way; the one leaving gives it up.
      return [
        node.animate([keyframe(start), keyframe(end)], timing),
        node
          .querySelector('.sz-shade')!
          .animate([{ opacity: start.shade }, { opacity: end.shade }], timing),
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
      enter('open');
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

  // The page behind is out of reach while the viewer is open, so Tab and a screen reader stay in here. It is given
  // back before its picture takes the keyboard again.
  const behindRef = useRef<HTMLElement[]>([]);
  const reachBehind = () => {
    for (const el of behindRef.current.splice(0)) {
      el.inert = false;
    }
  };
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!isModal || !root?.parentElement) {
      return;
    }
    behindRef.current = [...root.parentElement.children].filter(
      (el): el is HTMLElement => el instanceof HTMLElement && el !== root && !el.inert,
    );
    for (const el of behindRef.current) {
      el.inert = true;
    }
    return reachBehind;
    // reachBehind only reads the ref.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isModal]);

  // Browser back takes the viewer away without closing it. The page must still show the picture last looked at.
  const lastShownRef = useRef(media.id);
  lastShownRef.current = media.id;
  useLayoutEffect(
    () => (isModal ? () => void showOnPage(lastShownRef.current) : undefined),
    [isModal],
  );

  // The strip the page keeps for its scrollbar is outside the viewer; lightbox.css paints it the viewer's water
  useLayoutEffect(() => {
    if (!onWater) {
      return;
    }
    document.documentElement.dataset.viewerWater = '';
    return () => {
      delete document.documentElement.dataset.viewerWater;
    };
  }, [onWater]);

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
    // The picture comes over in colour; the ones around it appear where they hang, with the white wall.
    const starts = new Map(
      plates.map(({ item, side, rect }) => [
        item.id,
        side === 0 && origin ? { rect: origin, ...lookOf(0) } : { rect, ...lookOf(side), opacity: 0 },
      ]),
    );
    const animations = [...fly(starts, duration), ...appearAfter(duration, '[data-chrome]')];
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
    const animations = fly(departure.poses, duration);
    run(animations, settle);
  });

  // Keep the keyboard inside the viewer: on opening, when the control that had it is gone, and before a closer look
  // or a pull hides the controls with it.
  const chromeHidden = zoomed || pull > 0;
  useLayoutEffect(() => {
    const root = rootRef.current;
    const active = document.activeElement;
    if ((isModal && !root?.contains(active)) || (chromeHidden && active?.closest('[data-chrome]'))) {
      root?.focus({ preventScroll: true });
    }
  }, [isModal, media.id, chromeHidden]);

  const depart = (to: string) => {
    departureRef.current = {
      poses: readPoses(),
      from: media.id,
      to,
    };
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



  const toggleWords = () => setWordsOpen((open) => !open);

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
    enter('closing');
    const home = readElementRect(showOnPage(media.id));
    const finish = () => {
      reachBehind();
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
      id === media.id && home ? { rect: home, ...lookOf(0) } : { ...poses.get(id)!, opacity: 0 },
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
  const stepBack = () => (zoomed ? backToRest() : requestClose());

  const { zoomAt, pointerProps } = useWallGestures({
    rootRef,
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
      if (!strip) {
        return;
      }
      // On touch screens a finger goes through the slices at the edges (lightbox.css); a tap on one still turns to it,
      // as quickly as the finger taps, like the buttons there on desktop.
      const tapped = peeks.find(
        ({ rect }) =>
          clientX >= rect.left &&
          clientX <= rect.left + rect.width &&
          clientY >= rect.top &&
          clientY <= rect.top + rect.height,
      );
      if (!zoomed && tapped && step(tapped.side)) {
        return;
      }
      const now = performance.now();
      const onPicture =
        clientX >= frame.left &&
        clientX <= frame.left + frame.width &&
        clientY >= frame.top &&
        clientY <= frame.top + frame.height;
      if (isPublic && !zoomed) {
        if (!onPicture) {
          if (isModal && now - clickedAtRef.current >= DOUBLE_CLICK_MS) {
            requestClose();
          }
          return;
        }
        // A tap on the picture shows or hides its words, once it is clear it was not the first half of a double tap,
        // which comes closer instead.
        if (wordsTimerRef.current) {
          window.clearTimeout(wordsTimerRef.current);
          wordsTimerRef.current = 0;
          clickedAtRef.current = now;
          zoomCloser(clientX, clientY);
          return;
        }
        wordsTimerRef.current = window.setTimeout(() => {
          wordsTimerRef.current = 0;
          toggleWords();
        }, WORDS_TAP_WAIT_MS);
        return;
      }
      if (now - clickedAtRef.current < DOUBLE_CLICK_MS) {
        return;
      }
      clickedAtRef.current = now;
      // The library's table is for working at: a tap comes closer to the picture and back, and never closes it
      if (zoomed) {
        stepBack();
      } else if (onPicture) {
        zoomCloser(clientX, clientY);
      }
    },
  });

  function zoomCloser(clientX: number, clientY: number) {
    const strip = stripRef.current;
    if (!strip) {
      return;
    }
    const { transform } = getComputedStyle(strip);
    zoomAt(clientX, clientY, CLICK_ZOOM);
    if (!reducedMotion) {
      strip.animate([{ transform }, {}], {
        duration: MOTION_DURATIONS.desktop.panelMs,
        easing: MOTION_CURVE_CSS,
      });
    }
  }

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
  const handlers = { stepBack, step, toggleWords: isPublic ? toggleWords : () => undefined };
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
        act.toggleWords();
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

  const atRest = lens.zoom === LIGHTBOX_MIN_ZOOM && lens.x === 0 && lens.y === 0;
  const scale = lens.zoom * (1 - pull * PULL_SHRINK);
  // Label and details follow a sideways drag.
  const dragged = lens.x !== 0 ? { translate: `${lens.x}px` } : undefined;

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
      data-variant={variant}
      data-phase={phaseRef.current}
      data-water={onWater}
      data-words={isPublic ? wordsOpen : undefined}
      data-zoomed={zoomed}
      data-pulled={pull > 0}
      onPointerDownCapture={handlePointerDownCapture}
      onClickCapture={handleClickCapture}
      className="sz-lightbox"
    >
      <div
        ref={backdropRef}
        data-testid="lightbox-backdrop"
        className="sz-lightbox-wall"
        style={{ opacity: 1 - pull }}
      >
        {onWater && <WaterCanvas kind="viewer" />}
      </div>

      <div {...pointerProps} className="sz-stage">
        <div
          ref={stripRef}
          className="sz-strip"
          style={{
            transform: atRest
              ? undefined
              : `translate3d(${lens.x}px, ${lens.y}px, 0) scale(${scale})`,
            transformOrigin: `${frame.left + frame.width / 2}px ${frame.top + frame.height / 2}px`,
          }}
        >
          {plates.map(({ item, side, rect }) => (
            <Plate
              key={item.id}
              item={item}
              side={side}
              rect={rect}
              zoom={lens.zoom}
              pull={pull}
              crossOrigin={isPublic ? PUBLIC_IMAGE_CORS : undefined}
            />
          ))}
        </div>
      </div>

      {onSelectIndex &&
        peeks.map(({ side, rect }) => {
          // Only the slice that is on screen.
          const left = Math.max(0, rect.left);
          const right = Math.min(viewport.width, rect.left + rect.width);
          return (
            <button
              key={side}
              type="button"
              data-chrome
              data-side={side}
              onClick={() => step(side)}
              data-testid={side < 0 ? 'lightbox-prev-btn' : 'lightbox-next-btn'}
              aria-label={side < 0 ? '上一张' : '下一张'}
              title={side < 0 ? '上一张（←）' : '下一张（→）'}
              className="sz-peek"
              style={{ left, top: rect.top, width: right - left, height: rect.height }}
            />
          );
        })}

      {isPublic && words ? (
        <>
          {isModal ? (
            <button
              type="button"
              data-chrome
              onClick={requestClose}
              data-testid="lightbox-brand"
              aria-label="回到图墙"
              title="回到图墙"
              className="sz-viewer-brand"
            >
              <BrandMark />
            </button>
          ) : (
            <Link to={backTo} data-chrome data-testid="lightbox-brand" aria-label="去图墙" className="sz-viewer-brand">
              <BrandMark />
            </Link>
          )}
          <button
            type="button"
            data-chrome
            onClick={toggleWords}
            data-testid="lightbox-words-toggle"
            aria-expanded={wordsOpen}
            className="sz-viewer-words-toggle"
          >
            {wordsOpen ? '收起说明（I）' : '看说明（I）'}
          </button>
          {isModal ? (
            <button
              type="button"
              data-chrome
              onClick={requestClose}
              data-testid="lightbox-back-btn"
              aria-label="关闭"
              title="关闭（Esc）"
              className="sz-viewer-close"
            >
              <Icon icon={X} />
            </button>
          ) : (
            <Link to={backTo} data-chrome data-testid="lightbox-back-btn" aria-label="去图墙" title="去图墙" className="sz-viewer-close">
              <Icon icon={X} />
            </Link>
          )}
          <ViewerWords
            media={media}
            place={words}
            open={wordsOpen}
            turnDelayMs={MOTION_DURATIONS.desktop.lightboxMs * 0.5}
            drop={drop}
            wall={wall}
            copyState={copyImage.state}
            onCopy={() => void copyImage.copy()}
          />
        </>
      ) : (
        <>
          <LibraryTableBar index={activeIndex} wall={wall} onBack={isModal ? requestClose : () => navigate(backTo)} />
          {onSelectIndex && (
            <LibraryStrip
              items={items}
              index={activeIndex}
              shownTitle={owner?.media?.id === media.id ? owner.media.title : media.title}
              onSelect={(k) => {
                const target = items[k];
                if (target && phaseRef.current !== 'closing') {
                  depart(target.id);
                  onSelectIndex(k);
                }
              }}
            />
          )}
          <LibrarySheet
            media={owner?.media?.id === media.id ? owner.media : null}
            picture={media}
            drop={drop}
            wall={wall}
            metaError={metaError}
            onRetryMeta={onRetryMeta}
            onUpdated={owner?.onUpdated ?? (() => undefined)}
            copyState={copyImage.state}
            onCopy={() => void copyImage.copy()}
            onTrash={() => onTrash?.(media)}
          />
        </>
      )}
    </div>
  );
}
