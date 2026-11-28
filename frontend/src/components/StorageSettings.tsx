import { useEffect, useState } from "react";
import {
  Alert,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import type { StorageUsage } from "../types";
import { api } from "../services/api";
import { errorMessage } from "../utils/format";

export default function StorageSettings({
  limit,
  onLimitChange,
  notify,
}: {
  limit: number;
  onLimitChange: (limit: number) => void;
  notify: (message: string) => void;
}) {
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
    notify("数据库空间已回收");
    try {
      setUsage(await api<StorageUsage>("/storage"));
    } catch {
      setUsage(undefined);
      setUnavailable(true);
    }
  }

  return (
    <>
      <Typography variant="subtitle1" sx={{ mb: 1, fontWeight: 650 }}>
        数据与日志
      </Typography>
      <Stack sx={{ gap: 1, alignItems: "flex-start" }}>
        <TextField
          label="每个新任务保留的日志条数"
          type="number"
          value={Number.isFinite(limit) ? limit : ""}
          onChange={(e) =>
            onLimitChange(e.target.value === "" ? NaN : Number(e.target.value))
          }
          slotProps={{ htmlInput: { min: 0, max: 100000, step: 1 } }}
          helperText="0 表示全部保留。运行日志界面显示最近 2000 条。"
        />
        <Typography variant="caption" color="text.secondary">
          {usage
            ? `数据库占用 ${mib(usage.bytes)} MiB，可回收页约 ${mib(usage.reclaimable_bytes)} MiB`
            : unavailable
              ? "暂时无法读取数据库占用"
              : "正在读取数据库占用…"}
        </Typography>
        <Button
          disabled={!usage || busy}
          onClick={() => {
            setError("");
            setConfirm(true);
          }}
        >
          回收数据库空间
        </Button>
      </Stack>
      <Dialog
        open={confirm}
        aria-labelledby="storage-compact-title"
        onClose={() => !busy && setConfirm(false)}
        fullWidth
        maxWidth="xs"
      >
        <DialogTitle id="storage-compact-title">回收数据库空间</DialogTitle>
        <DialogContent dividers>
          <Typography variant="body2">
            整理会保留现有历史、规则和设置。请等待采集结束并确认磁盘有足够的临时空间。
          </Typography>
          {error && (
            <Alert severity="error" sx={{ mt: 1 }}>
              {error}
            </Alert>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirm(false)} disabled={busy}>
            取消
          </Button>
          <Button
            variant="contained"
            onClick={() => void compact()}
            disabled={busy}
          >
            {busy ? "正在整理…" : "确认回收"}
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}

function mib(bytes: number) {
  return (bytes / (1024 * 1024)).toFixed(1);
}
