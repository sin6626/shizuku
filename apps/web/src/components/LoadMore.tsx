import { useEffect, useRef } from 'react';

import type { MorePages } from '../lib/use-more-pages';
import { ErrorState } from './ErrorState';

/** The end of a feed. The next page loads when it comes near, or on request. */
export function LoadMore({ pages }: { readonly pages: MorePages }) {
  const { hasMore, loading, error, load } = pages;
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const end = ref.current;
    if (!end || loading || error) {
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          load();
        }
      },
      // The margin only counts for the element that scrolls, and the hall scrolls by itself.
      { root: end.closest('.sz-hall'), rootMargin: '600px' },
    );
    observer.observe(end);
    return () => observer.disconnect();
  }, [error, hasMore, load, loading]);

  if (!hasMore) {
    return null;
  }
  return (
    <div ref={ref} className="sz-load-more flex shrink-0 justify-center px-4 py-8">
      {error ? (
        <ErrorState compact message={error} onRetry={load} />
      ) : (
        <button
          type="button"
          onClick={load}
          disabled={loading}
          data-testid="load-more-button"
          className="sz-btn"
        >
          {loading ? '加载中…' : '加载更多'}
        </button>
      )}
    </div>
  );
}
