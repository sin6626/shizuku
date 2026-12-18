import type { PublicOwnerDTO } from '@shizuku/shared';
import { useState } from 'react';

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
