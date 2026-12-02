import type { AdminCollectionDTO, AdminMediaDTO } from '@shizuku/shared';

/**
 * Determine whether a media item is currently reachable on the public gallery.
 * Trashed items are never publicly reachable.
 */
export function isMediaEffectivelyPublic(
  media: Pick<AdminMediaDTO, 'visibility' | 'deletedAt'>,
  collections: readonly Pick<AdminCollectionDTO, 'visibility'>[],
): boolean {
  if (media.deletedAt !== null) {
    return false;
  }
  if (media.visibility === 'public') {
    return true;
  }
  return collections.some((col) => col.visibility === 'public');
}

/**
 * Compute inclusive ID range between an anchor item and the newly shift-clicked target.
 */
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
