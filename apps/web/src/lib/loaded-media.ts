const MAX_TRACKED_URLS = 2000;
const MAX_TRACKED_MEDIA = 1500;

const decodedUrls = new Set<string>();
const lastDecodedUrlByMediaId = new Map<string, string>();

export function markMediaUrlDecoded(url: string, mediaId?: string): void {
  if (url.length === 0) {
    return;
  }
  if (!decodedUrls.has(url)) {
    decodedUrls.add(url);
    while (decodedUrls.size > MAX_TRACKED_URLS) {
      const oldest = decodedUrls.values().next().value;
      if (oldest === undefined) {
        break;
      }
      decodedUrls.delete(oldest);
    }
  }
  if (mediaId) {
    if (lastDecodedUrlByMediaId.has(mediaId)) {
      lastDecodedUrlByMediaId.delete(mediaId);
    }
    lastDecodedUrlByMediaId.set(mediaId, url);
    while (lastDecodedUrlByMediaId.size > MAX_TRACKED_MEDIA) {
      const oldestKey = lastDecodedUrlByMediaId.keys().next().value;
      if (oldestKey === undefined) {
        break;
      }
      lastDecodedUrlByMediaId.delete(oldestKey);
    }
  }
}

export function isMediaUrlDecoded(url: string): boolean {
  return url.length > 0 && decodedUrls.has(url);
}

export function getLastDecodedMediaUrl(mediaId: string): string | null {
  return lastDecodedUrlByMediaId.get(mediaId) ?? null;
}

export function clearDecodedMediaForTest(): void {
  decodedUrls.clear();
  lastDecodedUrlByMediaId.clear();
}
