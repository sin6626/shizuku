import { TRASH_RETENTION_DAYS, type AdminMediaDTO } from '@shizuku/shared';
import type { Location } from 'react-router';

import type { LightboxRouteState, RectBox } from './lightbox-math';

/**
 * Compute inclusive ID range between an anchor item and the newly shift-clicked target.
 */
const DAY_MS = 86_400_000;

/** Whole days a picture has left in the trash, never below zero; three or fewer are said in red. */
export function trashDaysLeft(deletedAt: number, now: number): { readonly days: number; readonly urgent: boolean } {
  const days = Math.max(0, Math.ceil(TRASH_RETENTION_DAYS - (now - deletedAt) / DAY_MS));
  return { days, urgent: days <= 3 };
}

export function computeShiftSelectionRange(
  orderedIds: readonly string[],
  anchorId: string | null,
  targetId: string,
): string[] {
  const targetIdx = orderedIds.indexOf(targetId);
  if (targetIdx < 0) {
    return [];
  }
  if (!anchorId) {
    return [targetId];
  }
  const anchorIdx = orderedIds.indexOf(anchorId);
  if (anchorIdx < 0) {
    return [targetId];
  }
  const start = Math.min(anchorIdx, targetIdx);
  const end = Math.max(anchorIdx, targetIdx);
  return orderedIds.slice(start, end + 1);
}

/**
 * Parse comma- or whitespace-separated tag input, stripping leading `#` prefixes and deduplicating.
 */
export function parseTagInput(raw: string): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const part of raw.split(/[\s,，]+/)) {
    const normalized = part.replace(/^#+/, '').trim();
    if (normalized.length > 0 && !seen.has(normalized)) {
      seen.add(normalized);
      result.push(normalized);
    }
  }
  return result;
}

/**
 * Format an epoch-millisecond timestamp into a concise local date-time string.
 */
export function formatTimestampLabel(epochMs: number | null | undefined, emptyLabel = '未使用'): string {
  if (typeof epochMs !== 'number' || !Number.isFinite(epochMs)) {
    return emptyLabel;
  }
  const date = new Date(epochMs);
  if (Number.isNaN(date.getTime())) {
    return emptyLabel;
  }
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const mi = String(date.getMinutes()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd} ${hh}:${mi}`;
}

/**
 * A public collection shows everything in it, whatever the picture's own switch says. For a private picture in
 * one or more of `collections`, the honest words; otherwise null. The viewer's details and the library's tiles
 * both say it this way.
 */
export function shownByCollections(
  visibility: 'public' | 'private',
  collections: readonly { readonly name: string; readonly visibility: 'public' | 'private' }[],
): string | null {
  const carriers = collections.filter((col) => col.visibility === 'public');
  if (visibility === 'public' || carriers.length === 0) {
    return null;
  }
  const more = carriers.length > 1 ? `等 ${carriers.length} 个` : '';
  return `随公开合集「${carriers[0]!.name}」${more}对外可见`;
}

/**
 * What a library page hands the viewer: the pictures it has loaded, how many its list holds in all (so the viewer
 * numbers drops the same way the batch bar does), and which one was opened. The pictures are the library's own
 * records, so the owner's sheet is filled from the first frame; one list serves as both, and history keeps it once.
 */
export function libraryViewerState({
  items,
  total,
  opened,
  originRect,
  backgroundLocation,
}: {
  readonly items: readonly AdminMediaDTO[];
  readonly total: number;
  readonly opened: AdminMediaDTO;
  readonly originRect: RectBox | null;
  readonly backgroundLocation: Location;
}): LightboxRouteState {
  return {
    backgroundLocation,
    items,
    total,
    owned: items,
    initialIndex: Math.max(0, items.findIndex((entry) => entry.id === opened.id)),
    originRect: originRect ?? undefined,
    triggerMediaId: opened.id,
    isAdminContext: true,
  };
}

/**
 * The owner's later record of a picture. The viewer's own fetch can answer after a save made in the meantime, and only
 * that fetch carries the original's address, which a save's answer leaves out.
 */
export function newerRecord(had: AdminMediaDTO | null | undefined, got: AdminMediaDTO): AdminMediaDTO {
  const later = had && had.updatedAt > got.updatedAt ? had : got;
  return { ...later, originalUrl: later.originalUrl ?? had?.originalUrl ?? got.originalUrl };
}

/**
 * The library viewer once a picture has gone to the trash: that picture out of its list, its strip and its count, and
 * the picture that takes its place on show (the one after it, or the one before when it was the last). Null when it
 * was the only one, and the viewer closes.
 */
export function viewerAfterTrash(state: LightboxRouteState, trashedId: string): LightboxRouteState | null {
  const before = state.items ?? [];
  const at = before.findIndex((entry) => entry.id === trashedId);
  // The library hands over one list as both (libraryViewerState); it stays one list
  const owned = state.owned?.filter((entry) => entry.id !== trashedId);
  const left = owned ?? before.filter((entry) => entry.id !== trashedId);
  const next = left[Math.min(Math.max(at, 0), left.length - 1)];
  if (!next) {
    return null;
  }
  return {
    ...state,
    items: left,
    owned,
    total: Math.max(left.length, state.total - (at >= 0 ? 1 : 0)),
    initialIndex: left.indexOf(next),
    originRect: undefined,
    triggerMediaId: next.id,
  };
}

/**
 * How many pictures the search box may say it found: only an answer to the words in the box now. While the box waits
 * to ask, or the question is on its way, the last answer was to other words and says nothing about these.
 */
export function searchTotalFor(
  answer: { readonly key: string; readonly query: string; readonly total: number } | null,
  activeKey: string,
  typed: string,
): number | undefined {
  return answer && answer.key === activeKey && answer.query.trim() === typed.trim() ? answer.total : undefined;
}
