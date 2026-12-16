import { motion } from 'motion/react';

import { SPRINGS, springOrFade, useReducedMotionFlag } from '../../lib/motion';

/**
 * The one moving piece behind every "current" state: a highlight, a selected pill, the page you
 * are on. Rendered inside whichever item is current; Motion slides it from the last one.
 */
export function Glide({
  layoutId,
  className,
  drop = false,
}: {
  readonly layoutId: string;
  readonly className: string;
  /** Pinches on the way, on a softer spring, and rounds out again: a drop of water, not a slide. */
  readonly drop?: boolean;
}) {
  const reduced = useReducedMotionFlag();
  const flowing = drop && !reduced;
  return (
    <motion.span
      layoutId={layoutId}
      aria-hidden="true"
      className={className}
      initial={flowing ? { scaleY: 1 } : false}
      animate={{ scaleY: flowing ? [1, 0.72, 1] : 1 }}
      transition={
        flowing
          ? { ...SPRINGS.drop, scaleY: { duration: 0.36, times: [0, 0.4, 1], ease: [0.3, 0.1, 0.2, 1] } }
          : springOrFade(SPRINGS.pill, reduced)
      }
    />
  );
}
