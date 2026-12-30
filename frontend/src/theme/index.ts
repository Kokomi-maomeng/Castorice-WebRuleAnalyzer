import { alpha, createTheme, darken, lighten } from "@mui/material/styles";
import { enUS, zhCN } from "@mui/material/locale";
import { themeColors, resolveColor, type ThemeColor } from "./colors";
import DialogMotion from "./DialogMotion";
import { checkboxIcon } from "./CheckboxIcon";

const smallFieldHeight = 40;

export function makeTheme(
  dark: boolean,
  reducedMotion = false,
  color?: ThemeColor,
  language: "zh-CN" | "en" = "zh-CN",
) {
  const family = themeColors[resolveColor(color)];
  const primary = dark ? family.dark : family.light;
  const secondary = dark ? family.secondaryDark : family.secondary;
  const error = dark ? "#ffb4ab" : "#b21f25";
  // Neutral fills distinguish unavailable actions even with a slate accent.
  const disabled = dark ? "#a3a8b0" : "#686d75";
  const disabledBackground = dark ? "#33353b" : "#eff0f2";
  const disabledOutline = dark ? "#777d87" : "#999fa8";
  const surface = dark ? darken(primary, 0.81) : lighten(primary, 0.97);
  const background = dark ? darken(primary, 0.91) : lighten(primary, 0.95);
  const paper = dark ? darken(primary, 0.85) : "#fff";
  const divider = dark ? alpha(primary, 0.19) : alpha(primary, 0.15);
  return createTheme(
    {
      transitions: {
        easing: {
          easeInOut: "cubic-bezier(0.2, 0, 0, 1)",
          easeOut: "cubic-bezier(0, 0, 0, 1)",
          easeIn: "cubic-bezier(0.3, 0, 1, 1)",
          sharp: "cubic-bezier(0.2, 0, 0, 1)",
        },
        duration: {
          shortest: reducedMotion ? 0 : 120,
          shorter: reducedMotion ? 0 : 160,
          short: reducedMotion ? 0 : 180,
          standard: reducedMotion ? 0 : 240,
          complex: reducedMotion ? 0 : 300,
          enteringScreen: reducedMotion ? 0 : 240,
          leavingScreen: reducedMotion ? 0 : 180,
        },
      },
      palette: {
        mode: dark ? "dark" : "light",
        primary: {
          main: primary,
          dark: darken(primary, dark ? 0.12 : 0.22),
          contrastText: dark ? darken(primary, 0.8) : "#fff",
        },
        secondary: {
          main: secondary,
          dark: darken(secondary, dark ? 0.12 : 0.22),
          contrastText: dark ? darken(secondary, 0.8) : "#fff",
        },
        text: {
          primary: dark ? "#f5f4f6" : "#201f23",
          secondary: dark ? "#c9c8cf" : "#53525b",
          disabled,
        },
        error: { main: error },
        success: { main: dark ? "#8bdbad" : "#246542" },
        info: { main: dark ? "#a6ceff" : "#225b91" },
        warning: { main: dark ? "#ffb86b" : "#974400" },
        background: {
          default: background,
          paper,
        },
        divider,
        action: {
          disabled,
          disabledBackground,
          hover: alpha(primary, dark ? 0.09 : 0.055),
          selected: alpha(primary, dark ? 0.17 : 0.11),
          focus: alpha(primary, 0.15),
        },
      },
      typography: {
        fontFamily: "var(--font-ui, system-ui, sans-serif)",
        h4: { fontWeight: 700 },
        h5: { fontWeight: 650 },
        h6: { fontWeight: 650 },
        button: { textTransform: "none", fontWeight: 600 },
        caption: { fontSize: "0.75rem", lineHeight: 1.5 },
        fontSize: 13,
      },
      shape: { borderRadius: 12 },
      components: {
        MuiCssBaseline: {
          styleOverrides: {
            ":root": {
              "--app-error": error,
              "--app-disabled-outline": disabledOutline,
              "--app-disabled-background": disabledBackground,
              "--app-primary": primary,
              "--app-on-primary": dark ? darken(primary, 0.8) : "#fff",
              "--app-find": dark
                ? darken(primary, 0.59)
                : lighten(primary, 0.76),
              "--app-divider": divider,
              "--app-scrollbar": alpha(primary, 0.38),
              "--app-surface": paper,
              "--app-background": background,
            },
            body: { accentColor: primary },
            "::selection": { backgroundColor: alpha(primary, 0.26) },
          },
        },
        MuiCheckbox: {
          defaultProps: {
            icon: checkboxIcon,
            checkedIcon: checkboxIcon,
            indeterminateIcon: checkboxIcon,
          },
          styleOverrides: {
            root: {
              "& .selection-icon g": { stroke: paper },
            },
          },
        },
        MuiInputBase: {
          styleOverrides: {
            input: {
              "&::placeholder": {
                color: dark ? "#b5b3bd" : "#64636b",
                opacity: 1,
              },
            },
          },
        },
        MuiTab: {
          styleOverrides: {
            root: { minHeight: 42, paddingBlock: 8, paddingInline: 14 },
          },
        },
        MuiTabs: { styleOverrides: { root: { minHeight: 42 } } },
        MuiButton: {
          defaultProps: { disableElevation: true },
          styleOverrides: {
            root: {
              borderRadius: 10,
              paddingInline: 14,
              "&.Mui-disabled": {
                color: disabled,
                backgroundColor: disabledBackground,
              },
              "&.MuiButton-outlined.Mui-disabled": {
                borderColor: disabledOutline,
                borderStyle: "dashed",
              },
            },
          },
        },
        MuiIconButton: {
          styleOverrides: {
            root: {
              "&.Mui-disabled": {
                color: disabled,
                backgroundColor: disabledBackground,
              },
            },
          },
        },
        MuiPaper: {
          defaultProps: { elevation: 0 },
          styleOverrides: {
            root: {
              "&.MuiDialog-paper, &.MuiPopover-paper, &.page-find-bar, .export-popover &":
                {
                  backgroundImage: "none",
                  backgroundColor: surface,
                },
            },
          },
        },
        MuiTextField: { defaultProps: { size: "small" } },
        MuiOutlinedInput: {
          styleOverrides: {
            root: {
              borderRadius: 12,
              "&.Mui-disabled": { backgroundColor: disabledBackground },
              "&.Mui-disabled .MuiOutlinedInput-notchedOutline": {
                borderStyle: "dashed",
                borderColor: disabledOutline,
              },
              "&.MuiInputBase-sizeSmall": { minHeight: smallFieldHeight },
            },
          },
        },
        MuiInputLabel: {
          styleOverrides: {
            root: {
              "&.MuiInputLabel-outlined.MuiInputLabel-sizeSmall:not(.MuiInputLabel-shrink)":
                {
                  transform: `translate(14px, calc(${smallFieldHeight / 2}px - .5lh)) scale(1)`,
                },
            },
          },
        },
        MuiDialog: {
          defaultProps: { slots: { transition: DialogMotion } },
          styleOverrides: {
            paper: {
              borderRadius: 10,
              "@container application (max-width: 560px) or (max-height: 560px)":
                {
                  margin: 8,
                  maxHeight: "calc(100% - 16px)",
                  "&.MuiDialog-paperFullWidth": { width: "calc(100% - 16px)" },
                },
            },
          },
        },
        MuiDialogContent: {
          styleOverrides: {
            root: {
              minWidth: 0,
              overflowWrap: "anywhere",
              "@container application (max-width: 560px)": {
                paddingInline: 12,
              },
            },
          },
        },
        MuiDialogActions: {
          defaultProps: { disableSpacing: true },
          styleOverrides: {
            root: {
              gap: 6,
              flexWrap: "wrap",
              "@container application (max-width: 360px)": { padding: 6 },
            },
          },
        },
        MuiAlert: {
          styleOverrides: {
            message: { minWidth: 0, overflowWrap: "anywhere" },
            root: {
              "@container application (max-width: 480px)": {
                flexWrap: "wrap",
                "& .MuiAlert-message": { flex: "1 1 100px" },
                "& .MuiAlert-action": { paddingBlock: 2 },
              },
            },
          },
        },
        MuiTooltip: {
          // Restoring keyboard focus after a dialog must not block the next click.
          defaultProps: { disableInteractive: true },
          styleOverrides: {
            tooltip: {
              fontFamily: "var(--font-ui)",
              fontSize: "0.8125rem",
              fontWeight: 500,
              color: dark ? "#201f23" : "#fff",
              backgroundColor: dark
                ? lighten(primary, 0.72)
                : darken(primary, 0.56),
              padding: "6px 10px",
              lineHeight: 1.5,
              borderRadius: 8,
              maxWidth: "min(340px, calc(var(--app-viewport-width) - 20px))",
              overflowWrap: "anywhere",
            },
          },
        },
        MuiMenu: {
          defaultProps: {
            transitionDuration: {
              enter: reducedMotion ? 0 : 165,
              exit: reducedMotion ? 0 : 135,
            },
          },
        },
        MuiPopover: {
          defaultProps: {
            transitionDuration: {
              enter: reducedMotion ? 0 : 165,
              exit: reducedMotion ? 0 : 135,
            },
          },
        },
        MuiSelect: {
          styleOverrides: {
            icon: {
              transition: reducedMotion
                ? "none"
                : "transform var(--motion-quick) var(--motion-ease)",
            },
          },
        },
        MuiMenuItem: {
          styleOverrides: {
            root: { whiteSpace: "normal", overflowWrap: "anywhere" },
          },
        },
        MuiTableCell: {
          styleOverrides: {
            head: { fontWeight: 650 },
            root: { borderColor: divider },
          },
        },
        MuiChip: {
          styleOverrides: {
            root: { fontSize: "0.75rem", minHeight: 24, maxWidth: "100%" },
          },
        },
      },
    },
    language === "en" ? enUS : zhCN,
  );
}
