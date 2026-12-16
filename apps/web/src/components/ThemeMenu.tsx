import { Monitor, Moon, Sun, type KubaiIconComponent } from 'kubai-icons-react/line';

import { THEME_PREFERENCES, systemTheme, useTheme, type ThemePreference } from '../lib/theme';
import { Icon } from './Icon';
import { Menu, MenuContent, MenuRadioGroup, MenuRadioItem, MenuTrigger } from './ui/menu';
import { Tip } from './ui/tooltip';

export const THEME_META: Record<ThemePreference, { readonly label: string; readonly icon: KubaiIconComponent }> = {
  system: { label: '跟随系统', icon: Monitor },
  light: { label: '浅色', icon: Sun },
  dark: { label: '深色', icon: Moon },
};

/** The library's quick switch: three choices from one small icon at the foot of the sidebar. */
export function ThemeMenu() {
  const { preference, setPreference } = useTheme();
  return (
    <Menu>
      <Tip label={`外观：${THEME_META[preference].label}`} side="right">
        <MenuTrigger aria-label="外观" data-testid="theme-menu-trigger" className="sz-icon-btn">
          <Icon icon={THEME_META[preference].icon} />
        </MenuTrigger>
      </Tip>
      <MenuContent aria-label="外观" side="top" align="end" className="w-[176px]">
        <MenuRadioGroup value={preference}>
          {THEME_PREFERENCES.map((key) => (
            <MenuRadioItem
              key={key}
              value={key}
              closeOnClick
              data-testid={`theme-option-${key}`}
              onClick={() => setPreference(key)}
            >
              <span className="sz-menu-glyph">
                <Icon icon={THEME_META[key].icon} />
              </span>
              {THEME_META[key].label}
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </MenuContent>
    </Menu>
  );
}

/**
 * The public wall's switch: one icon that turns the room the other way. Turning back to what the
 * system shows goes back to following the system, so visitors never get stuck on a choice.
 */
export function ThemeToggle() {
  const { theme, setPreference } = useTheme();
  const next = theme === 'dark' ? 'light' : 'dark';
  const label = next === 'dark' ? '换成深色' : '换成浅色';
  return (
    <Tip label={label}>
      <button
        type="button"
        onClick={() => setPreference(next === systemTheme() ? 'system' : next)}
        aria-label={label}
        data-testid="theme-toggle"
        className="sz-icon-btn"
      >
        <Icon icon={theme === 'dark' ? Sun : Moon} />
      </button>
    </Tip>
  );
}
