import type { PublicMediaDTO } from '@shizuku/shared';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';

import { backToStart } from '../lib/back-to-start';
import { dateSpan, MAX_FRAMES, rulerMarks, sampleEvenly } from '../lib/colophon';
import { useReducedMotionFlag } from '../lib/motion';
import type { ViewMode } from '../lib/view-mode';
import { PUBLIC_IMAGE_CORS } from '../lib/public-image';
import { DropLine, type DropLineHandle } from './DropLine';
import { DropNo, formatDropDate } from './DropNo';

/** Narrower than this a frame is a sliver, not a picture. */
const FRAME_MIN = 14;

/** The whole wall as one strip of film in blue and white, oldest on the left; as many frames as the width can hold. */
function FilmStrip({ items }: { readonly items: readonly PublicMediaDTO[] }) {
  const stripRef = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState(0);

  useLayoutEffect(() => {
    const strip = stripRef.current!;
    const measure = () => {
      const gap = parseFloat(getComputedStyle(strip).columnGap) || 0;
      setFit(Math.max(1, Math.floor((strip.clientWidth + gap) / (FRAME_MIN + gap))));
    };
    measure();
    const resize = new ResizeObserver(measure);
    resize.observe(strip);
    return () => resize.disconnect();
  }, []);

  const frames = useMemo(
    () => sampleEvenly([...items].sort((a, b) => a.createdAt - b.createdAt), Math.min(MAX_FRAMES, fit)),
    [fit, items],
  );

  return (
    <div ref={stripRef} className="sz-colophon-strip" data-testid="colophon-strip" aria-hidden="true">
      {frames.map((item) => (
        <span key={item.id} className="sz-cyan">
          <img className="sz-mono" src={item.thumbUrl} alt="" loading="lazy" draggable={false} crossOrigin={PUBLIC_IMAGE_CORS} />
          <img className="sz-color" src={item.thumbUrl} alt="" loading="lazy" draggable={false} crossOrigin={PUBLIC_IMAGE_CORS} />
        </span>
      ))}
    </div>
  );
}

/** The days the wall took, on a ruler under the strip: a tick for each day a picture was kept, a longer one each month. */
function Ruler({ times }: { readonly times: readonly number[] }) {
  const marks = useMemo(() => rulerMarks(times), [times]);
  const place = (at: number) => ({ left: `calc(${at.toFixed(4)} * (100% - 1px))` });
  return (
    <div className="sz-colophon-ruler" data-testid="colophon-ruler" aria-hidden="true">
      {marks.days.map((at) => (
        <i key={at} style={place(at)} />
      ))}
      {marks.months.map(({ at, label }) => (
        <i key={`m${at}`} data-month="" style={place(at)}>
          {label && <span>{label}</span>}
        </i>
      ))}
      <span className="sz-no">{formatDropDate(marks.first)}</span>
      {formatDropDate(marks.last) !== formatDropDate(marks.first) && (
        <span className="sz-no">{formatDropDate(marks.last)}</span>
      )}
    </div>
  );
}

/**
 * The last page of a list, once every picture is in, said the way its view hangs: the wall ends on its hairline and one
 * line (Fin., who kept it, the run of drops, how many, the days); the index adds the whole list on one strip of film
 * and its days on a ruler; the hall hangs one more label after its last work, on a stretch of empty wall, and drops
 * onto its horizon. Pressed, the line takes a drop where it was pressed, and pressing Fin. drops one under or over it.
 */
export function Colophon({
  items,
  keeper,
  view,
}: {
  readonly items: readonly PublicMediaDTO[];
  readonly keeper: string | null;
  readonly view: ViewMode;
}) {
  const line = useRef<DropLineHandle>(null);
  const edgeRef = useRef<HTMLSpanElement>(null);
  const reduced = useReducedMotionFlag();
  const times = useMemo(() => items.map((item) => item.createdAt), [items]);
  const count = items.length;
  const span = dateSpan(formatDropDate(Math.min(...times)), formatDropDate(Math.max(...times)));
  const hall = view === 'hall';

  /** Drops onto the line at the given point across the screen. */
  const dropAt = (x: number) => {
    const edge = edgeRef.current!.getBoundingClientRect();
    line.current?.drop((x - edge.left) / edge.width);
  };

  const title = (
    <p
      className="sz-colophon-title"
      onClick={(event) => {
        const box = event.currentTarget.getBoundingClientRect();
        dropAt(box.left + box.width / 2);
      }}
    >
      Fin.
    </p>
  );
  const keeperName = keeper !== null && <span className="sz-colophon-keeper">{keeper}</span>;
  const run = (
    <DropNo n={count} from={1} said={count === 1 ? '第 1 张' : `第 1 至 ${count} 张`} testId="colophon-run" />
  );
  const days = (
    <span className="sz-no" data-testid="colophon-days">
      {span}
    </span>
  );
  const back = (
    <button
      type="button"
      className="sz-colophon-up"
      data-testid="colophon-back-to-top"
      onClick={() => backToStart(reduced)}
    >
      <span aria-hidden="true">{hall ? '←' : '↑'}</span>
      {hall ? '回到开头' : '回到顶部'}
    </button>
  );

  if (hall) {
    return (
      <footer className="sz-colophon sz-colophon-hall" data-testid="wall-colophon" data-view={view}>
        {/* The horizon itself takes the drop; it stays where the room's horizon is, under the walk */}
        <span ref={edgeRef} className="sz-colophon-horizon" aria-hidden="true">
          <DropLine ref={line} testId="colophon-line" />
        </span>
        <div className="sz-colophon-label">
          {title}
          <p className="sz-colophon-note">
            {run}
            <span>共 {count} 张</span>
          </p>
          <p className="sz-colophon-note">
            {keeperName}
            {days}
          </p>
          {back}
        </div>
      </footer>
    );
  }

  return (
    <footer className="sz-colophon" data-testid="wall-colophon" data-view={view}>
      <span ref={edgeRef} className="sz-colophon-edge" onClick={(event) => dropAt(event.clientX)}>
        <DropLine ref={line} testId="colophon-line" />
      </span>
      {view === 'index' && (
        <>
          <FilmStrip items={items} />
          <Ruler times={times} />
        </>
      )}
      <div className="sz-colophon-end">
        {title}
        <p className="sz-colophon-note">
          {keeperName}
          {run}
          <span>
            共 {count} 张{view === 'index' && <span className="sr-only">，{span.replace(' — ', ' 至 ')}</span>}
          </span>
          {view === 'wall' && days}
        </p>
        {back}
      </div>
    </footer>
  );
}
