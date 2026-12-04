import { useCallback, useEffect, useRef, useState } from 'react';

import { copyImageUrlToClipboard } from './clipboard';

export type ActionState = 'idle' | 'busy' | 'copied' | 'error';

const DONE_MS = 1800;
const ERROR_MS = 5000;

/** Copies the picture on show. `notice` says how it went, for as long as that takes to read. */
export function useCopyImage(mediaId: string, imageUrl: string) {
  const [state, setState] = useState<ActionState>('idle');
  const [notice, setNotice] = useState<string | null>(null);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => {
    setState('idle');
    setNotice(null);
    return () => window.clearTimeout(timer.current);
  }, [mediaId]);

  const copy = useCallback(async () => {
    window.clearTimeout(timer.current);
    setState('busy');
    let failed = false;
    try {
      await copyImageUrlToClipboard(imageUrl);
      setNotice('图片已复制');
    } catch (err: unknown) {
      failed = true;
      console.error('[copy image]', err);
      setNotice('复制失败，可以右键另存');
    }
    setState(failed ? 'error' : 'copied');
    timer.current = window.setTimeout(
      () => {
        setState('idle');
        setNotice(null);
      },
      failed ? ERROR_MS : DONE_MS,
    );
  }, [imageUrl]);

  return { state, notice, copy };
}
