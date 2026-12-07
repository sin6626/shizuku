import type { ReactNode } from 'react';
import { Drawer } from 'vaul';

export interface SheetProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly title: string;
  /** Read by screen readers; the sheet shows its own heading only when this is true. */
  readonly showTitle?: boolean;
  readonly children: ReactNode;
  readonly testId?: string;
}

/**
 * Phone bottom sheet (Vaul): follows the finger 1:1, resists past its edge, and a flick or a
 * pull past the middle lets it go. Focus is trapped inside and returns to whatever opened it.
 */
export function Sheet({ open, onOpenChange, title, showTitle = false, children, testId }: SheetProps) {
  return (
    <Drawer.Root open={open} onOpenChange={onOpenChange}>
      <Drawer.Portal>
        <Drawer.Overlay className="sz-sheet-overlay" />
        <Drawer.Content className="sz-sheet" data-testid={testId} aria-describedby={undefined}>
          <span className="sz-sheet-grip" aria-hidden="true" />
          <Drawer.Title className={showTitle ? 'sz-sheet-title' : 'sr-only'}>{title}</Drawer.Title>
          <div className="sz-sheet-body">{children}</div>
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  );
}
