import { tr } from "../i18n";
import { useEffect, useId, useState } from "react";
import {
  Alert,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  MenuItem,
  TextField,
  Typography,
} from "@mui/material";
import { FileDownloadOutlined, ListAltRounded } from "@mui/icons-material";
import { cardField, IntegerCard, validInteger } from "./SettingsField";
import type { Settings, StorageUsage } from "../types";
import { api } from "../services/api";
import { errorMessage, tipText } from "../utils/format";
import { exportFormats } from "../utils/exportOptions";
import StorageDirectory from "./StorageDirectory";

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
  const policyHint = useId();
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
          <h3 className="defaults-heading">
            <FileDownloadOutlined fontSize="small" />
            {tr("导出")}
          </h3>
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
            label={
              <>
                {tr("策略组名称")}
                <span
                  id={policyHint}
                  className="defaults-hint"
                  aria-hidden="true"
                >
                  {tr("仅用于 Clash / Mihomo YAML")}
                </span>
              </>
            }
            slotProps={{
              ...cardField.slotProps,
              htmlInput: { "aria-describedby": policyHint },
            }}
            value={settings.policy}
            onChange={(e) => onChange({ policy: e.target.value })}
          />
        </section>
        <section className="defaults-group" aria-label={tr("日志")}>
          <h3 className="defaults-heading">
            <ListAltRounded fontSize="small" />
            {tr("日志")}
          </h3>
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
            hint={tr("0 保留全部")}
            name="task_event_limit"
            value={limit}
            min={0}
            max={100000}
            onChange={(task_event_limit) => onChange({ task_event_limit })}
          />
        </section>
      </div>
      <div className="storage-usage">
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
      </div>
      {window.castoriceDesktop && (
        <div className="storage-paths">
          <StorageDirectory
            target="data"
            path={window.castoriceDesktop.dataDir}
            notify={notify}
          />
          <StorageDirectory
            target="exports"
            path={window.castoriceDesktop.exportDir}
            notify={notify}
          />
        </div>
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
