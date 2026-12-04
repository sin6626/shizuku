import { AnimatePresence, motion } from 'motion/react';

import { createPanelTransition, useReducedMotionFlag } from '../lib/motion';

export interface ToastProps {
  /** Nothing is shown while this is null. */
  readonly message: string | null;
  readonly thumbUrl?: string;
  /** One thing that can still be done about it. */
  readonly action?: { readonly label: string; readonly onClick: () => void } | null;
}

export function Toast({ message, thumbUrl, action }: ToastProps) {
  const transition = createPanelTransition(useReducedMotionFlag());
  return (
    <AnimatePresence>
      {message && (
        <motion.div
          role="status"
          data-testid="toast"
          className="sz-toast"
          style={{ x: '-50%' }}
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 12 }}
          transition={transition}
        >
          {thumbUrl && <img src={thumbUrl} alt="" />}
          <span>{message}</span>
          {action && (
            <button type="button" onClick={action.onClick} data-testid="toast-action">
              {action.label}
            </button>
          )}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
