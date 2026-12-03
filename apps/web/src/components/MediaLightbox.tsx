import type { PublicMediaDTO } from '@shizuku/shared';
import { Check, Copy, Info, LayoutGrid } from 'lucide-react';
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

import { computeSpreads, spreadOptionsFor } from '../lib/gallery-layout';
import { useLightboxVisibility } from '../lib/lightbox-context';
import {
  computeFlipDelta,
  isRectWithinViewport,
  LIGHTBOX_MIN_ZOOM,
  type RectBox,
} from '../lib/lightbox-math';
import { MOTION_CURVE_CSS, MOTION_DURATIONS, useReducedMotionFlag } from '../lib/motion';
import { decodeThumbHashDataUrl } from '../lib/thumbhash';
import { useCopyImage } from '../lib/use-copy-image';
import { useViewport } from '../lib/use-viewport';
import {
  REST,
  useWallGestures,
  type Direction,
  type Lens,
} from '../lib/use-wall-gestures';
import {
  cameraAt,
  LABEL_BESIDE_MIN_WIDTH,
  LABEL_WIDTH,
  neighbourTowards,
  rectOnScreen,
  standBefore,
  type Camera,
} from '../lib/wall-camera';
import { Icon } from './Icon';
import { LightboxInspector } from './LightboxInspector';
import { Toast } from './Toast';

