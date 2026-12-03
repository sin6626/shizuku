import type { PublicMediaDTO } from '@shizuku/shared';
import type { Location } from 'react-router';

export interface RectBox {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

export interface FlipDelta {
  readonly dx: number;
  readonly dy: number;
  readonly sx: number;
  readonly sy: number;
  readonly transform: string;
}

export interface LightboxRouteState {
  readonly backgroundLocation?: Location;
  readonly items?: readonly PublicMediaDTO[];
  readonly initialIndex?: number;
  readonly originRect?: RectBox;
  readonly triggerMediaId?: string;
  readonly isAdminContext?: boolean;
}

export const LIGHTBOX_MIN_ZOOM = 1;
export const LIGHTBOX_MAX_ZOOM = 4;

/**
 * Computes exact center-anchored FLIP transform mapping `targetRect` visually onto `originRect`
 * with 0px deviation on first/last frames.
 */
export function computeFlipDelta(originRect: RectBox, targetRect: RectBox): FlipDelta | null {
  if (
    originRect.width <= 0 ||
    originRect.height <= 0 ||
    targetRect.width <= 0 ||
    targetRect.height <= 0
  ) {
    return null;
  }

  const originCenterX = originRect.left + originRect.width / 2;
  const originCenterY = originRect.top + originRect.height / 2;
  const targetCenterX = targetRect.left + targetRect.width / 2;
  const targetCenterY = targetRect.top + targetRect.height / 2;

  const dx = originCenterX - targetCenterX;
  const dy = originCenterY - targetCenterY;
  const sx = originRect.width / targetRect.width;
  const sy = originRect.height / targetRect.height;

  return {
    dx,
    dy,
    sx,
    sy,
    transform: `translate3d(${dx}px, ${dy}px, 0) scale(${sx}, ${sy})`,
  };
}

export function clampZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) {
    return LIGHTBOX_MIN_ZOOM;
  }
  return Math.min(LIGHTBOX_MAX_ZOOM, Math.max(LIGHTBOX_MIN_ZOOM, zoom));
}

export function clampPan(
  panX: number,
  panY: number,
  frameWidth: number,
  frameHeight: number,
  zoom: number,
): { readonly x: number; readonly y: number } {
  if (zoom <= LIGHTBOX_MIN_ZOOM) {
    return { x: 0, y: 0 };
  }
  const maxOffsetX = Math.max(0, ((zoom - 1) * frameWidth) / 2);
  const maxOffsetY = Math.max(0, ((zoom - 1) * frameHeight) / 2);
  return {
    x: Math.min(maxOffsetX, Math.max(-maxOffsetX, panX)),
    y: Math.min(maxOffsetY, Math.max(-maxOffsetY, panY)),
  };
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) {
    return '0 B';
  }
  if (bytes < 1024) {
    return `${Math.round(bytes)} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function sanitizeExternalUrl(url: string | null | undefined): string | null {
  if (!url) {
    return null;
  }
  const trimmed = url.trim();
  if (!trimmed) {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export function isRectWithinViewport(
  rect: RectBox,
  viewportWidth: number,
  viewportHeight: number,
): boolean {
  return (
    rect.width > 0 &&
    rect.height > 0 &&
    rect.left + rect.width > 0 &&
    rect.left < viewportWidth &&
    rect.top + rect.height > 0 &&
    rect.top < viewportHeight
  );
}
