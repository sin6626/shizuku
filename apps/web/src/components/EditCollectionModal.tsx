import type { AdminCollectionDTO } from '@shizuku/shared';
import { useEffect, useRef, useState } from 'react';

import { apiClient, formatApiErrorMessage } from '../lib/api';
import { Dialog, DialogActions } from './ui/dialog';

export interface EditCollectionModalProps {
  readonly open: boolean;
  readonly collection: AdminCollectionDTO | null;
  readonly onClose: () => void;
  readonly onUpdated: (collection: AdminCollectionDTO) => void;
}

export function EditCollectionModal({
  open,
  collection,
  onClose,
  onUpdated,
}: EditCollectionModalProps) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [sortOrder, setSortOrder] = useState('0');
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open || !collection) {
      return;
    }
    setName(collection.name);
    setDescription(collection.description ?? '');
    setSortOrder(String(collection.sortOrder));
    setErrorMessage(null);
  }, [collection, open]);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!collection || submitting) {
      return;
    }
    const trimmedName = name.trim();
    if (!trimmedName) {
      setErrorMessage('合集名称不能为空');
      return;
    }
    const parsedOrder = Number.parseInt(sortOrder, 10);
    if (!Number.isFinite(parsedOrder)) {
      setErrorMessage('排序值必须是整数');
      return;
    }

    setSubmitting(true);
    setErrorMessage(null);
    try {
      const trimmedDesc = description.trim();
      const res = await apiClient.library.updateCollection(collection.id, {
        name: trimmedName,
        description: trimmedDesc,
        sortOrder: parsedOrder,
      });
      onUpdated(res.collection);
      onClose();
    } catch (err: unknown) {
      setErrorMessage(formatApiErrorMessage(err, '更新合集信息失败，请稍后重试'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog
      open={open && collection !== null}
      onClose={onClose}
      title="编辑合集"
      busy={submitting}
      initialFocus={nameInputRef}
      size="md"
      testId="edit-collection-modal"
      panelTestId="edit-collection-panel"
    >
      <form onSubmit={handleSubmit} className="grid gap-4">
        <label>
          <span className="sz-label-text">合集名称</span>
          <input
            ref={nameInputRef}
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={120}
            required
            data-testid="collection-edit-name"
            className="sz-field"
          />
        </label>

        <label>
          <span className="sz-label-text">简介</span>
          <textarea
            rows={3}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="写在公开合集页的合集名下面"
            data-testid="collection-edit-description"
            className="sz-field"
          />
        </label>

        <label>
          <span className="sz-label-text">排序（越小越靠前）</span>
          <input
            type="number"
            step={1}
            value={sortOrder}
            onChange={(e) => setSortOrder(e.target.value)}
            data-testid="collection-edit-sort-order"
            className="sz-field tabular-nums !w-32"
          />
        </label>

        {errorMessage && <p role="alert">{errorMessage}</p>}

        <DialogActions>
          <button type="button" disabled={submitting} onClick={onClose} className="sz-btn">
            取消
          </button>
          <button
            type="submit"
            disabled={submitting || name.trim().length === 0}
            data-testid="collection-edit-submit"
            data-tone="primary"
            className="sz-btn"
          >
            {submitting ? '保存中…' : '保存'}
          </button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
