import type { PublicCollectionDTO, PublicMediaDTO } from '@shizuku/shared';
import { ArrowLeft, ChevronLeft, ChevronRight, Copy, Info, Link2 } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { Link } from 'react-router';

import { useLightboxVisibility } from '../lib/lightbox-context';
import {
  clampPan,
  clampZoom,
  computeFlipDelta,
  computePullToDismissMetrics,
  isRectWithinViewport,
  LIGHTBOX_MIN_ZOOM,
  type RectBox,
} from '../lib/lightbox-math';
import { MOTION_CURVE_CSS, MOTION_DURATIONS, useReducedMotionFlag } from '../lib/motion';
import { decodeThumbHashDataUrl } from '../lib/thumbhash';
import { readStored, writeStored } from '../lib/view-mode';
import { useMediaActions } from '../lib/use-media-actions';
import { Filmstrip } from './Filmstrip';
import { Icon } from './Icon';
import { LightboxInspector } from './LightboxInspector';
import { Toast } from './Toast';

export interface MediaLightboxProps {
  readonly mode: 'modal' | 'page';
  readonly media: PublicMediaDTO;
  readonly collections: readonly PublicCollectionDTO[];
  readonly items?: readonly PublicMediaDTO[];
  readonly activeIndex?: number;
  readonly originRect?: RectBox | null;
  readonly onSelectIndex?: (nextIndex: number) => void;
  readonly onClose?: () => void;
  readonly metaError?: string | null;
  readonly onRetryMeta?: () => void;
  readonly showPublicCopyLink?: boolean;
  readonly backTo?: string;
  /** Owner controls inside the information panel. */
  readonly adminSlot?: ReactNode;
  /** What the copy button puts on the clipboard: the original for the owner, the display image otherwise. */
  readonly copyUrl?: string;
}

type LightboxPhase = 'opening' | 'open' | 'closing';

interface DragGesture {
  readonly pointerId: number;
  readonly mode: 'pan' | 'pull';
  readonly startX: number;
  readonly startY: number;
  readonly startPanX: number;
  readonly startPanY: number;
  readonly lastY: number;
  readonly lastTime: number;
  readonly velocityY: number;
  readonly moved: boolean;
}

interface PinchGesture {
  readonly startDistance: number;
  readonly startZoom: number;
}

const INFO_STORAGE_KEY = 'shizuku:info';
const SHEET_QUERY = '(max-width: 859px)';
const CLICK_ZOOM_MIN = 1.6;
const CLICK_ZOOM_MAX = 3;

