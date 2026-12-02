import type { PublicCollectionDTO, PublicMediaDTO } from '@shizuku/shared';
import { ArrowLeft, Check, ExternalLink, Link2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router';

import { ErrorState } from '../components/ErrorState';
import { Icon } from '../components/Icon';
import { ApiClientError, apiClient, formatApiErrorMessage } from '../lib/api';
import { copyTextToClipboard } from '../lib/clipboard';
import { NotFoundPage } from './NotFoundPage';

function formatBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function MediaDetailPage() {
  const { id = '' } = useParams();
  const [media, setMedia] = useState<PublicMediaDTO | null>(null);
  const [collections, setCollections] = useState<PublicCollectionDTO[]>([]);
  const [notFound, setNotFound] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [copiedLink, setCopiedLink] = useState(false);
  const [copyError, setCopyError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setNotFound(false);
    setLoadError(null);
    apiClient.public
      .mediaDetail(id, controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) {
          setMedia(res.media);
          setCollections(res.collections);
        }
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) {
          return;
        }
        if (err instanceof ApiClientError && err.status === 404) {
          setNotFound(true);
          return;
        }
        setLoadError(formatApiErrorMessage(err, '图片详情加载失败，请稍后重试'));
      });
    return () => controller.abort();
  }, [id, reloadTick]);

  if (notFound) {
    return <NotFoundPage />;
  }

  const handleCopyLink = async () => {
    setCopyError(null);
    try {
      await copyTextToClipboard(window.location.href);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 1800);
    } catch (err: unknown) {
      setCopyError(err instanceof Error ? err.message : '复制链接失败，请手动复制');
    }
  };

  return (
    <div
      data-testid="media-detail-page"
      className="flex min-h-screen w-full flex-col bg-[#FFFFFF] text-[#181818] lg:flex-row"
    >
      {/* Left #F5F5F7 breathing stage */}
      <div className="relative flex min-h-[60vh] flex-1 items-center justify-center bg-[#F5F5F7] p-6 lg:min-h-screen lg:p-12">
        <Link
          to="/"
          className="absolute top-4 left-4 z-10 inline-flex h-10 items-center gap-2 rounded-full bg-[#FFFFFF] px-4 text-[14px] font-medium text-[#181818] shadow-[0_4px_16px_rgba(24,24,24,0.06)] hover:text-[#1D4ED8] lg:top-6 lg:left-6"
        >
          <Icon icon={ArrowLeft} />
          <span>返回</span>
        </Link>

        {loadError ? (
          <ErrorState message={loadError} onRetry={() => setReloadTick((prev) => prev + 1)} />
        ) : media ? (
          <img
            src={media.displayUrl}
            alt={media.title ?? ''}
            className="block h-auto w-auto max-h-[82vh] max-w-full rounded-[12px] ring-1 ring-[rgba(24,24,24,0.08)] shadow-[0_4px_16px_rgba(24,24,24,0.06)]"
          />
        ) : null}
      </div>

      {/* Right 340px pure-white opaque inspector */}
      <aside className="flex w-full shrink-0 flex-col justify-between border-t border-[rgba(24,24,24,0.08)] bg-[#FFFFFF] px-6 py-8 lg:w-[340px] lg:border-t-0 lg:border-l lg:px-8 lg:py-12">
        {media && !loadError ? (
          <div className="space-y-8">
            <div className="space-y-2">
              {media.title && (
                <h1 className="text-[18px] font-semibold tracking-[-0.015em] text-[#181818]">
                  {media.title}
                </h1>
              )}
              <p className="tabular-nums text-[14px] text-[#6A6A6A]">
                {media.width} × {media.height} · {media.mimeType.replace('image/', '').toUpperCase()}{' '}
                · {formatBytes(media.sizeBytes)}
              </p>
            </div>

            <div className="flex flex-col gap-3">
              <button
                type="button"
                onClick={handleCopyLink}
                className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-[8px] bg-[#1D4ED8] px-4 text-[14px] font-medium text-[#FFFFFF] hover:bg-[#1E40AF]"
              >
                <Icon icon={copiedLink ? Check : Link2} />
                <span>{copiedLink ? '已复制链接' : '复制公开链接'}</span>
              </button>

              {copyError && (
                <p role="alert" className="text-[14px] text-[#DC2626]">
                  {copyError}
                </p>
              )}

              {media.sourceUrl && (
                <a
                  href={media.sourceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-[8px] bg-[#F5F5F7] px-4 text-[14px] font-medium text-[#181818] hover:bg-[rgba(24,24,24,0.09)]"
                >
                  <Icon icon={ExternalLink} />
                  <span>来源链接</span>
                </a>
              )}
            </div>

            {(collections.length > 0 || media.tags.length > 0) && (
              <div className="space-y-3">
                {collections.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {collections.map((col) => (
                      <Link
                        key={col.id}
                        to={`/c/${encodeURIComponent(col.slug)}`}
                        className="rounded-full bg-[rgba(29,78,216,0.08)] px-3 py-1 text-[14px] font-medium leading-6 text-[#1D4ED8] hover:bg-[rgba(29,78,216,0.14)]"
                      >
                        {col.name}
                      </Link>
                    ))}
                  </div>
                )}
                {media.tags.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {media.tags.map((tag) => (
                      <span
                        key={tag}
                        className="rounded-full bg-[#F5F5F7] px-3 py-1 text-[14px] leading-6 text-[#6A6A6A]"
                      >
                        #{tag}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        ) : (
          <div className="h-6" />
        )}
      </aside>
    </div>
  );
}
