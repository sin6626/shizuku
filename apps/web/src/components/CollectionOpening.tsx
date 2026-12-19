import type { PublicCollectionDTO, PublicMediaDTO } from '@shizuku/shared';
import type { CSSProperties, ReactNode } from 'react';

import { wallRowsFor } from '../lib/gallery-layout';
import { useCopyLink } from '../lib/use-copy-link';
import { useContentWidth } from './PositionedGrid';

const PHONE_WIDTH = 700;
/** Clear space between the name and the pictures. */
const AIR = 48;
/** The display voice's letter-spacing, as gallery.css sets it on collection names. */
const TRACKING = 0.04;

/** Width of a name in em: CJK glyphs are square, Latin ones roughly half as wide, each tracked out by 0.04em. */
function nameWidthInEm(name: string): number {
  return Math.max(1, [...name].reduce((em, char) => em + (char > '⹿' ? 1 : 0.6) + TRACKING, 0));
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
        <span className="sz-count">{collection.publicMediaCount} 张</span>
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
  return (
    <div
      className="sz-lead"
      data-testid="collection-heading"
      style={{ '--name-em': nameWidthInEm(props.collection.name) } as CSSProperties}
    >
      <OpeningText {...props} />
    </div>
  );
}

export interface CollectionOpeningProps {
  readonly collection: PublicCollectionDTO;
  /** The cover comes first. */
  readonly items: readonly PublicMediaDTO[];
  readonly renderTile: (item: PublicMediaDTO, renderedWidth: number) => ReactNode;
  readonly onActionError: (message: string) => void;
  /** The wall below, for the pictures the opening did not use. */
  readonly children: (rest: readonly PublicMediaDTO[]) => ReactNode;
}

/**
 * Cover on the right, uncropped; the name takes whatever white space is left. A wide screen would leave the two far
 * apart, so more pictures hang next to the cover until only the name's own room remains.
 */
export function CollectionOpening({
  collection,
  items,
  renderTile,
  onActionError,
  children,
}: CollectionOpeningProps) {
  const [ref, width] = useContentWidth<HTMLElement>();
  const phone = width < PHONE_WIDTH;
  // The same gap as the rows of the wall below it
  const { gap } = wallRowsFor(width, window.innerHeight);
  const ratios = items.map((item) => item.width / item.height);
  const height = phone
    ? width / ratios[0]!
    : Math.min(window.innerHeight * 0.74, (width * 0.66) / ratios[0]!);
  const em = nameWidthInEm(collection.name);
  const nameWidth = Math.min(height * 0.5, (width * 0.34) / em) * em;

  let used = 1;
  let taken = height * ratios[0]!;
  while (
    !phone &&
    used < items.length &&
    taken + gap + height * ratios[used]! + AIR + nameWidth <= width
  ) {
    taken += gap + height * ratios[used]!;
    used += 1;
  }
  const fontSize = phone
    ? Math.min(150, width / em)
    : Math.min((width - taken - AIR) / em, height * 0.62);

  return (
    <>
      <section
        ref={ref}
        data-testid="collection-heading"
        className="sz-opening"
        style={{ gridTemplateColumns: `minmax(0, 1fr) ${taken}px`, '--gap-wall': `${gap}px` } as CSSProperties}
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
            <div className="sz-opening-prints" style={{ height }}>
              {items.slice(0, used).map((item, i) => (
                <div key={item.id} style={{ width: height * ratios[i]! }}>
                  {renderTile(item, height * ratios[i]!)}
                </div>
              ))}
            </div>
          </>
        )}
      </section>
      {width > 0 && children(items.slice(used))}
    </>
  );
}
