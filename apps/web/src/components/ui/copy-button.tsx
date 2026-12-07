import { Check, Copy } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';

import { SPRINGS, springOrFade, useReducedMotionFlag } from '../../lib/motion';

export interface CopyButtonProps {
  readonly copied: boolean;
  readonly onCopy: () => void;
  readonly testId?: string;
}

/** The copy glyph turns into a tick in place; the label keeps its width so nothing beside it moves. */
export function CopyButton({ copied, onCopy, testId }: CopyButtonProps) {
  const reduced = useReducedMotionFlag();
  return (
    <button
      type="button"
      onClick={onCopy}
      data-testid={testId}
      data-tone="primary"
      data-copied={copied}
      className="sz-btn sz-copy-btn"
    >
      <span className="sz-copy-glyph" aria-hidden="true">
        <AnimatePresence initial={false} mode="popLayout">
          <motion.span
            key={copied ? 'done' : 'copy'}
            initial={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.4, rotate: -30 }}
            animate={{ opacity: 1, scale: 1, rotate: 0 }}
            exit={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.4 }}
            transition={springOrFade(SPRINGS.pop, reduced)}
          >
            {copied ? <Check size={16} strokeWidth={2} /> : <Copy size={16} strokeWidth={1.75} />}
          </motion.span>
        </AnimatePresence>
      </span>
      <span>{copied ? '已复制' : '复制'}</span>
    </button>
  );
}
