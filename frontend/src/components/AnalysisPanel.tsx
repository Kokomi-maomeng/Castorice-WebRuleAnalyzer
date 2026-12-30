import { useLogArchive } from "../hooks/useLogArchive";
import OverflowTooltip from "./OverflowTooltip";
import { locale, tr } from "../i18n";
import { moveListFocus } from "../utils/selection";
import ContextHelp from "./ContextHelp";
import AnalysisHelp from "./AnalysisHelp";
import { scanTargetLabel } from "../utils/scanAddress";
import { useLayoutEffect, useRef, useState } from "react";
import type { Instance } from "@popperjs/core";
import WorkspaceEmpty from "./WorkspaceEmpty";
import {
  Box,
  Button,
  Chip,
  Dialog,
  DialogContent,
  DialogTitle,
  Collapse,
  IconButton,
  MenuItem,
  Paper,
  Popper,
  Fade,
  Stack,
  Tab,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TablePagination,
  TableRow,
  Tabs,
  TextField,
  Tooltip,
  Typography,
} from "@mui/material";
import {
  ArticleRounded,
  DownloadRounded,
  ChevronLeftRounded,
  ChevronRightRounded,
  PublicRounded,
  CheckCircleRounded,
  CloseRounded,
  ContentCopyRounded,
  DataObjectRounded,
  DeleteOutlineRounded,
  HubRounded,
  HelpOutlineRounded,
  PauseRounded,
  RadioButtonCheckedRounded,
  RouteRounded,
  WebRounded,
  ExpandMoreRounded,
  WarningAmberRounded,
  StopCircleRounded,
} from "@mui/icons-material";
import type {
  NetworkRequest,
  PageRecord,
  RequestFilter,
  ScanOptions,
  ScanTask,
  TaskEvent,
  LogPage,
} from "../types";
import {
  active,
  errorMessage,
  diagnosticDetails,
  displayMessage,
  date,
  modeNames,
  pageNames,
  reasonNames,
  statusNames,
  time,
  tipText,
} from "../utils/format";
import { copy } from "../services/api";
interface Props {
  task?: ScanTask;
  options: ScanOptions;
  browserManaged: boolean;
  connection?: string;
  syncingResults?: boolean;
  requests: NetworkRequest[];
  total: number;
  filter: RequestFilter;
  setFilter: (f: RequestFilter) => void;
  logs: TaskEvent[];
  archive?: LogPage;
  tab: number;
  setTab: (v: number) => void;
  logLevel: string;
  notify: (s: string) => void;
}

type ScanNotice = {
  message: string;
  details: string;
  tone: "info" | "warning" | "error";
  showTimeouts?: boolean;
};

function scanNotices(t?: ScanTask): ScanNotice[] {
  if (!t) return [];
  const notices: ScanNotice[] = [];
  const reason = t.end_reason ? reasonNames[t.end_reason] || t.end_reason : "";
  const message = tipText(t.diagnostic?.message || t.error || reason);
  const timeouts = t.summary?.timed_out ?? 0;
  const mainTimeout = t.diagnostic?.code === "navigation_timeout";
  if (
    message &&
    !(timeouts && t.end_reason === "completed" && !t.error && !t.diagnostic)
  ) {
    notices.push({
      message,
      showTimeouts: mainTimeout && timeouts > 0,
      details: [
        reason ? tr("{0}。本次扫描仅代表实际访问和观察范围", reason) : message,
        reason && message !== reason && message,
        t.diagnostic?.hint && tipText(t.diagnostic.hint),
        t.diagnostic && diagnosticDetails(t.diagnostic),
      ]
        .filter(Boolean)
        .join("\n"),
      tone:
        t.status === "failed" || t.error
          ? "error"
          : t.diagnostic || t.status === "partial" || t.status === "timed_out"
            ? "warning"
            : "info",
    });
  }
  if (timeouts > 0 && !mainTimeout) {
    const opened = t.options.mode === "quick" && t.summary?.visited_pages === 1;
    notices.push({
      message: opened
        ? tr("页面已打开 · {0} 个资源超时", timeouts)
        : tr("{0} 条请求超时", timeouts),
      details: tr(
        "点击可查看本次全部超时请求。主文档已完成时，图片、样式或脚本超时只计入对应请求，页面仍计为已访问",
      ),
      tone: "warning",
      showTimeouts: true,
    });
  }
  if (
    !active(t) &&
    !(mainTimeout && t.options.mode === "quick") &&
    t.summary &&
    (t.summary.failed_pages ||
      t.summary.blocked_pages ||
      t.summary.pending_pages)
  ) {
    notices.push({
      message: tr("页面覆盖不完整"),
      details: tr(
        "访问失败 {0}，受阻 {1}，未访问 {2}。观察域名可用于排障，网站可用性还需结合请求结果判断",
        t.summary.failed_pages,
        t.summary.blocked_pages,
        t.summary.pending_pages,
      ),
      tone: "warning",
    });
  }
  if (t.test_mode) {
    notices.push({
      message: tr("已启用测试白名单"),
      details: tr("当前任务的测试白名单仅用于本地验收站"),
      tone: "warning",
    });
  }
  return notices;
}
const levels: Record<string, number> = { DEBUG: 0, INFO: 1, WARN: 2, ERROR: 3 };

