import { Tooltip as BaseTooltip } from '@base-ui/react/tooltip';
import type { ReactElement, ReactNode } from 'react';

/** One shared delay: after the first tooltip, moving along a toolbar shows the next at once. */
export function TooltipProvider({ children }: { readonly children: ReactNode }) {
  return (
    <BaseTooltip.Provider delay={420} closeDelay={60}>
      {children}
    </BaseTooltip.Provider>
  );
}

export interface TipProps {
  readonly label: ReactNode;
  /** A single focusable control; it becomes the trigger. */
  readonly children: ReactElement<Record<string, unknown>>;
  readonly side?: BaseTooltip.Positioner.Props['side'];
}

/** Names an icon-only control on hover and keyboard focus. Touch never sees it. */
export function Tip({ label, children, side = 'bottom' }: TipProps) {
  return (
    <BaseTooltip.Root>
      <BaseTooltip.Trigger render={children} />
      <BaseTooltip.Portal>
        <BaseTooltip.Positioner side={side} sideOffset={8} collisionPadding={8} className="sz-layer">
          <BaseTooltip.Popup className="sz-tip">{label}</BaseTooltip.Popup>
        </BaseTooltip.Positioner>
      </BaseTooltip.Portal>
    </BaseTooltip.Root>
  );
}
