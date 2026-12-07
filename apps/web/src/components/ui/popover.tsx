import { Popover as BasePopover } from '@base-ui/react/popover';
import { AnimatePresence, motion } from 'motion/react';
import type { ReactElement, ReactNode, RefObject } from 'react';

import { SPRINGS, springOrFade, useReducedMotionFlag } from '../../lib/motion';

export interface PopoverProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** The control it unfolds from; rendered as the trigger. */
  readonly trigger: ReactElement<Record<string, unknown>>;
  readonly children: ReactNode;
  readonly side?: BasePopover.Positioner.Props['side'];
  readonly align?: BasePopover.Positioner.Props['align'];
  readonly initialFocus?: RefObject<HTMLElement | null>;
  readonly className?: string;
  readonly testId?: string;
  readonly label: string;
}

/**
 * An opaque white panel tied to the control that opened it. Modal: while it is open the click
 * that closes it lands nowhere else, so dismissing never also opens the picture underneath.
 */
export function Popover({
  open,
  onOpenChange,
  trigger,
  children,
  side = 'top',
  align = 'center',
  initialFocus,
  className = '',
  testId,
  label,
}: PopoverProps) {
  const reduced = useReducedMotionFlag();
  return (
    <BasePopover.Root open={open} onOpenChange={onOpenChange} modal>
      <BasePopover.Trigger render={trigger} />
      <AnimatePresence>
        {open && (
          <BasePopover.Portal keepMounted>
            <BasePopover.Positioner
              side={side}
              align={align}
              sideOffset={10}
              collisionPadding={12}
              className="sz-layer"
            >
              <BasePopover.Popup
                aria-label={label}
                initialFocus={initialFocus}
                data-testid={testId}
                className={`sz-menu ${className}`}
                render={
                  <motion.div
                    initial={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.92, y: 6 }}
                    animate={{ opacity: 1, scale: 1, y: 0 }}
                    exit={
                      reduced
                        ? { opacity: 0 }
                        : { opacity: 0, scale: 0.96, transition: { duration: 0.14, ease: 'easeIn' } }
                    }
                    transition={springOrFade(SPRINGS.pop, reduced)}
                    style={{ transformOrigin: 'var(--transform-origin)' }}
                  />
                }
              >
                {children}
              </BasePopover.Popup>
            </BasePopover.Positioner>
          </BasePopover.Portal>
        )}
      </AnimatePresence>
    </BasePopover.Root>
  );
}
