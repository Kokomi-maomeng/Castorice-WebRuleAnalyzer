import { tr } from "../i18n";
import { useState } from "react";
import { Button, IconButton, LinearProgress, Tooltip } from "@mui/material";
import { ErrorOutlineRounded, RefreshRounded } from "@mui/icons-material";
import type { RuleSource } from "../types";
import { sourceAction, type RuleUpdates } from "../hooks/useRuleUpdates";
import { tipText } from "../utils/format";

export function SourceProgress({ updates }: { updates: RuleUpdates }) {
  if (!updates.active) return null;
  return (
    <LinearProgress
      aria-label={
        updates.checking ? tr("正在检查规则库更新") : tr("正在下载规则库")
      }
      sx={{ position: "absolute", inset: "0 0 auto", height: 3, zIndex: 1 }}
    />
  );
}

export function DownloadMissing({
  reserve,
  updates,
  disabled,
  beforeStart,
}: {
  updates: RuleUpdates;
  disabled?: boolean;
  beforeStart?: () => void;
  reserve?: boolean;
}) {
  if (!updates.missing.length && !reserve) return null;
  return (
    <Button
      size="small"
      sx={{
        visibility: updates.missing.length ? "visible" : "hidden",
        minWidth: 0,
        px: 1,
        whiteSpace: "nowrap",
      }}
      disabled={disabled || !!updates.active}
      onClick={() => {
        beforeStart?.();
        void updates.download(updates.missing);
      }}
    >
      {tr("全部下载")}
    </Button>
  );
}

export function CheckSources({
  updates,
  disabled,
}: {
  updates: RuleUpdates;
  disabled?: boolean;
}) {
  return (
    <Tooltip
      describeChild
      title={
        disabled || updates.active || !updates.canCheck ? "" : tr("检查更新")
      }
    >
      <IconButton
        size="small"
        aria-label={tr("检查更新")}
        disabled={disabled || !!updates.active || !updates.canCheck}
        onClick={() => void updates.check()}
      >
        <RefreshRounded fontSize="small" />
      </IconButton>
    </Tooltip>
  );
}

export function SourceProblem({
  source,
  updates,
}: {
  source: RuleSource;
  updates: RuleUpdates;
}) {
  const message = updates.error(source);
  return message ? (
    <ProblemIcon
      key={message}
      label={source.id + tr(" 的规则库提示")}
      message={message}
    />
  ) : null;
}

function ProblemIcon({ label, message }: { label: string; message: string }) {
  const [open, setOpen] = useState(false);
  return (
    <Tooltip
      title={tipText(message)}
      open={open}
      describeChild
      placement="top"
      disableHoverListener
      disableFocusListener
      disableTouchListener
      disableInteractive
      slotProps={{
        tooltip: {
          sx: {
            maxWidth: "min(320px, calc(var(--app-viewport-width) - 32px))",
            overflowWrap: "anywhere",
            whiteSpace: "pre-line",
            px: 1.5,
            py: 1,
          },
        },
      }}
    >
      <IconButton
        color="warning"
        size="small"
        aria-label={label}
        aria-expanded={open}
        onClick={(e) => {
          e.currentTarget.focus({ preventScroll: true });
          setOpen((v) => !v);
        }}
        onBlur={() => setOpen(false)}
        onKeyDown={(event) => {
          if (event.key === "Escape" && open) {
            event.stopPropagation();
            setOpen(false);
          }
        }}
        sx={{ p: 0.25 }}
      >
        <ErrorOutlineRounded sx={{ fontSize: 17 }} />
      </IconButton>
    </Tooltip>
  );
}

export function SourceButton({
  source,
  updates,
  disabled,
  beforeStart,
}: {
  source: RuleSource;
  updates: RuleUpdates;
  disabled?: boolean;
  beforeStart?: () => void;
}) {
  const action = sourceAction(source);
  const running = updates.active === source.id && !updates.checking;
  if (!action && !running) return null;
  const label = running
    ? action === "update"
      ? tr("更新中")
      : tr("下载中")
    : action === "update"
      ? tr("更新")
      : tr("下载");
  return (
    <Button
      variant="outlined"
      size="small"
      disabled={disabled || !!updates.active}
      aria-label={label + " " + source.id}
      sx={{ flexShrink: 0, whiteSpace: "nowrap" }}
      onClick={() => {
        beforeStart?.();
        void updates.download([source]);
      }}
    >
      {label}
    </Button>
  );
}
