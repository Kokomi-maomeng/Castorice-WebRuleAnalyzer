import { tr } from "../i18n";
import { useEffect, useState } from "react";
import {
  Alert,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import { FileDownloadOutlined, ListAltRounded } from "@mui/icons-material";
import { cardField, IntegerCard, validInteger } from "./SettingsField";
import type { Settings, StorageUsage } from "../types";
import { api } from "../services/api";
import { errorMessage, tipText } from "../utils/format";

export const exportFormats = {
  clash: "Clash / Mihomo YAML",
  provider: "Rule Provider",
  singbox: "sing-box JSON v3",
};

export function validLogLimit(value: number) {
  return validInteger(value, 0, 100000);
}

export default function StorageSettings({
  settings,
  onChange,
  notify,
}: {
  settings: Settings;
  onChange: (changes: Partial<Settings>) => void;
  notify: (message: string) => void;
}) {
  const limit = settings.task_event_limit ?? 2000;
  const [usage, setUsage] = useState<StorageUsage>();
  const [unavailable, setUnavailable] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    void api<StorageUsage>("/storage", "GET", undefined, {
      signal: controller.signal,
    })
      .then(setUsage)
      .catch(() => {
        if (!controller.signal.aborted) setUnavailable(true);
      });
    return () => controller.abort();
  }, []);

  async function compact() {
    setBusy(true);
    setError("");
    try {
      await api("/storage/compact", "POST", undefined, { timeoutMs: 95_000 });
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
      return;
    }
    setConfirm(false);
    setBusy(false);
    notify(tr("数据库空间已回收"));
    try {
      setUsage(await api<StorageUsage>("/storage"));
    } catch {
      setUsage(undefined);
      setUnavailable(true);
    }
  }

  return (
    <>
      <div className="settings-defaults">
        <section className="defaults-group" aria-label={tr("导出")}>
          <header className="defaults-heading">
            <h3>
              <FileDownloadOutlined fontSize="small" />
              {tr("导出")}
            </h3>
            <Typography variant="caption" color="text.secondary">
              {tr("导出前仍可在预览窗口调整格式和策略组")}
            </Typography>
          </header>
          <TextField
            {...cardField}
            select
            label={tr("默认导出格式")}
            value={settings.export_format}
            onChange={(e) =>
              onChange({
                export_format: e.target.value as Settings["export_format"],
              })
            }
          >
            {Object.entries(exportFormats).map(([format, label]) => (
              <MenuItem key={format} value={format}>
                {label}
              </MenuItem>
            ))}
          </TextField>
          <TextField
            {...cardField}
            label={tr("默认策略组")}
            value={settings.policy}
            onChange={(e) => onChange({ policy: e.target.value })}
          />
        </section>
        <section className="defaults-group" aria-label={tr("日志")}>
          <header className="defaults-heading">
            <h3>
              <ListAltRounded fontSize="small" />
              {tr("日志")}
            </h3>
            <Typography variant="caption" color="text.secondary">
              {tr("设为 0 保留全部，界面显示最近 2000 条")}
            </Typography>
          </header>
          <TextField
            {...cardField}
            select
            label={tr("默认显示日志级别")}
            value={settings.log_level}
            onChange={(e) => onChange({ log_level: e.target.value })}
          >
            {["DEBUG", "INFO", "WARN", "ERROR"].map((level) => (
              <MenuItem key={level} value={level}>
                {level}
              </MenuItem>
            ))}
          </TextField>
          <IntegerCard
            label={tr("每个新任务保留的日志条数")}
            name="task_event_limit"
            value={limit}
            min={0}
            max={100000}
            onChange={(task_event_limit) => onChange({ task_event_limit })}
          />
        </section>
      </div>
      <Stack
        direction="row"
        sx={{
          gap: 1,
          alignItems: "center",
          justifyContent: "space-between",
          flexWrap: "wrap",
          mt: 1,
        }}
      >
        <Typography variant="body2" color="text.secondary">
          {usage
            ? tr(
                "数据库占用 {0} MiB，可回收页约 {1} MiB",
                mib(usage.bytes),
                mib(usage.reclaimable_bytes),
              )
            : unavailable
              ? tr("暂时无法读取数据库占用")
              : tr("正在读取数据库占用…")}
        </Typography>
        <Button
          disabled={!usage || busy}
          onClick={() => {
            setError("");
            setConfirm(true);
          }}
        >
          {tr("回收数据库空间")}
        </Button>
      </Stack>
      {window.castoriceDesktop && (
        <Typography
          component="div"
          variant="body2"
          color="text.secondary"
          sx={{ overflowWrap: "anywhere", mt: 1 }}
        >
          <div>
            {tr("数据目录：")}
            {window.castoriceDesktop.dataDir}
          </div>
          <div>
            {tr("导出目录：")}
            {window.castoriceDesktop.exportDir}
          </div>
        </Typography>
      )}
      <Dialog
        open={confirm}
        aria-labelledby="storage-compact-title"
        onClose={() => !busy && setConfirm(false)}
        fullWidth
        maxWidth="xs"
      >
        <DialogTitle id="storage-compact-title">
          {tr("回收数据库空间")}
        </DialogTitle>
        <DialogContent dividers>
          <Typography variant="body2">
            {tr(
              "整理会保留现有历史、规则和设置。请等待采集结束并确认磁盘有足够的临时空间",
            )}
          </Typography>
          {error && (
            <Alert severity="error" sx={{ mt: 1 }}>
              {tipText(error)}
            </Alert>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirm(false)} disabled={busy}>
            {tr("取消")}
          </Button>
          <Button
            variant="contained"
            onClick={() => void compact()}
            disabled={busy}
          >
            {busy ? tr("正在整理…") : tr("确认回收")}
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}

function mib(bytes: number) {
  return (bytes / (1024 * 1024)).toFixed(1);
}
