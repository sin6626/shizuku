import type { MouseEvent } from 'react';
import { useNavigate } from 'react-router';

import { turnPage, type TurnDirection } from './page-turn';

/** A link that turns the page between the wall and the library; modified clicks keep the browser's own behaviour. */
export function useTurnLink(to: string, direction: TurnDirection) {
  const navigate = useNavigate();
  return (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      return;
    }
    event.preventDefault();
    turnPage(() => void navigate(to), direction, event.currentTarget);
  };
}
