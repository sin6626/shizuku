import type { AdminMediaDTO, AdminMediaDetailResponse } from '@shizuku/shared';
import { Check } from 'kubai-icons-react/line';
import { useLayoutEffect, useRef, useState } from 'react';

import { apiClient, formatApiErrorMessage } from '../lib/api';
import { Icon } from './Icon';

interface WordsProps {
  readonly value: string;
  readonly label: string;
  readonly placeholder: string;
  readonly testId: string;
  readonly singleLine?: boolean;
  readonly onSave: (next: string) => Promise<void>;
}

/** Plain text on the wall that can be rewritten. It saves when the cursor leaves, however it leaves. */
function Words({ value, label, placeholder, testId, singleLine = false, onSave }: WordsProps) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const savedRef = useRef(value);
  const shownRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const save = async (text: string) => {
    const next = (singleLine ? text.replace(/\s+/g, ' ') : text).trim();
    const previous = savedRef.current;
    if (next === previous) {
      return;
    }
    savedRef.current = next;
    setError(null);
    setSaved(false);
    try {
      await onSave(next);
      setSaved(true);
    } catch (err: unknown) {
      // Still unsaved, so leaving the field again retries.
      savedRef.current = previous;
      const message = formatApiErrorMessage(err, '请重试');
      if (shownRef.current) {
        setError(`没有存上：${message}`);
      } else {
        // The field is gone. This is the last chance to hand the words back.
        window.alert(`${label}没有存上：${message}\n\n${next}`);
      }
    }
  };
  const saveRef = useRef(save);
  saveRef.current = save;

  // Neither removing a focused field nor leaving the page fires a blur.
  useLayoutEffect(() => {
    const el = ref.current!;
    const flush = () => void saveRef.current(el.value);
    shownRef.current = true;
    window.addEventListener('pagehide', flush);
    return () => {
      shownRef.current = false;
      window.removeEventListener('pagehide', flush);
      flush();
    };
  }, []);

  return (
    <div className="sz-words">
      <textarea
        ref={ref}
        rows={1}
        defaultValue={value}
        aria-label={label}
        placeholder={placeholder}
        aria-invalid={error !== null}
        data-testid={testId}
        onBlur={(event) => void save(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && singleLine && !event.nativeEvent.isComposing) {
            event.preventDefault();
            event.currentTarget.blur();
          }
        }}
      />
      {saved && (
        <span
          role="status"
          data-testid={`${testId}-saved`}
          className="sz-saved"
          onAnimationEnd={() => setSaved(false)}
        >
          <Icon icon={Check} />
          <span className="sr-only">{label}已保存</span>
        </span>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

export interface OwnerWordsProps {
  readonly media: AdminMediaDTO;
  readonly onMediaUpdated: (detail: AdminMediaDetailResponse) => void;
}

export function OwnerWords({ media, onMediaUpdated }: OwnerWordsProps) {
  const save = async (patch: { title: string | null } | { note: string | null }) =>
    onMediaUpdated(await apiClient.library.updateMedia(media.id, patch));
  return (
    <div data-testid="lightbox-owner-words" className="sz-owner">
      <Words
        singleLine
        value={media.title ?? ''}
        label="标题"
        placeholder="无题"
        testId="admin-title-input"
        onSave={(title) => save({ title: title || null })}
      />
      <Words
        value={media.note ?? ''}
        label="备注"
        placeholder="写一句"
        testId="admin-note-input"
        onSave={(note) => save({ note: note || null })}
      />
    </div>
  );
}
