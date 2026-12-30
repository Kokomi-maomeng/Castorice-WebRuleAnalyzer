import { tr } from "../i18n";
import { useRef, useState, useEffect } from "react";
import {
  Alert,
  Box,
  Button,
  Checkbox,
  CircularProgress,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  FormControlLabel,
  IconButton,
  Radio,
  RadioGroup,
  Stack,
  Typography,
} from "@mui/material";
import { CloseRounded, ContentCopyRounded } from "@mui/icons-material";
import { api, copy } from "../services/api";
import type { DNSCheck, NetworkDiagnosis, ScanOptions } from "../types";
import { serviceMessage } from "../i18n/service";
import { errorMessage, tipText } from "../utils/format";
import { scanAddressIssue } from "../utils/scanAddress";
import DiagnosticAlert from "./DiagnosticAlert";
import NetworkOptions from "./NetworkOptions";

export default function NetworkDialog(p: {
  open: boolean;
  onClose: () => void;
  onExited?: () => void;
  url: string;
  label?: string;
  options: ScanOptions;
  onApply: (options: ScanOptions) => void;
  notify: (s: string) => void;
}) {
  const [draft, setDraft] = useState(p.options),
    [result, setResult] = useState<NetworkDiagnosis>(),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const generation = useRef(0);
  const request = useRef<AbortController>(undefined);
  const [compareSecure, setCompareSecure] = useState(false);
  const [http3Mode, setHTTP3Mode] = useState<"" | "selected" | "direct">("");
  useEffect(
    () => () => {
      generation.current++;
      request.current?.abort();
    },
    [],
  );
  async function diagnose() {
    const g = ++generation.current;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError("");
    try {
      const data = await api<NetworkDiagnosis>(
        "/network/diagnose",
        "POST",
        {
          url: p.url,
          options: draft,
          compare_secure: compareSecure,
          root_only: true,
          http3_mode: http3Mode || undefined,
        },
        { signal: controller.signal },
      );
      if (g === generation.current) setResult(data);
    } catch (e) {
      if (g === generation.current) {
        setResult(undefined);
        setError(scanAddressIssue(e));
      }
    } finally {
      if (g === generation.current) setBusy(false);
    }
  }
  function change(o: ScanOptions) {
    generation.current++;
    request.current?.abort();
    setBusy(false);
    setResult(undefined);
    setError("");
    if (http3Mode === "direct" && draft.upstream_proxy !== o.upstream_proxy) {
      setHTTP3Mode("selected");
    }
    setDraft(o);
  }
  function changeHTTP3Mode(mode: typeof http3Mode) {
    setHTTP3Mode(mode);
    setResult(undefined);
  }
  return (
    <Dialog
      open={p.open}
      aria-labelledby="network-diagnostic-title"
      onClose={p.onClose}
      slotProps={{
        transition: { onExited: p.onExited },
        paper: { sx: { height: 640 } },
      }}
      fullWidth
      maxWidth="sm"
    >
      <DialogTitle id="network-diagnostic-heading" className="dialog-heading">
        <Box component="span" id="network-diagnostic-title">
          {tr("网络诊断")}
        </Box>
        <IconButton
          aria-label={tr("关闭网络诊断")}
          onClick={p.onClose}
          sx={{ ml: "auto", flexShrink: 0 }}
        >
          <CloseRounded />
        </IconButton>
      </DialogTitle>
      <DialogContent dividers sx={{ scrollbarGutter: "stable" }}>
        <Typography sx={{ mb: 2, overflowWrap: "anywhere" }}>
          {p.label
            ? tr("检测站点首页 · {0}", p.label)
            : tr("请在主界面填写有效的域名")}
        </Typography>
        <NetworkOptions options={draft} onChange={change} />
        <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
          {tr("可用这里的 DNS 和代理运行诊断，也可临时应用到下次扫描")}
        </Typography>
        {draft.dns_mode === "secure" ? (
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
            {tr(
              "选择独立安全 DNS 会将公网目标名交给 {0} 解析",
              draft.dns_provider === "google" ? "Google" : "Cloudflare",
            )}
          </Typography>
        ) : (
          <FormControlLabel
            sx={{ mt: 1 }}
            control={
              <Checkbox
                checked={compareSecure}
                disabled={busy}
                onChange={(_, checked) => {
                  setCompareSecure(checked);
                  setResult(undefined);
                }}
              />
            }
            label={tr(
              "另用 {0} HTTPS DNS 对照解析",
              draft.dns_provider === "google" ? "Google" : "Cloudflare",
            )}
          />
        )}
        <Box>
          <FormControlLabel
            control={
              <Checkbox
                checked={!!http3Mode}
                disabled={busy}
                onChange={(_, checked) =>
                  changeHTTP3Mode(checked ? "selected" : "")
                }
              />
            }
            label={tr("探测 QUIC / HTTP/3")}
          />
          {http3Mode && draft.upstream_proxy && (
            <RadioGroup
              aria-label={tr("HTTP/3 探测路径")}
              value={http3Mode}
              onChange={(_, value) =>
                changeHTTP3Mode(value === "direct" ? "direct" : "selected")
              }
              sx={{ pl: 2 }}
            >
              <FormControlLabel
                value="selected"
                control={<Radio disabled={busy} />}
                label={tr("沿用所选网络路径")}
              />
              <FormControlLabel
                value="direct"
                control={<Radio disabled={busy} />}
                label={tr("仅此探测独立使用系统网络")}
              />
            </RadioGroup>
          )}
        </Box>
        <Button
          sx={{ my: 2, minHeight: 40 }}
          variant="outlined"
          onClick={() => void diagnose()}
          disabled={busy || !p.url.trim()}
          startIcon={busy ? <CircularProgress size={16} /> : undefined}
        >
          {busy ? tr("正在检测解析与连接…") : tr("运行网络诊断")}
        </Button>
        {error && <Alert severity="error">{tipText(error)}</Alert>}
        {result && (
          <Stack sx={{ gap: 1 }} aria-busy={busy} inert={busy}>
            {result.http3 && <HTTP3Result result={result.http3} />}
            <Typography variant="body2">
              {tr("扫描有效路径 · ")}
              {serviceMessage(result.route)}
            </Typography>
            {result.secure_note && (
              <Typography variant="body2" color="text.secondary">
                {tipText(result.secure_note)}
              </Typography>
            )}
            {result.secure_queried && (
              <Typography variant="body2" color="text.secondary">
                {tr(
                  "本次已向 {0} 独立 DNS 查询目标域名",
                  result.dns_provider === "google" ? "Google" : "Cloudflare",
                )}
              </Typography>
            )}
            {(
              [
                [tr("系统解析基线"), result.system],
                [tr("独立安全解析"), result.secure],
              ] as [string, DNSCheck | undefined][]
            ).map(([label, value]) => {
              if (!value) return null;
              return (
                <Box
                  key={label}
                  sx={{
                    p: 1.5,
                    border: 1,
                    borderColor: "divider",
                    borderRadius: 2,
                  }}
                >
                  <Typography sx={{ fontWeight: 600 }}>{label}</Typography>
                  <Typography
                    className="mono"
                    sx={{ overflowWrap: "anywhere", my: 0.5 }}
                  >
                    {value.addresses.join(tr("、")) || tr("未取得地址")}
                  </Typography>
                  {value.diagnostic && (
                    <DiagnosticAlert
                      diagnostic={value.diagnostic}
                      severity="warning"
                    />
                  )}
                  {value === result.system && result.system_tcp && (
                    <Typography variant="body2">
                      {tr("系统基线 TCP ·")}{" "}
                      {result.system_tcp.connected
                        ? tr("已连接")
                        : tipText(
                            result.system_tcp.diagnostic?.message ||
                              tr("未连接"),
                          )}
                    </Typography>
                  )}
                </Box>
              );
            })}
            {result.connection ? (
              <DiagnosticAlert
                diagnostic={result.connection}
                severity="warning"
              />
            ) : (
              <Alert severity="success">
                {tr(
                  "扫描有效路径已建立 TCP 连接。可通过实际扫描核对页面、证书及业务可用性",
                )}
              </Alert>
            )}
            <Button
              startIcon={<ContentCopyRounded />}
              onClick={() =>
                void copy(
                  JSON.stringify(
                    result,
                    (key, value) =>
                      typeof value === "string" &&
                      [
                        "route",
                        "secure_note",
                        "advertisement_source",
                        "message",
                        "hint",
                        "detail",
                      ].includes(key)
                        ? serviceMessage(value)
                        : value,
                    2,
                  ),
                )
                  .then(() => p.notify(tr("诊断已复制")))
                  .catch((e) => p.notify(errorMessage(e)))
              }
            >
              {tr("复制诊断结果")}
            </Button>
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={p.onClose}>{tr("关闭")}</Button>
        <Button
          variant="contained"
          onClick={() => {
            p.onApply(draft);
            p.onClose();
            p.notify(tr("下次扫描将使用这里的网络选项"));
          }}
        >
          {tr("用于下次扫描")}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function HTTP3Result({
  result,
}: {
  result: NonNullable<NetworkDiagnosis["http3"]>;
}) {
  return (
    <Stack
      sx={{
        p: 1.5,
        gap: 0.5,
        border: 1,
        borderColor: "divider",
        borderRadius: 2,
      }}
    >
      <Typography sx={{ fontWeight: 600 }}>
        {tr("QUIC / HTTP/3 探测")}
      </Typography>
      <Typography variant="body2">
        {tr("原始主机及端口探测 · ")}
        {result.origin_host}
        {tr(" · 端口 ")}
        {result.origin_port}
      </Typography>
      <Typography variant="caption" color="text.secondary">
        {tr("Alt-Svc 声明可能指向其他端点")}
      </Typography>
      <Typography variant="body2">{serviceMessage(result.route)}</Typography>
      <Typography variant="body2">
        {result.advertised === undefined
          ? tr("未取得 Alt-Svc 声明")
          : `${serviceMessage(result.advertisement_source || "")} ${result.advertised ? tr("声明了 h3") : tr("未声明 h3")}`}
      </Typography>
      <Typography variant="body2">
        {result.alpn ? tr("实际协商 {0}", result.alpn) : tr("未协商 HTTP/3")}
        {result.http_status
          ? ` · HTTP ${result.http_status}`
          : tr(" · 未取得 HTTP 响应")}
      </Typography>
      {result.diagnostic && (
        <DiagnosticAlert diagnostic={result.diagnostic} severity="warning" />
      )}
    </Stack>
  );
}
