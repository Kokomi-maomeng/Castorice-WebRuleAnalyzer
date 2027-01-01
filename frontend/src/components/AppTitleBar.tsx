import OverflowTooltip from "./OverflowTooltip";
import { tr } from "../i18n";
import { useEffect, useRef, useState, type PointerEvent } from "react";
import {
  AppBar,
  Box,
  Button,
  IconButton,
  Toolbar,
  Tooltip,
  Typography,
} from "@mui/material";
import {
  CloseRounded,
  CropSquareRounded,
  AddRounded,
  HistoryRounded,
  HelpOutlineRounded,
  HubRounded,
  MenuBookRounded,
  MinimizeRounded,
  NetworkCheckRounded,
  RemoveRounded,
  SearchRounded,
  SettingsRounded,
  ExpandMoreRounded,
  FilterNoneRounded,
} from "@mui/icons-material";

export default function AppTitleBar({
  zoom,
  minZoom,
  maxZoom,
  zoomSupported,
  zoomOpen,
  setZoomOpen,
  onZoom,
  onFind,
  onLibrary,
  onHistory,
  onNetwork,
  onSettings,
  helpOpen,
  onHelp,
}: {
  zoom: number;
  minZoom: number;
  maxZoom: number;
  zoomSupported: boolean;
  zoomOpen: boolean;
  setZoomOpen: (open: boolean) => void;
  onZoom: (action: "in" | "out" | "reset") => void;
  onFind: () => void;
  onLibrary: () => void;
  onHistory: () => void;
  onNetwork: () => void;
  onSettings: () => void;
  helpOpen: boolean;
  onHelp: () => void;
}) {
  const desktop = window.castoriceWindow;
  const [maximized, setMaximized] = useState(() => desktop?.maximized || false);
  const [trayOpen, setTrayOpen] = useState(false);
  const trayTrigger = useRef<HTMLButtonElement>(null);
  const tools = useRef<HTMLDivElement>(null);
  const zoomValue = useRef<HTMLButtonElement>(null);
  const panelOpen = trayOpen || zoomOpen;
  function closeTools() {
    setTrayOpen(false);
    setZoomOpen(false);
  }
  function activate(action: () => void) {
    closeTools();
    action();
  }
  useEffect(() => {
    if (!panelOpen) return;
    function dismiss(e: Event) {
      const target = e.target;
      if (target instanceof Node && !tools.current?.contains(target)) {
        setTrayOpen(false);
        setZoomOpen(false);
      }
    }
    function escape(e: KeyboardEvent) {
      if (e.key !== "Escape" || document.querySelector('[role="dialog"]'))
        return;
      if (tools.current?.contains(document.activeElement)) {
        if (trayTrigger.current?.offsetWidth) trayTrigger.current.focus();
        else zoomValue.current?.focus();
      }
      setTrayOpen(false);
      setZoomOpen(false);
    }
    document.addEventListener("pointerdown", dismiss, true);
    document.addEventListener("focusin", dismiss);
    window.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", dismiss, true);
      document.removeEventListener("focusin", dismiss);
      window.removeEventListener("keydown", escape);
    };
  }, [panelOpen, setZoomOpen]);
  useEffect(() => {
    if (!zoomOpen) return;
    const id = window.setTimeout(() => {
      if (!tools.current?.matches(":hover, :focus-within")) setZoomOpen(false);
    }, 3200);
    return () => window.clearTimeout(id);
  }, [zoomOpen, zoom, setZoomOpen]);
  useEffect(() => {
    if (
      !trayOpen ||
      !trayTrigger.current ||
      typeof ResizeObserver === "undefined"
    )
      return;
    const observer = new ResizeObserver(() => {
      if (!trayTrigger.current?.offsetWidth) setTrayOpen(false);
    });
    observer.observe(trayTrigger.current);
    return () => observer.disconnect();
  }, [trayOpen]);
  const press = useRef<{ x: number; y: number } | null>(null);
  useEffect(() => {
    if (!desktop) return;
    function changed(event: Event) {
      setMaximized((event as CustomEvent<boolean>).detail);
    }
    window.addEventListener("castorice-window-state", changed);
    return () => window.removeEventListener("castorice-window-state", changed);
  }, [desktop]);
  function move(event: PointerEvent<HTMLDivElement>) {
    const start = press.current;
    if (!start || !(event.buttons & 1)) {
      press.current = null;
      return;
    }
    if (Math.hypot(event.clientX - start.x, event.clientY - start.y) >= 4) {
      press.current = null;
      if (event.currentTarget.hasPointerCapture(event.pointerId))
        event.currentTarget.releasePointerCapture(event.pointerId);
      desktop?.command("move");
    }
  }
  return (
    <AppBar
      className={desktop ? "app-top desktop-top" : "app-top"}
      position="relative"
      color="transparent"
      elevation={0}
      sx={{
        borderBottom: 1,
        borderColor: "divider",
        bgcolor: "background.paper",
      }}
    >
      <Toolbar
        disableGutters
        className={desktop ? "app-titlebar desktop-titlebar" : "app-titlebar"}
        data-maximized={maximized}
        data-zoom-open={zoomOpen}
        data-window-drag={desktop ? "" : undefined}
        onPointerDown={(event) => {
          if ((event.target as Element).closest("button")) return;
          if (desktop && event.button === 0 && event.isPrimary) {
            press.current = { x: event.clientX, y: event.clientY };
            event.currentTarget.setPointerCapture(event.pointerId);
            event.preventDefault();
          }
        }}
        onPointerMove={move}
        onPointerUp={() => {
          press.current = null;
        }}
        onPointerCancel={() => {
          press.current = null;
        }}
        onDoubleClick={(event) => {
          if (!(event.target as Element).closest("button"))
            desktop?.command("toggle-maximize");
        }}
      >
        <Box className="titlebar-brand">
          <HubRounded color="primary" fontSize="small" />
          <OverflowTooltip title="Castorice-WebRuleAnalyzer">
            <Typography
              className="brand-full"
              noWrap
              sx={{ fontSize: 14, fontWeight: 700 }}
            >
              Castorice-WebRuleAnalyzer
            </Typography>
          </OverflowTooltip>
        </Box>
        <OverflowTooltip title={tr("开源规则库")} selector=".library-label">
          <Button
            className="titlebar-library"
            aria-label={tr("开源规则库")}
            size="small"
            variant="outlined"
            startIcon={<MenuBookRounded />}
            onClick={onLibrary}
          >
            <span className="library-label">{tr("开源规则库")}</span>
          </Button>
        </OverflowTooltip>
        <Box className="titlebar-actions">
          <Box className="titlebar-command-area" ref={tools}>
            <IconButton
              ref={trayTrigger}
              className="titlebar-more"
              size="small"
              aria-label={tr("更多工具")}
              aria-expanded={panelOpen}
              aria-controls="titlebar-toolbox"
              onClick={() => (panelOpen ? closeTools() : setTrayOpen(true))}
            >
              <ExpandMoreRounded />
            </IconButton>
            <Box
              id="titlebar-toolbox"
              className="titlebar-toolbox"
              data-open={panelOpen}
              sx={(theme) => ({
                "--toolbox-bg": theme.palette.background.paper,
                "--toolbox-line": theme.palette.divider,
              })}
            >
              <Box
                className="titlebar-zoom"
                role="group"
                aria-label={tr("界面缩放")}
                data-expanded={zoomOpen}
              >
                {!zoomSupported ? (
                  <Tooltip
                    describeChild
                    title={tr("请使用浏览器菜单或快捷键调节缩放")}
                  >
                    <Typography variant="caption">
                      {tr("浏览器缩放")}
                    </Typography>
                  </Tooltip>
                ) : (
                  <>
                    <IconButton
                      className="zoom-step"
                      size="small"
                      aria-label={tr("缩小")}
                      aria-hidden={!zoomOpen}
                      aria-keyshortcuts="Control+- Meta+-"
                      disabled={!zoomOpen || zoom === minZoom}
                      onClick={() => onZoom("out")}
                    >
                      <RemoveRounded fontSize="small" />
                    </IconButton>
                    <Button
                      ref={zoomValue}
                      className="titlebar-zoom-value"
                      size="small"
                      color="inherit"
                      aria-expanded={zoomOpen}
                      aria-label={
                        zoomOpen
                          ? tr("缩放 {0}%，恢复默认缩放", zoom)
                          : tr("缩放 {0}%，展开缩放控件", zoom)
                      }
                      onClick={() => {
                        if (zoomOpen) onZoom("reset");
                        setZoomOpen(!zoomOpen);
                      }}
                    >
                      {zoom}%
                    </Button>
                    <IconButton
                      className="zoom-step"
                      size="small"
                      aria-label={tr("放大")}
                      aria-hidden={!zoomOpen}
                      aria-keyshortcuts="Control++ Meta++"
                      disabled={!zoomOpen || zoom === maxZoom}
                      onClick={() => onZoom("in")}
                    >
                      <AddRounded fontSize="small" />
                    </IconButton>
                  </>
                )}
              </Box>
              <Box
                className="titlebar-tools"
                role="group"
                aria-label={tr("软件功能")}
              >
                <Tooltip title={tr("页面查找（Ctrl+F / ⌘F）")}>
                  <IconButton
                    aria-label={tr("页面查找")}
                    aria-keyshortcuts="Control+F Meta+F"
                    onClick={() => activate(onFind)}
                  >
                    <SearchRounded />
                  </IconButton>
                </Tooltip>
                <Tooltip title={tr("扫描历史")}>
                  <IconButton
                    aria-label={tr("扫描历史")}
                    onClick={() => activate(onHistory)}
                  >
                    <HistoryRounded />
                  </IconButton>
                </Tooltip>
                <Tooltip title={tr("网络诊断")}>
                  <IconButton
                    aria-label={tr("网络诊断")}
                    onClick={() => activate(onNetwork)}
                  >
                    <NetworkCheckRounded />
                  </IconButton>
                </Tooltip>
              </Box>
            </Box>
          </Box>
          <Box className="titlebar-tools titlebar-pinned">
            <Tooltip title={tr("软件设置")}>
              <IconButton
                aria-label={tr("软件设置")}
                onClick={() => activate(onSettings)}
              >
                <SettingsRounded />
              </IconButton>
            </Tooltip>
            <Tooltip
              describeChild
              title={helpOpen ? tr("收起帮助") : tr("帮助")}
            >
              <IconButton
                id="help-toggle"
                aria-label={tr("帮助")}
                aria-expanded={helpOpen}
                aria-controls={helpOpen ? "analysis-help" : undefined}
                onClick={() => activate(onHelp)}
              >
                <HelpOutlineRounded />
              </IconButton>
            </Tooltip>
          </Box>
          {desktop && (
            <Box className="window-buttons" sx={{ borderColor: "divider" }}>
              <Tooltip describeChild title={tr("最小化")}>
                <IconButton
                  aria-label={tr("最小化")}
                  onClick={() => desktop.command("minimize")}
                >
                  <MinimizeRounded
                    sx={{ fontSize: 17, transform: "translateY(-3px)" }}
                  />
                </IconButton>
              </Tooltip>
              <Tooltip
                describeChild
                title={maximized ? tr("还原") : tr("最大化")}
              >
                <IconButton
                  aria-label={maximized ? tr("还原") : tr("最大化")}
                  onClick={() => desktop.command("toggle-maximize")}
                >
                  {maximized ? (
                    <FilterNoneRounded sx={{ fontSize: 14 }} />
                  ) : (
                    <CropSquareRounded sx={{ fontSize: 18 }} />
                  )}
                </IconButton>
              </Tooltip>
              <Tooltip describeChild title={tr("关闭窗口")}>
                <IconButton
                  className="window-close"
                  aria-label={tr("关闭窗口")}
                  onClick={() => desktop.command("close")}
                >
                  <CloseRounded sx={{ fontSize: 18 }} />
                </IconButton>
              </Tooltip>
            </Box>
          )}
        </Box>
      </Toolbar>
    </AppBar>
  );
}
