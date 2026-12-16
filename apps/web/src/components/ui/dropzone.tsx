import { ImagePlus } from 'kubai-icons-react/line';
import { AnimatePresence, motion } from 'motion/react';

import { SPRINGS, springOrFade, useReducedMotionFlag } from '../../lib/motion';
import { Icon } from '../Icon';

/**
 * Covers the window while files hang over it. Solid, so nothing reads through; ripples spread
 * from the middle like a drop landing on still water.
 */
export function DropZone({ active, target }: { readonly active: boolean; readonly target: string }) {
  const reduced = useReducedMotionFlag();
  return (
    <AnimatePresence>
      {active && (
        <motion.div
          data-testid="library-page-drop-overlay"
          className="sz-dropzone"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0, transition: { duration: 0.12 } }}
          transition={{ duration: 0.16 }}
        >
          <motion.div
            className="sz-dropzone-well"
            initial={reduced ? false : { scale: 0.94 }}
            animate={{ scale: 1 }}
            transition={springOrFade(SPRINGS.dialog, reduced)}
          >
            <span className="sz-dropzone-drop" aria-hidden="true">
              <span className="sz-ripple">
                <i />
                <i />
                <i />
              </span>
              <Icon icon={ImagePlus} size={30} />
            </span>
            <p>松手，收进{target}</p>
            <small>JPG · PNG · WebP · GIF，单张 25 MB 以内</small>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
