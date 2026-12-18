import { Toggle } from '@base-ui/react/toggle';
import { ToggleGroup } from '@base-ui/react/toggle-group';
import { useAnimate } from 'motion/react';
import { useLayoutEffect, useRef, type ReactNode } from 'react';

import { SPRINGS, springOrFade, useReducedMotionFlag } from '../../lib/motion';
import { Tip } from './tooltip';

export interface SegmentOption<T extends string> {
  readonly value: T;
  readonly label: ReactNode;
  /** For icon-only segments. */
  readonly ariaLabel?: string;
  readonly testId?: string;
  /** Hover and focus label, for icon-only segments. */
  readonly tip?: string;
}

export interface SegmentedProps<T extends string> {
  readonly value: T;
  readonly onChange: (next: T) => void;
  readonly options: readonly SegmentOption<T>[];
  readonly label: string;
  readonly className?: string;
  readonly size?: 'sm' | 'md';
  readonly iconOnly?: boolean;
  /** The thumb pinches and stretches like a drop of water on its way, and settles round. */
  readonly flow?: boolean;
}

/**
 * One choice out of a few, each a real `aria-pressed` button. The group owns one thumb and moves it only along its own
 * row: its left edge and width come from the chosen segment's place inside the group, its height and depth from CSS,
 * so nothing that moves the page around the control (a banner above it, a section that loads late) can carry it up or
 * down. A choice someone makes slides it there; resizing or a first paint puts it there at once.
 */
export function Segmented<T extends string>({
  value,
  onChange,
  options,
  label,
  className = '',
  size = 'md',
  iconOnly = false,
  flow = false,
}: SegmentedProps<T>) {
  const groupRef = useRef<HTMLDivElement>(null);
  const [thumbRef, animate] = useAnimate<HTMLSpanElement>();
  const reduced = useReducedMotionFlag();
  const placedRef = useRef(false);
  /** Only a choice someone makes sets the thumb flowing. */
  const pickedRef = useRef(false);
  const placeRef = useRef<(slide: boolean) => void>(() => undefined);

  useLayoutEffect(() => {
    const group = groupRef.current!;
    const thumb = thumbRef.current!;
    placeRef.current = (slide: boolean) => {
      const on = group.querySelector<HTMLElement>('.sz-seg-item[aria-pressed="true"]');
      if (!on) {
        thumb.style.visibility = 'hidden';
        return;
      }
      // A line under a word stands in from the word's edges by the group's --seg-inset
      const inset = parseFloat(getComputedStyle(group).getPropertyValue('--seg-inset')) || 0;
      thumb.style.visibility = '';
      thumb.style.setProperty('--seg-top', `${on.offsetTop}px`);
      thumb.style.setProperty('--seg-h', `${on.offsetHeight}px`);
      const to = { x: on.offsetLeft + inset, width: Math.max(0, on.offsetWidth - 2 * inset) };
      if (!slide) {
        void animate(thumb, to, { duration: 0 });
        return;
      }
      const flowing = flow && pickedRef.current && !reduced;
      void animate(
        thumb,
        flowing ? { ...to, scaleY: [1, 0.72, 1] } : to,
        flowing
          ? { ...SPRINGS.drop, scaleY: { duration: 0.36, times: [0, 0.4, 1], ease: [0.3, 0.1, 0.2, 1] } }
          : springOrFade(SPRINGS.pill, reduced),
      );
    };
    placeRef.current(placedRef.current);
    placedRef.current = true;
  }, [value, flow, reduced, animate, thumbRef]);

  // Fonts arriving or the window changing width move the segments: the thumb follows at once, without a slide
  useLayoutEffect(() => {
    const resized = new ResizeObserver(() => placeRef.current(false));
    resized.observe(groupRef.current!);
    return () => resized.disconnect();
  }, []);

  return (
    <ToggleGroup
      ref={groupRef}
      value={[value]}
      onValueChange={(next) => {
        const picked = next[0] as T | undefined;
        if (picked !== undefined && picked !== value) {
          pickedRef.current = true;
          onChange(picked);
        }
      }}
      aria-label={label}
      className={`sz-seg ${className}`}
      data-size={size}
      data-icons={iconOnly || undefined}
    >
      <span ref={thumbRef} aria-hidden="true" className="sz-seg-thumb" />
      {options.map((option) => {
        const toggle = (
          <Toggle
            key={option.value}
            value={option.value}
            aria-label={option.ariaLabel}
            data-testid={option.testId}
            className="sz-seg-item"
          >
            <span className="sz-seg-label">{option.label}</span>
          </Toggle>
        );
        return option.tip ? (
          <Tip key={option.value} label={option.tip}>
            {toggle}
          </Tip>
        ) : (
          toggle
        );
      })}
    </ToggleGroup>
  );
}
