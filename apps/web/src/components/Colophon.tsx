import type { PublicMediaDTO } from '@shizuku/shared';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';

import { MAX_FRAMES, rulerMarks, sampleEvenly } from '../lib/colophon';
import { useReducedMotionFlag } from '../lib/motion';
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
          <img className="sz-mono" src={item.thumbUrl} alt="" loading="lazy" draggable={false} />
          <img className="sz-color" src={item.thumbUrl} alt="" loading="lazy" draggable={false} />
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
 * The last page of a wall, once every picture is in: the whole wall on one strip of film, the days it took on a ruler,
 * then Fin., who kept it, the run of drops and how many, and the way back to the top. The hairline across the top is
 * quiet; pressed, it takes a drop where it was pressed, and pressing Fin. drops one over it.
 */
export function Colophon({
  items,
  keeper,
}: {
  readonly items: readonly PublicMediaDTO[];
  readonly keeper: string | null;
}) {
  const line = useRef<DropLineHandle>(null);
  const edgeRef = useRef<HTMLSpanElement>(null);
  const reduced = useReducedMotionFlag();
  const times = useMemo(() => items.map((item) => item.createdAt), [items]);
  const count = items.length;
  const [first, last] = [formatDropDate(Math.min(...times)), formatDropDate(Math.max(...times))];

  /** Drops onto the line above the given point on the screen. */
  const dropAbove = (x: number) => {
    const edge = edgeRef.current!.getBoundingClientRect();
    line.current?.drop((x - edge.left) / edge.width);
  };

  return (
    <footer className="sz-colophon" data-testid="wall-colophon">
      <span ref={edgeRef} className="sz-colophon-edge" onClick={(event) => dropAbove(event.clientX)}>
        <DropLine ref={line} testId="colophon-line" />
      </span>
      <FilmStrip items={items} />
      <Ruler times={times} />
      <div className="sz-colophon-end">
        <p
          className="sz-colophon-title"
          onClick={(event) => {
            const title = event.currentTarget.getBoundingClientRect();
            dropAbove(title.left + title.width / 2);
          }}
        >
          Fin.
        </p>
        <p className="sz-colophon-note">
          {keeper !== null && <span className="sz-colophon-keeper">{keeper}</span>}
          <DropNo
            n={count}
            from={1}
            said={count === 1 ? '第 1 张' : `第 1 至 ${count} 张`}
            testId="colophon-run"
          />
          <span>
            共 {count} 张<span className="sr-only">，{first === last ? first : `${first} 至 ${last}`}</span>
          </span>
        </p>
        <button
          type="button"
          className="sz-colophon-up"
          data-testid="colophon-back-to-top"
          onClick={(event) => {
            const behavior = reduced ? 'auto' : 'smooth';
            // The hall walks sideways in itself: its top is where it starts, on the left
            const hall = event.currentTarget.closest('.sz-hall');
            if (hall) {
              hall.scrollTo({ left: 0, behavior });
            } else {
              window.scrollTo({ top: 0, behavior });
            }
          }}
        >
          <span aria-hidden="true">↑</span>
          回到顶部
        </button>
      </div>
    </footer>
  );
}
