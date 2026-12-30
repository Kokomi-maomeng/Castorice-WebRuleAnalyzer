import { tr } from "../i18n";
import { useId } from "react";
import {
  Box,
  FormControlLabel,
  Stack,
  Switch,
  Tab,
  Tabs,
  Typography,
} from "@mui/material";
import type { ScanOptions } from "../types";
import { modeNames } from "../utils/format";
import ContextHelp from "./ContextHelp";
import { controlledBrowserHelp, scanModeDescriptions } from "./ScanModeSelect";
import ScanNumberFields from "./ScanNumberFields";
import NetworkOptions from "./NetworkOptions";

export default function ScanSettings({
  scan,
  canShowBrowser,
  onChange,
}: {
  scan: ScanOptions;
  canShowBrowser: boolean;
  onChange: (scan: ScanOptions) => void;
}) {
  const modeID = useId();
  return (
    <>
      <NetworkOptions cards options={scan} onChange={onChange} />
      <Tabs
        selectionFollowsFocus
        aria-label={tr("设置扫描模式")}
        value={scan.mode}
        variant="fullWidth"
        onChange={(_, value: ScanOptions["mode"]) =>
          onChange({ ...scan, mode: value })
        }
        sx={{
          borderBottom: 1,
          borderColor: "divider",
          "& .MuiTab-root": { minWidth: 0, px: 0.75 },
        }}
      >
        {(Object.keys(scanModeDescriptions) as ScanOptions["mode"][]).map(
          (mode) => (
            <Tab
              key={mode}
              id={`${modeID}-${mode}`}
              aria-controls={`${modeID}-panel`}
              label={modeNames[mode]}
              value={mode}
              disabled={mode === "interactive" && !canShowBrowser}
            />
          ),
        )}
      </Tabs>
      <Box
        role="tabpanel"
        id={`${modeID}-panel`}
        aria-labelledby={`${modeID}-${scan.mode}`}
      >
        <Stack direction="row" sx={{ alignItems: "center", gap: 0.5, my: 1 }}>
          <Typography
            className="scan-mode-summary"
            variant="body2"
            color="text.secondary"
          >
            {/* Reserve the tallest description at the current width and language. */}
            {Object.entries(scanModeDescriptions).map(([mode, description]) => (
              <span key={mode} aria-hidden={mode !== scan.mode}>
                {description}
              </span>
            ))}
          </Typography>
          <ContextHelp label={tr("查看扫描配置生效范围")}>
            {scan.mode === "interactive"
              ? tr(
                  "所有受控标签页共用页数上限，包含起始页和失败或中断的页面。重访只累计次数。先达到页数、总时长或请求上限时结束",
                )
              : tr(
                  "保存后的配置用于之后启动的扫描。快速和深度模式下，达到静默阈值时可提前结束观察",
                )}
          </ContextHelp>
        </Stack>
        {!canShowBrowser && (
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
            {tr("自行交互需要服务端图形会话")}
          </Typography>
        )}
        <Box className="scan-grid scan-numbers">
          <ScanNumberFields options={scan} change={onChange} />
        </Box>
        {scan.mode === "interactive" &&
          canShowBrowser &&
          !window.castoriceDesktop && (
            <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
              {tr(
                "受控浏览器在运行采集服务的电脑上打开。远程访问此网页时，请在服务端图形会话操作",
              )}
            </Typography>
          )}
        {canShowBrowser && scan.mode !== "interactive" && (
          <Stack direction="row" sx={{ alignItems: "center", mt: 1, gap: 0.5 }}>
            <ContextHelp label={tr("查看显示受控浏览器说明")}>
              {controlledBrowserHelp()}
            </ContextHelp>
            <FormControlLabel
              labelPlacement="start"
              label={tr("显示受控浏览器")}
              sx={{ flex: 1, m: 0, justifyContent: "space-between" }}
              control={
                <Switch
                  checked={scan.visible}
                  onChange={(_, visible) => onChange({ ...scan, visible })}
                />
              }
            />
          </Stack>
        )}
      </Box>
    </>
  );
}
