import type { PublicMediaDTO } from '@shizuku/shared';
import type { ReactNode } from 'react';

import { sanitizeExternalUrl } from '../lib/lightbox-math';
import { ErrorState } from './ErrorState';

export interface LightboxInspectorProps {
  readonly media: PublicMediaDTO;
  readonly metaError?: string | null;
  readonly onRetryMeta?: () => void;
  /** The owner's own words, editable in place; they include the title. */
  readonly adminSlot?: ReactNode;
}

function formatDay(epochMs: number): string {
  const date = new Date(epochMs);
  const year = date.getFullYear() === new Date().getFullYear() ? '' : `${date.getFullYear()} 年 `;
  return `${year}${date.getMonth() + 1} 月 ${date.getDate()} 日`;
}

export function LightboxInspector({
  media,
  metaError,
  onRetryMeta,
  adminSlot,
}: LightboxInspectorProps) {
  const sourceUrl = sanitizeExternalUrl(media.sourceUrl);
  return (
    <aside data-testid="lightbox-inspector" aria-label="详细" className="sz-info no-scrollbar">
      {media.title && (
        <h1 data-testid="lightbox-title" className={adminSlot ? 'sr-only' : undefined}>
          {media.title}
        </h1>
      )}
      {adminSlot}
      <p data-testid="lightbox-tech-meta">
        {formatDay(media.createdAt)}，{media.width} × {media.height}
        {sourceUrl && (
          <>
            <br />
            <a
              href={sourceUrl}
              target="_blank"
              rel="noopener noreferrer"
              data-testid="lightbox-source-link"
            >
              {new URL(sourceUrl).hostname}
            </a>
          </>
        )}
      </p>
      {metaError && onRetryMeta && (
        <ErrorState compact message={metaError} onRetry={onRetryMeta} />
      )}
    </aside>
  );
}
