import { tr, useAppLanguage, type Language } from "../i18n";
import {
  lazy,
  Suspense,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Collapse,
  CssBaseline,
  Fade,
  Snackbar,
  Stack,
  ThemeProvider,
  Typography,
  useMediaQuery,
} from "@mui/material";
import AppTitleBar from "../components/AppTitleBar";
import PageFind from "../components/PageFind";
import ScanControls from "../components/ScanControls";
import DomainPanel from "../components/DomainPanel";
import AnalysisPanel from "../components/AnalysisPanel";
import AnalysisHelp from "../components/AnalysisHelp";
import type {
  HistoryDeletion,
  RequestFilter,
  ScanOptions,
  ScanTask,
  Settings,
} from "../types";
import { makeTheme } from "../theme";
import { initialAppearance } from "../theme/colors";
import { useScan } from "../hooks/useScan";
import { useActiveScan } from "../hooks/useActiveScan";
import { useScanAddress } from "../hooks/useScanAddress";
import { maxZoom, minZoom, useAppZoom } from "../hooks/useAppZoom";
import { api } from "../services/api";
import { defaultExportPreferences } from "../utils/exportOptions";
import { isApplicationSelectAll } from "../utils/selection";
import {
  active,
  errorMessage,
  isExportable,
  isRedacted,
  tipText,
} from "../utils/format";
import { savedScanTarget, scanTargetLabel } from "../utils/scanAddress";

import { RuleUpdatesProvider } from "../hooks/useRuleUpdates";

import type { SettingsPanels } from "../components/SettingsDialog";
const SettingsDialog = lazy(() => import("../components/SettingsDialog"));
const NetworkDialog = lazy(() => import("../components/NetworkDialog"));
const HistoryDialog = lazy(() => import("../components/HistoryDialog"));
const RuleLibrary = lazy(() => import("../components/RuleLibrary"));
const ExportDialog = lazy(() => import("../components/ExportDialog"));
const emptyFilter: RequestFilter = {
  host: "",
  method: "",
  type: "",
  status: "",
  page: 0,
};

function taskAddress(task: ScanTask) {
  return task.target_redacted || isRedacted(task.target_url)
    ? ""
    : scanTargetLabel(task.target_url);
}

