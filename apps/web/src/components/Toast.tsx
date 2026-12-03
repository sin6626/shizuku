import { AnimatePresence, motion } from 'motion/react';

import { createPanelTransition, useReducedMotionFlag } from '../lib/motion';

export interface ToastProps {
  /** Nothing is shown while this is null. */
  readonly message: string | null;
  readonly thumbUrl?: string;
}

export function Toast({ message, thumbUrl }: ToastProps) {
  const transition = createPanelTransition(useReducedMotionFlag());
  return (
    <AnimatePresence>
      {message && (
        <motion.div
          role="status"
          className="sz-toast"
          style={{ x: '-50%' }}
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 12 }}
          transition={transition}
        >
          {thumbUrl ? <img src={thumbUrl} alt="" /> : <span />}
          <span>{message}</span>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
