import { Tooltip } from "@mui/material";
import { useEffect, useRef, useState } from "react";
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  Link,
  MenuItem,
  TextField,
  Typography,
} from "@mui/material";
import {
  CloseRounded,
  DeleteOutlineRounded,
  GitHub,
  OpenInNewRounded,
  PaletteOutlined,
  StorageRounded,
  TuneRounded,
  WebAssetRounded,
} from "@mui/icons-material";
import type { ScanOptions, Settings } from "../types";
import { APP_VERSION } from "../version";
import { api } from "../services/api";
import { errorMessage, modeNames, tipText } from "../utils/format";
import { resolveColor } from "../theme/colors";
import { invalidScanField } from "./ScanNumberFields";
import ScanSettings from "./ScanSettings";
import SettingsSection from "./SettingsSection";
import StorageSettings, {
  exportFormats,
  validLogLimit,
} from "./StorageSettings";
import ThemeSettings, {
  appearanceName,
  ColorDot,
  type Appearance,
} from "./ThemeSettings";
import "../styles/settings.css";

interface Props {
  open?: boolean;
  onExited?: () => void;
  canShowBrowser: boolean;
  browserManaged: boolean;
  settings: Settings;
  selectedMode: ScanOptions["mode"];
  onPreview: (appearance: Appearance) => void;
  onSave: (v: Settings) => void;
  onClose: () => void;
  notify: (s: string) => void;
}
export default function SettingsDialog(p: Props) {
  const content = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState({
    scan: false,
    browser: false,
    theme: false,
    data: false,
  });
  function section(key: keyof typeof expanded) {
    return {
      expanded: expanded[key],
      onToggle: () => setExpanded((old) => ({ ...old, [key]: !old[key] })),
    };
  }
  const [draft, setDraft] = useState<Settings>(() => ({
    ...p.settings,
    theme_color: resolveColor(p.settings.theme_color),
    scan: { ...p.settings.scan, mode: p.selectedMode },
  }));
  const appearance = {
    theme: draft.theme,
    theme_color: resolveColor(draft.theme_color),
  };
  const [browsers, setBrowsers] = useState<{ name: string; path: string }[]>();
  const selectedBrowser = browsers?.find(
    (b) => b.path === draft.scan.browser_path,
  );
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    void api<{ name: string; path: string }[]>("/browsers", "GET", undefined, {
      signal: controller.signal,
    })
      .then(setBrowsers)
      .catch((e) => {
        if (!controller.signal.aborted) setError(errorMessage(e));
      });
    return () => controller.abort();
  }, []);
  function update(changes: Partial<Settings>) {
    setDraft((d) => ({ ...d, ...changes }));
    setError("");
  }
  function invalidSection(section: "scan" | "data", message: string) {
    setExpanded((old) => ({ ...old, [section]: true }));
    setError(message);
    requestAnimationFrame(() => {
      content.current
        ?.querySelector<HTMLInputElement>('input[aria-invalid="true"]')
        ?.focus();
    });
  }
  async function save() {
    const invalid = invalidScanField(draft.scan);
    if (invalid) {
      invalidSection("scan", `请修正「${invalid}」`);
      return;
    }
    if (!validLogLimit(draft.task_event_limit ?? 2000)) {
      invalidSection("data", "请将每个新任务的日志保留量设为 0–100000 条");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const value = await api<Settings>("/settings", "PUT", draft);
      p.onSave(value);
      p.notify("设置已保存");
      p.onClose();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  async function clearSessions() {
    setBusy(true);
    setError("");
    try {
      await api("/browser/sessions", "DELETE");
      p.notify("残留浏览器会话已清理");
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      aria-labelledby="software-settings-title"
      open={p.open ?? true}
      fullWidth
      maxWidth="md"
      className="software-settings-dialog"
      onClose={busy ? undefined : p.onClose}
      slotProps={{ transition: { onExited: p.onExited } }}
    >
      <DialogTitle id="software-settings-heading" className="dialog-heading">
        <Box component="span" id="software-settings-title">
          软件设置
        </Box>
        <IconButton
          aria-label="关闭设置"
          disabled={busy}
          onClick={p.onClose}
          sx={{ ml: "auto", flexShrink: 0 }}
        >
          <CloseRounded />
        </IconButton>
      </DialogTitle>
      <DialogContent
        ref={content}
        inert={busy}
        tabIndex={0}
        className="settings-content scroll-region"
        aria-label="软件设置内容"
      >
        <SettingsSection
          {...section("scan")}
          title="扫描配置"
          icon={<TuneRounded />}
          summary={`${modeNames[draft.scan.mode]} · ${Number.isFinite(draft.scan.max_seconds) ? draft.scan.max_seconds + " 秒上限" : "请填写总时长"}`}
        >
          <ScanSettings
            scan={draft.scan}
            canShowBrowser={p.canShowBrowser}
            onChange={(scan) => update({ scan })}
          />
        </SettingsSection>
        <SettingsSection
          {...section("browser")}
          title="浏览器与会话"
          icon={<WebAssetRounded />}
          summary={
            p.browserManaged
              ? "服务端指定"
              : (selectedBrowser?.name ?? "自动选择")
          }
        >
          <div className="browser-controls">
            <TextField
              select
              fullWidth
              label="采集浏览器"
              value={selectedBrowser?.path ?? "auto"}
              onChange={(e) =>
                update({
                  scan: {
                    ...draft.scan,
                    browser_path:
                      e.target.value === "auto" ? "" : e.target.value,
                  },
                })
              }
              disabled={p.browserManaged}
              helperText={
                p.browserManaged
                  ? "采集浏览器由服务管理员指定"
                  : browsers?.length !== 0
                    ? undefined
                    : "未检测到浏览器，请安装 Chrome、Edge 或 Chromium"
              }
            >
              <MenuItem value="auto">
                {p.browserManaged ? "服务端指定" : "自动选择"}
              </MenuItem>
              {browsers?.map((b) => (
                <MenuItem key={b.path} value={b.path}>
                  {b.name} · {b.path}
                </MenuItem>
              ))}
            </TextField>
            <Tooltip describeChild title={busy ? "" : "清理残留会话"}>
              <Button
                variant="outlined"
                aria-label="清理残留会话"
                disabled={busy}
                startIcon={<DeleteOutlineRounded />}
                onClick={() => void clearSessions()}
              >
                清理残留会话
              </Button>
            </Tooltip>
          </div>
        </SettingsSection>
        <SettingsSection
          {...section("theme")}
          title="主题风格"
          nested
          summary={appearanceName(appearance)}
          icon={<PaletteOutlined />}
          trailing={
            !expanded.theme && <ColorDot color={appearance.theme_color} />
          }
        >
          <ThemeSettings
            value={appearance}
            onChange={(next) => {
              update(next);
              p.onPreview(next);
            }}
          />
        </SettingsSection>
        <SettingsSection
          {...section("data")}
          title="数据与日志"
          icon={<StorageRounded />}
          summary={`${draft.log_level} · ${exportFormats[draft.export_format]}`}
        >
          <StorageSettings
            settings={draft}
            onChange={update}
            notify={p.notify}
          />
        </SettingsSection>
      </DialogContent>
      {error && (
        <Alert
          severity="error"
          onClose={() => setError("")}
          className="settings-error"
        >
          {tipText(error)}
        </Alert>
      )}
      <DialogActions>
        <div className="settings-version">
          <Typography variant="caption" color="text.secondary">
            <span>Castorice-WebRuleAnalyzer </span>
            {APP_VERSION}
          </Typography>
          <Tooltip describeChild title="在新窗口打开 GitHub 项目">
            <Link
              href="https://github.com/Kokomi-maomeng/Castorice-WebRuleAnalyzer"
              target="_blank"
              rel="noopener noreferrer"
              aria-label="GitHub 项目"
              underline="hover"
              variant="body2"
            >
              <GitHub fontSize="small" />
              <span>GitHub 项目</span>
              <OpenInNewRounded sx={{ fontSize: 15 }} />
            </Link>
          </Tooltip>
        </div>
        <Button disabled={busy} onClick={p.onClose}>
          取消
        </Button>
        <Button variant="contained" disabled={busy} onClick={() => void save()}>
          保存设置
        </Button>
      </DialogActions>
    </Dialog>
  );
}
