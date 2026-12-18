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
  HubRounded,
  MenuBookRounded,
  MinimizeRounded,
  NetworkCheckRounded,
  RemoveRounded,
  SearchRounded,
  SettingsRounded,
  FilterNoneRounded,
} from "@mui/icons-material";
import { APP_VERSION } from "../version";

export default function AppTitleBar({
  zoom,
  minZoom,
  maxZoom,
  zoomSupported,
  onZoom,
  onFind,
  onLibrary,
  onHistory,
  onNetwork,
  onSettings,
}: {
  zoom: number;
  minZoom: number;
  maxZoom: number;
  zoomSupported: boolean;
  onZoom: (action: "in" | "out" | "reset") => void;
  onFind: () => void;
  onLibrary: () => void;
  onHistory: () => void;
  onNetwork: () => void;
  onSettings: () => void;
}) {
  const desktop = window.castoriceWindow;
  const [maximized, setMaximized] = useState(() => desktop?.maximized || false);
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
      position="static"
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
      >
        <Box
          className="titlebar-brand"
          data-window-drag={desktop ? "" : undefined}
          onPointerDown={(event) => {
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
          onDoubleClick={() => desktop?.command("toggle-maximize")}
        >
          <HubRounded color="primary" fontSize="small" />
          <Typography noWrap sx={{ fontSize: 14, fontWeight: 700 }}>
            <Box component="span" className="brand-full">
              Castorice-WebRuleAnalyzer
            </Box>
            <Box component="span" className="brand-short">
              规则分析器
            </Box>
            <Typography
              component="span"
              variant="caption"
              color="text.secondary"
              sx={{ ml: 0.75 }}
            >
              {APP_VERSION}
            </Typography>
          </Typography>
        </Box>
        <Box className="titlebar-zoom" role="group" aria-label="界面缩放">
          {!zoomSupported ? (
            <Tooltip describeChild title="请使用浏览器菜单或快捷键调节缩放">
              <Typography variant="caption">浏览器缩放</Typography>
            </Tooltip>
          ) : (
            <>
              <IconButton
                size="small"
                aria-label="缩小"
                disabled={zoom === minZoom}
                onClick={() => onZoom("out")}
              >
                <RemoveRounded fontSize="small" />
              </IconButton>
              <Button
                className="titlebar-zoom-value"
                size="small"
                color="inherit"
                aria-label={`缩放 ${zoom}%，恢复默认缩放`}
                onClick={() => onZoom("reset")}
              >
                {zoom}%
              </Button>
              <IconButton
                size="small"
                aria-label="放大"
                disabled={zoom === maxZoom}
                onClick={() => onZoom("in")}
              >
                <AddRounded fontSize="small" />
              </IconButton>
            </>
          )}
        </Box>
        <Box className="titlebar-tools" role="group" aria-label="软件功能">
          <Tooltip title="页面查找（Ctrl+F / ⌘F）">
            <IconButton
              aria-label="页面查找"
              aria-keyshortcuts="Control+F Meta+F"
              onClick={onFind}
            >
              <SearchRounded />
            </IconButton>
          </Tooltip>
          <Button
            className="titlebar-library"
            aria-label="开源规则库"
            size="small"
            variant="outlined"
            startIcon={<MenuBookRounded />}
            onClick={onLibrary}
          >
            <span className="library-label">开源规则库</span>
          </Button>
          <Tooltip title="扫描历史">
            <IconButton aria-label="扫描历史" onClick={onHistory}>
              <HistoryRounded />
            </IconButton>
          </Tooltip>
          <Tooltip title="网络诊断">
            <IconButton aria-label="网络诊断" onClick={onNetwork}>
              <NetworkCheckRounded />
            </IconButton>
          </Tooltip>
          <Tooltip title="软件设置">
            <IconButton aria-label="软件设置" onClick={onSettings}>
              <SettingsRounded />
            </IconButton>
          </Tooltip>
        </Box>
        {desktop && (
          <Box className="window-buttons" sx={{ borderColor: "divider" }}>
            <Tooltip describeChild title="最小化">
              <IconButton
                aria-label="最小化"
                onClick={() => desktop.command("minimize")}
              >
                <MinimizeRounded
                  sx={{ fontSize: 17, transform: "translateY(-3px)" }}
                />
              </IconButton>
            </Tooltip>
            <Tooltip describeChild title={maximized ? "还原" : "最大化"}>
              <IconButton
                aria-label={maximized ? "还原" : "最大化"}
                onClick={() => desktop.command("toggle-maximize")}
              >
                {maximized ? (
                  <FilterNoneRounded sx={{ fontSize: 14 }} />
                ) : (
                  <CropSquareRounded sx={{ fontSize: 18 }} />
                )}
              </IconButton>
            </Tooltip>
            <Tooltip describeChild title="关闭窗口">
              <IconButton
                className="window-close"

                aria-label="关闭窗口"
                onClick={() => desktop.command("close")}
              >
                <CloseRounded sx={{ fontSize: 18 }} />
              </IconButton>
            </Tooltip>
          </Box>
        )}
      </Toolbar>
    </AppBar>
  );
}