const requestStates: Record<string, string> = {
  get pending() {
    return tr("等待响应");
  },
  get responding() {
    return tr("接收中");
  },
  get finished() {
    return tr("已完成");
  },
  get failed() {
    return tr("失败");
  },
  get timed_out() {
    return tr("超时");
  },
  get interrupted() {
    return tr("已中断");
  },
  get redirected() {
    return tr("已重定向");
  },
  get open() {
    return tr("连接中");
  },
  get closed() {
    return tr("已关闭");
  },
};

function requestStatus(req: NetworkRequest) {
  const state = requestStates[req.state] || req.state;
  if (!req.status_code) return state;
  return ["failed", "timed_out", "interrupted"].includes(req.state)
    ? `${req.status_code} · ${state}`
    : String(req.status_code);
}
const observationNames: Record<string, string> = {
  get quiet() {
    return tr("达到静默阈值");
  },
  get window() {
    return tr("达到本页观察上限");
  },
  get request_limit() {
    return tr("达到请求数量上限");
  },
  get interrupted() {
    return tr("观察已中断");
  },
};

function describeScan(options: ScanOptions, browser: string, managed: boolean) {
  const selected = (options.browser_path || "").split(/[\\/]/).at(-1);
  const name =
    browser ||
    (managed ? tr("服务端指定浏览器") : selected || tr("自动检测浏览器"));
  const limit =
    options.max_seconds > 0
      ? tr("{0}s 上限", options.max_seconds)
      : tr("时长未记录");
  return tr(
    "{0} · {1} · {2} · 独立临时 Profile",
    modeNames[options.mode] || tr("扫描"),
    limit,
    name,
  );
}

