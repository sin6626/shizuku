import { useEffect, useId, useRef } from 'react';

/** Where the drop sits in the icon's 128 grid: its tip and its round bottom. */
const DROP_TOP = 45;
const DROP_BOTTOM = 69.5;

/**
 * The Shizuku icon (public/icon-light.svg), drawn inline so the drop in it can fill as the wall is seen: the share
 * of the page scrolled through (the hall scrolls sideways in itself), times the share of the feed that is on the page. A little water gathers drop by drop.
 */
export function BrandMark({ seen }: { readonly seen: number }) {
  const id = useId().replace(/[^\w-]/g, '');
  const levelRef = useRef<SVGRectElement>(null);

  useEffect(() => {
    const level = levelRef.current!;
    let frame = 0;
    const update = () => {
      frame = 0;
      const hall = document.querySelector<HTMLElement>('.sz-hall');
      const reach = Math.min(
        1,
        hall && hall.scrollWidth > hall.clientWidth + 1
          ? (hall.scrollLeft + hall.clientWidth) / hall.scrollWidth
          : (window.scrollY + window.innerHeight) / Math.max(1, document.documentElement.scrollHeight),
      );
      const top = DROP_BOTTOM - (DROP_BOTTOM - DROP_TOP) * Math.min(1, reach * seen);
      level.setAttribute('y', String(top));
      level.setAttribute('height', String(DROP_BOTTOM - top + 1));
    };
    const ask = () => {
      frame ||= requestAnimationFrame(update);
    };
    update();
    // Capture hears the hall's own sideways scroll as well as the page's
    document.addEventListener('scroll', ask, { passive: true, capture: true });
    window.addEventListener('resize', ask);
    const grows = new ResizeObserver(ask);
    grows.observe(document.body);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('scroll', ask, { capture: true });
      window.removeEventListener('resize', ask);
      grows.disconnect();
    };
  }, [seen]);

  const drop =
    'M77 45 C77 45 86 54.5 86 60.5 C86 65.5 82 69.5 77 69.5 C72 69.5 68 65.5 68 60.5 C68 54.5 77 45 77 45 Z';
  return (
    <svg viewBox="0 0 128 128" width={32} height={32} aria-hidden="true" data-testid="brand-mark">
      <defs>
        <linearGradient id={`${id}bg`} x1="0" y1="0" x2="0.25" y2="1">
          <stop offset="0%" stopColor="#FAFBFD" />
          <stop offset="100%" stopColor="#EAEFF6" />
        </linearGradient>
        <radialGradient id={`${id}glow`} cx="56%" cy="48%" r="52%">
          <stop offset="0%" stopColor="#3B82F6" stopOpacity="0.10" />
          <stop offset="100%" stopColor="#EAEFF6" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={`${id}drop`} x1="0.2" y1="0" x2="0.8" y2="1">
          <stop offset="0%" stopColor="#60A5FA" />
          <stop offset="100%" stopColor="#2563EB" />
        </linearGradient>
        <clipPath id={`${id}photo`}>
          <rect x="28" y="34" width="76" height="70" rx="14" />
        </clipPath>
        <clipPath id={`${id}level`}>
          <rect ref={levelRef} x="60" width="40" y={DROP_BOTTOM} height="0" />
        </clipPath>
      </defs>
      <rect width="128" height="128" rx="28" fill={`url(#${id}bg)`} />
      <rect width="128" height="128" rx="28" fill={`url(#${id}glow)`} />
      <rect x="0.75" y="0.75" width="126.5" height="126.5" rx="27.25" fill="none" stroke="#18181B" strokeOpacity="0.08" strokeWidth="1.5" />
      <rect x="22" y="24" width="76" height="70" rx="14" transform="rotate(-7 60 59)" fill="#18181B" fillOpacity="0.22" />
      <rect x="28" y="34" width="76" height="70" rx="14" fill="#F7F9FC" />
      <g clipPath={`url(#${id}photo)`}>
        <rect x="28" y="34" width="76" height="70" fill="#18181B" fillOpacity="0.06" />
        <path d="M24 88 Q54 66 76 80 T108 74 L108 108 L24 108 Z" fill="#18181B" fillOpacity="0.32" />
        <path d="M24 96 Q48 76 68 88 T108 86 L108 108 L24 108 Z" fill="#18181B" fillOpacity="0.92" />
        <path d={drop} fill="#2563EB" fillOpacity="0.18" />
        <path d={drop} fill={`url(#${id}drop)`} clipPath={`url(#${id}level)`} />
      </g>
      <rect x="28" y="34" width="76" height="70" rx="14" fill="none" stroke="#18181B" strokeOpacity="0.88" strokeWidth="4" />
    </svg>
  );
}
