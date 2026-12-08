import { useCallback, useEffect, useRef, useState, type DragEvent } from 'react';

import {
  extractClipboardImageFiles,
  isHeicLikeFile,
  UnsuitableFileError,
  uploadImageFile,
  type UploadItemStage,
} from './upload';

export interface UploadEntry {
  readonly id: string;
  readonly file: File;
  readonly fileName: string;
  /** Local preview; null for formats the browser cannot draw (HEIC). */
  readonly previewUrl: string | null;
  readonly stage: UploadItemStage;
  /** Why this file cannot be taken. A failed upload without one only needs another try. */
  readonly rejected: string | null;
  readonly mediaId: string | null;
  /** Locked at enqueue time so navigating to another view/collection mid-upload never misroutes files. */
  readonly targetCollectionId: string | null;
}

export interface Uploads {
  readonly entries: readonly UploadEntry[];
  readonly dragActive: boolean;
  readonly add: (files: readonly File[], overrideCollectionId?: string | null) => void;
  readonly retry: (entry: UploadEntry) => void;
  readonly clear: () => void;
  readonly dropZone: {
    readonly onDragEnter: (event: DragEvent) => void;
    readonly onDragOver: (event: DragEvent) => void;
    readonly onDragLeave: () => void;
    readonly onDrop: (event: DragEvent) => void;
  };
}

export function isEditableEventTarget(target: EventTarget | null): boolean {
  if (typeof Element === 'undefined' || !(target instanceof Element)) {
    return false;
  }
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
    return true;
  }
  if (typeof HTMLElement !== 'undefined' && target instanceof HTMLElement && target.isContentEditable) {
    return true;
  }
  return (
    target.closest(
      '[contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"]',
    ) !== null
  );
}

export function hasOpenModalOverlay(
  doc: Pick<Document, 'querySelector'> | null = typeof document !== 'undefined' ? document : null,
): boolean {
  if (!doc) {
    return false;
  }
  return (
    doc.querySelector('[role="dialog"], [role="alertdialog"], [data-testid="media-lightbox"]') !==
    null
  );
}

export function canAcceptGlobalPaste(options: {
  readonly enabled: boolean;
  readonly eventTarget: EventTarget | null;
  readonly activeElement: Element | null;
  readonly doc?: Pick<Document, 'querySelector'> | null;
}): boolean {
  if (!options.enabled) {
    return false;
  }
  if (isEditableEventTarget(options.eventTarget) || isEditableEventTarget(options.activeElement)) {
    return false;
  }
  if (hasOpenModalOverlay(options.doc)) {
    return false;
  }
  return true;
}

export function canAcceptGlobalDrop(options: {
  readonly enabled: boolean;
  readonly doc?: Pick<Document, 'querySelector'> | null;
}): boolean {
  if (!options.enabled) {
    return false;
  }
  if (hasOpenModalOverlay(options.doc)) {
    return false;
  }
  return true;
}

function carriesFiles(event: DragEvent): boolean {
  return event.dataTransfer.types.includes('Files');
}

/**
 * Picking, dropping and pasting pictures all end here. Hosted once at LibraryLayout so navigating
 * between library views, collections, and settings never drops in-flight uploads or object URLs.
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
      previews.current.clear();
    },
    [],
  );

  // Immediately drop active drag overlay if current route/view disables uploads (e.g. Trash or Settings)
  useEffect(() => {
    if (!enabled) {
      dragDepth.current = 0;
      setDragActive(false);
    }
  }, [enabled]);

  const send = useCallback((batch: readonly UploadEntry[]) => {
    const patch = (id: string, next: Partial<UploadEntry>) =>
      setEntries((prev) => prev.map((entry) => (entry.id === id ? { ...entry, ...next } : entry)));
    batch.forEach(({ id }) => patch(id, { stage: 'queued', rejected: null }));

    queue.current = queue.current.then(async () => {
      let succeeded = false;
      for (const { id, file, targetCollectionId } of batch) {
        try {
          const result = await uploadImageFile(file, {
            collectionIds: targetCollectionId ? [targetCollectionId] : [],
            visibility: 'private',
            onStageChange: (stage) => patch(id, { stage }),
          });
          patch(id, { stage: result.status, mediaId: result.media.id });
          succeeded = true;
        } catch (err: unknown) {
          const unsuitable = err instanceof UnsuitableFileError;
          if (!unsuitable) {
            console.error('[upload]', err);
          }
          patch(id, { stage: 'error', rejected: unsuitable ? err.message : null });
        }
      }
      if (succeeded) {
        latest.current.onSucceeded();
      }
    });
  }, []);

  const add = useCallback(
    (files: readonly File[], overrideCollectionId?: string | null) => {
      if (files.length === 0) {
        return;
      }
      const lockedCollectionId =
        overrideCollectionId !== undefined
          ? overrideCollectionId
          : (latest.current.collectionId ?? null);

      const batch = files.map((file): UploadEntry => {
        sequence.current += 1;
        const previewUrl = isHeicLikeFile(file) ? null : URL.createObjectURL(file);
        if (previewUrl) {
          previews.current.add(previewUrl);
        }
        return {
          id: `upload-${sequence.current}`,
          file,
          fileName: file.name || '剪贴板图片',
          previewUrl,
          stage: 'queued',
          rejected: null,
          mediaId: null,
          targetCollectionId: lockedCollectionId,
        };
      });
      setEntries((prev) => [...batch, ...prev]);
      send(batch);
    },
    [send],
  );

  const clear = useCallback(() => {
    setEntries((prev) => {
      for (const entry of prev) {
        if (entry.previewUrl) {
          URL.revokeObjectURL(entry.previewUrl);
          previews.current.delete(entry.previewUrl);
        }
      }
      return [];
    });
  }, []);

  useEffect(() => {
    if (!enabled) {
      return;
    }
    const onPaste = (event: ClipboardEvent) => {
      if (
        !canAcceptGlobalPaste({
          enabled: latest.current.enabled,
          eventTarget: event.target,
          activeElement: document.activeElement,
          doc: document,
        })
      ) {
        return;
      }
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
    retry: (entry) => send([entry]),
    clear,
    dropZone: {
      onDragEnter: (event) => {
        if (!canAcceptGlobalDrop({ enabled: latest.current.enabled }) || !carriesFiles(event)) {
          return;
        }
        dragDepth.current += 1;
        setDragActive(true);
      },
      onDragOver: (event) => {
        if (!canAcceptGlobalDrop({ enabled: latest.current.enabled }) || !carriesFiles(event)) {
          return;
        }
        event.preventDefault();
      },
      onDragLeave: () => {
        if (!latest.current.enabled) {
          dragDepth.current = 0;
          setDragActive(false);
          return;
        }
        dragDepth.current = Math.max(0, dragDepth.current - 1);
        setDragActive(dragDepth.current > 0);
      },
      onDrop: (event) => {
        if (!canAcceptGlobalDrop({ enabled: latest.current.enabled }) || !carriesFiles(event)) {
          return;
        }
        event.preventDefault();
        dragDepth.current = 0;
        setDragActive(false);
        add(Array.from(event.dataTransfer.files));
      },
    },
  };
}
