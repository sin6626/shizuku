import { ChevronDown } from 'kubai-icons-react/line';

import { VIEW_MODES, type ViewMode } from '../lib/view-mode';
import { PHONE_QUERY, useMedia } from '../lib/use-media';
import { Icon } from './Icon';
import { Menu, MenuContent, MenuRadioGroup, MenuRadioItem, MenuTrigger } from './ui/menu';
import { Segmented } from './ui/segmented';

/** Each way of hanging, named in full and in the one character the switch says it with. */
const VIEW_META: Record<ViewMode, { readonly label: string; readonly word: string }> = {
  wall: { label: '蓝白显色', word: '墙' },
  hall: { label: '瓷白展厅', word: '廊' },
  index: { label: '图名索引', word: '目' },
};

export interface ViewSwitchProps {
  readonly mode: ViewMode;
  readonly onChange: (next: ViewMode) => void;
}

/**
 * Three ways to hang the same pictures, said in one word each: 墙 · 廊 · 目. A thin line of water under the one on
 * show flows to the next like a drop. On phones, a small button names the one on show and opens the three.
 */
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
          <span className="sz-view-word">{VIEW_META[mode].word}</span>
          <Icon icon={ChevronDown} size={14} strokeWidth={1.75} />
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
                <span className="sz-menu-glyph sz-view-word">{VIEW_META[key].word}</span>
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
      flow
      className="sz-views"
      options={VIEW_MODES.map((key) => ({
        value: key,
        ariaLabel: VIEW_META[key].label,
        testId: `view-mode-${key}`,
        tip: VIEW_META[key].label,
        label: VIEW_META[key].word,
      }))}
    />
  );
}
