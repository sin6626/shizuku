import { Toggle } from '@base-ui/react/toggle';
import { ToggleGroup } from '@base-ui/react/toggle-group';
import { useId, useState, type ReactNode } from 'react';

import { Glide } from './glide';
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
 * One choice out of a few. The white thumb glides to the chosen one (leading edge first, the
 * spring stretches it a touch) and each segment stays a real `aria-pressed` button.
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
  const id = useId();
  // The first render places the thumb; only a choice someone makes sets it flowing.
  const [chosen, setChosen] = useState(false);
  return (
    <ToggleGroup
      value={[value]}
      onValueChange={(next) => {
        const picked = next[0] as T | undefined;
        if (picked !== undefined && picked !== value) {
          setChosen(true);
          onChange(picked);
        }
      }}
      aria-label={label}
      className={`sz-seg ${className}`}
      data-size={size}
      data-icons={iconOnly || undefined}
    >
      {options.map((option) => {
        const toggle = (
          <Toggle
            key={option.value}
            value={option.value}
            aria-label={option.ariaLabel}
            data-testid={option.testId}
            className="sz-seg-item"
          >
            {option.value === value && (
              <Glide layoutId={`sz-seg-${id}`} className="sz-seg-thumb" drop={flow && chosen} />
            )}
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
