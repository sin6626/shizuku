import type { KubaiIconComponent } from 'kubai-icons-react/line';

export interface IconProps {
  readonly icon: KubaiIconComponent;
  readonly className?: string;
  readonly label?: string;
  /** A glyph with a size of its own sits bare (a chip, a badge, a tile corner) instead of in the 24px box. */
  readonly size?: number;
  readonly strokeWidth?: number;
  /** 'none' keeps a second glyph in the same control still, so only the first one answers the pointer. */
  readonly trigger?: 'auto' | 'none';
}

/**
 * DESIGN.md strict icon primitive: a Kubai Line glyph, 1.5px stroke, 18px centered in a transparent 24px x 24px box.
 * It moves when the closest button, link or menu item is hovered or focused; state glyphs (check, chevrons, loaders)
 * stay still, and none move when the system asks for less motion.
 */
export function Icon({ icon: Glyph, className = '', label, size, strokeWidth = 1.5, trigger = 'auto' }: IconProps) {
  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center ${size === undefined ? 'h-6 w-6' : ''} ${className}`}
      aria-hidden={label ? undefined : true}
      aria-label={label}
    >
      <Glyph size={size ?? 18} strokeWidth={strokeWidth} trigger={trigger} />
    </span>
  );
}
