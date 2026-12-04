import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';

import { formatApiErrorMessage } from './api';
import { useLightboxVisibility } from './lightbox-context';

interface FeedItem {
  readonly id: string;
}

interface FeedPage<T> {
  readonly items: readonly T[];
  readonly nextCursor: string | null;
}

export interface MorePages {
  readonly hasMore: boolean;
  readonly loading: boolean;
  readonly error: string | null;
  readonly load: () => void;
}

/**
 * Every page of a feed after the first. The page that shows the feed loads the first one itself and passes the
 * cursor that came with it to `startAfter`.
 */
export function useMorePages<T extends FeedItem>(
  items: readonly T[],
  setItems: Dispatch<SetStateAction<T[]>>,
  fetchPage: (cursor: string, signal: AbortSignal) => Promise<FeedPage<T>>,
): MorePages & { readonly startAfter: (cursor: string | null) => void } {
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestRef = useRef<AbortController | null>(null);

  const startAfter = useCallback((next: string | null) => {
    requestRef.current?.abort();
    setCursor(next);
    setLoading(false);
    setError(null);
  }, []);
  useEffect(() => () => requestRef.current?.abort(), []);

  const load = useCallback(() => {
    if (!cursor || loading) {
      return;
    }
    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;
    setLoading(true);
    setError(null);
    fetchPage(cursor, controller.signal)
      .then((page) => {
        if (!controller.signal.aborted) {
          setItems((shown) => {
            const ids = new Set(shown.map((item) => item.id));
            return [...shown, ...page.items.filter((item) => !ids.has(item.id))];
          });
          setCursor(page.nextCursor);
        }
      })
      .catch((err: unknown) => {
        if (!controller.signal.aborted) {
          setError(formatApiErrorMessage(err, '加载更多图片失败，请重试'));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      });
  }, [cursor, fetchPage, loading, setItems]);

  // A reload starts the feed over. While the viewer shows a picture from further down, keep loading until the page
  // behind it has that picture too.
  const { hiddenMediaId } = useLightboxVisibility();
  const missing =
    hiddenMediaId !== null && items.length > 0 && !items.some((item) => item.id === hiddenMediaId);
  useEffect(() => {
    if (missing && !error) {
      load();
    }
  }, [error, load, missing]);

  return { hasMore: cursor !== null, loading, error, load, startAfter };
}
