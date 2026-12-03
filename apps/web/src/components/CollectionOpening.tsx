import type { PublicCollectionDTO, PublicMediaDTO } from '@shizuku/shared';
import { useEffect, type ReactNode } from 'react';

import { useCopyLink } from '../lib/use-copy-link';
import { useContentWidth } from './PositionedGrid';

const PHONE_WIDTH = 700;

/** Width of a name in em: CJK glyphs are square, Latin ones roughly half as wide. */
function nameWidthInEm(name: string): number {
  return Math.max(1, [...name].reduce((em, char) => em + (char > '⹿' ? 1 : 0.6), 0));
}

/** The display serif is several megabytes of slices, so only collection pages ask for it. */
function useDisplayFont() {
  useEffect(() => {
    void import('@fontsource-variable/noto-serif-sc');
  }, []);
}

function OpeningText({
  collection,
  fontSize,
  onActionError,
}: {
  readonly collection: PublicCollectionDTO;
  readonly fontSize?: number;
  readonly onActionError: (message: string) => void;
}) {
  const { state, copy } = useCopyLink(onActionError);
  return (
    <>
      <h1 style={{ fontSize }}>{collection.name}</h1>
      {collection.description && <p>{collection.description}</p>}
      <div className="sz-opening-meta">
        <span className="tabular-nums">{collection.publicMediaCount} 张</span>
        <button type="button" onClick={() => void copy(`/c/${encodeURIComponent(collection.slug)}`)}>
          {state === 'copied' ? '链接已复制' : '复制链接'}
        </button>
      </div>
    </>
  );
}

/** Opening text for the hall and the index, where the collection name is simply the first thing hung. */
export function CollectionLead(props: {
  readonly collection: PublicCollectionDTO;
  readonly onActionError: (message: string) => void;
}) {
  useDisplayFont();
  return (
    <div className="sz-lead" data-testid="collection-heading">
      <OpeningText {...props} />
    </div>
  );
}

export interface CollectionOpeningProps {
  readonly collection: PublicCollectionDTO;
  readonly cover: PublicMediaDTO;
  readonly renderCover: (renderedWidth: number) => ReactNode;
  readonly onActionError: (message: string) => void;
}

/** Cover on the right, uncropped; the name takes whatever white space the cover leaves. */
export function CollectionOpening({
  collection,
  cover,
  renderCover,
  onActionError,
}: CollectionOpeningProps) {
  useDisplayFont();
  const [ref, width] = useContentWidth<HTMLElement>();
  const phone = width < PHONE_WIDTH;
  const ratio = cover.width / cover.height;
  const coverHeight = phone
    ? width / ratio
    : Math.min(window.innerHeight * 0.74, (width * 0.66) / ratio);
  const coverWidth = coverHeight * ratio;
  const em = nameWidthInEm(collection.name);
  const fontSize = phone
    ? Math.min(150, (width - 24) / em)
    : Math.min(340, (width - coverWidth - 60) / em, coverHeight * 0.62);

  return (
    <section
      ref={ref}
      data-testid="collection-heading"
      className="sz-opening"
      style={{ gridTemplateColumns: `minmax(0, 1fr) ${coverWidth}px` }}
    >
      {width > 0 && (
        <>
          <div className="sz-opening-text">
            <OpeningText
              collection={collection}
              fontSize={Math.max(32, fontSize)}
              onActionError={onActionError}
            />
          </div>
          <div style={{ height: coverHeight }}>{renderCover(coverWidth)}</div>
        </>
      )}
    </section>
  );
}
