import OverflowTooltip from "./OverflowTooltip";
import { tr, type Language } from "../i18n";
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
  BalanceRounded,
  TranslateRounded,
  OpenInNewRounded,
  PaletteOutlined,
  StorageRounded,
  TuneRounded,
  WebAssetRounded,
} from "@mui/icons-material";
import type { Settings } from "../types";
import { APP_VERSION } from "../version";
import { mergeSettings } from "../utils/settingsMerge";
import { api } from "../services/api";
import { errorMessage, modeNames, tipText } from "../utils/format";
import { resolveColor } from "../theme/colors";
import { invalidScanField } from "./ScanNumberFields";
import ScanSettings from "./ScanSettings";
import SegmentedControl from "./SegmentedControl";
import SettingsSection from "./SettingsSection";
import StorageSettings, { validLogLimit } from "./StorageSettings";
import { exportFormats } from "../utils/exportOptions";
import ThemeSettings, {
  appearanceName,
  ColorDot,
  type Appearance,
} from "./ThemeSettings";
import "../styles/settings.css";

export type SettingsPanels = Partial<
  Record<
    "language" | "scan" | "browser" | "theme" | "modes" | "colors" | "data",
    boolean
  >
>;
interface Props {
  expanded: SettingsPanels;
  onExpand: (panels: SettingsPanels) => void;
  open?: boolean;
  onExited?: () => void;
  canShowBrowser: boolean;
  browserManaged: boolean;
  settings: Settings;
  onPreview: (appearance: Appearance) => void;
  onLanguagePreview: (choice: Language) => void;
  onSave: (v: Settings) => Promise<void>;
  onClose: () => void;
  notify: (s: string) => void;
}
export default function SettingsDialog(p: Props) {
  const content = useRef<HTMLDivElement>(null);
  const { expanded, onExpand } = p;
  function section(key: keyof SettingsPanels) {
    return {
      expanded: !!expanded[key],
      onToggle: () => onExpand({ ...expanded, [key]: !expanded[key] }),
    };
  }
  const base = useRef(p.settings);
  const [draft, setDraft] = useState<Settings>(() => ({
    ...p.settings,
    theme_color: resolveColor(p.settings.theme_color),
    // Preserve the stored preference even when this session runs headless.
    scan: { ...p.settings.scan },
  }));
  const languages = {
    system: tr("跟随系统"),
    "zh-CN": "简体中文",
    en: "English",
  };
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
    onExpand({ ...expanded, [section]: true });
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
      invalidSection("scan", tr("请修正「{0}」", invalid));
      return;
    }
    if (!validLogLimit(draft.task_event_limit ?? 2000)) {
      invalidSection("data", tr("请将每个新任务的日志保留量设为 0–100000 条"));
      return;
    }
    setBusy(true);
    setError("");
    try {
      try {
        await p.onSave(draft);
      } catch (e) {
        if (!(
          e instanceof Error &&
          "code" in e &&
          e.code === "settings_conflict"
        ))
          throw e;
        const latest = await api<Settings>("/settings");
        const { merged, conflict } = mergeSettings(base.current, draft, latest);
        base.current = latest;
        setDraft(merged);
        if (conflict) {
          setError(
            tr(
              "其他窗口也修改了同一项。已保留你的修改，请核对后再次保存或取消。",
            ),
          );
          return;
        }
        await p.onSave(merged);
      }
      p.notify(tr("设置已保存"));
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
      p.notify(tr("残留浏览器会话已清理"));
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
          {tr("软件设置")}
        </Box>
        <IconButton
          aria-label={tr("关闭设置")}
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
        aria-label={tr("软件设置内容")}
      >
        <SettingsSection
          {...section("language")}
          title={tr("语言")}
          icon={<TranslateRounded />}
          summary={languages[draft.language ?? "system"]}
        >
          <SegmentedControl<Language>
            className="language-options"
            label={tr("选择语言")}
            value={draft.language ?? "system"}
            options={(Object.keys(languages) as Language[]).map((value) => ({
              value,
              label: languages[value],
            }))}
            disabled={busy}
            onChange={(language) => {
              update({ language });
              p.onLanguagePreview(language);
            }}
          />
        </SettingsSection>
        <SettingsSection
          {...section("scan")}
          title={tr("扫描配置")}
          icon={<TuneRounded />}
          summary={`${modeNames[draft.scan.mode]} · ${Number.isFinite(draft.scan.max_seconds) ? draft.scan.max_seconds + tr(" 秒上限") : tr("请填写总时长")}`}
        >
          <ScanSettings
            scan={draft.scan}
            canShowBrowser={p.canShowBrowser}
            onChange={(scan) => update({ scan })}
          />
        </SettingsSection>
        <SettingsSection
          {...section("browser")}
          title={tr("浏览器与会话")}
          icon={<WebAssetRounded />}
          summary={
            p.browserManaged
              ? tr("服务端指定")
              : (selectedBrowser?.name ?? tr("自动选择"))
          }
        >
          <div className="browser-controls">
            <TextField
              select
              fullWidth
              label={tr("采集浏览器")}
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
                  ? tr("采集浏览器由服务管理员指定")
                  : browsers?.length !== 0
                    ? undefined
                    : tr("未检测到浏览器，请安装 Chrome、Edge 或 Chromium")
              }
            >
              <MenuItem value="auto">
                {p.browserManaged ? tr("服务端指定") : tr("自动选择")}
              </MenuItem>
              {browsers?.map((b) => (
                <MenuItem key={b.path} value={b.path}>
                  {b.name} · {b.path}
                </MenuItem>
              ))}
            </TextField>
            <Button
              variant="outlined"
              aria-label={tr("清理残留会话")}
              disabled={busy}
              startIcon={<DeleteOutlineRounded />}
              onClick={() => void clearSessions()}
            >
              {tr("清理残留会话")}
            </Button>
          </div>
        </SettingsSection>
        <SettingsSection
          {...section("theme")}
          title={tr("主题风格")}
          nested
          summary={appearanceName(appearance)}
          icon={<PaletteOutlined />}
          trailing={
            !expanded.theme && <ColorDot color={appearance.theme_color} />
          }
        >
          <ThemeSettings
            display={section("modes")}
            colors={section("colors")}
            value={appearance}
            onChange={(next) => {
              update(next);
              p.onPreview(next);
            }}
          />
        </SettingsSection>
        <SettingsSection
          {...section("data")}
          title={tr("数据与日志")}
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
      <DialogActions disableSpacing>
        <div className="settings-version">
          <Typography variant="caption" className="settings-identity">
            <span>Castorice-WebRuleAnalyzer </span>
            {APP_VERSION}
          </Typography>
          <OverflowTooltip
            selector="span"
            title={tr("在新窗口打开 GitHub 项目")}
          >
            <Link
              href="https://github.com/Kokomi-maomeng/Castorice-WebRuleAnalyzer"
              target="_blank"
              rel="noopener noreferrer"
              aria-label={tr("GitHub 项目")}
              underline="none"
              variant="body2"
            >
              <GitHub fontSize="small" />
              <span>{tr("GitHub 项目")}</span>
              <OpenInNewRounded sx={{ fontSize: 15 }} />
            </Link>
          </OverflowTooltip>
          <OverflowTooltip selector="span" title={tr("查看 MIT 许可证说明")}>
            <Link
              href="https://opensource.org/license/mit"
              target="_blank"
              rel="noopener noreferrer"
              underline="none"
              aria-label={tr("MIT 许可证")}
              variant="body2"
            >
              <BalanceRounded fontSize="small" />
              <span>{tr("MIT 许可证")}</span>
              <OpenInNewRounded sx={{ fontSize: 15 }} />
            </Link>
          </OverflowTooltip>
        </div>
        <Button disabled={busy} onClick={p.onClose}>
          {tr("取消")}
        </Button>
        <Button variant="contained" disabled={busy} onClick={() => void save()}>
          {tr("保存设置")}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
