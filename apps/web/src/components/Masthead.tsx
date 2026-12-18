import type { PublicMediaDTO, PublicOwnerDTO } from '@shizuku/shared';
import { useState } from 'react';

import { ColophonLine } from './ColophonLine';
import { DropNo, formatDropDate } from './DropNo';
import { Saying } from './Saying';

const MET = 'shizuku:met';

function readMet(): boolean {
  try {
    return sessionStorage.getItem(MET) === '1';
  } catch {
    return false;
  }
}

/**
 * The top of the whole wall when there are no collections to name: who keeps it, the saying set as the wall's title,
 * and how far it has come. It scrolls away under the top bar, which keeps only its hairline. The face is blue and white
 * like the pictures until a pointer meets it; then it stays in colour for the rest of this tab's session.
 */
export function Masthead({
  count,
  owner,
  newest,
}: {
  readonly count: number;
  readonly owner: PublicOwnerDTO;
  /** When the newest drop was kept; null while the wall is empty. */
  readonly newest: number | null;
}) {
  const [met, setMet] = useState(readMet);
  const meet = () => {
    if (met) return;
    setMet(true);
    try {
      sessionStorage.setItem(MET, '1');
    } catch (error) {
      console.warn('[shizuku] the face stays in colour only until this page is left', error);
    }
  };

  return (
    <header className="sz-masthead" data-testid="public-me" data-met={met} onPointerEnter={meet}>
      {(owner.avatarUrl !== null || owner.name !== null) && (
        <p className="sz-me-by">
          {owner.avatarUrl !== null && (
            <span className="sz-me-face sz-cyan">
              <img className="sz-mono" src={owner.avatarUrl} alt="" draggable={false} />
              <img className="sz-color" src={owner.avatarUrl} alt="" draggable={false} />
            </span>
          )}
          {owner.name !== null && <b>{owner.name}</b>}
        </p>
      )}
      <h1 className="sz-me-title">
        <Saying />
      </h1>
      <p className="sz-me-data">
        <DropNo n={count} from={1} said={`已攒 ${count} 滴`} />
        {newest !== null && <span className="sz-no">{formatDropDate(newest)}</span>}
      </p>
    </header>
  );
}

/**
 * The last page of a wall, once every picture is in: the saying's second half, said at last, and a colophon line with
 * who kept it, the run of drops and the days they span.
 */
export function Colophon({
  items,
  keeper,
}: {
  readonly items: readonly PublicMediaDTO[];
  readonly keeper: string | null;
}) {
  const days = items.map((item) => item.createdAt);
  const [first, last] = [formatDropDate(Math.min(...days)), formatDropDate(Math.max(...days))];
  return (
    <footer className="sz-colophon" data-testid="wall-colophon">
      <ColophonLine />
      <p className="sz-colophon-title">汇成一墙</p>
      <p className="sz-colophon-note">
        {keeper !== null && <span>{keeper} 攒</span>}
        <DropNo n={items.length} from={1} said={`共 ${items.length} 滴`} />
        <span className="sz-no">{first === last ? first : `${first} — ${last}`}</span>
      </p>
    </footer>
  );
}