/** The picture on the wall that this one grew out of, if it is still hanging there. */
function querySourceTileElement(mediaId: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-flip-id="${CSS.escape(mediaId)}"]`);
}

/** Phones start with the picture alone; wider screens remember the last choice. */
function readInitialInfoOpen(): boolean {
  return !window.matchMedia(SHEET_QUERY).matches && readStored(INFO_STORAGE_KEY) !== 'closed';
}

function readElementRect(el: HTMLElement | null): RectBox | null {
  if (!el) {
    return null;
  }
  const rect = el.getBoundingClientRect();
  return {
    left: rect.left,
    top: rect.top,
    width: rect.width,
    height: rect.height,
  };
}

export function MediaLightbox({
  mode,
  media,
  collections,
  items = [],
  activeIndex = -1,
  originRect = null,
  onSelectIndex,
  onClose,
  metaError,
  onRetryMeta,
  showPublicCopyLink = true,
  backTo = '/',
  adminSlot,
  copyUrl = media.displayUrl,
}: MediaLightboxProps) {
  const isModal = mode === 'modal';
  const reducedMotion = useReducedMotionFlag();
  const { setHiddenMediaId, requestFocusOnReveal } = useLightboxVisibility();

  const rootRef = useRef<HTMLDivElement>(null);
  const backdropRef = useRef<HTMLDivElement>(null);
  const chromeTopRef = useRef<HTMLDivElement>(null);
  const inspectorWrapRef = useRef<HTMLDivElement>(null);
  const stripWrapRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const stageInnerRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const displayImgRef = useRef<HTMLImageElement>(null);
  const backBtnRef = useRef<HTMLButtonElement>(null);

  const phaseRef = useRef<LightboxPhase>(isModal ? 'opening' : 'open');
  const activeAnimsRef = useRef<Animation[]>([]);
  const activeMediaIdRef = useRef<string>(media.id);
  const hasPlayedOpenRef = useRef(false);
  const suppressStageClickRef = useRef(false);

  const actions = useMediaActions(media.id, copyUrl);
  const [infoOpen, setInfoOpen] = useState(readInitialInfoOpen);
  const frameRectBeforeInfo = useRef<RectBox | null>(null);

  const toggleInfo = useCallback(() => {
    frameRectBeforeInfo.current = readElementRect(frameRef.current);
    setInfoOpen((prev) => {
      writeStored(INFO_STORAGE_KEY, prev ? 'closed' : 'open');
      return !prev;
    });
  }, []);

  const [displayLoaded, setDisplayLoaded] = useState(false);
  const [zoom, setZoom] = useState(LIGHTBOX_MIN_ZOOM);
  const [pan, setPan] = useState<{ readonly x: number; readonly y: number }>({ x: 0, y: 0 });
  const [pullState, setPullState] = useState<{
    readonly active: boolean;
    readonly dx: number;
    readonly dy: number;
    readonly scale: number;
  }>({ active: false, dx: 0, dy: 0, scale: 1 });

  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const panRef = useRef(pan);
  panRef.current = pan;
  activeMediaIdRef.current = media.id;

  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const dragRef = useRef<DragGesture | null>(null);
  const pinchRef = useRef<PinchGesture | null>(null);

  const thumbhashDataUrl = useMemo(
    () => decodeThumbHashDataUrl(media.thumbhash),
    [media.thumbhash],
  );

  const hasListContext = items.length > 0 && activeIndex >= 0;
  const hasPrev = hasListContext && activeIndex > 0;
  const hasNext = hasListContext && activeIndex < items.length - 1;

  const cancelRunningAnimations = useCallback(() => {
    for (const anim of activeAnimsRef.current) {
      try {
        anim.cancel();
      } catch {
        // Ignore already-finished animation cancellation errors.
      }
    }
    activeAnimsRef.current = [];
  }, []);

  // Reset per-image display & zoom state whenever active media switches
  useEffect(() => {
    const imgEl = displayImgRef.current;
    setDisplayLoaded(Boolean(imgEl && imgEl.complete && imgEl.naturalWidth > 0));
    setZoom(LIGHTBOX_MIN_ZOOM);
    setPan({ x: 0, y: 0 });
    setPullState({ active: false, dx: 0, dy: 0, scale: 1 });
  }, [media.id, media.displayUrl]);

  // Hide the matching background wall tile while modal lightbox is mounted (prevents ghost double image)
  useEffect(() => {
    if (!isModal) {
      return;
    }
    setHiddenMediaId(media.id);
    return () => {
      setHiddenMediaId(null);
    };
  }, [isModal, media.id, setHiddenMediaId]);

  // Lock background page scroll via html overflow:hidden (preserves scrollY and scrollbar-gutter: stable).
  // Only applies body padding-right compensation if a browser collapses the gutter under overflow:hidden.
  useEffect(() => {
    if (!isModal || typeof document === 'undefined') {
      return;
    }

    const html = document.documentElement;
    const body = document.body;
    const prevOverflow = html.style.overflow;
    const prevBodyPaddingRight = body.style.paddingRight;
    const bodyWidthBefore = body.clientWidth;

    html.style.overflow = 'hidden';

    const widthDelta = body.clientWidth - bodyWidthBefore;
    if (widthDelta > 0) {
      const currentPaddingRight = Number.parseFloat(getComputedStyle(body).paddingRight) || 0;
      body.style.paddingRight = `${currentPaddingRight + widthDelta}px`;
    }

    return () => {
      html.style.overflow = prevOverflow;
      body.style.paddingRight = prevBodyPaddingRight;
    };
  }, [isModal]);

  // Move keyboard focus into the lightbox upon modal open
  useEffect(() => {
    if (!isModal) {
      return;
    }
    backBtnRef.current?.focus({ preventScroll: true });
  }, [isModal]);

  // Opening Continuity FLIP animation (runs synchronously before first paint)
  useLayoutEffect(() => {
    if (!isModal || hasPlayedOpenRef.current) {
      return;
    }
    hasPlayedOpenRef.current = true;

    const rootEl = rootRef.current;
    const backdropEl = backdropRef.current;
    const frameEl = frameRef.current;
    const chromeEls = [
      chromeTopRef.current,
      inspectorWrapRef.current,
      stripWrapRef.current,
    ].filter(
      (el): el is HTMLDivElement => el !== null,
    );

    if (!rootEl || !backdropEl || !frameEl || typeof frameEl.animate !== 'function') {
      phaseRef.current = 'open';
      return;
    }

    if (reducedMotion) {
      const fadeAnim = rootEl.animate([{ opacity: 0 }, { opacity: 1 }], {
        duration: MOTION_DURATIONS.reducedFadeMs,
        easing: 'linear',
        fill: 'both',
      });
      activeAnimsRef.current = [fadeAnim];
      fadeAnim.onfinish = () => {
        if (phaseRef.current === 'opening') {
          phaseRef.current = 'open';
          cancelRunningAnimations();
        }
      };
      return;
    }

    const duration = MOTION_DURATIONS.desktop.lightboxMs;
    const targetRect = readElementRect(frameEl);
    const liveOriginRect = originRect ?? readElementRect(querySourceTileElement(media.id));
    const delta = liveOriginRect && targetRect ? computeFlipDelta(liveOriginRect, targetRect) : null;

    const anims: Animation[] = [];
    const backdropAnim = backdropEl.animate([{ opacity: 0 }, { opacity: 1 }], {
      duration,
      easing: MOTION_CURVE_CSS,
      fill: 'both',
    });
    anims.push(backdropAnim);

    // Asymmetric incoming fade (~45% spatial progress delay per docs/animation-spec.md)
    const chromeDelay = Math.round(duration * 0.42);
    const chromeDuration = Math.max(120, duration - chromeDelay);
    for (const el of chromeEls) {
      anims.push(
        el.animate([{ opacity: 0 }, { opacity: 1 }], {
          delay: chromeDelay,
          duration: chromeDuration,
          easing: MOTION_CURVE_CSS,
          fill: 'both',
        }),
      );
    }

    const frameKeyframes: Keyframe[] = delta
      ? [{ transform: delta.transform }, { transform: 'translate3d(0px, 0px, 0) scale(1, 1)' }]
      : [
          { transform: 'scale(0.94)', opacity: 0 },
          { transform: 'scale(1)', opacity: 1 },
        ];
    const frameAnim = frameEl.animate(frameKeyframes, {
      duration,
      easing: MOTION_CURVE_CSS,
      fill: 'both',
    });
    anims.push(frameAnim);
    activeAnimsRef.current = anims;

    frameAnim.onfinish = () => {
      if (phaseRef.current === 'opening') {
        phaseRef.current = 'open';
        cancelRunningAnimations();
      }
    };
  }, [cancelRunningAnimations, isModal, media.id, originRect, reducedMotion]);

  // The picture slides to its new place when the information panel takes or gives back room.
  useLayoutEffect(() => {
    const from = frameRectBeforeInfo.current;
    const frameEl = frameRef.current;
    const to = readElementRect(frameEl);
    frameRectBeforeInfo.current = null;
    const delta = from && to ? computeFlipDelta(from, to) : null;
    if (frameEl && delta && !reducedMotion) {
      frameEl.animate([{ transform: delta.transform }, { transform: 'none' }], {
        duration: MOTION_DURATIONS.desktop.panelMs,
        easing: MOTION_CURVE_CSS,
      });
    }
  }, [infoOpen, reducedMotion]);

  const finishCloseAndRestoreFocus = useCallback(() => {
    const targetId = activeMediaIdRef.current;
    cancelRunningAnimations();
    requestFocusOnReveal(targetId);
    setHiddenMediaId(null);
    onClose?.();
  }, [cancelRunningAnimations, onClose, requestFocusOnReveal, setHiddenMediaId]);

  const requestClose = useCallback(() => {
    if (!isModal || phaseRef.current === 'closing') {
      return;
    }
    phaseRef.current = 'closing';

    const rootEl = rootRef.current;
    const backdropEl = backdropRef.current;
    const frameEl = frameRef.current;
    const chromeEls = [
      chromeTopRef.current,
      inspectorWrapRef.current,
      stripWrapRef.current,
    ].filter(
      (el): el is HTMLDivElement => el !== null,
    );

    if (!rootEl || !backdropEl || !frameEl || typeof frameEl.animate !== 'function') {
      finishCloseAndRestoreFocus();
      return;
    }

    // Capture exact live visual frame BEFORE cancelling any in-flight opening or pull gesture
    const liveRootOpacity = Number(getComputedStyle(rootEl).opacity) || 1;
    const liveBackdropOpacity = Number(getComputedStyle(backdropEl).opacity) || 1;
    const liveFrameRect = readElementRect(frameEl);
    const liveChromeOpacities = chromeEls.map((el) => Number(getComputedStyle(el).opacity) || 0);

    cancelRunningAnimations();
    frameEl.style.transform = '';
    backdropEl.style.opacity = '';

    if (reducedMotion) {
      const fadeOut = rootEl.animate([{ opacity: liveRootOpacity }, { opacity: 0 }], {
        duration: MOTION_DURATIONS.reducedFadeMs,
        easing: 'linear',
        fill: 'both',
      });
      activeAnimsRef.current = [fadeOut];
      fadeOut.onfinish = finishCloseAndRestoreFocus;
      return;
    }

    const closeDuration = Math.max(300, MOTION_DURATIONS.desktop.lightboxMs - 40);
    const restTargetRect = readElementRect(frameEl);
    const sourceTileRect = readElementRect(querySourceTileElement(activeMediaIdRef.current));
    const canFlyBack =
      sourceTileRect !== null &&
      isRectWithinViewport(sourceTileRect, window.innerWidth, window.innerHeight);

    const fromDelta =
      liveFrameRect && restTargetRect ? computeFlipDelta(liveFrameRect, restTargetRect) : null;
    const toDelta =
      canFlyBack && sourceTileRect && restTargetRect
        ? computeFlipDelta(sourceTileRect, restTargetRect)
        : null;

    const anims: Animation[] = [];
    anims.push(
      backdropEl.animate([{ opacity: liveBackdropOpacity }, { opacity: 0 }], {
        duration: closeDuration,
        easing: MOTION_CURVE_CSS,
        fill: 'both',
      }),
    );

    // Outgoing-only chrome fades within the first 30% of collapse progress
    const chromeFadeDuration = Math.round(closeDuration * 0.32);
    chromeEls.forEach((el, idx) => {
      anims.push(
        el.animate([{ opacity: liveChromeOpacities[idx] ?? 1 }, { opacity: 0 }], {
          duration: chromeFadeDuration,
          easing: MOTION_CURVE_CSS,
          fill: 'both',
        }),
      );
    });

    const fromTransform = fromDelta ? fromDelta.transform : 'translate3d(0px, 0px, 0) scale(1, 1)';
    const frameKeyframes: Keyframe[] = toDelta
      ? [{ transform: fromTransform }, { transform: toDelta.transform }]
      : [
          { transform: fromTransform, opacity: 1 },
          { transform: `${fromTransform} scale(0.92)`, opacity: 0 },
        ];

    const frameAnim = frameEl.animate(frameKeyframes, {
      duration: closeDuration,
      easing: MOTION_CURVE_CSS,
      fill: 'both',
    });
    anims.push(frameAnim);
    activeAnimsRef.current = anims;
    frameAnim.onfinish = finishCloseAndRestoreFocus;
  }, [cancelRunningAnimations, finishCloseAndRestoreFocus, isModal, reducedMotion]);

  // Keyboard shortcuts: Esc (interrupts opening immediately), Left / Right arrows
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (isModal) {
          event.preventDefault();
          requestClose();
        }
        return;
      }

      if (phaseRef.current === 'closing') {
        return;
      }

      const target = event.target instanceof HTMLElement ? event.target : null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      if (event.key.toLowerCase() === 'i' && !event.metaKey && !event.ctrlKey) {
        toggleInfo();
        return;
      }
      // Space closes like a quick look, unless a focused control wants it.
      if (event.key === ' ' && isModal && !target?.closest('button, a, [role="switch"]')) {
        event.preventDefault();
        requestClose();
        return;
      }

      if (event.key === 'ArrowLeft' && hasPrev && onSelectIndex) {
        event.preventDefault();
        onSelectIndex(activeIndex - 1);
      } else if (event.key === 'ArrowRight' && hasNext && onSelectIndex) {
        event.preventDefault();
        onSelectIndex(activeIndex + 1);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [activeIndex, hasNext, hasPrev, isModal, onSelectIndex, requestClose, toggleInfo]);

  // Non-passive wheel listener for smooth zoom without passive preventDefault console warnings
  useEffect(() => {
    const stageEl = stageRef.current;
    if (!stageEl) {
      return;
    }
    const handleWheel = (event: WheelEvent) => {
      if (phaseRef.current === 'closing') {
        return;
      }
      event.preventDefault();
      const factor = event.ctrlKey ? 1 - event.deltaY * 0.01 : event.deltaY < 0 ? 1.16 : 1 / 1.16;
      const nextZoom = clampZoom(zoomRef.current * factor);
      setZoom(nextZoom);
      if (nextZoom <= LIGHTBOX_MIN_ZOOM) {
        setPan({ x: 0, y: 0 });
      } else if (frameRef.current) {
        const { offsetWidth, offsetHeight } = frameRef.current;
        setPan((prev) => clampPan(prev.x, prev.y, offsetWidth, offsetHeight, nextZoom));
      }
    };

    stageEl.addEventListener('wheel', handleWheel, { passive: false });
    return () => stageEl.removeEventListener('wheel', handleWheel);
  }, []);

  /** Zooms towards the clicked point, as far as the picture has pixels to show. */
  const toggleClickZoom = (clientX: number, clientY: number) => {
    const frameEl = frameRef.current;
    if (!frameEl || phaseRef.current === 'closing') {
      return;
    }
    const from = getComputedStyle(frameEl).transform;
    let nextZoom = LIGHTBOX_MIN_ZOOM;
    let nextPan = { x: 0, y: 0 };
    if (zoomRef.current <= LIGHTBOX_MIN_ZOOM) {
      const rect = frameEl.getBoundingClientRect();
      nextZoom = Math.min(CLICK_ZOOM_MAX, Math.max(CLICK_ZOOM_MIN, media.width / rect.width));
      nextPan = clampPan(
        (clientX - rect.left - rect.width / 2) * (1 - nextZoom),
        (clientY - rect.top - rect.height / 2) * (1 - nextZoom),
        rect.width,
        rect.height,
        nextZoom,
      );
    }
    setZoom(nextZoom);
    setPan(nextPan);
    if (!reducedMotion) {
      activeAnimsRef.current = [
        frameEl.animate(
          [
            { transform: from === 'none' ? 'translate3d(0, 0, 0) scale(1)' : from },
            { transform: `translate3d(${nextPan.x}px, ${nextPan.y}px, 0) scale(${nextZoom})` },
          ],
          { duration: MOTION_DURATIONS.desktop.panelMs, easing: MOTION_CURVE_CSS },
        ),
      ];
    }
  };

  const handleFramePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (phaseRef.current === 'closing' || event.button !== 0) {
      return;
    }
    event.currentTarget.setPointerCapture(event.pointerId);
    pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });

    if (pointersRef.current.size === 2) {
      const [p1, p2] = Array.from(pointersRef.current.values());
      const dist = Math.hypot(p2!.x - p1!.x, p2!.y - p1!.y);
      pinchRef.current = { startDistance: Math.max(1, dist), startZoom: zoomRef.current };
      dragRef.current = null;
      return;
    }

    if (pointersRef.current.size === 1) {
      dragRef.current = {
        pointerId: event.pointerId,
        mode: zoomRef.current > LIGHTBOX_MIN_ZOOM ? 'pan' : 'pull',
        startX: event.clientX,
        startY: event.clientY,
        startPanX: panRef.current.x,
        startPanY: panRef.current.y,
        lastY: event.clientY,
        lastTime: performance.now(),
        velocityY: 0,
        moved: false,
      };
    }
  };

  const handleFramePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!pointersRef.current.has(event.pointerId)) {
      return;
    }
    pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });

    if (pointersRef.current.size === 2 && pinchRef.current) {
      const [p1, p2] = Array.from(pointersRef.current.values());
      const dist = Math.hypot(p2!.x - p1!.x, p2!.y - p1!.y);
      const nextZoom = clampZoom(pinchRef.current.startZoom * (dist / pinchRef.current.startDistance));
      setZoom(nextZoom);
      if (nextZoom <= LIGHTBOX_MIN_ZOOM) {
        setPan({ x: 0, y: 0 });
      }
      return;
    }

    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) {
      return;
    }

    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    const moved = drag.moved || Math.hypot(dx, dy) > 6;

    const now = performance.now();
    const dt = Math.max(1, now - drag.lastTime);
    const velocityY = (event.clientY - drag.lastY) / dt;
    dragRef.current = { ...drag, lastY: event.clientY, lastTime: now, velocityY, moved };

    if (drag.mode === 'pan') {
      const clamped = clampPan(
        drag.startPanX + dx,
        drag.startPanY + dy,
        frameRef.current?.offsetWidth ?? 0,
        frameRef.current?.offsetHeight ?? 0,
        zoomRef.current,
      );
      setPan(clamped);
      return;
    }

    // 1:1 pull-down-to-dismiss only in modal mode when unzoomed
    if (isModal && dy > 0) {
      const metrics = computePullToDismissMetrics(dy, velocityY);
      setPullState({
        active: true,
        dx: dx * 0.25,
        dy,
        scale: reducedMotion ? 1 : metrics.scale,
      });
      if (backdropRef.current) {
        backdropRef.current.style.opacity = String(metrics.backdropOpacity);
      }
    }
  };

  const finishPointerGesture = (event: ReactPointerEvent<HTMLDivElement>) => {
    pointersRef.current.delete(event.pointerId);
    if (pointersRef.current.size < 2) {
      pinchRef.current = null;
    }

    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) {
      return;
    }
    dragRef.current = null;

    if (!drag.moved && event.type === 'pointerup') {
      toggleClickZoom(event.clientX, event.clientY);
      return;
    }

    if (drag.moved) {
      suppressStageClickRef.current = true;
      window.setTimeout(() => {
        suppressStageClickRef.current = false;
      }, 60);
    }

    if (drag.mode === 'pull' && pullState.active) {
      const metrics = computePullToDismissMetrics(pullState.dy, drag.velocityY);
      if (metrics.shouldDismiss) {
        requestClose();
        return;
      }

      // Snap back smoothly to resting center with continuity curve
      const frameEl = frameRef.current;
      const backdropEl = backdropRef.current;
      const fromTransform = `translate3d(${pullState.dx}px, ${pullState.dy}px, 0) scale(${pullState.scale})`;
      const fromOpacity = backdropEl ? Number(getComputedStyle(backdropEl).opacity) || 1 : 1;
      setPullState({ active: false, dx: 0, dy: 0, scale: 1 });
      if (backdropEl) {
        backdropEl.style.opacity = '';
      }
      if (!reducedMotion && frameEl && typeof frameEl.animate === 'function') {
        frameEl.animate(
          [{ transform: fromTransform }, { transform: 'translate3d(0px, 0px, 0) scale(1)' }],
          { duration: MOTION_DURATIONS.desktop.panelMs, easing: MOTION_CURVE_CSS },
        );
      }
      if (backdropEl && typeof backdropEl.animate === 'function') {
        backdropEl.animate([{ opacity: fromOpacity }, { opacity: 1 }], {
          duration: reducedMotion ? MOTION_DURATIONS.reducedFadeMs : MOTION_DURATIONS.desktop.panelMs,
          easing: reducedMotion ? 'linear' : MOTION_CURVE_CSS,
        });
      }
    }
  };

  const handleStageBackgroundClick = (event: React.MouseEvent<HTMLDivElement>) => {
    if (!isModal || suppressStageClickRef.current) {
      return;
    }
    if (event.target === stageRef.current || event.target === stageInnerRef.current) {
      requestClose();
    }
  };

  const ratio = media.width > 0 && media.height > 0 ? media.width / media.height : 1;
  const frameTransform = pullState.active
    ? `translate3d(${pullState.dx}px, ${pullState.dy}px, 0) scale(${pullState.scale})`
    : zoom > LIGHTBOX_MIN_ZOOM
      ? `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`
      : undefined;

  const zoomed = zoom > LIGHTBOX_MIN_ZOOM;

  return (
    <div
      ref={rootRef}
      role={isModal ? 'dialog' : undefined}
      aria-modal={isModal ? 'true' : undefined}
      aria-label={media.title ?? '图片预览'}
      data-testid={isModal ? 'media-lightbox' : 'media-detail-page'}
      data-lightbox-mode={mode}
      data-active-media-id={media.id}
      data-info={infoOpen}
      className="sz-lightbox"
    >
      <div ref={backdropRef} data-testid="lightbox-backdrop" className="sz-ambience">
        <div className="sz-cyan">
          <img src={media.thumbUrl} alt="" aria-hidden="true" className="sz-mono" />
        </div>
      </div>

      <div ref={chromeTopRef} className="sz-lightbox-top">
        {isModal ? (
          <button
            ref={backBtnRef}
            type="button"
            onClick={requestClose}
            data-testid="lightbox-back-btn"
            aria-label="返回"
            title="返回（Esc）"
            className="sz-icon-btn"
          >
            <Icon icon={ArrowLeft} />
          </button>
        ) : (
          <Link
            to={backTo}
            data-testid="lightbox-back-btn"
            aria-label="返回"
            className="sz-icon-btn"
          >
            <Icon icon={ArrowLeft} />
          </Link>
        )}
        <p>
          {media.title && !infoOpen && <span>{media.title}</span>}
          {hasListContext && (
            <span data-testid="lightbox-counter-pill" className="tabular-nums">
              {activeIndex + 1} / {items.length}
            </span>
          )}
        </p>
        {!infoOpen && (
          <>
            <button
              type="button"
              onClick={() => void actions.copyImage()}
              aria-label="复制图片"
              title="复制图片"
              className="sz-icon-btn"
            >
              <Icon icon={Copy} />
            </button>
            {showPublicCopyLink && (
              <button
                type="button"
                onClick={() => void actions.copyLink()}
                aria-label="复制公开链接"
                title="复制公开链接"
                className="sz-icon-btn"
              >
                <Icon icon={Link2} />
              </button>
            )}
          </>
        )}
        <button
          type="button"
          onClick={toggleInfo}
          data-testid="lightbox-info-toggle"
          aria-label="图片信息"
          aria-expanded={infoOpen}
          title="图片信息（I）"
          className="sz-icon-btn"
        >
          <Icon icon={Info} />
        </button>
      </div>

      <div
        ref={stageRef}
        data-testid="lightbox-stage"
        data-zoomed={zoomed}
        onClick={handleStageBackgroundClick}
        className="sz-stage"
      >
        {hasPrev && onSelectIndex && (
          <button
            type="button"
            onClick={() => onSelectIndex(activeIndex - 1)}
            data-testid="lightbox-prev-btn"
            data-side="prev"
            aria-label="上一张"
            className="sz-turn"
          >
            <Icon icon={ChevronLeft} />
          </button>
        )}
        {hasNext && onSelectIndex && (
          <button
            type="button"
            onClick={() => onSelectIndex(activeIndex + 1)}
            data-testid="lightbox-next-btn"
            data-side="next"
            aria-label="下一张"
            className="sz-turn"
          >
            <Icon icon={ChevronRight} />
          </button>
        )}

        {/* Container units give the picture its final geometry on the very first frame */}
        <div ref={stageInnerRef} onClick={handleStageBackgroundClick} className="sz-stage-box">
          <div
            ref={frameRef}
            data-testid="lightbox-stage-frame"
            data-zoom={zoom.toFixed(2)}
            data-zoomed={zoomed}
            onPointerDown={handleFramePointerDown}
            onPointerMove={handleFramePointerMove}
            onPointerUp={finishPointerGesture}
            onPointerCancel={finishPointerGesture}
            className="sz-frame"
            style={{
              width: `min(100cqw, calc(100cqh * ${ratio}))`,
              height: `min(100cqh, calc(100cqw / ${ratio}))`,
              backgroundImage: thumbhashDataUrl ? `url("${thumbhashDataUrl}")` : undefined,
              transform: frameTransform,
            }}
          >
            <img src={media.thumbUrl} alt="" aria-hidden="true" draggable={false} />
            <img
              ref={displayImgRef}
              key={media.displayUrl}
              src={media.displayUrl}
              alt={media.title ?? ''}
              data-testid="lightbox-display-image"
              draggable={false}
              decoding="async"
              onLoad={() => setDisplayLoaded(true)}
              style={{ opacity: displayLoaded ? 1 : 0 }}
            />
          </div>
        </div>
      </div>

      <div ref={stripWrapRef} className="sz-strip-area">
        {items.length > 1 && activeIndex >= 0 && onSelectIndex && (
          <Filmstrip items={items} activeIndex={activeIndex} onSelect={onSelectIndex} />
        )}
      </div>

      <div ref={inspectorWrapRef} className="sz-info-area">
        <LightboxInspector
          media={media}
          collections={collections}
          actions={actions}
          metaError={metaError}
          onRetryMeta={onRetryMeta}
          showPublicCopyLink={showPublicCopyLink}
          adminSlot={adminSlot}
          onNavigateAway={() => setHiddenMediaId(null)}
        />
      </div>

      <Toast message={actions.notice} thumbUrl={media.thumbUrl} />
    </div>
  );
}
