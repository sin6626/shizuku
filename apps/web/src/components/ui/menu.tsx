import { Menu as BaseMenu } from '@base-ui/react/menu';
import { Check, ChevronRight } from 'kubai-icons-react/line';
import { AnimatePresence, LayoutGroup, motion } from 'motion/react';
import { createContext, useContext, useId, useState, type ReactNode } from 'react';

import { SPRINGS, springOrFade, useReducedMotionFlag } from '../../lib/motion';
import { Icon } from '../Icon';
import { Glide } from './glide';

/**
 * Base UI menus with Motion springs (the Animate UI pattern): Base UI owns focus, keyboard,
 * collision and the submenu safe polygon; Motion owns the way panels unfold and the highlight glides.
 */
const OpenContext = createContext(false);

type OpenProps = {
  readonly open?: boolean;
  readonly defaultOpen?: boolean;
  readonly onOpenChange?: (open: boolean) => void;
};

function useOpen({ open, defaultOpen = false, onOpenChange }: OpenProps) {
  const [inner, setInner] = useState(defaultOpen);
  const value = open ?? inner;
  const set = (next: boolean) => {
    setInner(next);
    onOpenChange?.(next);
  };
  return [value, set] as const;
}

export function Menu({
  children,
  modal = true,
  ...openProps
}: OpenProps & { readonly children: ReactNode; readonly modal?: boolean }) {
  const [open, setOpen] = useOpen(openProps);
  return (
    <OpenContext.Provider value={open}>
      <BaseMenu.Root open={open} onOpenChange={setOpen} modal={modal}>
        {children}
      </BaseMenu.Root>
    </OpenContext.Provider>
  );
}

export function Submenu({ children, ...openProps }: OpenProps & { readonly children: ReactNode }) {
  const [open, setOpen] = useOpen(openProps);
  return (
    <OpenContext.Provider value={open}>
      {/* Esc folds the whole menu away, as it does on the desktop, not just the last level */}
      <BaseMenu.SubmenuRoot open={open} onOpenChange={setOpen} closeParentOnEsc>
        {children}
      </BaseMenu.SubmenuRoot>
    </OpenContext.Provider>
  );
}

export const MenuTrigger = BaseMenu.Trigger;

export interface MenuContentProps extends Omit<BaseMenu.Popup.Props, 'render' | 'className'> {
  readonly side?: BaseMenu.Positioner.Props['side'];
  readonly align?: BaseMenu.Positioner.Props['align'];
  readonly sideOffset?: number;
  readonly alignOffset?: number;
  readonly className?: string;
  readonly children: ReactNode;
}

/** An opaque white panel that unfolds from the corner nearest its trigger. */
export function MenuContent({
  side = 'bottom',
  align = 'end',
  sideOffset = 8,
  alignOffset = 0,
  className = '',
  children,
  ...popupProps
}: MenuContentProps) {
  const open = useContext(OpenContext);
  const reduced = useReducedMotionFlag();
  const group = useId();
  return (
    <AnimatePresence>
      {open && (
        <BaseMenu.Portal keepMounted>
          <BaseMenu.Positioner
            side={side}
            align={align}
            sideOffset={sideOffset}
            alignOffset={alignOffset}
            collisionPadding={12}
            className="sz-layer"
          >
            <BaseMenu.Popup
              {...popupProps}
              className={`sz-menu ${className}`}
              render={
                <motion.div
                  initial={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.92, y: -6 }}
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
              <LayoutGroup id={group}>{children}</LayoutGroup>
            </BaseMenu.Popup>
          </BaseMenu.Positioner>
        </BaseMenu.Portal>
      )}
    </AnimatePresence>
  );
}

/** The soft blue tile that glides to whichever item the pointer or keyboard is on. */
function Highlight({ on }: { readonly on: boolean }) {
  return on ? <Glide layoutId="sz-menu-highlight" className="sz-menu-highlight" /> : null;
}

type ItemProps = Omit<BaseMenu.Item.Props, 'className' | 'render'> & {
  readonly className?: string;
  readonly children: ReactNode;
};

export function MenuItem({ className = '', children, ...props }: ItemProps) {
  return (
    <BaseMenu.Item
      {...props}
      className={`sz-menu-item ${className}`}
      render={(itemProps, state) => (
        <div {...itemProps}>
          <Highlight on={state.highlighted} />
          {children}
        </div>
      )}
    />
  );
}

export const MenuRadioGroup = BaseMenu.RadioGroup;

type RadioItemProps = Omit<BaseMenu.RadioItem.Props, 'className' | 'render'> & {
  readonly className?: string;
  readonly children: ReactNode;
  /** Shown at the end of the row, e.g. how many pictures. */
  readonly meta?: ReactNode;
};

export function MenuRadioItem({ className = '', children, meta, ...props }: RadioItemProps) {
  return (
    <BaseMenu.RadioItem
      {...props}
      className={`sz-menu-item ${className}`}
      render={(itemProps, state) => (
        <div {...itemProps}>
          <Highlight on={state.highlighted} />
          <span className="sz-menu-label">{children}</span>
          {meta !== undefined && <span className="sz-menu-meta tabular-nums">{meta}</span>}
          <span className="sz-menu-check">{state.checked && <Icon icon={Check} />}</span>
        </div>
      )}
    />
  );
}

type SubTriggerProps = Omit<BaseMenu.SubmenuTrigger.Props, 'className' | 'render'> & {
  readonly className?: string;
  readonly children: ReactNode;
};

export function MenuSubTrigger({ className = '', children, ...props }: SubTriggerProps) {
  return (
    <BaseMenu.SubmenuTrigger
      delay={80}
      closeDelay={160}
      {...props}
      className={`sz-menu-item ${className}`}
      render={(itemProps, state) => (
        <div {...itemProps}>
          <Highlight on={state.highlighted} />
          <span className="sz-menu-label">{children}</span>
          <span className="sz-menu-check">
            <Icon icon={ChevronRight} />
          </span>
        </div>
      )}
    />
  );
}

export function MenuSeparator() {
  return <BaseMenu.Separator className="sz-menu-separator" />;
}

export function MenuLabel({ children }: { readonly children: ReactNode }) {
  return <div className="sz-menu-heading">{children}</div>;
}
