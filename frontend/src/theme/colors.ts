import { tr, type MessageKey } from "../i18n";
// A stable swatch identifies each palette in both display modes.
function palette(
  label: MessageKey,
  light: string,
  dark: string,
  secondary: string,
  secondaryDark: string,
  swatch = light,
) {
  return {
    get label() {
      return tr(label);
    },
    light,
    dark,
    secondary,
    secondaryDark,
    swatch,
  };
}

export const themeColors = {
  violet: palette(
    "鸢尾紫",
    "#694c99",
    "#cdb5ff",
    "#287a69",
    "#8ed6c3",
    "#7357a3",
  ),
  blue: palette("海湾蓝", "#38618c", "#a3c9f5", "#67557a", "#d6bde9"),
  green: palette("青苔绿", "#42664f", "#a9d4b4", "#3c6471", "#a4d0de"),
  rose: palette("蔷薇红", "#88525f", "#f4b7c5", "#735b32", "#e1c18c"),
  amber: palette("琥珀金", "#7b5f21", "#ebc466", "#4a654b", "#b1ceae"),
  teal: palette("深海青", "#006a6a", "#4ddad9", "#4b607c", "#b3c8e8"),
  cyan: palette("冰川青", "#00677c", "#58d6f5", "#5a5d7e", "#c2c1e9"),
  indigo: palette("群青蓝", "#4b5f9e", "#b7c4ff", "#75546f", "#e3bad9"),
  coral: palette("珊瑚橙", "#9b442a", "#ffb59f", "#6c5d2f", "#d9c58d"),
  slate: palette("岩灰蓝", "#52606f", "#b9c8da", "#6d5a72", "#d8bfdc"),
};

export type ThemeColor = keyof typeof themeColors;

export function resolveColor(color?: string): ThemeColor {
  return color && Object.hasOwn(themeColors, color)
    ? (color as ThemeColor)
    : "violet";
}

export function initialAppearance() {
  const meta = document.querySelector<HTMLMetaElement>(
    'meta[name="color-scheme"]',
  );
  const mode = meta?.content;
  return {
    theme: mode === "dark" || mode === "light" ? mode : "system",
    theme_color: resolveColor(meta?.dataset.accent),
  } as const;
}
