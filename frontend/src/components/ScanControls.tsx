import { tr } from "../i18n";
import ScanModeSelect from "./ScanModeSelect";
import { invalidScanField } from "./ScanNumberFields";
import ContextHelp from "./ContextHelp";
import { useEffect, useState, type ClipboardEvent } from "react";
import {
  Box,
  Button,
  CircularProgress,
  Fade,
  InputAdornment,
  LinearProgress,
  Paper,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import {
  ArrowForwardRounded,
  KeyboardReturnRounded,
  LinkRounded,
  PauseRounded,
  PlayArrowRounded,
  RestartAltRounded,
  StopRounded,
} from "@mui/icons-material";
import type { ScanOptions, ScanTask } from "../types";
import { tipText } from "../utils/format";

interface Props {
  canShowBrowser: boolean;
  url: string;
  addressIssue: string;
  addressNotice: string;
  showingEarlierResult: boolean;
  repeat: boolean;
  historyTarget?: string;
  browserAvailable: boolean;
  setURL: (v: string) => void;
  onNormalize: (v: string, freshlyEdited?: boolean) => void;
  options: ScanOptions;
  setMode: (mode: ScanOptions["mode"]) => void;
  running: boolean;
  onReturn?: () => void;
  resetting: boolean;
  busy: boolean;
  interactiveTask?: ScanTask;
  recordingPending: boolean;
  onRecordingChange: (paused: boolean) => void;
  onStart: () => void;
  onStop: () => void;
  onReset: () => void;
}
export default function ScanControls(p: Props) {
  const invalid = invalidScanField(p.options);
  const canStart =
    !p.running &&
    !p.busy &&
    !p.resetting &&
    p.browserAvailable &&
    p.url.trim() &&
    !invalid;
  const readOnly = p.running || p.busy || p.resetting;

  return (
    <Paper
      component="section"
      className="scan-controls"
      data-resetting={p.resetting}
      sx={{ p: 1.25, border: 1, borderColor: "divider", flexShrink: 0 }}
    >
      <Box
        component="form"
        onSubmit={(e) => {
          e.preventDefault();
          if (canStart) p.onStart();
        }}
        className="scan-form"
      >
        <ScanModeSelect
          value={p.options.mode}
          onChange={p.setMode}
          disabled={p.running || p.busy}
          canShowBrowser={p.canShowBrowser}
        />
        <Box className="scan-address" data-running={p.running}>
          <TextField
            fullWidth
            label={tr("要分析的网站")}
            value={p.url}
            error={!!p.addressIssue}
            sx={
              p.running
                ? {
                    "& .MuiInputLabel-root, & .MuiOutlinedInput-root": {
                      color: "primary.main",
                    },
                    "& .MuiOutlinedInput-root": {
                      bgcolor: "action.hover",
                      "& .MuiOutlinedInput-notchedOutline": {
                        borderColor: "primary.main",
                      },
                    },
                  }
                : undefined
            }
            onChange={(e) => p.setURL(e.target.value)}
            onBlur={(e) => {
              if (!readOnly && !p.addressIssue) p.onNormalize(e.target.value);
            }}
            onKeyDown={(e) => {
              if (
                e.key === "Enter" &&
                !e.nativeEvent.isComposing &&
                !p.url.trim() &&
                !readOnly
              ) {
                e.preventDefault();
                p.onReset();
              }
            }}
            autoComplete="off"
            slotProps={{
              htmlInput: {
                spellCheck: false,
                autoCapitalize: "none",
                inputMode: "url",
                onPaste: (e: ClipboardEvent<HTMLInputElement>) => {
                  const input = e.currentTarget;
                  if (
                    readOnly ||
                    input.selectionStart !== 0 ||
                    input.selectionEnd !== input.value.length
                  )
                    return;
                  const value = e.clipboardData.getData("text");
                  if (!value) return;
                  e.preventDefault();
                  p.setURL(value);
                  p.onNormalize(value, true);
                },
              },
              input: {
                readOnly,
                startAdornment: (
                  <InputAdornment position="start">
                    <LinkRounded color="primary" />
                  </InputAdornment>
                ),
                endAdornment: p.onReturn ? (
                  <InputAdornment position="end">
                    <Button
                      className="scan-return"
                      size="small"
                      type="button"
                      startIcon={<KeyboardReturnRounded />}
                      onClick={p.onReturn}
                    >
                      {tr("返回运行中的采集")}
                    </Button>
                  </InputAdornment>
                ) : (
                  p.addressIssue && (
                    <InputAdornment position="end">
                      <ContextHelp label={tr("查看地址问题")} error>
                        {tipText(p.addressIssue)}
                        {p.showingEarlierResult && (
                          <div>{tr("下方仍显示上次采集结果")}</div>
                        )}
                      </ContextHelp>
                    </InputAdornment>
                  )
                ),
              },
            }}
          />
          {p.running && (
            <LinearProgress
              className="scan-progress"
              aria-label={tr("采集进行中")}
            />
          )}
          <Box aria-live="polite" className="sr-only">
            {p.addressIssue}
          </Box>
          <Fade in={!!p.addressNotice} mountOnEnter unmountOnExit>
            <Paper
              className="scan-address-notice"
              role="status"
              elevation={2}
              sx={{ borderColor: "divider" }}
            >
              {tipText(p.addressNotice)}
            </Paper>
          </Fade>
        </Box>
        <Stack direction="row" className="scan-actions" sx={{ gap: 0.75 }}>
          {p.running ? (
            <Button
              variant="contained"
              color="error"
              startIcon={<StopRounded />}
              onClick={p.onStop}
              disabled={p.busy}
            >
              {tr("停止采集")}
            </Button>
          ) : (
            <Button
              type="submit"
              variant="contained"
              endIcon={
                p.busy ? (
                  <CircularProgress size={16} color="inherit" />
                ) : (
                  <ArrowForwardRounded />
                )
              }
              disabled={!canStart}
            >
              {p.repeat ? tr("重新采集") : tr("开始采集")}
            </Button>
          )}
          <Button
            className="scan-reset"
            startIcon={<RestartAltRounded />}
            onClick={() => p.onReset()}
            disabled={p.running || p.busy}
          >
            {tr("重置工作区")}
          </Button>
        </Stack>
      </Box>
      {p.interactiveTask && (
        <InteractiveControls
          task={p.interactiveTask}
          busy={p.busy || p.recordingPending}
          onChange={p.onRecordingChange}
        />
      )}
      {p.historyTarget && (
        <Typography
          variant="body2"
          color="text.secondary"
          sx={{ mt: 0.75, overflowWrap: "anywhere" }}
        >
          {tr("历史域名 ")}
          {p.historyTarget}
          {tr("。原地址已脱敏，重新采集时请填写域名")}
        </Typography>
      )}
      {invalid && (
        <Typography variant="body2" color="error">
          {tr("请在软件设置中修正「{0}」", invalid)}
        </Typography>
      )}
    </Paper>
  );
}

function InteractiveControls({
  task,
  busy,
  onChange,
}: {
  task: ScanTask;
  busy: boolean;
  onChange: (paused: boolean) => void;
}) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const clock = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(clock);
  }, []);
  const paused = !!task.recording_paused;
  const elapsed = Math.max(
    0,
    Math.floor((now - Date.parse(task.started_at)) / 1000),
  );
  const remaining = Math.max(0, task.options.max_seconds - elapsed);
  return (
    <Stack
      direction="row"
      sx={{ mt: 1, gap: 1, alignItems: "center", flexWrap: "wrap" }}
    >
      <Button
        size="small"
        variant={paused ? "contained" : "outlined"}
        startIcon={paused ? <PlayArrowRounded /> : <PauseRounded />}
        disabled={busy || !remaining}
        onClick={() => onChange(!paused)}
      >
        {paused ? tr("继续记录") : tr("暂停记录")}
      </Button>
      {paused && (
        <Typography variant="body2" color="text.secondary" role="status">
          {tr("记录已暂停，浏览器和登录状态保留")}
        </Typography>
      )}
      <Typography variant="body2" color="text.secondary" role="timer">
        {tr("剩余 ")}
        {remaining}
        {tr(" 秒")}
      </Typography>
      <Typography
        variant="body2"
        color="text.secondary"
        sx={{ fontVariantNumeric: "tabular-nums" }}
      >
        {tr("页面计数 ")}
        {task.pages?.length ?? 0} / {task.options.max_pages}
      </Typography>
    </Stack>
  );
}
