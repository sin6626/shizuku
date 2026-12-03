import { Columns3, GalleryHorizontal, LayoutDashboard, type LucideIcon } from 'lucide-react';

import { VIEW_MODES, parseViewMode, type ViewMode } from '../lib/view-mode';
import { Icon } from './Icon';

const VIEW_META: Record<ViewMode, { readonly label: string; readonly icon: LucideIcon }> = {
  wall: { label: '蓝白显色', icon: LayoutDashboard },
  hall: { label: '瓷白展厅', icon: GalleryHorizontal },
  index: { label: '蓝墨索引', icon: Columns3 },
};

export interface ViewSwitchProps {
  readonly mode: ViewMode;
  readonly onChange: (next: ViewMode) => void;
}

/** Three ways to hang the same pictures. Phones get the system picker behind one icon. */
export function ViewSwitch({ mode, onChange }: ViewSwitchProps) {
  return (
    <>
      <div role="group" aria-label="展陈方式" className="sz-views">
        {VIEW_MODES.map((key) => (
          <button
            key={key}
            type="button"
            aria-pressed={mode === key}
            aria-label={VIEW_META[key].label}
            title={VIEW_META[key].label}
            data-testid={`view-mode-${key}`}
            onClick={() => onChange(key)}
            className="sz-icon-btn"
          >
            <Icon icon={VIEW_META[key].icon} />
          </button>
        ))}
      </div>
      <label className="sz-icon-btn sz-views-mobile">
        <Icon icon={VIEW_META[mode].icon} />
        <select
          aria-label="展陈方式"
          data-testid="view-mode-select"
          value={mode}
          onChange={(event) => onChange(parseViewMode(event.target.value))}
        >
          {VIEW_MODES.map((key) => (
            <option key={key} value={key}>
              {VIEW_META[key].label}
            </option>
          ))}
        </select>
      </label>
    </>
  );
}
