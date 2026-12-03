import { useCallback, useEffect, useRef, useState } from 'react';

import { copyImageUrlToClipboard, copyTextToClipboard } from './clipboard';

export type ActionState = 'idle' | 'busy' | 'copied' | 'error';

export interface MediaActions {
  readonly imageState: ActionState;
  readonly linkState: ActionState;
  readonly error: string | null;
  /** Short confirmation for the toast, null when there is nothing to say. */
  readonly notice: string | null;
  readonly copyImage: () => Promise<void>;
  readonly copyLink: () => Promise<void>;
  readonly copyColor: (hex: string) => Promise<void>;
  readonly dismissError: () => void;
}

const FEEDBACK_MS = 1800;

/** Clipboard actions shared by the viewer's toolbar and its information panel. */
export function useMediaActions(mediaId: string, imageUrl: string): MediaActions {
  const [imageState, setImageState] = useState<ActionState>('idle');
  const [linkState, setLinkState] = useState<ActionState>('idle');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => {
    setImageState('idle');
    setLinkState('idle');
    setError(null);
    setNotice(null);
    return () => window.clearTimeout(timer.current);
  }, [mediaId]);

  const run = useCallback(
    async (
      task: () => Promise<void>,
      report: (state: ActionState) => void,
      done: string,
      fallback: string,
    ) => {
      window.clearTimeout(timer.current);
      setError(null);
      report('busy');
      try {
        await task();
        report('copied');
        setNotice(done);
      } catch (err: unknown) {
        report('error');
        setError(err instanceof Error ? err.message : fallback);
        return;
      }
      timer.current = window.setTimeout(() => {
        report('idle');
        setNotice(null);
      }, FEEDBACK_MS);
    },
    [],
  );

  return {
    imageState,
    linkState,
    error,
    notice,
    copyImage: () =>
      run(
        () => copyImageUrlToClipboard(imageUrl),
        setImageState,
        '图片已复制',
        '复制图片失败，请稍后重试',
      ),
    copyLink: () =>
      run(
        () => copyTextToClipboard(`${window.location.origin}/m/${encodeURIComponent(mediaId)}`),
        setLinkState,
        '链接已复制',
        '复制公开链接失败，请手动复制',
      ),
    copyColor: (hex) =>
      run(() => copyTextToClipboard(hex), () => undefined, `${hex} 已复制`, '复制颜色失败'),
    dismissError: () => setError(null),
  };
}
