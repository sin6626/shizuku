import { thumbHashToDataURL } from 'thumbhash';

const MAX_CACHE_ENTRIES = 500;
const thumbHashCache = new Map<string, string>();

function decodeBase64Bytes(base64: string): Uint8Array | null {
  try {
    const binary = globalThis.atob(base64.trim());
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

/**
 * Synchronously decodes a Base64 ThumbHash into a tiny PNG data URL for instant
 * zero-spinner progressive image placeholders, with bounded in-memory caching.
 */
export function decodeThumbHashDataUrl(base64: string | null | undefined): string | null {
  if (!base64 || base64.trim().length === 0) {
    return null;
  }

  const key = base64.trim();
  const cached = thumbHashCache.get(key);
  if (cached !== undefined) {
    return cached;
  }

  const bytes = decodeBase64Bytes(key);
  if (bytes === null || bytes.byteLength < 5) {
    return null;
  }

  try {
    const dataUrl = thumbHashToDataURL(bytes);
    if (thumbHashCache.size >= MAX_CACHE_ENTRIES) {
      const oldestKey = thumbHashCache.keys().next().value;
      if (oldestKey !== undefined) {
        thumbHashCache.delete(oldestKey);
      }
    }
    thumbHashCache.set(key, dataUrl);
    return dataUrl;
  } catch {
    return null;
  }
}
