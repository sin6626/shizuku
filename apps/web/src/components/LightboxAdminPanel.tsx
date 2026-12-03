import type {
  AdminCollectionDTO,
  AdminMediaDTO,
  AdminMediaDetailResponse,
} from '@shizuku/shared';
import { Download, Lock, RotateCcw, Trash2, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { isMediaEffectivelyPublic, parseTagInput } from '../lib/admin-helpers';
import { apiClient, formatApiErrorMessage } from '../lib/api';
import { ConfirmDialog } from './ConfirmDialog';
import { Drop } from './Drop';
import { Icon } from './Icon';

export interface LightboxAdminPanelProps {
  readonly media: AdminMediaDTO;
  readonly mediaCollections: readonly AdminCollectionDTO[];
  readonly allCollections: readonly AdminCollectionDTO[];
  readonly onMediaUpdated: (detail: AdminMediaDetailResponse) => void;
  readonly onMediaRemoved: (mediaId: string, permanent: boolean) => void;
}

function ocrStatusLabel(status: AdminMediaDTO['ocrStatus']): string {
  switch (status) {
    case 'done':
      return '已完成';
    case 'pending':
      return '待处理';
    case 'skipped':
      return '已跳过';
  }
}

export function LightboxAdminPanel({
  media,
  mediaCollections,
  allCollections,
  onMediaUpdated,
  onMediaRemoved,
}: LightboxAdminPanelProps) {
  const [title, setTitle] = useState(media.title ?? '');
  const [sourceUrl, setSourceUrl] = useState(media.sourceUrl ?? '');
  const [note, setNote] = useState(media.note ?? '');
  const [tags, setTags] = useState<string[]>([...media.tags]);
  const [tagDraft, setTagDraft] = useState('');
  const [selectedColIds, setSelectedColIds] = useState<string[]>(
    mediaCollections.map((c) => c.id),
  );

  const [visibilityBusy, setVisibilityBusy] = useState(false);
  const [metaBusy, setMetaBusy] = useState(false);
  const [metaSaved, setMetaSaved] = useState(false);
  const [panelError, setPanelError] = useState<string | null>(null);

  const [ocrEditing, setOcrEditing] = useState(false);
  const [ocrDraft, setOcrDraft] = useState(media.ocrText ?? '');
  const [ocrBusy, setOcrBusy] = useState(false);
  const [ocrSaved, setOcrSaved] = useState(false);

  const [trashBusy, setTrashBusy] = useState(false);
  const [purgeConfirmOpen, setPurgeConfirmOpen] = useState(false);
  const [purgeBusy, setPurgeBusy] = useState(false);
  const [purgeError, setPurgeError] = useState<string | null>(null);

  const savedTimerRef = useRef<number | null>(null);
  const ocrTimerRef = useRef<number | null>(null);

  const colSignature = mediaCollections.map((c) => c.id).join(',');

  useEffect(() => {
    setTitle(media.title ?? '');
    setSourceUrl(media.sourceUrl ?? '');
    setNote(media.note ?? '');
    setTags([...media.tags]);
    setTagDraft('');
    setSelectedColIds(mediaCollections.map((c) => c.id));
    setOcrDraft(media.ocrText ?? '');
    setOcrEditing(false);
    setPanelError(null);
    setPurgeConfirmOpen(false);
    setPurgeError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [media.id, media.updatedAt, colSignature]);

  // Saving bumps `updatedAt`, so "saved" notes may only clear when another picture is shown.
  useEffect(() => {
    setMetaSaved(false);
    setOcrSaved(false);
  }, [media.id]);

  useEffect(() => {
    return () => {
      if (savedTimerRef.current !== null) {
        window.clearTimeout(savedTimerRef.current);
      }
      if (ocrTimerRef.current !== null) {
        window.clearTimeout(ocrTimerRef.current);
      }
    };
  }, []);

  const isTrashed = media.deletedAt !== null;
  const isDirectPublic = media.visibility === 'public';
  const isEffectivePublic = isMediaEffectivelyPublic(media, mediaCollections);

  const handleToggleVisibility = async () => {
    if (visibilityBusy || isTrashed) {
      return;
    }
    setVisibilityBusy(true);
    setPanelError(null);
    const nextVisibility = isDirectPublic ? 'private' : 'public';
    try {
      const updated = await apiClient.library.updateMedia(media.id, {
        visibility: nextVisibility,
      });
      onMediaUpdated(updated);
    } catch (err: unknown) {
      setPanelError(formatApiErrorMessage(err, '切换公开状态失败，请重试'));
    } finally {
      setVisibilityBusy(false);
    }
  };

  const handleAddTag = () => {
    const additions = parseTagInput(tagDraft);
    if (additions.length === 0) {
      return;
    }
    setTags((prev) => {
      const set = new Set(prev);
      for (const t of additions) {
        set.add(t);
      }
      return Array.from(set);
    });
    setTagDraft('');
  };

  const handleRemoveTag = (tagToRemove: string) => {
    setTags((prev) => prev.filter((item) => item !== tagToRemove));
  };

  const handleToggleCollection = (colId: string) => {
    setSelectedColIds((prev) =>
      prev.includes(colId) ? prev.filter((id) => id !== colId) : [...prev, colId],
    );
  };

  const handleSaveMeta = async (event: React.FormEvent) => {
    event.preventDefault();
    if (metaBusy) {
      return;
    }
    const extraTags = parseTagInput(tagDraft);
    const finalTags = Array.from(new Set([...tags, ...extraTags]));
    if (extraTags.length > 0) {
      setTags(finalTags);
      setTagDraft('');
    }

    setMetaBusy(true);
    setPanelError(null);
    setMetaSaved(false);
    try {
      const updated = await apiClient.library.updateMedia(media.id, {
        title: title.trim().length > 0 ? title.trim() : null,
        sourceUrl: sourceUrl.trim().length > 0 ? sourceUrl.trim() : null,
        note: note.trim().length > 0 ? note.trim() : null,
        tags: finalTags,
        collectionIds: selectedColIds,
      });
      onMediaUpdated(updated);
      setMetaSaved(true);
      if (savedTimerRef.current !== null) {
        window.clearTimeout(savedTimerRef.current);
      }
      savedTimerRef.current = window.setTimeout(() => setMetaSaved(false), 2000);
    } catch (err: unknown) {
      setPanelError(formatApiErrorMessage(err, '保存图片信息失败，请检查输入后重试'));
    } finally {
      setMetaBusy(false);
    }
  };

  const handleSaveOcr = async () => {
    if (ocrBusy) {
      return;
    }
    setOcrBusy(true);
    setPanelError(null);
    setOcrSaved(false);
    try {
      const trimmed = ocrDraft.trim();
      const res = await apiClient.library.updateMediaOcr(media.id, {
        ocrText: trimmed,
        ocrStatus: 'done',
      });
      onMediaUpdated({ media: res.media, collections: [...mediaCollections] });
      setOcrEditing(false);
      setOcrSaved(true);
      if (ocrTimerRef.current !== null) {
        window.clearTimeout(ocrTimerRef.current);
      }
      ocrTimerRef.current = window.setTimeout(() => setOcrSaved(false), 2000);
    } catch (err: unknown) {
      setPanelError(formatApiErrorMessage(err, '保存 OCR 校对文本失败，请重试'));
    } finally {
      setOcrBusy(false);
    }
  };

  const handleTrash = async () => {
    if (trashBusy) {
      return;
    }
    setTrashBusy(true);
    setPanelError(null);
    try {
      await apiClient.library.deleteMedia(media.id);
      onMediaRemoved(media.id, false);
    } catch (err: unknown) {
      setPanelError(formatApiErrorMessage(err, '移入回收站失败，请重试'));
    } finally {
      setTrashBusy(false);
    }
  };

  const handleRestore = async () => {
    if (trashBusy) {
      return;
    }
    setTrashBusy(true);
    setPanelError(null);
    try {
      const res = await apiClient.library.restoreMedia(media.id);
      onMediaUpdated({ media: res.media, collections: [...mediaCollections] });
    } catch (err: unknown) {
      setPanelError(formatApiErrorMessage(err, '从回收站恢复失败，请重试'));
    } finally {
      setTrashBusy(false);
    }
  };

  const handleConfirmPurge = async () => {
    if (purgeBusy) {
      return;
    }
    setPurgeBusy(true);
    setPurgeError(null);
    try {
      await apiClient.library.deleteMedia(media.id, { permanent: true });
      setPurgeConfirmOpen(false);
      onMediaRemoved(media.id, true);
    } catch (err: unknown) {
      setPurgeError(formatApiErrorMessage(err, '彻底删除失败，请重试'));
    } finally {
      setPurgeBusy(false);
    }
  };

  const dirty =
    title !== (media.title ?? '') ||
    sourceUrl !== (media.sourceUrl ?? '') ||
    note !== (media.note ?? '') ||
    tagDraft.trim().length > 0 ||
    tags.join('\n') !== media.tags.join('\n') ||
    [...selectedColIds].sort().join() !== mediaCollections.map((c) => c.id).sort().join();

  return (
    <div data-testid="lightbox-admin-panel">
      {isTrashed ? (
        <div className="sz-show-row">
          <span>已在回收站</span>
          <span>
            <button
              type="button"
              onClick={handleRestore}
              disabled={trashBusy}
              data-testid="admin-restore-btn"
              className="sz-btn"
            >
              <Icon icon={RotateCcw} />
              放回
            </button>
            <button
              type="button"
              onClick={() => {
                setPurgeError(null);
                setPurgeConfirmOpen(true);
              }}
              disabled={trashBusy}
              data-testid="admin-purge-btn"
              data-tone="danger"
              className="sz-btn"
            >
              彻底删除
            </button>
          </span>
        </div>
      ) : (
        <div className="sz-show-row">
          <span>
            <Drop size={9} />
            公开展出
            {!isDirectPublic && isEffectivePublic && <small>已随公开合集展出</small>}
          </span>
          <button
            type="button"
            role="switch"
            aria-checked={isDirectPublic}
            aria-label="公开展出"
            disabled={visibilityBusy}
            onClick={handleToggleVisibility}
            data-testid="admin-visibility-toggle"
            className="sz-switch"
          />
        </div>
      )}

      {panelError && (
        <p role="alert" data-testid="admin-panel-error" className="mt-3 text-[13px] text-danger">
          {panelError}
        </p>
      )}

      <form onSubmit={handleSaveMeta} className="mt-5">
        <div className="sz-field">
          <label htmlFor="admin-media-title">标题</label>
          <input
            id="admin-media-title"
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="无题"
            data-testid="admin-title-input"
          />
        </div>
        <div className="sz-field">
          <label htmlFor="admin-media-source">来源</label>
          <input
            id="admin-media-source"
            type="url"
            value={sourceUrl}
            onChange={(e) => setSourceUrl(e.target.value)}
            placeholder="https://"
            data-testid="admin-source-url-input"
          />
        </div>
        <div className="sz-field">
          <label htmlFor="admin-media-tag">标签</label>
          <div>
            {tags.length > 0 && (
              <div className="sz-chips">
                {tags.map((tag) => (
                  <span key={tag}>
                    {tag}
                    <button
                      type="button"
                      onClick={() => handleRemoveTag(tag)}
                      aria-label={`移除标签 ${tag}`}
                      data-testid={`admin-tag-remove-${tag}`}
                    >
                      <X size={12} strokeWidth={2} />
                    </button>
                  </span>
                ))}
              </div>
            )}
            <div className="flex">
              <input
                id="admin-media-tag"
                type="text"
                value={tagDraft}
                onChange={(e) => setTagDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddTag();
                  }
                }}
                placeholder="加标签"
                data-testid="admin-tag-input"
              />
              {tagDraft.trim() && (
                <button
                  type="button"
                  onClick={handleAddTag}
                  data-testid="admin-tag-add-btn"
                  className="shrink-0 pl-2 font-medium text-accent"
                >
                  添加
                </button>
              )}
            </div>
          </div>
        </div>
        {allCollections.length > 0 && (
          <div className="sz-field">
            <span>合集</span>
            <div className="sz-chips">
              {allCollections.map((col) => (
                <button
                  key={col.id}
                  type="button"
                  aria-pressed={selectedColIds.includes(col.id)}
                  onClick={() => handleToggleCollection(col.id)}
                  data-testid={`admin-collection-toggle-${col.id}`}
                >
                  {col.name}
                </button>
              ))}
            </div>
          </div>
        )}

        <section className="sz-private">
          <p>
            <Icon icon={Lock} />
            只有你能看到
          </p>
          <h2>
            <label htmlFor="admin-media-note">备注</label>
          </h2>
          <textarea
            id="admin-media-note"
            rows={1}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="写一句"
            data-testid="admin-note-input"
          />
          <h2>
            图内文字{media.ocrStatus !== 'done' && `，${ocrStatusLabel(media.ocrStatus)}`}
            <button
              type="button"
              onClick={() => {
                setOcrDraft(media.ocrText ?? '');
                setOcrEditing((prev) => !prev);
              }}
              data-testid="admin-ocr-edit-toggle"
            >
              {ocrEditing ? '取消' : ocrSaved ? '已保存' : '校对'}
            </button>
          </h2>
          {ocrEditing ? (
            <>
              <textarea
                rows={2}
                value={ocrDraft}
                onChange={(e) => setOcrDraft(e.target.value)}
                aria-label="图内文字"
                data-testid="admin-ocr-textarea"
              />
              <button
                type="button"
                onClick={handleSaveOcr}
                disabled={ocrBusy}
                data-testid="admin-ocr-save-btn"
                className="sz-btn mt-2"
              >
                {ocrBusy ? '保存中…' : '保存文字'}
              </button>
            </>
          ) : (
            <p data-testid="admin-ocr-readonly" className="sz-ocr">
              {media.ocrText || '没有识别到文字'}
            </p>
          )}
        </section>

        {(dirty || metaBusy || metaSaved) && (
          <div className="sz-save">
            <button
              type="submit"
              disabled={metaBusy || (metaSaved && !dirty)}
              data-testid="admin-save-meta-btn"
              data-tone="primary"
              className="sz-btn"
            >
              {metaBusy ? '保存中…' : metaSaved && !dirty ? '已保存' : '保存'}
            </button>
          </div>
        )}
      </form>

      <div className="mt-4 flex gap-2">
        {media.originalUrl && (
          <a
            href={media.originalUrl}
            download
            target="_blank"
            rel="noopener noreferrer"
            data-testid="admin-download-original"
            className="sz-btn flex-1"
          >
            <Icon icon={Download} />
            下载原图
          </a>
        )}
        {!isTrashed && (
          <button
            type="button"
            onClick={handleTrash}
            disabled={trashBusy}
            data-testid="admin-trash-btn"
            data-tone="danger"
            className="sz-btn"
          >
            <Icon icon={Trash2} />
            {trashBusy ? '移入中…' : '删除'}
          </button>
        )}
      </div>

      <ConfirmDialog
        open={purgeConfirmOpen}
        title="彻底删除这张图片？"
        description="云端的原图和缩略图会一起删除，无法恢复。"
        confirmLabel="彻底删除"
        tone="danger"
        busy={purgeBusy}
        errorMessage={purgeError}
        onConfirm={handleConfirmPurge}
        onCancel={() => setPurgeConfirmOpen(false)}
      />
    </div>
  );
}