export default function App() {
  const [startupAppearance] = useState(initialAppearance);
  const [settings, setSettings] = useState<Settings>();
  const [languagePreview, setLanguagePreview] = useState<Language>();
  const language = useAppLanguage(languagePreview ?? settings?.language);
  const [themePreview, setThemePreview] =
    useState<Pick<Settings, "theme" | "theme_color">>();
  const preferenceSave = useRef(Promise.resolve());
  const [networkOverride, setScanNetwork] =
    useState<
      Pick<ScanOptions, "dns_mode" | "dns_provider" | "upstream_proxy">
    >();
  const [historyTarget, setHistoryTarget] = useState("");
  const [id, setID] = useState("");
  const [resetCount, setResetCount] = useState(0);
  const [resetting, setResetting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [recordingPending, setRecordingPending] = useState(false);
  const [initializing, setInitializing] = useState(true);
  const [retry, setRetry] = useState(0);
  const [canShowBrowser, setCanShowBrowser] = useState(true);
  const [browserAvailable, setBrowserAvailable] = useState(true);
  const [browserManaged, setBrowserManaged] = useState(false);
  const [error, setError] = useState("");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [notice, notify] = useState("");
  // Session-only view preferences survive dialog unmounts, never app restarts.
  const [exportPreferences, setExportPreferences] = useState(
    defaultExportPreferences,
  );
  const [settingsPanels, setSettingsPanels] = useState<SettingsPanels>({});
  const [dialog, setDialog] = useState("");
  const [helpOpen, setHelpOpen] = useState(false);
  const [findRequest, requestFind] = useState(0);
  const pendingHistory = useRef<ScanTask>(undefined);
  function openDialog(name: string) {
    setDialog(name);
    setDialogOpen(true);
  }
  function closeDialog() {
    setLanguagePreview(undefined);
    setThemePreview(undefined);
    setDialogOpen(false);
  }
  function dialogExited() {
    if (dialogOpen) return;
    setDialog("");
    if (pendingHistory.current) {
      openTask(pendingHistory.current);
      pendingHistory.current = undefined;
    }
  }
  const [tab, setTab] = useState(0);
  const [mobilePanel, setMobilePanel] = useState("domains");
  // Keep the panel being used when a resize or zoom leaves room for just one.
  function rememberPanel(event: React.SyntheticEvent) {
    if (!(event.target instanceof Element)) return;
    if (event.target.closest(".analysis-panel")) setMobilePanel("analysis");
    else if (event.target.closest(".domain-panel")) setMobilePanel("domains");
  }
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState<RequestFilter>(emptyFilter);
  function openTimeouts() {
    setHelpOpen(false);
    setFilter({ ...emptyFilter, status: "timed_out" });
    setTab(1);
    setMobilePanel("analysis");
  }
  const {
    task,
    setTask,
    domains,
    requests,
    total,
    logs,
    connection,
    archive,
    removed,
    syncingResults,
  } = useScan(id, filter);
  const address = useScanAddress(task && savedScanTarget(task));
  const systemDark = useMediaQuery("(prefers-color-scheme: dark)");
  const [nativeDark, setNativeDark] = useState(
    () => window.castoriceWindow?.systemDark,
  );
  useEffect(() => {
    const changed = (event: Event) => {
      setNativeDark((event as CustomEvent<boolean | undefined>).detail);
    };
    window.addEventListener("castorice-system-theme", changed);
    return () => window.removeEventListener("castorice-system-theme", changed);
  }, []);
  const {
    zoom,
    changeZoom,
    supported: zoomSupported,
    zoomOpen,
    setZoomOpen,
  } = useAppZoom();
  useEffect(() => {
    function preventPageSelection(event: KeyboardEvent) {
      if (isApplicationSelectAll(event)) event.preventDefault();
    }
    window.addEventListener("keydown", preventPageSelection);
    return () => window.removeEventListener("keydown", preventPageSelection);
  }, []);
  const { activeTask: backgroundTask, rememberActive } = useActiveScan(task);
  const currentActive = active(task)
    ? task
    : active(backgroundTask)
      ? backgroundTask
      : undefined;
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const appearance = themePreview ?? settings ?? startupAppearance;
  const dark =
    appearance.theme === "dark" ||
    (appearance.theme === "system" && (nativeDark ?? systemDark));
  const theme = useMemo(
    () => makeTheme(dark, reducedMotion, appearance.theme_color, language),
    [dark, reducedMotion, appearance.theme_color, language],
  );
  useLayoutEffect(() => {
    const meta = document.querySelector<HTMLMetaElement>(
      'meta[name="theme-color"]',
    );
    if (meta) meta.content = theme.palette.primary.main;
  }, [theme.palette.primary.main]);
  const chosenDomains = useMemo(
    () => domains.filter((d) => isExportable(d) && !excluded.has(d.hostname)),
    [domains, excluded],
  );
  useEffect(() => {
    let cancelled = false;
    void Promise.all([
      api<Settings>("/settings"),
      api<{
        visible_browser: boolean;
        browser_available?: boolean;
        browser_managed?: boolean;
      }>("/health"),
    ])
      .then(([s, capabilities]) => {
        if (cancelled) return;
        setCanShowBrowser(capabilities.visible_browser);
        setBrowserAvailable(capabilities.browser_available !== false);
        setBrowserManaged(!!capabilities.browser_managed);
        setSettings(s);
      })
      .catch((e) => {
        if (!cancelled) setError(errorMessage(e));
      })
      .finally(() => {
        if (!cancelled) setInitializing(false);
      });
    return () => {
      cancelled = true;
    };
  }, [retry]);
  useEffect(() => {
    if (!initializing) window.castoriceWindow?.command("ready");
  }, [initializing]);
  function selectMode(mode: ScanOptions["mode"]) {
    if (!settings) return;
    setSettings({ ...settings, scan: { ...settings.scan, mode } });
    // Keep rapid selections in click order, including a subsequent dialog save.
    preferenceSave.current = preferenceSave.current
      .then(() => api<void>("/settings/scan-mode", "PUT", { mode }))
      .catch(() => notify(tr("扫描模式未能保存，本次选择仅在当前窗口生效")));
  }
  function saveRulePanel(collapsed: boolean) {
    setSettings(
      (current) => current && { ...current, rule_panel_collapsed: collapsed },
    );
    preferenceSave.current = preferenceSave.current
      .then(() => api<void>("/settings/rule-panel", "PUT", { collapsed }))
      .catch(() =>
        notify(tr("规则库侧栏状态未能保存，本次选择仅在当前窗口生效")),
      );
  }
  async function saveSettings(draft: Settings) {
    await preferenceSave.current;
    const saved = await api<Settings>("/settings", "PUT", draft);
    setSettings(saved);
    setScanNetwork(undefined);
  }
  const selectedMode = settings?.scan.mode;
  const options: ScanOptions | undefined =
    settings && selectedMode
      ? {
          ...settings.scan,
          ...networkOverride,
          mode:
            !canShowBrowser && selectedMode === "interactive"
              ? "quick"
              : selectedMode,
          visible: canShowBrowser && settings.scan.visible,
        }
      : undefined;
  function resetView() {
    setExcluded(new Set());
    setFilter(emptyFilter);
    setTab(0);
  }
  function openTask(t: ScanTask) {
    setHelpOpen(false);
    const host = taskAddress(t);
    setResetting(false);
    resetView();
    setMobilePanel("domains");
    setTask((current) => (current?.id === t.id ? current : t));
    setID(t.id);
    address.edit(host);
    setHistoryTarget(host ? "" : scanTargetLabel(t.target_url));
  }
  const running = !!currentActive;
  const otherTask = currentActive?.id !== id ? currentActive : undefined;
  // Keep the viewed record's input intact until the background scan finishes.
  const displayedURL = otherTask ? taskAddress(otherTask) : address.value;
  const networkURL =
    (otherTask ? savedScanTarget(otherTask) : address.target)?.url ||
    displayedURL;
  useEffect(() => {
    if (!removed || removed !== id) return;
    setID("");
    setHistoryTarget("");
    resetView();
    setError("");
    if (dialog === "export") closeDialog();
    notify(tr("此任务已被删除，已关闭过期结果"));
  }, [removed, id]);
  function requestReset() {
    if (resetting || running || busy || initializing) return;
    if (reducedMotion) reset();
    else setResetting(true);
  }
  function reset(keepDialog = false) {
    if ((!keepDialog && running) || active(task) || busy || initializing)
      return;
    setID("");
    setTask(undefined);
    address.edit("");
    setHistoryTarget("");
    setError("");
    notify("");
    if (!keepDialog) closeDialog();
    setResetCount((v) => v + 1);
    resetView();
    setMobilePanel("domains");
  }
  async function start() {
    if (!options || busy || running || resetting) return;
    setBusy(true);
    setError("");
    try {
      const target = await address.prepare(address.value);
      if (!target) return;
      address.setIssue(undefined);
      const scan = await api<ScanTask>("/scans", "POST", {
        url: target.url,
        options,
        root_only: true,
      });
      setScanNetwork((current) =>
        current === networkOverride ? undefined : current,
      );
      resetView();
      setHistoryTarget("");
      setID(scan.id);
      setTask(scan);
      rememberActive(scan);
    } catch (e) {
      address.setIssue(e);
    } finally {
      setBusy(false);
    }
  }
  async function stop() {
    if (!currentActive) return;
    setBusy(true);
    try {
      await api(`/scans/${currentActive.id}/stop`, "POST");
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  async function setRecordingPaused(paused: boolean) {
    if (!currentActive) return;
    const recordingID = currentActive.id;
    setRecordingPending(true);
    try {
      const result = await api<{ recording_paused: boolean }>(
        `/scans/${recordingID}/recording`,
        "POST",
        { paused },
      );
      const apply = (old?: ScanTask) =>
        old?.id === recordingID && old.status === "running"
          ? { ...old, recording_paused: result.recording_paused }
          : old;
      setTask(apply);
      rememberActive(apply);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setRecordingPending(false);
    }
  }
  return (
    <ThemeProvider theme={theme}>
      <CssBaseline enableColorScheme />
      <Box className="app-shell">
        <AppTitleBar
          zoom={zoom}
          minZoom={minZoom}
          maxZoom={maxZoom}
          zoomSupported={zoomSupported}
          zoomOpen={zoomOpen}
          setZoomOpen={setZoomOpen}
          onZoom={changeZoom}
          onFind={() => requestFind((value) => value + 1)}
          onLibrary={() => openDialog("rules")}
          onHistory={() => openDialog("history")}
          onNetwork={() => openDialog("network")}
          onSettings={() => openDialog("settings")}
          helpOpen={helpOpen}
          onHelp={() => setHelpOpen((open) => !open)}
        />
        <Box
          component="main"
          className="app-main scroll-region"
          inert={helpOpen}
          tabIndex={0}
          aria-label={tr("扫描工作区")}
        >
          {initializing && (
            <Stack direction="row" sx={{ alignItems: "center", gap: 1 }}>
              <CircularProgress size={16} />
              <Typography variant="body2">{tr("连接本地服务…")}</Typography>
            </Stack>
          )}
          <Collapse in={!!error} unmountOnExit>
            <Alert severity="error" onClose={() => setError("")}>
              {tipText(error)}
            </Alert>
          </Collapse>
          {!initializing && !settings && (
            <Button
              onClick={() => {
                setError("");
                setInitializing(true);
                setRetry((old) => old + 1);
              }}
            >
              {tr("重新连接")}
            </Button>
          )}
          {settings && options && (
            <>
              {!browserAvailable && (
                <Alert severity="warning">
                  {tr(
                    "采集需要 Chrome、Edge 或 Chromium。请在运行服务的电脑安装浏览器，再重新打开应用",
                  )}
                </Alert>
              )}
              <ScanControls
                url={displayedURL}
                setURL={address.edit}
                onNormalize={address.prepare}
                addressIssue={otherTask ? "" : address.issue}
                addressNotice={otherTask ? "" : address.notice}
                showingEarlierResult={!!task && !running}
                repeat={
                  address.matchesPrevious && task?.options.mode === options.mode
                }
                historyTarget={otherTask ? "" : historyTarget}
                onReturn={otherTask ? () => openTask(otherTask) : undefined}
                browserAvailable={browserAvailable}
                options={options}
                setMode={selectMode}
                canShowBrowser={canShowBrowser}
                running={running}
                busy={busy || initializing}
                interactiveTask={
                  currentActive?.options.mode === "interactive" &&
                  currentActive.status === "running"
                    ? currentActive
                    : undefined
                }
                recordingPending={recordingPending}
                onRecordingChange={(paused) => void setRecordingPaused(paused)}
                onStart={() => void start()}
                onStop={() => void stop()}
                resetting={resetting}
                onReset={requestReset}
              />
              <Box className="mobile-switch">
                <Button
                  size="small"
                  variant={mobilePanel === "domains" ? "contained" : "text"}
                  onClick={() => setMobilePanel("domains")}
                >
                  {tr("域名")}
                </Button>
                <Button
                  size="small"
                  variant={mobilePanel === "analysis" ? "contained" : "text"}
                  onClick={() => setMobilePanel("analysis")}
                >
                  {tr("实时分析")}
                </Button>
              </Box>
              <Fade
                appear={false}
                in={!resetting}
                timeout={{
                  exit: theme.transitions.duration.shortest,
                  enter: theme.transitions.duration.short,
                }}
                onExited={() => {
                  setResetting(false);
                  reset();
                }}
              >
                <Box
                  className="workspace"
                  data-mobile-panel={mobilePanel}
                  onPointerDownCapture={rememberPanel}
                  onFocusCapture={rememberPanel}
                  inert={resetting}
                >
                  <DomainPanel
                    key={`domains:${id}:${resetCount}`}
                    task={task}
                    syncingResults={syncingResults}
                    domains={domains}
                    excluded={excluded}
                    onSelect={(hosts, selected) =>
                      setExcluded((old) => {
                        const value = new Set(old);
                        for (const host of hosts) {
                          if (selected) value.delete(host);
                          else value.add(host);
                        }
                        return value;
                      })
                    }
                    onExport={() => openDialog("export")}
                    onRequests={(host) => {
                      setFilter({ ...filter, host, exactHost: true, page: 0 });
                      setTab(1);
                      setMobilePanel("analysis");
                    }}
                    notify={notify}
                  />
                  <AnalysisPanel
                    key={`analysis:${id}:${resetCount}`}
                    task={task}
                    onTimeouts={openTimeouts}
                    browserManaged={browserManaged}
                    connection={connection}
                    syncingResults={syncingResults}
                    requests={requests}
                    total={total}
                    filter={filter}
                    setFilter={setFilter}
                    logs={logs}
                    archive={archive}
                    tab={tab}
                    setTab={setTab}
                    logLevel={settings.log_level}
                    notify={notify}
                  />
                </Box>
              </Fade>
            </>
          )}
        </Box>
        <AnalysisHelp
          open={helpOpen}
          onClose={() => setHelpOpen(false)}
          timeouts={task?.summary?.timed_out ?? 0}
          showTimeouts={openTimeouts}
        />
        <RuleUpdatesProvider>
          <Suspense
            fallback={
              <CircularProgress
                aria-label={tr("正在打开")}
                size={22}
                sx={{ position: "fixed", top: "45%", left: "48%" }}
              />
            }
          >
            {dialog === "settings" && settings && (
              <SettingsDialog
                expanded={settingsPanels}
                onExpand={setSettingsPanels}
                open={dialogOpen}
                onExited={dialogExited}
                canShowBrowser={canShowBrowser}
                browserManaged={browserManaged}
                settings={settings}
                onPreview={setThemePreview}
                onLanguagePreview={setLanguagePreview}
                onSave={saveSettings}
                onClose={closeDialog}
                notify={notify}
              />
            )}
            {dialog === "network" && options && (
              <NetworkDialog
                open={dialogOpen}
                onExited={dialogExited}
                onClose={closeDialog}
                url={networkURL}
                label={networkURL.trim()}
                options={options}
                onApply={({ dns_mode, dns_provider, upstream_proxy }) => {
                  setScanNetwork({ dns_mode, dns_provider, upstream_proxy });
                }}
                notify={notify}
              />
            )}
            {dialog === "history" && (
              <HistoryDialog
                open={dialogOpen}
                onExited={dialogExited}
                notify={notify}
                onDeleted={(result: HistoryDeletion) => {
                  if (result.ids.includes(id)) reset(true);
                }}
                onClose={closeDialog}
                onOpen={(record) => {
                  pendingHistory.current = record;
                  closeDialog();
                }}
              />
            )}
            {dialog === "rules" && (
              <RuleLibrary
                collapsed={settings?.rule_panel_collapsed}
                onCollapse={saveRulePanel}
                open={dialogOpen}
                onExited={dialogExited}
                zoom={zoom}
                onClose={closeDialog}
                notify={notify}
              />
            )}
            {dialog === "export" && task && settings && (
              <ExportDialog
                preferences={exportPreferences}
                onPreferencesChange={setExportPreferences}
                open={dialogOpen}
                onExited={dialogExited}
                task={task}
                domains={chosenDomains}
                settings={settings}
                onClose={closeDialog}
                notify={notify}
              />
            )}
          </Suspense>
        </RuleUpdatesProvider>
        <Snackbar
          key={notice}
          open={!!notice}
          anchorOrigin={
            dialog === "settings"
              ? { vertical: "top", horizontal: "center" }
              : undefined
          }
          autoHideDuration={4500}
          disableWindowBlurListener
          onClose={(_, reason) => {
            // Clicking another directory can replace the previous notice immediately.
            if (dialog !== "settings" || reason !== "clickaway") notify("");
          }}
          message={tipText(notice)}
          sx={{ pointerEvents: "none" }}
        />
      </Box>
      <PageFind request={findRequest} zoom={zoom} />
    </ThemeProvider>
  );
}
