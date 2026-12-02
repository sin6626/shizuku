import type { PublicMediaDTO } from '@shizuku/shared';
import { ArrowUpRight } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';

import { Icon } from './Icon';

export interface PublicMasonryTileProps {
  readonly item: PublicMediaDTO;
}

/**
 * Pure-image masonry tile (zero text intro cards, zero cropping, 1px hairline ring for pure-white art).
 * Secondary visual cue stays hidden at rest and reveals cleanly on hover/focus without layout shift.
 */
export function PublicMasonryTile({ item }: PublicMasonryTileProps) {
  const [loaded, setLoaded] = useState(false);

  return (
    <div className="shizuku-masonry-item">
      <Link
        to={`/m/${encodeURIComponent(item.id)}`}
        data-testid={`media-tile-${item.id}`}
        aria-label={item.title ?? '查看图片'}
        className="group shizuku-tile-frame block w-full focus-visible:outline-2 focus-visible:outline-[#1D4ED8]"
        style={{
          aspectRatio: `${item.width} / ${item.height}`,
          backgroundColor: item.dominantColor ?? '#F5F5F7',
        }}
      >
        <img
          src={item.thumbUrl}
          alt={item.title ?? ''}
          width={item.width}
          height={item.height}
          loading="lazy"
          decoding="async"
          onLoad={() => setLoaded(true)}
          className={`block h-full w-full object-contain transition-opacity duration-200 ${
            loaded ? 'opacity-100' : 'opacity-0'
          }`}
        />

        {item.mediaType === 'gif' && (
          <span className="pointer-events-none absolute top-3 left-3 rounded-full bg-[#FFFFFF] px-3 py-1 text-[12px] font-semibold tracking-[0.04em] text-[#181818] shadow-[0_2px_8px_rgba(24,24,24,0.08)]">
            GIF
          </span>
        )}

        {/* Intent-revealed secondary action cue: hidden at rest, floats on hover/focus without shifting layout */}
        <span aria-hidden="true" className="shizuku-tile-action">
          <Icon icon={ArrowUpRight} />
        </span>
      </Link>
    </div>
  );
}
