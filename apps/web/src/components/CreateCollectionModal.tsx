import type { AdminCollectionDTO, Visibility } from '@shizuku/shared';
import { useEffect, useRef, useState } from 'react';

import { apiClient, formatApiErrorMessage } from '../lib/api';
import { Dialog, DialogActions } from './ui/dialog';
import { Segmented } from './ui/segmented';

export interface CreateCollectionModalProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly onCreated: (collection: AdminCollectionDTO) => void;
}

export function CreateCollectionModal({ open, onClose, onCreated }: CreateCollectionModalProps) {
  const [name, setName] = useState('');
  const [visibility, setVisibility] = useState<Visibility>('private');
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) {
      return;
    }
    setName('');
    setVisibility('private');
    setErrorMessage(null);
  }, [open]);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || submitting) {
      return;
    }
    setSubmitting(true);
    setErrorMessage(null);
    try {
      const res = await apiClient.library.createCollection({
        name: trimmed,
        visibility,
      });
      onCreated(res.collection);
      onClose();
    } catch (err: unknown) {
      setErrorMessage(formatApiErrorMessage(err, '创建合集失败，请稍后重试'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="新建合集"
      busy={submitting}
      initialFocus={inputRef}
      testId="create-collection-modal"
      panelTestId="create-collection-panel"
    >
      <form onSubmit={handleSubmit} className="grid gap-4">
        <input
          ref={inputRef}
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="合集名称"
          aria-label="合集名称"
          maxLength={120}
          required
          data-testid="new-collection-name-input"
          className="sz-field"
        />

        <Segmented
          label="可见范围"
          value={visibility}
          onChange={setVisibility}
          className="sz-seg-fill"
          options={[
            { value: 'private', label: '仅自己可见' },
            { value: 'public', label: '公开展出' },
          ]}
        />

        {errorMessage && <p role="alert">{errorMessage}</p>}

        <DialogActions>
          <button
            type="submit"
            disabled={submitting || name.trim().length === 0}
            data-testid="create-collection-submit"
            data-tone="primary"
            className="sz-btn"
          >
            {submitting ? '创建中…' : '创建合集'}
          </button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
