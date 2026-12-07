import { motion } from 'motion/react';

import { SPRINGS, springOrFade, useReducedMotionFlag } from '../../lib/motion';

/**
 * The one moving piece behind every "current" state: a highlight, a selected pill, the page you
 * are on. Rendered inside whichever item is current; Motion slides it from the last one.
 */
export function Glide({ layoutId, className }: { readonly layoutId: string; readonly className: string }) {
  const reduced = useReducedMotionFlag();
  return (
    <motion.span
      layoutId={layoutId}
      aria-hidden="true"
      className={className}
      transition={springOrFade(SPRINGS.pill, reduced)}
    />
  );
}
