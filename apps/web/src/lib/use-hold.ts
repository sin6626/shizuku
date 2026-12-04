import { useEffect, useRef, type MouseEvent, type PointerEvent } from 'react';

const HOLD_MS = 420;
const SLOP_PX = 10;

/** Press and hold on a touch screen. The tap that ends a hold is not a tap: ask `consume` before acting on a click. */
export function useHold(onHold: () => void) {
  const timer = useRef(0);
  const from = useRef({ x: 0, y: 0 });
  const held = useRef(false);
  const stop = () => window.clearTimeout(timer.current);
  useEffect(() => stop, []);

  return {
    consume: () => {
      const was = held.current;
      held.current = false;
      return was;
    },
    props: {
      onPointerDown: (event: PointerEvent) => {
        held.current = false;
        if (event.pointerType === 'mouse' || !event.isPrimary) {
          return;
        }
        from.current = { x: event.clientX, y: event.clientY };
        timer.current = window.setTimeout(() => {
          held.current = true;
          onHold();
        }, HOLD_MS);
      },
      onPointerMove: (event: PointerEvent) => {
        if (Math.hypot(event.clientX - from.current.x, event.clientY - from.current.y) > SLOP_PX) {
          stop();
        }
      },
      onPointerUp: stop,
      onPointerCancel: stop,
      // Android answers the same hold with the link menu.
      onContextMenu: (event: MouseEvent) => {
        if ((event.nativeEvent as globalThis.PointerEvent).pointerType === 'touch') {
          event.preventDefault();
        }
      },
    },
  };
}
