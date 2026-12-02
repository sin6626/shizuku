import type { LucideIcon } from 'lucide-react';

export interface IconProps {
  readonly icon: LucideIcon;
  readonly className?: string;
  readonly label?: string;
}

/**
 * DESIGN.md strict icon primitive:
 * 1.5px stroke linear icon, 18px glyph centered inside a transparent 24px x 24px box.
 */
export function Icon({ icon: LucideComponent, className = '', label }: IconProps) {
  return (
    <span
      className={`inline-flex h-6 w-6 shrink-0 items-center justify-center ${className}`}
      aria-hidden={label ? undefined : true}
      aria-label={label}
    >
      <LucideComponent size={18} strokeWidth={1.5} />
    </span>
  );
}
