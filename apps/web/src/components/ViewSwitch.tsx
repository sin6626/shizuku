import {
  ChevronDown,
  Columns3,
  GalleryHorizontal,
  LayoutDashboard,
  type LucideIcon,
} from 'lucide-react';

import { VIEW_MODES, type ViewMode } from '../lib/view-mode';
import { PHONE_QUERY, useMedia } from '../lib/use-media';
import { Icon } from './Icon';
import { Menu, MenuContent, MenuRadioGroup, MenuRadioItem, MenuTrigger } from './ui/menu';
import { Segmented } from './ui/segmented';

const VIEW_META: Record<
  ViewMode,
  { readonly label: string; readonly short: string; readonly icon: LucideIcon }
> = {
  wall: { label: '蓝白显色', short: '拼墙', icon: LayoutDashboard },
  hall: { label: '瓷白展厅', short: '展厅', icon: GalleryHorizontal },
  index: { label: '图名索引', short: '索引', icon: Columns3 },
};

export interface ViewSwitchProps {
  readonly mode: ViewMode;
  readonly onChange: (next: ViewMode) => void;
}

/** Three ways to hang the same pictures: a gliding segmented control, on phones a small pill that names the one on show. */
export function ViewSwitch({ mode, onChange }: ViewSwitchProps) {
  const phone = useMedia(PHONE_QUERY);
  if (phone) {
    return (
      <Menu>
        <MenuTrigger
          aria-label={`展陈方式：${VIEW_META[mode].label}`}
          data-testid="view-mode-select"
          className="sz-view-pick"
        >
          <Icon icon={VIEW_META[mode].icon} />
          <span>{VIEW_META[mode].short}</span>
          <ChevronDown aria-hidden="true" size={14} strokeWidth={1.75} />
        </MenuTrigger>
        <MenuContent aria-label="展陈方式" className="w-[200px]">
          <MenuRadioGroup value={mode}>
            {VIEW_MODES.map((key) => (
              <MenuRadioItem
                key={key}
                value={key}
                closeOnClick
                data-testid={`view-mode-option-${key}`}
                onClick={() => onChange(key)}
              >
                <span className="sz-menu-glyph">
                  <Icon icon={VIEW_META[key].icon} />
                </span>
                {VIEW_META[key].label}
              </MenuRadioItem>
            ))}
          </MenuRadioGroup>
        </MenuContent>
      </Menu>
    );
  }
  return (
    <Segmented
      label="展陈方式"
      value={mode}
      onChange={onChange}
      iconOnly
      className="sz-views"
      options={VIEW_MODES.map((key) => ({
        value: key,
        ariaLabel: VIEW_META[key].label,
        testId: `view-mode-${key}`,
        tip: VIEW_META[key].label,
        label: <Icon icon={VIEW_META[key].icon} />,
      }))}
    />
  );
}
