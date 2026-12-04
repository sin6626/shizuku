import type { PublicMediaDTO } from '@shizuku/shared';
import { useMemo } from 'react';

import { computeSpreads, spreadOptionsFor } from '../lib/gallery-layout';
import { PositionedGrid, useContentWidth } from './PositionedGrid';
import { WallTile, type WallTileProps } from './WallTile';

export interface GalleryViewProps extends Pick<WallTileProps, 'onActionError' | 'onOpenLightbox'> {
  readonly items: readonly PublicMediaDTO[];
  readonly ariaLabel: string;
  readonly testId?: string;
}

/** A · Blue-and-white spreads: full-bleed, uncropped, every outer edge aligned. */
export function SpreadView({
  items,
  ariaLabel,
  testId,
  onActionError,
  onOpenLightbox,
}: GalleryViewProps) {
  const [ref, width] = useContentWidth<HTMLDivElement>();
  const layout = useMemo(
    () =>
      computeSpreads(
        items,
        width,
        spreadOptionsFor(width, window.innerHeight, window.devicePixelRatio),
      ),
    [items, width],
  );

  return (
    <div ref={ref} className="w-full">
      {width > 0 && (
        <PositionedGrid
          layout={layout}
          ariaLabel={ariaLabel}
          testId={testId}
          renderTile={(tile, index) => (
            <WallTile
              item={tile.item}
              renderedWidth={tile.w}
              eager={index < 8}
              onActionError={onActionError}
              onOpenLightbox={onOpenLightbox}
            />
          )}
        />
      )}
    </div>
  );
}
