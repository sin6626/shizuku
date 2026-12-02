import type {
  AdminCollectionDTO,
  AdminMediaDTO,
  AdminMediaDetailResponse,
} from '@shizuku/shared';
import {
  Check,
  Download,
  FileText,
  Plus,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { isMediaEffectivelyPublic, parseTagInput } from '../lib/admin-helpers';
import { apiClient, formatApiErrorMessage } from '../lib/api';
import { ConfirmDialog } from './ConfirmDialog';
import { Icon } from './Icon';

export interface LightboxAdminPanelProps {
  readonly media: AdminMediaDTO;
  readonly mediaCollections: readonly AdminCollectionDTO[];
  readonly allCollections: readonly AdminCollectionDTO[];
  readonly onMediaUpdated: (detail: AdminMediaDetailResponse) => void;
  readonly onMediaRemoved: (mediaId: string, permanent: boolean) => void;
}

const INPUT_CLASS =
  'h-10 w-full rounded-[8px] bg-[#FFFFFF] px-3 text-[14px] text-[#181818] ring-1 ring-[rgba(24,24,24,0.12)] ring-inset placeholder:text-[#6A6A6A] transition-shadow focus:ring-2 focus:ring-[#1D4ED8] focus:outline-none';

const TEXTAREA_CLASS =
  'min-h-[96px] w-full resize-none rounded-[8px] bg-[#FFFFFF] px-3 py-2 text-[14px] leading-6 text-[#181818] ring-1 ring-[rgba(24,24,24,0.12)] ring-inset [field-sizing:content] placeholder:text-[#6A6A6A] transition-shadow focus:ring-2 focus:ring-[#1D4ED8] focus:outline-none';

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
    setMetaSaved(false);
    setOcrSaved(false);
    setPurgeConfirmOpen(false);
    setPurgeError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [media.id, media.updatedAt, colSignature]);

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

  return (
    <div
      data-testid="lightbox-admin-panel"
      className="space-y-6 border-t border-[rgba(24,24,24,0.08)] pt-6"
    >
      {/* Visibility toggle or trashed state controls */}
      {isTrashed ? (
        <div className="space-y-3">
          <div className="inline-flex items-center gap-2 rounded-full bg-[#F5F5F7] px-3 py-1 text-[14px] font-medium text-[#6A6A6A]">
            <span>已在回收站</span>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={handleRestore}
              disabled={trashBusy}
              data-testid="admin-restore-btn"
              className="inline-flex h-10 items-center justify-center gap-2 rounded-[8px] bg-[#1D4ED8] px-3 text-[14px] font-medium text-[#FFFFFF] transition-colors hover:bg-[#1E40AF] disabled:opacity-60"
            >
              <Icon icon={RotateCcw} />
              <span>恢复图片</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setPurgeError(null);
                setPurgeConfirmOpen(true);
              }}
              disabled={trashBusy}
              data-testid="admin-purge-btn"
              className="inline-flex h-10 items-center justify-center gap-2 rounded-[8px] bg-[#F5F5F7] px-3 text-[14px] font-medium text-[#DC2626] transition-colors hover:bg-[rgba(220,38,38,0.1)] disabled:opacity-60"
            >
              <Icon icon={Trash2} />
              <span>彻底删除</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="flex items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="text-[14px] font-medium text-[#181818]">公开展出</div>
            <p className="mt-1 text-[12px] text-[#6A6A6A]">
              {isDirectPublic
                ? '已同步至公开图墙展示'
                : isEffectivePublic
                  ? '通过所属公开合集对外可见'
                  : '仅在私人图库可见'}
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={isDirectPublic}
            aria-label="公开展出"
            disabled={visibilityBusy}
            onClick={handleToggleVisibility}
            data-testid="admin-visibility-toggle"
            className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors duration-150 disabled:opacity-60 ${
              isDirectPublic ? 'bg-[#1D4ED8]' : 'bg-[rgba(24,24,24,0.16)]'
            }`}
          >
            <span
              className={`inline-block h-5 w-5 rounded-full bg-[#FFFFFF] shadow-[0_1px_3px_rgba(24,24,24,0.18)] transition-transform duration-150 ${
                isDirectPublic ? 'translate-x-[22px]' : 'translate-x-[2px]'
              }`}
            />
          </button>
        </div>
      )}

      {panelError && (
        <p role="alert" data-testid="admin-panel-error" className="text-[14px] text-[#DC2626]">
          {panelError}
        </p>
      )}

      {/* Editable metadata form */}
      <form onSubmit={handleSaveMeta} className="space-y-6">
        <div className="space-y-2">
          <label htmlFor="admin-media-title" className="block text-[14px] font-medium text-[#6A6A6A]">
            标题
          </label>
          <input
            id="admin-media-title"
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="为图片添加标题"
            data-testid="admin-title-input"
            className={INPUT_CLASS}
          />
        </div>

        <div className="space-y-2">
          <label htmlFor="admin-media-source" className="block text-[14px] font-medium text-[#6A6A6A]">
            来源链接
          </label>
          <input
            id="admin-media-source"
            type="url"
            value={sourceUrl}
            onChange={(e) => setSourceUrl(e.target.value)}
            placeholder="https://..."
            data-testid="admin-source-url-input"
            className={INPUT_CLASS}
          />
        </div>

        <div className="space-y-2">
          <label htmlFor="admin-media-tag" className="block text-[14px] font-medium text-[#6A6A6A]">
            标签
          </label>
          {tags.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {tags.map((tag) => (
                <span
                  key={tag}
                  className="inline-flex items-center gap-1 rounded-full bg-[#F5F5F7] py-1 pr-2 pl-3 text-[14px] text-[#181818]"
                >
                  <span>#{tag}</span>
                  <button
                    type="button"
                    onClick={() => handleRemoveTag(tag)}
                    aria-label={`移除标签 ${tag}`}
                    data-testid={`admin-tag-remove-${tag}`}
                    className="inline-flex h-5 w-5 items-center justify-center rounded-full text-[#6A6A6A] hover:bg-[rgba(24,24,24,0.08)] hover:text-[#181818]"
                  >
                    <Icon icon={X} />
                  </button>
                </span>
              ))}
            </div>
          )}
          <div className="flex gap-2">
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
              placeholder="输入标签，回车添加"
              data-testid="admin-tag-input"
              className={INPUT_CLASS}
            />
            <button
              type="button"
              onClick={handleAddTag}
              data-testid="admin-tag-add-btn"
              aria-label="添加标签"
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] bg-[#F5F5F7] text-[#181818] hover:bg-[rgba(24,24,24,0.09)]"
            >
              <Icon icon={Plus} />
            </button>
          </div>
        </div>

        {allCollections.length > 0 && (
          <div className="space-y-2">
            <div className="text-[14px] font-medium text-[#6A6A6A]">所属合集</div>
            <div className="flex flex-wrap gap-2">
              {allCollections.map((col) => {
                const selected = selectedColIds.includes(col.id);
                return (
                  <button
                    key={col.id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => handleToggleCollection(col.id)}
                    data-testid={`admin-collection-toggle-${col.id}`}
                    className={`rounded-full px-3 py-1 text-[14px] transition-colors ${
                      selected
                        ? 'bg-[rgba(29,78,216,0.12)] font-medium text-[#1D4ED8]'
                        : 'bg-[#F5F5F7] text-[#6A6A6A] hover:text-[#181818]'
                    }`}
                  >
                    {col.name}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <div className="space-y-2">
          <label htmlFor="admin-media-note" className="block text-[14px] font-medium text-[#6A6A6A]">
            私密备注（仅图库可见）
          </label>
          <textarea
            id="admin-media-note"
            rows={3}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="记录来源背景、灵感或私密笔记…"
            data-testid="admin-note-input"
            className={TEXTAREA_CLASS}
          />
        </div>

        <div className="flex items-center justify-between gap-3">
          <button
            type="submit"
            disabled={metaBusy}
            data-testid="admin-save-meta-btn"
            className="inline-flex h-9 items-center justify-center gap-2 rounded-[8px] bg-[#1D4ED8] px-4 text-[14px] font-medium text-[#FFFFFF] transition-colors hover:bg-[#1E40AF] disabled:opacity-60"
          >
            {metaSaved && <Icon icon={Check} />}
            <span>{metaBusy ? '保存中…' : metaSaved ? '已保存' : '保存信息'}</span>
          </button>
        </div>
      </form>

      {/* OCR readonly view + expandable proofreading editor */}
      <div className="space-y-2 border-t border-[rgba(24,24,24,0.08)] pt-6">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-[14px] font-medium text-[#6A6A6A]">
            <Icon icon={FileText} />
            <span>OCR 文字</span>
            <span className="font-normal">· {ocrStatusLabel(media.ocrStatus)}</span>
          </div>
          <button
            type="button"
            onClick={() => {
              setOcrDraft(media.ocrText ?? '');
              setOcrEditing((prev) => !prev);
            }}
            data-testid="admin-ocr-edit-toggle"
            className="text-[14px] font-medium text-[#1D4ED8] hover:text-[#1E40AF]"
          >
            {ocrEditing ? '取消' : '校对文字'}
          </button>
        </div>

        {ocrEditing ? (
          <div className="space-y-2">
            <textarea
              rows={4}
              value={ocrDraft}
              onChange={(e) => setOcrDraft(e.target.value)}
              placeholder="输入或修正图片中的文字内容…"
              data-testid="admin-ocr-textarea"
              className={TEXTAREA_CLASS}
            />
            <button
              type="button"
              onClick={handleSaveOcr}
              disabled={ocrBusy}
              data-testid="admin-ocr-save-btn"
              className="inline-flex h-9 items-center justify-center rounded-[8px] bg-[#1D4ED8] px-3 text-[14px] font-medium text-[#FFFFFF] hover:bg-[#1E40AF] disabled:opacity-60"
            >
              {ocrBusy ? '保存中…' : '保存 OCR'}
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => {
              setOcrDraft(media.ocrText ?? '');
              setOcrEditing(true);
            }}
            data-testid="admin-ocr-readonly"
            className="block w-full rounded-[12px] bg-[#F5F5F7] p-3 text-left text-[14px] leading-relaxed text-[#181818] transition-colors hover:bg-[rgba(24,24,24,0.07)]"
          >
            {media.ocrText ? (
              <span className="whitespace-pre-wrap break-words">{media.ocrText}</span>
            ) : (
              <span className="text-[#6A6A6A]">暂无识别文字，点击可手动补充校对</span>
            )}
          </button>
        )}

        {ocrSaved && (
          <p className="text-[12px] text-[#15803D]">OCR 文本已更新并同步搜索索引</p>
        )}
      </div>

      {/* Private original download + Trash action */}
      <div className="space-y-2 border-t border-[rgba(24,24,24,0.08)] pt-6">
        {media.originalUrl && (
          <a
            href={media.originalUrl}
            download
            target="_blank"
            rel="noopener noreferrer"
            data-testid="admin-download-original"
            className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-[8px] bg-[#F5F5F7] px-4 text-[14px] font-medium text-[#181818] transition-colors hover:bg-[rgba(24,24,24,0.09)]"
          >
            <Icon icon={Download} />
            <span>下载无损原图</span>
          </a>
        )}

        {!isTrashed && (
          <button
            type="button"
            onClick={handleTrash}
            disabled={trashBusy}
            data-testid="admin-trash-btn"
            className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-[8px] px-4 text-[14px] font-medium text-[#DC2626] transition-colors hover:bg-[rgba(220,38,38,0.08)] disabled:opacity-60"
          >
            <Icon icon={Trash2} />
            <span>{trashBusy ? '移入中…' : '移入回收站'}</span>
          </button>
        )}
      </div>

      <ConfirmDialog
        open={purgeConfirmOpen}
        title="彻底删除这张图片？"
        description="彻底删除后将同步清理云端原图与缩略图文件，此操作无法恢复。"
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
