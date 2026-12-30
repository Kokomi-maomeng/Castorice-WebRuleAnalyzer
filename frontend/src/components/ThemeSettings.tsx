import { tr } from "../i18n";
import { useId, type CSSProperties } from "react";
import {
  CheckRounded,
  ContrastRounded,
  DarkModeOutlined,
  DesktopWindowsOutlined,
  LightModeOutlined,
  PaletteOutlined,
} from "@mui/icons-material";
import SettingsSection from "./SettingsSection";
import { themeColors, type ThemeColor } from "../theme/colors";
import type { Settings } from "../types";

const modes = {
  light: {
    get label() {
      return tr("浅色");
    },
    Icon: LightModeOutlined,
  },
  dark: {
    get label() {
      return tr("深色");
    },
    Icon: DarkModeOutlined,
  },
  system: {
    get label() {
      return tr("跟随系统");
    },
    Icon: DesktopWindowsOutlined,
  },
};

export type Appearance = { theme: Settings["theme"]; theme_color: ThemeColor };

export function appearanceName(value: Appearance) {
  return (
    modes[value.theme].label + " · " + themeColors[value.theme_color].label
  );
}

export function ColorDot({ color }: { color: ThemeColor }) {
  return (
    <span
      className="theme-dot"
      style={{ backgroundColor: themeColors[color].swatch }}
    />
  );
}

type Disclosure = { expanded: boolean; onToggle: () => void };
export default function ThemeSettings({
  display,
  colors,
  value,
  onChange,
}: {
  value: Appearance;
  display: Disclosure;
  colors: Disclosure;
  onChange: (value: Appearance) => void;
}) {
  const id = useId();
  const family = themeColors[value.theme_color];
  return (
    <>
      <SettingsSection
        title={tr("显示模式")}
        summary={modes[value.theme].label}
        icon={<ContrastRounded />}
        {...display}
      >
        <div
          className="theme-modes"
          role="radiogroup"
          aria-label={tr("显示模式")}
          style={
            {
              "--preview-light-color": family.light,
              "--preview-dark-color": family.dark,
            } as CSSProperties
          }
        >
          {(Object.keys(modes) as Settings["theme"][]).map((theme) => {
            const { label, Icon } = modes[theme];
            return (
              <label
                className="theme-option"
                key={theme}
                data-checked={theme === value.theme}
              >
                <input
                  type="radio"
                  name={id + "-mode"}
                  checked={theme === value.theme}
                  onChange={() => onChange({ ...value, theme })}
                />
                <span
                  className={`theme-preview preview-${theme}`}
                  aria-hidden="true"
                >
                  <i />
                  <i />
                  <i />
                </span>
                <span className="theme-mode-name">
                  <Icon />
                  {label}
                </span>
              </label>
            );
          })}
        </div>
      </SettingsSection>
      <SettingsSection
        title={tr("主题色彩")}
        summary={family.label}
        icon={<PaletteOutlined />}
        trailing={<ColorDot color={value.theme_color} />}
        {...colors}
      >
        <div
          className="theme-colors"
          role="radiogroup"
          aria-label={tr("主题色彩")}
        >
          {(Object.keys(themeColors) as ThemeColor[]).map((color) => {
            const { label, swatch } = themeColors[color];
            const checked = value.theme_color === color;
            return (
              <label
                key={color}
                className="theme-option"
                data-checked={checked}
              >
                <input
                  type="radio"
                  name={id + "-color"}
                  checked={checked}
                  onChange={() => onChange({ ...value, theme_color: color })}
                />
                <span
                  className="theme-swatch"
                  style={{ backgroundColor: swatch }}
                >
                  {checked && <CheckRounded fontSize="small" />}
                </span>
                {label}
              </label>
            );
          })}
        </div>
      </SettingsSection>
    </>
  );
}
