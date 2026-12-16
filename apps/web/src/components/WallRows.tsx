import type { PublicMediaDTO } from '@shizuku/shared';
import { useMemo } from 'react';

import { computeRows, wallRowsFor } from '../lib/gallery-layout';
import { PositionedGrid, useContentWidth } from './PositionedGrid';
import { WallTile, type WallTileProps } from './WallTile';

export interface GalleryViewProps extends Pick<WallTileProps, 'onActionError' | 'onOpenLightbox'> {
  readonly items: readonly PublicMediaDTO[];
  readonly ariaLabel: string;
  readonly testId?: string;
}

/** A · The wall: uncropped pictures in rows of nearly one height, edge to edge. */
export function WallRows({
  items,
  ariaLabel,
  testId,
  onActionError,
  onOpenLightbox,
}: GalleryViewProps) {
  const [ref, width] = useContentWidth<HTMLDivElement>();
  const layout = useMemo(
    () =>
      computeRows(items, width, wallRowsFor(width, window.innerHeight)),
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
