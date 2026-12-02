import { Link } from 'react-router';

export interface BrandMarkProps {
  readonly to?: string;
  readonly size?: 'sm' | 'md';
  /** Collapse to the icon below md (e.g. while the 390px search field owns the top bar). */
  readonly compactOnMobile?: boolean;
}

export function BrandMark({ to = '/', size = 'sm', compactOnMobile = false }: BrandMarkProps) {
  const iconSize = size === 'md' ? 'h-9 w-9 rounded-[10px]' : 'h-7 w-7 rounded-[8px]';
  const labelClass =
    size === 'md'
      ? 'text-[18px] font-semibold tracking-[-0.02em] text-[#181818]'
      : 'text-[18px] font-semibold tracking-[-0.015em] text-[#181818]';

  const content = (
    <span className="inline-flex items-center gap-3 select-none">
      <img
        src="/icon-light.svg"
        alt=""
        width={size === 'md' ? 36 : 28}
        height={size === 'md' ? 36 : 28}
        className={`${iconSize} shrink-0 block`}
      />
      <span className={`${labelClass} ${compactOnMobile ? 'hidden md:inline' : ''}`}>Shizuku</span>
    </span>
  );

  if (!to) {
    return content;
  }

  return (
    <Link
      to={to}
      className="inline-flex items-center rounded-[8px] focus-visible:outline-2 focus-visible:outline-[#1D4ED8]"
      aria-label="Shizuku 首页"
    >
      {content}
    </Link>
  );
}
