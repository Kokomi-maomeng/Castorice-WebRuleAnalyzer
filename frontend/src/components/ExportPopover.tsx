import { tr } from "../i18n";
import { useEffect, useRef, type ReactNode } from "react";
import {
  Box,
  Button,
  IconButton,
  Paper,
  Popper,
  Stack,
  Typography,
} from "@mui/material";
import CloseRounded from "@mui/icons-material/CloseRounded";
import {
  CheckSources,
  DownloadMissing,
  SourceButton,
  SourceProblem,
  SourceProgress,
} from "./RuleSourceControls";
import type { RuleUpdates } from "../hooks/useRuleUpdates";
import type { RuleSource } from "../types";
import { calendarDay, tipText } from "../utils/format";

export interface ExportMenu {
  kind: "clash" | "domains" | "library";
  anchor: HTMLElement;
}

const position = { strategy: "fixed" as const };
const offsets = [
  { name: "offset", options: { offset: [0, 6] } },
  {
    name: "preventOverflow",
    options: { padding: 8, altBoundary: false, altAxis: true, tether: false },
  },
  { name: "flip", options: { padding: 8, altBoundary: false } },
];

// Stay inside the dialog's focus boundary without adding height to the settings.
export default function ExportPopover({
  menu,
  onClose,
  children,
}: {
  menu: ExportMenu;
  onClose: () => void;
  children: ReactNode;
}) {
  const card = useRef<HTMLDivElement>(null);
  const library = menu.kind === "library";
  useEffect(() => {
    const root = card.current;
    if (!root) return;
    function dismissOutside(event: Event) {
      const target = event.target;
      if (
        target instanceof Node &&
        !root?.contains(target) &&
        !menu.anchor.contains(target)
      )
        onClose();
    }
    const target = root.querySelector<HTMLElement>("input,button[aria-label]");
    target?.focus({ preventScroll: true });
    document.addEventListener("pointerdown", dismissOutside, true);
    return () => {
      document.removeEventListener("pointerdown", dismissOutside, true);
    };
  }, [menu, onClose]);
  return (
    <Popper
      open
      disablePortal
      role="presentation"
      // Measure the stationary wrapper, never the button while its press animation is settling.
      anchorEl={
        library
          ? menu.anchor.parentElement
          : (menu.anchor.closest<HTMLElement>(".segmented-control") ??
            menu.anchor)
      }
      className="export-popover"
      placement={menu.kind === "clash" ? "bottom-start" : "bottom-end"}
      modifiers={offsets}
      popperOptions={position}
    >
      <Paper
        ref={card}
        onBlur={(event) => {
          // Clicking a label can move focus to the enclosing dialog before
          // the browser dispatches its click to the checkbox.
          const next = event.relatedTarget;
          if (
            next instanceof HTMLElement &&
            !event.currentTarget.contains(next) &&
            !menu.anchor.contains(next) &&
            !next.contains(event.currentTarget)
          )
            onClose();
        }}
        elevation={6}
        role="region"
        id={library ? "export-downloads" : menu.kind + "-options"}
        aria-label={
          library
            ? tr("规则库下载")
            : menu.kind === "domains"
              ? tr("纯域名输出选项")
              : tr("Clash 输出选项")
        }
        sx={{ border: 1, borderColor: "divider", p: library ? 0 : 0.75 }}
      >
        {children}
      </Paper>
    </Popper>
  );
}

export function RuleDownloads({
  sources,
  loading,
  error,
  updates,
  onRetry,
  onClose,
}: {
  sources: RuleSource[];
  loading: boolean;
  error: string;
  updates: RuleUpdates;
  onRetry: () => void;
  onClose: () => void;
}) {
  const close = useRef<HTMLButtonElement>(null);
  function keepFocus() {
    close.current?.focus({ preventScroll: true });
  }
  return (
    <Box>
      <Stack
        direction="row"
        sx={{
          alignItems: "center",
          gap: 0.5,
          position: "sticky",
          top: 0,
          zIndex: 1,
          bgcolor: "background.paper",
          px: 1.5,
          py: 1,
          minHeight: 48,
        }}
      >
        <SourceProgress updates={updates} />
        <Typography component="h3" variant="subtitle2" sx={{ mr: "auto" }}>
          {tr("开源规则库")}
        </Typography>
        <DownloadMissing updates={updates} beforeStart={keepFocus} />
        <CheckSources updates={updates} />
        <IconButton
          size="small"
          ref={close}
          aria-label={tr("关闭规则库下载")}
          onClick={onClose}
        >
          <CloseRounded fontSize="small" />
        </IconButton>
      </Stack>
      <Box sx={{ px: 1.5, pb: 0.5 }}>
        {loading && !sources.length && (
          <Typography variant="body2">{tr("正在读取规则库…")}</Typography>
        )}
        {!loading && (error || !sources.length) && (
          <Box>
            <Typography color="error" variant="body2" role="alert">
              {tipText(error || tr("暂无可用的规则库"))}
            </Typography>
            <Button disabled={!!updates.active} size="small" onClick={onRetry}>
              {tr("重试")}
            </Button>
          </Box>
        )}
        {sources.map((source) => (
          <Stack
            key={source.id}
            direction="row"
            sx={{
              borderTop: 1,
              borderColor: "divider",
              py: 1,
              alignItems: "center",
              gap: 1,
              minHeight: 58,
            }}
          >
            <Box sx={{ minWidth: 0, flex: 1 }}>
              <Stack direction="row" sx={{ alignItems: "center", gap: 0.5 }}>
                <Typography variant="body2" sx={{ fontWeight: 600 }}>
                  {source.name || source.id}
                </Typography>
                <SourceProblem source={source} updates={updates} />
              </Stack>
              <Typography variant="caption" color="text.secondary">
                {source.category_count
                  ? tr("{0} 个分类", source.category_count)
                  : tr("未下载")}
                {source.archived_on &&
                  " · " + calendarDay(source.archived_on) + tr(" 停止维护")}
              </Typography>
            </Box>
            <SourceButton
              source={source}
              updates={updates}
              beforeStart={keepFocus}
            />
          </Stack>
        ))}
      </Box>
    </Box>
  );
}
