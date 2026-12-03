import { useEffect, useRef, useState } from 'react';

import { copyTextToClipboard } from './clipboard';

export type CopyState = 'idle' | 'copied' | 'error';

/** Copies a public path as a full link and reports the outcome for a moment. */
export function useCopyLink(onError: (message: string) => void) {
  const [state, setState] = useState<CopyState>('idle');
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  const copy = async (path: string) => {
    window.clearTimeout(timer.current);
    try {
      await copyTextToClipboard(`${window.location.origin}${path}`);
      setState('copied');
    } catch (err: unknown) {
      setState('error');
      onError(err instanceof Error ? err.message : '复制链接失败，请手动复制');
    }
    timer.current = window.setTimeout(() => setState('idle'), 1800);
  };

  return { state, copy };
}
