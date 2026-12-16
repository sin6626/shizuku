import {
  ChevronDown,
  Columns,
  GalleryHorizontal,
  LayoutDashboard,
  type KubaiIconComponent,
} from 'kubai-icons-react/line';
import { useState } from 'react';

import { VIEW_MODES, type ViewMode } from '../lib/view-mode';
import { PHONE_QUERY, useMedia } from '../lib/use-media';
import { Icon } from './Icon';
import { Menu, MenuContent, MenuRadioGroup, MenuRadioItem, MenuTrigger } from './ui/menu';
import { Segmented } from './ui/segmented';

const VIEW_META: Record<
  ViewMode,
  { readonly label: string; readonly short: string; readonly icon: KubaiIconComponent }
> = {
  wall: { label: '蓝白显色', short: '拼墙', icon: LayoutDashboard },
  hall: { label: '瓷白展厅', short: '展厅', icon: GalleryHorizontal },
  index: { label: '图名索引', short: '索引', icon: Columns },
};

export interface ViewSwitchProps {
  readonly mode: ViewMode;
  readonly onChange: (next: ViewMode) => void;
  /** The newest pictures here; each way of hanging shows itself with them. */
  readonly thumbs: readonly string[];
}

const CELLS: Record<ViewMode, number> = { wall: 5, hall: 3, index: 1 };

/**
 * One way of hanging, drawn small with the wall's own newest pictures. Blue and white until it is the one on show,
 * as on the wall: a picture has its colour once it is in hand. Every cell is there before the pictures are, and a few
 * pictures repeat to fill them, so the switch never changes size.
 */
function ViewMini({ kind, thumbs }: { readonly kind: ViewMode; readonly thumbs: readonly string[] }) {
  const cells = Array.from({ length: CELLS[kind] }, (_, i) => thumbs[i % thumbs.length] as string | undefined);
  return (
    <span className="sz-mini" data-kind={kind} aria-hidden="true">
      {kind === 'index' && (
        <span className="sz-mini-titles">
          <i />
          <i />
          <i />
        </span>
      )}
      {cells.map((src, i) => (
        <span key={`${i}-${src}`} className="sz-mini-print sz-cyan">
          {src !== undefined && (
            <>
              <img src={src} alt="" draggable={false} className="sz-mono" />
              <img src={src} alt="" draggable={false} className="sz-mini-color" />
            </>
          )}
        </span>
      ))}
    </span>
  );
}

/**
 * Three ways to hang the same pictures: a segmented control whose thumb flows like a drop to the one chosen, on phones
 * a small pill that names the one on show.
 */
export function ViewSwitch({ mode, onChange, thumbs }: ViewSwitchProps) {
  const phone = useMedia(PHONE_QUERY);
  // The first pictures of the unsearched wall stay, so a search that finds two or none does not redraw the switch
  const [kept, setKept] = useState(thumbs);
  if (kept.length === 0 && thumbs.length > 0) {
    setKept(thumbs);
  }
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
      flow
      className="sz-views"
      options={VIEW_MODES.map((key) => ({
        value: key,
        ariaLabel: VIEW_META[key].label,
        testId: `view-mode-${key}`,
        tip: VIEW_META[key].label,
        label: <ViewMini kind={key} thumbs={kept} />,
      }))}
    />
  );
}
