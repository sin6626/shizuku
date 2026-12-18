import { useEffect, useRef, useState } from 'react';

import { useReducedMotionFlag } from '../lib/motion';
import { DropLine, type DropLineHandle } from './DropLine';

/** An answer quicker than this never shows the wait at all. */
const SHOW_AFTER_MS = 200;
/** One drop every two seconds: each has settled before the next gathers. */
const DROP_EVERY_MS = 2000;
/** Under reduced motion the line only takes the blue, a little more often. */
const TINT_EVERY_MS = 1400;

/**
 * The library's first wait: a short hairline in the middle of the main area takes a drop every two seconds until the
 * page has something to show, then fades. Nothing shows for an answer under 200ms. Leaving does not stop a drop that is
 * falling; the line fades with it.
 */
export function DropWait({ waiting }: { readonly waiting: boolean }) {
  const line = useRef<DropLineHandle>(null);
  const reduced = useReducedMotionFlag();
  const [shown, setShown] = useState(false);

  useEffect(() => {
    if (!waiting) {
      setShown(false);
      return;
    }
    const timer = window.setTimeout(() => setShown(true), SHOW_AFTER_MS);
    return () => window.clearTimeout(timer);
  }, [waiting]);

  useEffect(() => {
    if (!shown) {
      return;
    }
    let timer = 0;
    const fall = () => {
      line.current?.drop(0.5);
      timer = window.setTimeout(fall, reduced ? TINT_EVERY_MS : DROP_EVERY_MS);
    };
    fall();
    return () => window.clearTimeout(timer);
  }, [reduced, shown]);

  return (
    <div className="sz-drop-wait" data-testid="library-drop-wait" data-shown={shown}>
      <DropLine ref={line} />
      <span role="status" className="sr-only">
        {shown ? '正在打开私库' : ''}
      </span>
    </div>
  );
}
