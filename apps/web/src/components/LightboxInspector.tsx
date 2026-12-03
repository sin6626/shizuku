import type { PublicCollectionDTO, PublicMediaDTO } from '@shizuku/shared';
import { Check, Copy, Link2, Loader2, X } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router';

import { formatFileSize, formatMimeLabel, sanitizeExternalUrl } from '../lib/lightbox-math';
import { loadPalette } from '../lib/palette';
import type { MediaActions } from '../lib/use-media-actions';
import { ErrorState } from './ErrorState';
import { Icon } from './Icon';

export interface LightboxInspectorProps {
  readonly media: PublicMediaDTO;
  readonly collections: readonly PublicCollectionDTO[];
  readonly actions: MediaActions;
  readonly metaError?: string | null;
  readonly onRetryMeta?: () => void;
  readonly showPublicCopyLink?: boolean;
  /** Owner controls. They edit tags, source and collections, so the read-only versions step aside. */
  readonly adminSlot?: ReactNode;
  readonly onNavigateAway?: () => void;
}

/** Colours read from the thumbnail; the stored dominant colour stands in until (or unless) that works. */
function usePalette(media: PublicMediaDTO): readonly string[] {
  const [palette, setPalette] = useState<readonly string[] | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    setPalette(null);
    loadPalette(media.thumbUrl, controller.signal).then(setPalette, (err: unknown) => {
      if (!controller.signal.aborted) {
        console.warn('[shizuku] Palette unavailable, showing the dominant colour only', err);
      }
    });
    return () => controller.abort();
    // Signed thumbnail URLs change on refetch; the picture does not.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [media.id]);
  return palette ?? (media.dominantColor ? [media.dominantColor.toUpperCase()] : []);
}

function formatDay(epochMs: number): string {
  const date = new Date(epochMs);
  return `${date.getFullYear()} 年 ${date.getMonth() + 1} 月 ${date.getDate()} 日`;
}

export function LightboxInspector({
  media,
  collections,
  actions,
  metaError,
  onRetryMeta,
  showPublicCopyLink = true,
  adminSlot,
  onNavigateAway,
}: LightboxInspectorProps) {
  const palette = usePalette(media);
  const sourceUrl = sanitizeExternalUrl(media.sourceUrl);
  const { imageState, linkState } = actions;

  return (
    <aside data-testid="lightbox-inspector" aria-label="图片信息" className="sz-info no-scrollbar">
      {media.title && <h1 data-testid="lightbox-title">{media.title}</h1>}

      {!adminSlot && media.tags.length > 0 && (
        <div data-testid="lightbox-tags" className="sz-info-tags">
          {media.tags.map((tag) => (
            <Link key={tag} to={`/?tag=${encodeURIComponent(tag)}`} onClick={onNavigateAway}>
              {tag}
            </Link>
          ))}
        </div>
      )}

      <div data-testid="lightbox-palette" className="sz-palette">
        {palette.map((hex) => (
          <button
            key={hex}
            type="button"
            onClick={() => void actions.copyColor(hex)}
            aria-label={`复制颜色 ${hex}`}
            title={hex}
            style={{ backgroundColor: hex }}
          />
        ))}
      </div>

      <div className="sz-info-actions">
        <button
          type="button"
          onClick={() => void actions.copyImage()}
          disabled={imageState === 'busy'}
          data-testid="lightbox-copy-image-btn"
          data-copy-state={imageState}
          data-tone="primary"
          className="sz-btn"
        >
          <Icon
            icon={imageState === 'busy' ? Loader2 : imageState === 'copied' ? Check : Copy}
            className={imageState === 'busy' ? 'animate-spin' : ''}
          />
          {imageState === 'copied' ? '已复制' : adminSlot ? '复制原图' : '复制图片'}
        </button>
        {showPublicCopyLink && (
          <button
            type="button"
            onClick={() => void actions.copyLink()}
            data-testid="lightbox-copy-link-btn"
            data-copy-state={linkState}
            aria-label="复制公开链接"
            className="sz-btn"
          >
            <Icon icon={linkState === 'copied' ? Check : Link2} />
            链接
          </button>
        )}
      </div>

      {actions.error && (
        <div
          role="alert"
          data-testid="lightbox-action-error"
          className="mt-3 flex items-start gap-2 text-[13px] text-danger"
        >
          <span className="min-w-0 flex-1 break-words">{actions.error}</span>
          <button type="button" onClick={actions.dismissError} aria-label="关闭错误提示">
            <Icon icon={X} />
          </button>
        </div>
      )}

      <dl data-testid="lightbox-tech-meta" className="sz-facts">
        <dt>尺寸</dt>
        <dd>
          {media.width} × {media.height}
        </dd>
        <dt>格式</dt>
        <dd>
          {formatMimeLabel(media.mimeType)}，{formatFileSize(media.sizeBytes)}
        </dd>
        <dt>收于</dt>
        <dd>{formatDay(media.createdAt)}</dd>
        {!adminSlot && sourceUrl && (
          <>
            <dt>来源</dt>
            <dd>
              <a
                href={sourceUrl}
                target="_blank"
                rel="noopener noreferrer"
                data-testid="lightbox-source-link"
              >
                {new URL(sourceUrl).hostname}
              </a>
            </dd>
          </>
        )}
      </dl>

      {metaError && onRetryMeta && (
        <ErrorState compact message={metaError} onRetry={onRetryMeta} />
      )}

      {!adminSlot && collections.length > 0 && (
        <div data-testid="lightbox-collections">
          <h2>合集</h2>
          {collections.map((col) => (
            <Link
              key={col.id}
              to={`/c/${encodeURIComponent(col.slug)}`}
              onClick={onNavigateAway}
              className="sz-in"
            >
              {col.coverThumbUrl && <img src={col.coverThumbUrl} alt="" />}
              <span>{col.name}</span>
              <i className="tabular-nums">{col.publicMediaCount}</i>
            </Link>
          ))}
        </div>
      )}

      {adminSlot && <div data-testid="lightbox-admin-slot">{adminSlot}</div>}
    </aside>
  );
}
