import { useCallback, useEffect, useRef, useState, type DragEvent } from 'react';

import { extractClipboardImageFiles, isHeicLikeFile, uploadImageFile, type UploadItemStage } from './upload';

export interface UploadEntry {
  readonly id: string;
  readonly fileName: string;
  /** Local preview; null for formats the browser cannot draw (HEIC). */
  readonly previewUrl: string | null;
  readonly stage: UploadItemStage;
  readonly error: string | null;
  readonly mediaId: string | null;
}

export interface Uploads {
  readonly entries: readonly UploadEntry[];
  readonly dragActive: boolean;
  readonly add: (files: readonly File[]) => void;
  readonly clear: () => void;
  readonly dropZone: {
    readonly onDragEnter: (event: DragEvent) => void;
    readonly onDragOver: (event: DragEvent) => void;
    readonly onDragLeave: () => void;
    readonly onDrop: (event: DragEvent) => void;
  };
}

function carriesFiles(event: DragEvent): boolean {
  return event.dataTransfer.types.includes('Files');
}

/**
 * Picking, dropping and pasting pictures all end here. Files go up one at a time, private by default,
 * straight into `collectionId` when the library is showing a collection.
 */
export function useUploads(options: {
  readonly enabled: boolean;
  readonly collectionId?: string;
  readonly onSucceeded: () => void;
}): Uploads {
  const { enabled } = options;
  const [entries, setEntries] = useState<readonly UploadEntry[]>([]);
  const [dragActive, setDragActive] = useState(false);
  const dragDepth = useRef(0);
  const sequence = useRef(0);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const latest = useRef(options);
  latest.current = options;
  const previews = useRef(new Set<string>());

  useEffect(
    () => () => {
      previews.current.forEach((url) => URL.revokeObjectURL(url));
    },
    [],
  );

  const add = useCallback((files: readonly File[]) => {
    if (files.length === 0) {
      return;
    }
    const patch = (id: string, next: Partial<UploadEntry>) =>
      setEntries((prev) => prev.map((entry) => (entry.id === id ? { ...entry, ...next } : entry)));

    const batch = files.map((file) => {
      sequence.current += 1;
      const previewUrl = isHeicLikeFile(file) ? null : URL.createObjectURL(file);
      if (previewUrl) {
        previews.current.add(previewUrl);
      }
      const entry: UploadEntry = {
        id: `upload-${sequence.current}`,
        fileName: file.name || '剪贴板图片',
        previewUrl,
        stage: 'queued',
        error: null,
        mediaId: null,
      };
      return { file, entry };
    });
    setEntries((prev) => [...batch.map(({ entry }) => entry), ...prev]);

    queue.current = queue.current.then(async () => {
      const { collectionId, onSucceeded } = latest.current;
      let succeeded = false;
      for (const { file, entry } of batch) {
        try {
          const result = await uploadImageFile(file, {
            collectionIds: collectionId ? [collectionId] : [],
            visibility: 'private',
            onStageChange: (stage) => patch(entry.id, { stage }),
          });
          patch(entry.id, { stage: result.status, mediaId: result.media.id });
          succeeded = true;
        } catch (err: unknown) {
          patch(entry.id, {
            stage: 'error',
            error: err instanceof Error ? err.message : '上传失败，请重试',
          });
        }
      }
      if (succeeded) {
        onSucceeded();
      }
    });
    window.scrollTo({ top: 0 });
  }, []);

  useEffect(() => {
    if (!enabled) {
      return;
    }
    const onPaste = (event: ClipboardEvent) => {
      const files = extractClipboardImageFiles(event.clipboardData);
      if (files.length > 0) {
        event.preventDefault();
        add(files);
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [add, enabled]);

  return {
    entries,
    dragActive,
    add,
    clear: useCallback(() => setEntries([]), []),
    dropZone: {
      onDragEnter: (event) => {
        if (carriesFiles(event)) {
          dragDepth.current += 1;
          setDragActive(true);
        }
      },
      onDragOver: (event) => {
        if (carriesFiles(event)) {
          event.preventDefault();
        }
      },
      onDragLeave: () => {
        dragDepth.current = Math.max(0, dragDepth.current - 1);
        setDragActive(dragDepth.current > 0);
      },
      onDrop: (event) => {
        if (carriesFiles(event)) {
          event.preventDefault();
          dragDepth.current = 0;
          setDragActive(false);
          add(Array.from(event.dataTransfer.files));
        }
      },
    },
  };
}