export default function AnalysisPanel(p: Props) {
  const [openedRequest, setDetail] = useState<NetworkRequest>();
  const detail =
    openedRequest &&
    (p.requests.find((r) => r.id === openedRequest.id) ?? openedRequest);
  const [detailOpen, setDetailOpen] = useState(false);
  function openDetail(request: NetworkRequest) {
    setDetail(request);
    setDetailOpen(true);
  }
  const previousTab = useRef(0);
  const [logFilter, setLogFilter] = useState("");
  const [cleared, setCleared] = useState(0);
  const t = p.task;
  const running = active(t);
  const notices = scanNotices(t);
  if (p.connection) {
    notices.push({
      message: tr("实时连接暂不可用"),
      details: tipText(p.connection),
      tone: "warning",
    });
  } else if (p.syncingResults) {
    notices.push({
      message: tr("正在补取最终采集结果…"),
      details: tr("补取完成后将显示最终请求和域名"),
      tone: "info",
    });
  }
  const recordedInfo = t
    ? tr(
        "本次 · {0}{1}",
        describeScan(t.options, t.browser || "", p.browserManaged),
        t.ip_count > 0 ? tr(" · 另有 {0} 个 IP 主机", t.ip_count) : "",
      )
    : "";
  const nextInfo = tr(
    "下次 · {0}",
    describeScan(p.options, "", p.browserManaged),
  );
  const scanInfo = running ? recordedInfo : nextInfo;
  const archive = useLogArchive(t?.id, p.archive, p.notify);
  const visible = archive.visible;
  const logList = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (logList.current) logList.current.scrollTop = 0;
  }, [visible]);
  const filteredLogs = (visible?.items ?? p.logs).filter(
    (l) =>
      l.id > cleared &&
      (logFilter
        ? l.level === logFilter
        : levels[l.level] >= levels[p.logLevel]),
  );
  const filter = (key: keyof RequestFilter, value: string) =>
    p.setFilter({ ...p.filter, page: 0, [key]: value });
  function openTimeouts() {
    p.setFilter({
      host: "",
      method: "",
      type: "",
      status: "timed_out",
      page: 0,
    });
    p.setTab(1);
  }
  const stageEvents = p.logs.filter((l) =>
    [
      "created",
      "browser",
      "navigation",
      "page_loaded",
      "explore",
      "interactive",
      "recording_paused",
      "recording_resumed",
      "extract",
      "ended",
      "stopping",
    ].includes(l.kind),
  );
  const steps = useRef<HTMLDivElement>(null);
  const followSteps = useRef(true);
  const lastStep = stageEvents.at(-1)?.id;
  // The final event can arrive one refresh after the terminal status.
  const followingLive = running || p.syncingResults;
  const wasLive = useRef(followingLive);
  useLayoutEffect(() => {
    const list = steps.current;
    if (list && followSteps.current && (followingLive || wasLive.current)) {
      list.scrollTop = list.scrollHeight;
    }
    wasLive.current = followingLive;
  }, [lastStep, p.tab, followingLive]);
  const pages = t?.pages ?? [];
  const visited = pages.filter(hasVisits);
  return (
    <Paper
      component="section"
      className="analysis-panel"
      sx={{
        border: 1,
        borderColor: "divider",
        minWidth: 0,
        minHeight: 0,
        display: "flex",
        flexDirection: "column",
        overflow: "hidden",
      }}
    >
      <Box className="analysis-heading panel-heading">
        <Box className="analysis-heading-main">
          <Typography variant="h6">{tr("实时抓取与分析")}</Typography>
          <ScanStatus key={t?.id} task={t} />
          <Button
            id="analysis-help-toggle"
            size="small"
            className="analysis-help-toggle"
            startIcon={<HelpOutlineRounded />}
            aria-pressed={p.tab === 4}
            aria-controls={p.tab === 4 ? "analysis-help" : undefined}
            onClick={() => {
              if (p.tab === 4) p.setTab(previousTab.current);
              else {
                previousTab.current = p.tab;
                p.setTab(4);
              }
            }}
          >
            {tr("帮助")}
          </Button>
        </Box>
        {notices.map(({ message, details, tone, showTimeouts }) => (
          <Box className="analysis-notice" role="status" key={message}>
            {showTimeouts ? (
              <Button
                size="small"
                color={tone}
                aria-label={tr("{0}，查看超时请求", message)}
                onClick={openTimeouts}
                sx={{
                  py: 0.25,
                  px: 0.5,
                  textDecoration: "underline",
                  textUnderlineOffset: "3px",
                }}
              >
                {message}
              </Button>
            ) : (
              <Typography
                variant="body2"
                color={tone === "info" ? "text.secondary" : tone + ".main"}
              >
                {message}
              </Typography>
            )}
            <ContextHelp
              label={tr("查看{0}详情", message)}
              error={tone === "error"}
              warning={tone === "warning"}
              alignEnd
            >
              {details}
            </ContextHelp>
          </Box>
        ))}
      </Box>
      <Box className="analysis-tab-row" sx={{ borderColor: "divider" }}>
        <Tabs
          selectionFollowsFocus
          aria-label={tr("采集分析视图")}
          value={p.tab === 4 ? false : p.tab}
          onChange={(_, value) => p.setTab(value)}
          variant="scrollable"
          scrollButtons="auto"
          allowScrollButtonsMobile
          sx={{
            px: 1,
            "& .MuiTab-root": { px: 0.75, minWidth: 0 },
            "& .MuiTab-icon": { mr: 0.5 },
            "& .MuiTabs-scrollButtons": { width: 24 },
          }}
        >
          <Tab
            id="analysis-tab-flow"
            aria-controls="analysis-flow"
            icon={<RouteRounded sx={{ fontSize: 18 }} />}
            iconPosition="start"
            label={tr("运行记录")}
          />
          <Tab
            id="analysis-tab-requests"
            aria-controls="analysis-requests"
            icon={<HubRounded sx={{ fontSize: 18 }} />}
            iconPosition="start"
            label={tr("网络请求{0}", t ? ` (${t.request_count})` : "")}
          />
          <Tab
            id="analysis-tab-pages"
            aria-controls="analysis-pages"
            icon={<WebRounded sx={{ fontSize: 18 }} />}
            iconPosition="start"
            label={
              t ? tr("已访问页面 ({0})", visited.length) : tr("已访问页面")
            }
          />
          <Tab
            id="analysis-tab-logs"
            aria-controls="analysis-logs"
            icon={<ArticleRounded sx={{ fontSize: 18 }} />}
            iconPosition="start"
            label={tr("运行日志")}
          />
        </Tabs>
        {scanInfo && (
          <OverflowTooltip
            extra={!running && !!recordedInfo}
            title={
              !running && recordedInfo
                ? `${nextInfo}\n${recordedInfo}`
                : scanInfo
            }
          >
            <Typography
              className="analysis-scan-info"
              variant="caption"
              color="text.secondary"
            >
              {scanInfo}
            </Typography>
          </OverflowTooltip>
        )}
      </Box>
      {p.tab === 0 && (
        <Box
          className="analysis-body scroll-region"
          tabIndex={0}
          sx={{ p: 2 }}
          role="tabpanel"
          id="analysis-flow"
          aria-labelledby="analysis-tab-flow"
        >
          {!t ? (
            <WorkspaceEmpty icon={<DataObjectRounded />}>
              {tr("输入网址后开始采集")}
            </WorkspaceEmpty>
          ) : (
            <>
              <Box className="analysis-metrics">
                {[
                  [tr("观察域名"), t.domain_count],
                  ...(t.summary
                    ? [
                        [tr("已取得响应"), t.summary.responded],
                        [tr("请求失败"), t.summary.connection_failed],
                        [tr("HTTP 异常"), t.summary.http_error],
                        [tr("未完成"), t.summary.unfinished],
                      ]
                    : []),
                ].map(([label, value]) => (
                  <Box
                    key={label}
                    className="analysis-metric"
                    sx={{
                      bgcolor: "action.hover",
                    }}
                  >
                    <Typography variant="h5">{value}</Typography>
                    <Box className="analysis-metric-label">
                      <Typography variant="caption" color="text.secondary">
                        {label}
                      </Typography>
                      {label === tr("请求失败") && (
                        <ContextHelp
                          className="analysis-inline-help"
                          label={tr("查看请求失败统计说明")}
                        >
                          {tr(
                            "「已取得响应」按是否收到 HTTP 状态码统计，「请求失败」包含超时。收到响应后如果加载失败，同一条请求会同时计入这两项",
                          )}
                        </ContextHelp>
                      )}
                    </Box>
                  </Box>
                ))}
              </Box>
              <Typography variant="body2" className="current-page">
                <strong>
                  {t.options.mode === "interactive"
                    ? tr("最近记录页面")
                    : tr("当前页面")}
                </strong>
                <SiteIcon icons={t.favicons} id={t.current_favicon} />
                <span>{t.current_page || scanTargetLabel(t.target_url)}</span>
              </Typography>
              {t.page_title || t.main_status ? (
                <Typography
                  variant="body2"
                  sx={{ mt: 0.5, overflowWrap: "anywhere" }}
                >
                  {t.page_title}
                  {t.page_title && t.main_status ? " · " : ""}
                  {t.main_status ? `HTTP ${t.main_status}` : ""}
                </Typography>
              ) : null}
              <Stack
                role="region"
                aria-label={tr("最近采集事件")}
                ref={steps}
                onScroll={(event) => {
                  const list = event.currentTarget;
                  followSteps.current =
                    list.scrollHeight - list.scrollTop - list.clientHeight < 16;
                }}
                className="scroll-region scan-steps"
                tabIndex={0}
                sx={{ mt: 1 }}
              >
                {stageEvents.map((e, index, arr) => (
                  <Stack key={e.id} direction="row" className="scan-step">
                    <Box
                      sx={{
                        mt: 0.75,
                        width: 8,
                        height: 8,
                        flexShrink: 0,
                        borderRadius: "50%",
                        bgcolor:
                          index === arr.length - 1 && running
                            ? "primary.main"
                            : "secondary.main",
                      }}
                    />
                    <Typography
                      variant="body2"
                      component="strong"
                      className="scan-step-name"
                    >
                      {displayMessage(e.message)}
                    </Typography>
                    <Typography
                      component="time"
                      dateTime={e.time}
                      title={date(e.time)}
                      variant="caption"
                      color="text.secondary"
                    >
                      {time(e.time)}
                    </Typography>
                  </Stack>
                ))}
              </Stack>
            </>
          )}
        </Box>
      )}
      {p.tab === 1 && (
        <Box
          className="analysis-body requests-body"
          role="tabpanel"
          id="analysis-requests"
          aria-labelledby="analysis-tab-requests"
        >
          <Box className="request-filters">
            <TextField
              label={p.filter.exactHost ? tr("精确主机") : tr("域名过滤")}
              value={p.filter.host}
              onChange={(e) =>
                p.setFilter({
                  ...p.filter,
                  host: e.target.value,
                  exactHost: false,
                  page: 0,
                })
              }
            />
            <TextField
              select
              label={tr("方法")}
              value={p.filter.method}
              onChange={(e) => filter("method", e.target.value)}
            >
              {[
                "",
                "GET",
                "POST",
                "PUT",
                "PATCH",
                "DELETE",
                "OPTIONS",
                "HEAD",
              ].map((v) => (
                <MenuItem value={v} key={v}>
                  {v || tr("全部")}
                </MenuItem>
              ))}
            </TextField>
            <OverflowTooltip
              selector=".MuiSelect-select"
              title={p.filter.type || tr("全部")}
            >
              <TextField
                select
                label={tr("类型")}
                value={p.filter.type}
                onChange={(e) => filter("type", e.target.value)}
              >
                {[
                  "",
                  "Document",
                  "Fetch",
                  "XHR",
                  "Script",
                  "Stylesheet",
                  "Image",
                  "Font",
                  "WebSocket",
                  "Media",
                  "Other",
                ].map((v) => (
                  <MenuItem value={v} key={v}>
                    {v || tr("全部")}
                  </MenuItem>
                ))}
              </TextField>
            </OverflowTooltip>
            <TextField
              select
              label={tr("状态")}
              value={p.filter.status}
              onChange={(e) => filter("status", e.target.value)}
            >
              {[
                ["", tr("全部")],
                ["2", "2xx"],
                ["3", "3xx"],
                ["4", "4xx"],
                ["5", "5xx"],
                ["failed", tr("请求失败")],
                ["timed_out", tr("请求超时")],
              ].map(([v, label]) => (
                <MenuItem value={v} key={v}>
                  {label}
                </MenuItem>
              ))}
            </TextField>
          </Box>
          <TableContainer
            className="scroll-region"
            role="region"
            aria-label={tr("网络请求列表")}
            onKeyDown={(event) => moveListFocus(event, ["tbody tr[tabindex]"])}
            tabIndex={0}
            sx={{ flex: 1, minHeight: 120 }}
          >
            <Table
              stickyHeader
              size="small"
              sx={{ "& td": { py: 1.3, cursor: "pointer" } }}
            >
              <TableHead>
                <TableRow>
                  {[
                    tr("时间"),
                    "Method",
                    "Host",
                    "Type",
                    "Status",
                    tr("耗时"),
                  ].map((label) => (
                    <TableCell key={label}>{label}</TableCell>
                  ))}
                </TableRow>
              </TableHead>
              <TableBody>
                {p.requests.map((req) => (
                  <TableRow
                    hover
                    key={req.id}
                    onClick={() => openDetail(req)}
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        openDetail(req);
                      }
                    }}
                  >
                    <TableCell sx={{ whiteSpace: "nowrap" }}>
                      <time dateTime={req.time} title={date(req.time)}>
                        {time(req.time)}
                      </time>
                    </TableCell>
                    <TableCell>
                      <Typography
                        variant="caption"
                        color={
                          req.method === "GET"
                            ? "secondary.main"
                            : "primary.main"
                        }
                        sx={{ fontWeight: 700 }}
                      >
                        {req.method}
                      </Typography>
                    </TableCell>
                    <TableCell sx={{ maxWidth: 240, overflowWrap: "anywhere" }}>
                      <OverflowTooltip title={req.hostname}>
                        <span className="domain-name">{req.hostname}</span>
                      </OverflowTooltip>
                    </TableCell>
                    <TableCell>{req.resource_type}</TableCell>
                    <TableCell
                      sx={{
                        color:
                          req.state === "timed_out"
                            ? "warning.main"
                            : req.state === "failed" ||
                                (req.status_code || 0) >= 400
                              ? "error.main"
                              : "text.primary",
                      }}
                    >
                      {requestStatus(req)}
                    </TableCell>
                    <TableCell sx={{ whiteSpace: "nowrap" }}>
                      {req.duration_ms === undefined
                        ? "—"
                        : `${req.duration_ms.toFixed(0)} ms`}
                    </TableCell>
                  </TableRow>
                ))}
                {!p.requests.length && (
                  <TableRow>
                    <TableCell
                      colSpan={6}
                      align="center"
                      sx={{ height: 250, color: "text.secondary" }}
                    >
                      {tr("暂无符合条件的请求")}
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </TableContainer>
          <TablePagination
            className="requests-pager"
            component="div"
            count={p.total}
            page={Math.min(
              p.filter.page,
              Math.max(0, Math.ceil(p.total / 50) - 1),
            )}
            onPageChange={(_, page) => p.setFilter({ ...p.filter, page })}
            rowsPerPage={50}
            rowsPerPageOptions={[50]}
            getItemAriaLabel={(direction) =>
              direction === "next" ? tr("下一页请求") : tr("上一页请求")
            }
            labelDisplayedRows={({ from, to, count }) =>
              tr("{0}–{1} / {2} 条", from, to, count)
            }
          />
        </Box>
      )}
      {p.tab === 2 && (
        <Box
          className="analysis-body scroll-region"
          role="tabpanel"
          tabIndex={0}
          id="analysis-pages"
          aria-labelledby="analysis-tab-pages"
        >
          <VisitedPages
            icons={t?.favicons}
            notify={p.notify}
            visited={visited}
            other={pages.filter((page) => !hasVisits(page))}
          />
        </Box>
      )}
      {p.tab === 3 && (
        <Box
          className="analysis-body logs-body"
          sx={{ p: 2 }}
          role="tabpanel"
          id="analysis-logs"
          aria-labelledby="analysis-tab-logs"
        >
          <Stack
            className="log-toolbar"
            direction="row"
            sx={{ mb: 2, gap: 1, alignItems: "center", flexWrap: "wrap" }}
          >
            <TextField
              select
              label={tr("日志级别")}
              value={logFilter}
              onChange={(e) => setLogFilter(e.target.value)}
              sx={{ width: 140, maxWidth: "100%" }}
            >
              <MenuItem value="">{tr("默认（{0}+）", p.logLevel)}</MenuItem>
              {["DEBUG", "INFO", "WARN", "ERROR"].map((l) => (
                <MenuItem value={l} key={l}>
                  {l}
                </MenuItem>
              ))}
            </TextField>
            <Typography
              variant="caption"
              color="text.secondary"
              sx={{ flex: 1 }}
            >
              {tr("当前 {0} 条", filteredLogs.length.toLocaleString(locale()))}
            </Typography>
            {!!visible?.total && (
              <>
                {visible.total > 2000 && (
                  <>
                    <Typography variant="caption">
                      {tr(
                        "保留 {0} 条",
                        visible.total.toLocaleString(locale()),
                      )}
                    </Typography>
                    <IconButton
                      disabled={archive.busy || !archive.canBack}
                      aria-label={tr("更早的日志")}
                      onClick={() => {
                        setCleared(0);
                        archive.back();
                      }}
                    >
                      <ChevronLeftRounded />
                    </IconButton>
                    <IconButton
                      disabled={archive.busy || !archive.canForward}
                      aria-label={tr("较新的日志")}
                      onClick={() => {
                        setCleared(0);
                        archive.forward();
                      }}
                    >
                      <ChevronRightRounded />
                    </IconButton>
                  </>
                )}
                <Tooltip title={tr("导出全部保留日志")}>
                  <span className="log-download">
                    <IconButton
                      aria-label={tr("导出全部保留日志")}
                      disabled={archive.busy}
                      onClick={archive.save}
                    >
                      <DownloadRounded />
                    </IconButton>
                  </span>
                </Tooltip>
              </>
            )}
            {!!cleared && (
              <Button size="small" onClick={() => setCleared(0)}>
                {tr("恢复显示")}
              </Button>
            )}
            <Tooltip title={tr("清空当前显示")}>
              <IconButton
                aria-label={tr("清空日志显示")}
                onClick={() => setCleared(p.logs.at(-1)?.id || 0)}
              >
                <DeleteOutlineRounded />
              </IconButton>
            </Tooltip>
            <Tooltip title={tr("复制当前日志")}>
              <IconButton
                aria-label={tr("复制日志")}
                onClick={() =>
                  void copy(
                    filteredLogs
                      .map(
                        (l) =>
                          `${date(l.time)} [${l.level}] ${displayMessage(l.message)}`,
                      )
                      .join("\n"),
                  )
                    .then(() => p.notify(tr("日志已复制")))
                    .catch((e) => p.notify(String(e)))
                }
              >
                <ContentCopyRounded />
              </IconButton>
            </Tooltip>
          </Stack>
          <Box
            className="scroll-region analysis-log-list"
            ref={logList}
            tabIndex={0}
            role="region"
            aria-label={tr("扫描日志列表")}
            sx={{
              bgcolor: "action.hover",
              borderRadius: 2,
              p: 1.5,
              flex: 1,
              minHeight: 100,
              overflow: "auto",
            }}
          >
            {filteredLogs.length ? (
              filteredLogs.map((l) => (
                <Box key={l.id} className="analysis-log-entry">
                  <Box
                    component="time"
                    dateTime={l.time}
                    title={date(l.time)}
                    sx={{ flexShrink: 0, color: "text.secondary" }}
                  >
                    {time(l.time)}
                  </Box>
                  <Box
                    component="span"
                    sx={{
                      flexShrink: 0,
                      width: 40,
                      color:
                        l.level === "ERROR"
                          ? "error.main"
                          : l.level === "WARN"
                            ? "warning.main"
                            : "secondary.main",
                    }}
                  >
                    {l.level}
                  </Box>
                  <Box component="span" className="analysis-log-message">
                    {displayMessage(l.message)}
                  </Box>
                </Box>
              ))
            ) : (
              <Typography variant="body2" color="text.secondary">
                {tr("暂无日志")}
              </Typography>
            )}
          </Box>
        </Box>
      )}
      {p.tab === 4 && (
        <AnalysisHelp
          timeouts={t?.summary?.timed_out ?? 0}
          showTimeouts={openTimeouts}
        />
      )}
      <Dialog
        aria-labelledby="request-detail-title"
        open={detailOpen}
        onClose={() => setDetailOpen(false)}
        slotProps={{
          transition: { onExited: () => !detailOpen && setDetail(undefined) },
        }}
        fullWidth
        maxWidth="md"
      >
        <DialogTitle id="request-detail-heading" className="dialog-heading">
          <span id="request-detail-title">{tr("请求详情")}</span>
          <IconButton
            aria-label={tr("关闭请求详情")}
            onClick={() => setDetailOpen(false)}
            sx={{ ml: "auto", flexShrink: 0 }}
          >
            <CloseRounded />
          </IconButton>
        </DialogTitle>
        <DialogContent dividers>
          {detail && (
            <Table size="small">
              <TableBody>
                {Object.entries({
                  [tr("请求 ID")]: detail.id,
                  [tr("时间")]: (
                    <time dateTime={detail.time}>{date(detail.time)}</time>
                  ),
                  URL: detail.url,
                  [tr("方法")]: detail.method,
                  [tr("域名 / 主机")]: detail.hostname,
                  [tr("协议")]: detail.protocol || detail.scheme,
                  [tr("类型")]: detail.resource_type,
                  [tr("状态码")]: detail.status_code || tr("未获取"),
                  [tr("请求状态")]: requestStates[detail.state] || detail.state,
                  [tr("耗时")]:
                    detail.duration_ms === undefined
                      ? tr("未完成或未提供")
                      : `${detail.duration_ms.toFixed(2)} ms`,
                  [tr("来源页面")]: detail.source_page || tr("未提供"),
                  Initiator: detail.initiator || tr("未提供"),
                  [tr("失败原因")]: detail.failure
                    ? displayMessage(detail.failure)
                    : "—",
                }).map(([label, value]) => (
                  <TableRow key={label}>
                    <TableCell sx={{ width: "28%", maxWidth: 160 }}>
                      {label}
                    </TableCell>
                    <TableCell sx={{ overflowWrap: "anywhere" }}>
                      <code>{value}</code>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </DialogContent>
      </Dialog>
    </Paper>
  );
}

function hasVisits(page: PageRecord) {
  return page.status === "visited" || !!page.visits;
}

function SiteIcon({ icons, id }: { icons?: string[]; id?: number }) {
  const image = id && icons?.[id - 1];
  return image ? (
    <img
      alt=""
      width="16"
      height="16"
      className="site-icon"
      src={
        image.startsWith("svg:")
          ? "data:image/svg+xml;base64," + image.slice(4)
          : "data:image/png;base64," + image
      }
    />
  ) : (
    <PublicRounded aria-hidden="true" className="site-icon" color="action" />
  );
}

const timePlacement = { strategy: "fixed" as const };
const timeOffsets = [
  { name: "offset", options: { offset: [0, 6] } },
  { name: "flip", options: { padding: 8 } },
  {
    name: "preventOverflow",
    options: { padding: 8, altAxis: true, tether: false },
  },
];

function ScanStatus({ task: t }: { task?: ScanTask }) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const card = useRef<HTMLDivElement>(null);
  const popper = useRef<Instance | null>(null);
  const running = active(t);
  const recordingPaused = t?.status === "running" && t.recording_paused;
  const label = recordingPaused
    ? tr("记录已暂停")
    : t
      ? statusNames[t.status] || t.status
      : tr("就绪");

  useLayoutEffect(() => {
    if (!anchor) return;
    function dismiss(event: Event) {
      const target = event.target;
      if (
        target instanceof Node &&
        !anchor?.contains(target) &&
        !card.current?.contains(target)
      )
        setAnchor(null);
    }
    function escape(event: KeyboardEvent) {
      if (event.key === "Escape") setAnchor(null);
    }
    // Workspace zoom and switching between the two narrow panels do not
    // necessarily resize the window.
    const observer =
      typeof ResizeObserver === "undefined"
        ? undefined
        : new ResizeObserver(() => {
            if (!anchor.getClientRects().length) setAnchor(null);
            else void popper.current?.update();
          });
    observer?.observe(anchor);
    const workspace = anchor.closest(".workspace");
    if (workspace) observer?.observe(workspace);
    document.addEventListener("pointerdown", dismiss, true);
    document.addEventListener("focusin", dismiss, true);
    document.addEventListener("keydown", escape);
    return () => {
      observer?.disconnect();
      document.removeEventListener("pointerdown", dismiss, true);
      document.removeEventListener("focusin", dismiss, true);
      document.removeEventListener("keydown", escape);
    };
  }, [anchor]);

  return (
    <>
      <Box className="analysis-status-group" role="status">
        <Chip
          className="analysis-status"
          component={t ? "button" : "div"}
          size="small"
          variant="outlined"
          aria-description={t ? tr("查看采集时间") : undefined}
          aria-controls={anchor ? "scan-times" : undefined}
          aria-expanded={t ? !!anchor : undefined}
          onClick={
            t
              ? (event: React.MouseEvent<HTMLElement>) =>
                  setAnchor(anchor ? null : event.currentTarget)
              : undefined
          }
          label={
            <>
              {label}
              {t && <ExpandMoreRounded className="disclosure-arrow" />}
            </>
          }
          color={
            recordingPaused
              ? "warning"
              : running
                ? "primary"
                : t?.status === "failed"
                  ? "error"
                  : t?.status === "completed"
                    ? "success"
                    : t?.status === "timed_out" || t?.status === "partial"
                      ? "warning"
                      : "default"
          }
          icon={
            recordingPaused ? (
              <PauseRounded />
            ) : running ? (
              <RadioButtonCheckedRounded
                sx={{ animation: "pulse 1.5s infinite" }}
              />
            ) : t?.status === "completed" ? (
              <CheckCircleRounded />
            ) : t?.status === "failed" ||
              t?.status === "timed_out" ||
              t?.status === "partial" ? (
              <WarningAmberRounded />
            ) : (
              <StopCircleRounded />
            )
          }
        />
      </Box>
      {t && (
        <Popper
          open={!!anchor}
          anchorEl={anchor}
          popperRef={popper}
          popperOptions={timePlacement}
          modifiers={timeOffsets}
          className="scan-time-popover"
          placement="bottom"
          role="presentation"
          transition
        >
          {({ TransitionProps }) => (
            <Fade {...TransitionProps}>
              <Paper
                ref={card}
                role="region"
                id="scan-times"
                aria-label={tr("采集时间详情")}
                elevation={5}
                sx={{
                  border: 1,
                  borderColor: "divider",
                  backgroundImage: "none",
                }}
              >
                <dl className="scan-times">
                  <dt>{tr("采集时间")}</dt>
                  <dd>
                    <time dateTime={t.started_at}>{date(t.started_at)}</time>
                  </dd>
                  <dt>{tr("完成时间")}</dt>
                  <dd>
                    {t.ended_at ? (
                      <time dateTime={t.ended_at}>{date(t.ended_at)}</time>
                    ) : running ? (
                      tr("尚未结束")
                    ) : (
                      "—"
                    )}
                  </dd>
                </dl>
              </Paper>
            </Fade>
          )}
        </Popper>
      )}
    </>
  );
}

type PageActions = { icons?: string[]; notify: (message: string) => void };
function VisitedPages({
  visited,
  other,
  ...actions
}: PageActions & {
  visited: PageRecord[];
  other: PageRecord[];
}) {
  const [showOther, setShowOther] = useState(false);
  return (
    <>
      {visited.length ? (
        <PageTable pages={visited} visited {...actions} />
      ) : (
        <Typography color="text.secondary" align="center" sx={{ p: 4 }}>
          {tr("暂无已访问页面")}
        </Typography>
      )}
      {other.length > 0 && (
        <>
          <Button
            size="small"
            sx={{ m: 1 }}
            aria-expanded={showOther}
            aria-controls="other-pages"
            onClick={() => setShowOther(!showOther)}
            endIcon={<ExpandMoreRounded className="disclosure-arrow" />}
          >
            {tr("其他页面记录（{0}）", other.length)}
          </Button>
          <Collapse in={showOther} id="other-pages" unmountOnExit>
            <PageTable pages={other} {...actions} />
          </Collapse>
        </>
      )}
    </>
  );
}

function PageTable({
  pages,
  visited = false,
  icons,
  notify,
}: PageActions & {
  pages: PageRecord[];
  visited?: boolean;
}) {
  const [limit, setLimit] = useState(50);
  return (
    <>
      <Table
        stickyHeader
        size="small"
        aria-label={visited ? tr("已访问页面") : tr("其他页面记录")}
        sx={{
          tableLayout: "fixed",
          "& .MuiTableCell-root": { px: 1.25, py: 1 },
        }}
      >
        <TableHead>
          <TableRow>
            <TableCell>{tr("页面地址")}</TableCell>
            <TableCell align="center" sx={{ width: visited ? 96 : 88 }}>
              {visited ? tr("首次访问") : tr("状态")}
            </TableCell>
            {visited && (
              <TableCell align="center" sx={{ width: 84 }}>
                {tr("访问次数")}
              </TableCell>
            )}
          </TableRow>
        </TableHead>
        <TableBody>
          {pages.slice(0, limit).map((page, index) => (
            <TableRow
              key={index}
              hover
              className="page-copy-row"
              onClick={() =>
                void copy(page.url)
                  .then(() => notify(tr("页面链接已复制")))
                  .catch((e) => notify(errorMessage(e)))
              }
            >
              <TableCell sx={{ overflowWrap: "anywhere" }}>
                <Box className="page-identity">
                  <SiteIcon icons={icons} id={page.favicon} />
                  <Box>
                    <button
                      type="button"
                      className="page-copy"
                      aria-label={tr("复制页面链接 {0}", page.url)}
                    >
                      {page.url}
                    </button>
                    {page.reason && (
                      <Typography
                        variant="caption"
                        color="text.secondary"
                        sx={{ display: "block" }}
                      >
                        {tipText(page.reason)}
                      </Typography>
                    )}
                    {page.observation_end && (
                      <Typography
                        variant="caption"
                        color="text.secondary"
                        sx={{ display: "block" }}
                      >
                        {tr(
                          "观察 {0} 秒 · {1}",
                          ((page.observation_ms ?? 0) / 1000).toFixed(1),
                          observationNames[page.observation_end] ||
                            page.observation_end,
                        )}
                      </Typography>
                    )}
                  </Box>
                </Box>
              </TableCell>
              <TableCell
                align="center"
                sx={{
                  fontVariantNumeric: "tabular-nums",
                  whiteSpace: "nowrap",
                }}
              >
                {visited ? (
                  page.first_visited_at ? (
                    <Tooltip
                      describeChild
                      title={
                        date(page.first_visited_at) +
                        (page.first_visit_route
                          ? tr(" · 页面内切换，未发起新的文档请求")
                          : tr(" · 首次成功访问的文档请求时间"))
                      }
                    >
                      <time dateTime={page.first_visited_at}>
                        {time(page.first_visited_at)}
                      </time>
                    </Tooltip>
                  ) : (
                    <Tooltip
                      describeChild
                      title={tr("旧版历史未记录首次访问时间")}
                    >
                      <span>—</span>
                    </Tooltip>
                  )
                ) : (
                  <Chip
                    size="small"
                    variant="outlined"
                    label={pageNames[page.status] || page.status}
                  />
                )}
              </TableCell>
              {visited && (
                <TableCell
                  align="center"
                  sx={{ fontVariantNumeric: "tabular-nums" }}
                >
                  {page.visits || (
                    <Tooltip
                      describeChild
                      title={tr("旧版历史未记录重复访问次数")}
                    >
                      <span>≥1</span>
                    </Tooltip>
                  )}
                </TableCell>
              )}
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {pages.length > limit && (
        <Button size="small" fullWidth onClick={() => setLimit((v) => v + 50)}>
          {tr("显示更多页面")}
        </Button>
      )}
    </>
  );
}