export interface MediaLightboxProps {
  readonly mode: 'modal' | 'page';
  readonly media: PublicMediaDTO;
  readonly items?: readonly PublicMediaDTO[];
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

/** How a picture on the wall looks: its opacity, and how much blue and white lies over its colour. */
interface Look {
  readonly opacity: number;
  readonly shade: number;
}
const COLOUR: Look = { opacity: 1, shade: 0 };
const BLUE: Look = { opacity: 0.46, shade: 1 };
const GONE: Look = { opacity: 0, shade: 1 };

const CLICK_ZOOM = 2;
const SIGN_IDLE_MS = 2400;
/** The second half of a double click must not undo, or go past, what the first half did. */
const DOUBLE_CLICK_MS = 500;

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

/** Going back in history restores the old scroll position. After walking far along the wall, the new one holds. */
function keepScrollThroughBack(): void {
  const { scrollX, scrollY } = window;
  const keep = () => window.scrollTo({ left: scrollX, top: scrollY, behavior: 'instant' });
  window.addEventListener('scroll', keep, { once: true });
  window.setTimeout(() => window.removeEventListener('scroll', keep), 300);
}

export function MediaLightbox({
  mode,
  media,
  items = [],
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
  const wallRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const signRef = useRef<HTMLDivElement>(null);
  const labelRef = useRef<HTMLDivElement>(null);
  const backBtnRef = useRef<HTMLButtonElement>(null);
  const displayRef = useRef<HTMLImageElement>(null);

  const phaseRef = useRef<Phase>(isModal ? 'opening' : 'open');
  const runningRef = useRef<Animation[]>([]);
  /** Set right before the picture or its label changes; the next matching commit flies from here. */
  const departureRef = useRef<{
    readonly camera: Camera;
    readonly looks: ReadonlyMap<string, Look>;
    readonly labelled: boolean;
    readonly signOpacity: string;
    readonly from: string;
    readonly to: string;
  } | null>(null);
  const clickedAtRef = useRef(performance.now());

  const [infoOpen, setInfoOpen] = useState(false);
  const [signIdle, setSignIdle] = useState(false);
  const [loadedUrl, setLoadedUrl] = useState<string | null>(null);
  const [view, setView] = useState({ id: media.id, lens: REST });
  // A new picture always starts at rest, in the same commit that shows it.
  const lens = view.id === media.id ? view.lens : REST;
  const setLens = (next: Lens) => setView({ id: media.id, lens: next });

  // The same wall the public page hangs. Navigation clones `items`, so identity says nothing.
  const onWall = activeIndex >= 0;
  const hung = onWall ? items : [media];
  const index = onWall ? activeIndex : 0;
  const signature = hung.map((item) => item.id).join();
  const tiles = useMemo(() => {
    const width = viewport.width - (viewport.width < 700 ? 8 : 12);
    return computeSpreads(hung, width, spreadOptionsFor(width, viewport.height)).tiles;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature, viewport]);
  const here = tiles[index]!;
  const camera = useMemo(
    () => standBefore(here, viewport, infoOpen),
    [here, viewport, infoOpen],
  );
  const frame = rectOnScreen(here, camera);

  const isInView = (tile: (typeof tiles)[number], from: Camera) =>
    isRectWithinViewport(rectOnScreen(tile, from), viewport.width, viewport.height);

  /** Where the viewer is right now, also halfway through a move, a drag or a closer look. */
  const readCamera = (): Camera => {
    const flat = cameraAt(here, readElementRect(frameRef.current) ?? frame);
    // The label's room may be half open. A picture beyond it shows how far.
    const [axis, side, from] =
      viewport.width >= LABEL_BESIDE_MIN_WIDTH
        ? (['x', 'left', here.x + here.w] as const)
        : (['y', 'top', here.y + here.h] as const);
    const beyond = tiles.findIndex((tile) => tile[axis] >= from - 1 && isInView(tile, camera));
    const seen = readElementRect(wallRef.current?.querySelector(`[data-hang="${beyond}"]`));
    return {
      ...flat,
      room: seen
        ? { axis, from, size: seen[side] - rectOnScreen(tiles[beyond]!, flat)[side] }
        : camera.room,
    };
  };

  const readLooks = (): ReadonlyMap<string, Look> =>
    new Map(
      [...(wallRef.current?.querySelectorAll<HTMLElement>('[data-hang]') ?? [])].map((node) => [
        tiles[Number(node.dataset.hang)]!.item.id,
        {
          opacity: Number(getComputedStyle(node).opacity),
          shade: Number(getComputedStyle(node.querySelector('.sz-shade')!).opacity),
        },
      ]),
    );

  /** True when the page behind is this very wall, so the two can trade places without a seam. */
  const isSameWallBehind = (home: Camera) =>
    tiles.every((tile) => {
      if (!isInView(tile, home)) {
        return true;
      }
      const expected = rectOnScreen(tile, home);
      const actual = readElementRect(querySourceTileElement(tile.item.id));
      return (
        actual !== null &&
        Math.abs(actual.left - expected.left) < 2 &&
        Math.abs(actual.top - expected.top) < 2 &&
        Math.abs(actual.width - expected.width) < 2
      );
    });

  const stopRunning = () => {
    for (const animation of runningRef.current) {
      animation.cancel();
    }
    runningRef.current = [];
  };

  /** Moves every picture that is in view at either end, each with its own change of look. */
  const fly = (
    from: Camera,
    to: Camera,
    duration: number,
    before: (id: string) => Look,
    after: (id: string) => Look,
  ): Animation[] => {
    const timing = { duration, easing: MOTION_CURVE_CSS, fill: 'both' } as const;
    const animations: Animation[] = [];
    for (const node of wallRef.current?.querySelectorAll<HTMLElement>('[data-hang]') ?? []) {
      const tile = tiles[Number(node.dataset.hang)];
      if (!tile || !(isInView(tile, from) || isInView(tile, to) || isInView(tile, camera))) {
        continue;
      }
      const rest = rectOnScreen(tile, camera);
      const shade = node.querySelector('.sz-shade')!;
      const start = before(tile.item.id);
      const end = after(tile.item.id);
      animations.push(
        node.animate(
          [
            {
              transform: computeFlipDelta(rectOnScreen(tile, from), rest)?.transform,
              opacity: start.opacity,
            },
            {
              transform: computeFlipDelta(rectOnScreen(tile, to), rest)?.transform,
              opacity: end.opacity,
            },
          ],
          timing,
        ),
        shade.animate([{ opacity: start.shade }, { opacity: end.shade }], timing),
      );
    }
    return animations;
  };

  /** Sign and label only appear once the picture they belong to has nearly arrived. */
  const writeAfter = (duration: number, ...elements: (HTMLElement | null)[]): Animation[] =>
    elements.flatMap((el) =>
      el
        ? [
            el.animate([{ opacity: 0 }, { opacity: 1 }], {
              delay: duration * 0.6,
              duration: duration * 0.4,
              fill: 'both',
            }),
          ]
        : [],
    );

  /** Starts from what is on screen, so an interrupted fade or clip never jumps. */
  const fadeTo = (el: HTMLElement | null, opacity: number, duration: number): Animation[] =>
    el
      ? [
          el.animate([{ opacity: getComputedStyle(el).opacity }, { opacity }], {
            duration,
            easing: MOTION_CURVE_CSS,
            fill: 'both',
          }),
        ]
      : [];

  const run = (animations: Animation[], done: () => void) => {
    runningRef.current = animations;
    const [first] = animations;
    if (first) {
      first.onfinish = done;
    } else {
      done();
    }
  };

  /** What every picture ends up as while one of them is open. */
  const lookOf = (id: string) => (id === media.id ? COLOUR : BLUE);

  const settle = () => {
    if (phaseRef.current !== 'closing') {
      phaseRef.current = 'open';
      stopRunning();
    }
  };

  // Already in the browser cache: the sharp picture is there from the first frame.
  useLayoutEffect(() => {
    if (displayRef.current?.complete && displayRef.current.naturalWidth > 0) {
      setLoadedUrl(media.displayUrl);
    }
  }, [media.displayUrl]);

  // Hide the picture on the page behind (prevents a ghost double image) and lock that page's scroll.
  useEffect(() => {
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
    backBtnRef.current?.focus({ preventScroll: true });
    return () => {
      html.style.overflow = previousOverflow;
      body.style.paddingRight = previousPadding;
    };
  }, [isModal]);

  // Stepping up to the wall, before the first paint.
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (phaseRef.current !== 'opening' || !root) {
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
    const timing = { duration, easing: MOTION_CURVE_CSS, fill: 'both' } as const;
    const origin = originRect ?? readElementRect(querySourceTileElement(media.id));
    const home = origin ? cameraAt(here, origin) : standBefore(here, viewport, false);
    const sameWall = origin !== null && isSameWallBehind(home);
    const animations = fly(
      home,
      camera,
      duration,
      (id) => ((id === media.id ? origin : sameWall) ? COLOUR : GONE),
      lookOf,
    );
    const bar = readElementRect(document.querySelector('.sz-top'));
    // The background is on its own: walking on before it has arrived must not finish it early.
    const background =
      sameWall && bar
        ? // The wall rises over the top bar instead of replacing it.
          root.animate(
            [
              { clipPath: `inset(${Math.max(0, bar.top + bar.height)}px 0px 0px)` },
              { clipPath: 'inset(0px 0px 0px)' },
            ],
            timing,
          )
        : backdropRef.current!.animate([{ opacity: 0 }, { opacity: 1 }], timing);
    background.onfinish = () => background.cancel();
    animations.push(...writeAfter(duration, signRef.current, labelRef.current));
    run(animations, settle);
    // Runs once; everything it reads belongs to the first render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Walking to another picture, or making room for the label. Checked on every commit, acts on the matching one.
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
    const moved = departure.from !== media.id;
    const duration = moved
      ? MOTION_DURATIONS.desktop.lightboxMs
      : MOTION_DURATIONS.desktop.panelMs;
    const animations = fly(
      departure.camera,
      camera,
      duration,
      (id) => departure.looks.get(id) ?? BLUE,
      lookOf,
    );
    if (moved) {
      animations.push(...writeAfter(duration, signRef.current, labelRef.current));
    } else {
      // Sign and label hang on the picture's corners and travel with them.
      const was = rectOnScreen(here, departure.camera);
      const down = was.top + was.height - (frame.top + frame.height);
      const travel = (el: HTMLElement | null, across: number, start?: Keyframe) =>
        el!.animate(
          [{ translate: `${across}px ${down}px`, ...start }, { translate: '0px 0px' }],
          { duration, easing: MOTION_CURVE_CSS },
        );
      animations.push(
        travel(signRef.current, was.left - frame.left, { opacity: departure.signOpacity }),
      );
      if (departure.labelled) {
        animations.push(
          travel(labelRef.current, was.left + was.width - (frame.left + frame.width)),
        );
      } else {
        animations.push(...writeAfter(duration, labelRef.current));
      }
    }
    run(animations, settle);
  });

  // The neighbour that was chosen is gone from the tab order; keep the keyboard inside the viewer.
  useEffect(() => {
    if (document.activeElement === document.body) {
      backBtnRef.current?.focus({ preventScroll: true });
    }
  }, [media.id]);

  const depart = (to: string) => {
    departureRef.current = {
      camera: readCamera(),
      looks: readLooks(),
      labelled: infoOpen,
      signOpacity: getComputedStyle(signRef.current!).opacity,
      from: media.id,
      to,
    };
  };

  const select = (next: number) => {
    const target = tiles[next];
    if (phaseRef.current === 'closing' || !target || !onSelectIndex) {
      return false;
    }
    depart(target.item.id);
    onSelectIndex(next);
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
    const wall = wallRef.current;
    if (!isModal || phaseRef.current === 'closing' || !root || !wall) {
      return;
    }
    phaseRef.current = 'closing';
    const source = querySourceTileElement(media.id);
    let origin = readElementRect(source);
    const walkedFar =
      origin !== null && !isRectWithinViewport(origin, viewport.width, viewport.height);
    if (walkedFar) {
      source!.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
      origin = readElementRect(source);
    }
    const finish = () => {
      if (walkedFar) {
        keepScrollThroughBack();
      }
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

    const from = readCamera();
    const looks = readLooks();
    const interrupted = runningRef.current;
    wall.style.transform = 'none';
    const home = origin ? cameraAt(here, origin) : from;
    const sameWall = origin !== null && isSameWallBehind(home);
    const duration = MOTION_DURATIONS.desktop.lightboxMs - 40;
    const timing = { duration, easing: MOTION_CURVE_CSS, fill: 'both' } as const;
    const bar = readElementRect(document.querySelector('.sz-top'));
    const animations = fly(
      from,
      home,
      duration,
      (id) => looks.get(id) ?? BLUE,
      (id) => ((id === media.id ? origin : sameWall) ? COLOUR : GONE),
    );
    const { clipPath } = getComputedStyle(root);
    const cover = sameWall && bar ? Math.max(0, bar.top + bar.height) : 0;
    animations.push(
      ...fadeTo(signRef.current, 0, 100),
      ...fadeTo(labelRef.current, 0, 100),
      ...fadeTo(backdropRef.current, sameWall ? 1 : 0, duration),
      root.animate(
        [
          { clipPath: clipPath === 'none' ? 'inset(0px 0px 0px)' : clipPath },
          { clipPath: `inset(${cover}px 0px 0px)` },
        ],
        timing,
      ),
    );
    run(animations, finish);
    for (const animation of interrupted) {
      animation.cancel();
    }
  };

  const step = (dx: Direction, dy: Direction) =>
    onWall && select(neighbourTowards(tiles, index, dx, dy));

  /** Every click on the wall asks here first, and each one that counts starts the wait again. */
  const acceptClick = () => {
    const now = performance.now();
    const accepted = phaseRef.current === 'open' && now - clickedAtRef.current > DOUBLE_CLICK_MS;
    if (accepted) {
      clickedAtRef.current = now;
    }
    return accepted;
  };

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
    onRest: backToRest,
    onTap: (clientX, clientY) => {
      const wall = wallRef.current;
      if (!acceptClick()) {
        return;
      }
      if (lens.zoom > LIGHTBOX_MIN_ZOOM) {
        backToRest();
      } else if (isModal) {
        requestClose();
      } else if (wall) {
        const { transform } = getComputedStyle(wall);
        zoomAt(clientX, clientY, CLICK_ZOOM);
        if (!reducedMotion) {
          wall.animate([{ transform }], {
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
      !(event.target as Element).closest('.sz-label-area, .sz-sign');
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
  const handlers = { requestClose, step, toggleInfo };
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
          act.requestClose();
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
        act.requestClose();
      } else {
        const towards = {
          ArrowLeft: [-1, 0],
          ArrowRight: [1, 0],
          ArrowUp: [0, -1],
          ArrowDown: [0, 1],
        } as const;
        const way = towards[event.key as keyof typeof towards];
        if (way && act.step(way[0], way[1])) {
          event.preventDefault();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // The sign leaves the picture alone while the mouse rests. Touch has no hover to bring it back, so it stays.
  useEffect(() => {
    let timer = 0;
    const onMove = (event: PointerEvent) => {
      if (event.pointerType !== 'mouse') {
        return;
      }
      setSignIdle(false);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setSignIdle(true), SIGN_IDLE_MS);
    };
    window.addEventListener('pointermove', onMove);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.clearTimeout(timer);
    };
  }, []);

  const thumbhashUrl = useMemo(() => decodeThumbHashDataUrl(media.thumbhash), [media.thumbhash]);
  const place = (rect: RectBox): CSSProperties => ({
    left: rect.left,
    top: rect.top,
    width: rect.width,
    height: rect.height,
  });
  const atRest = lens.zoom === LIGHTBOX_MIN_ZOOM && lens.x === 0 && lens.y === 0;
  const zoomed = lens.zoom > LIGHTBOX_MIN_ZOOM;
  // Sign and label follow a drag, and step aside for a closer look.
  const writing: CSSProperties | undefined = zoomed
    ? { visibility: 'hidden' }
    : atRest
      ? undefined
      : { translate: `${lens.x}px ${lens.y}px` };

  return (
    <div
      ref={rootRef}
      role={isModal ? 'dialog' : undefined}
      aria-modal={isModal ? 'true' : undefined}
      aria-label={media.title ?? '看图'}
      data-testid={isModal ? 'media-lightbox' : 'media-detail-page'}
      data-lightbox-mode={mode}
      data-active-media-id={media.id}
      data-info={infoOpen}
      data-zoomed={zoomed}
      onPointerDownCapture={handlePointerDownCapture}
      onClickCapture={handleClickCapture}
      className="sz-lightbox"
      style={
        {
          '--label-width': `${LABEL_WIDTH}px`,
          '--frame-left': `${frame.left}px`,
          '--frame-right': `${frame.left + frame.width}px`,
          '--frame-bottom': `${frame.top + frame.height}px`,
        } as CSSProperties
      }
    >
      <div
        ref={backdropRef}
        data-testid="lightbox-backdrop"
        className="sz-lightbox-wall"
        onClick={() => acceptClick() && requestClose()}
      />

      <div
        ref={wallRef}
        className="sz-near"
        style={{
          transform: atRest
            ? undefined
            : `translate3d(${lens.x}px, ${lens.y}px, 0) scale(${lens.zoom})`,
          transformOrigin: `${frame.left + frame.width / 2}px ${frame.top + frame.height / 2}px`,
        }}
      >
        {tiles.map((tile, i) => {
          const { item } = tile;
          return i === index ? null : (
            <button
              key={item.id}
              type="button"
              data-hang={i}
              data-testid={`lightbox-neighbour-${item.id}`}
              aria-label={item.title ?? `第 ${i + 1} 张`}
              tabIndex={isInView(tile, camera) ? undefined : -1}
              onClick={() => acceptClick() && select(i)}
              className="sz-neighbour"
              style={place(rectOnScreen(tile, camera))}
            >
              <img src={item.thumbUrl} alt="" draggable={false} loading="lazy" />
              <span className="sz-shade sz-cyan">
                <img src={item.thumbUrl} alt="" draggable={false} loading="lazy" className="sz-mono" />
              </span>
            </button>
          );
        })}

        <div
          ref={frameRef}
          key={media.id}
          data-hang={index}
          data-testid="lightbox-stage-frame"
          data-zoom={lens.zoom.toFixed(2)}
          {...pointerProps}
          className="sz-frame"
          style={{
            ...place(frame),
            backgroundImage: thumbhashUrl ? `url("${thumbhashUrl}")` : undefined,
          }}
        >
          <img src={media.thumbUrl} alt="" draggable={false} />
          <img
            ref={displayRef}
            src={media.displayUrl}
            alt={media.title ?? ''}
            data-testid="lightbox-display-image"
            draggable={false}
            decoding="async"
            onLoad={() => setLoadedUrl(media.displayUrl)}
            style={{ opacity: loadedUrl === media.displayUrl ? 1 : 0 }}
          />
          <span className="sz-shade sz-cyan" style={{ opacity: 0 }}>
            <img src={media.thumbUrl} alt="" draggable={false} className="sz-mono" />
          </span>
        </div>
      </div>

      <div
        ref={signRef}
        data-idle={signIdle && !infoOpen}
        className="sz-notch sz-sign"
        style={writing}
      >
        {media.title && !infoOpen && <span>{media.title}</span>}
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
            ref={backBtnRef}
            type="button"
            onClick={() => requestClose()}
            data-testid="lightbox-back-btn"
            aria-label="退回图墙"
            title="退回图墙（Esc）"
          >
            <Icon icon={LayoutGrid} />
          </button>
        ) : (
          <Link
            to={backTo}
            data-testid="lightbox-back-btn"
            aria-label="去图墙"
            title="去图墙"
          >
            <Icon icon={LayoutGrid} />
          </Link>
        )}
      </div>

      <div ref={labelRef} className="sz-label-area" style={writing}>
        <LightboxInspector
          media={media}
          metaError={metaError}
          onRetryMeta={onRetryMeta}
          adminSlot={adminSlot}
        />
      </div>

      <Toast message={copyImage.notice} thumbUrl={media.thumbUrl} />
    </div>
  );
}
