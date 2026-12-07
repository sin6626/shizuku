import { Switch as BaseSwitch } from '@base-ui/react/switch';

export interface SwitchProps {
  readonly checked: boolean;
  readonly onCheckedChange: (next: boolean) => void;
  readonly disabled?: boolean;
  readonly label: string;
  readonly testId?: string;
}

/** A clear-water track; the thumb springs across and the track fills with blue behind it. */
export function Switch({ checked, onCheckedChange, disabled, label, testId }: SwitchProps) {
  return (
    <BaseSwitch.Root
      checked={checked}
      onCheckedChange={(next) => onCheckedChange(next)}
      disabled={disabled}
      aria-label={label}
      data-testid={testId}
      className="sz-switch"
    >
      <BaseSwitch.Thumb className="sz-switch-thumb" />
    </BaseSwitch.Root>
  );
}
