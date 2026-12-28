import { tr } from "../i18n";
import { serviceMessage } from "../i18n/service";
import { APIError } from "../services/api";
import type { ScanTarget, ScanTask } from "../types";
import { isRedacted } from "./format";

export function scanTargetLabel(value: string) {
  if (!/^https?:\/\//i.test(value)) return value;
  try {
    return new URL(value).hostname.replace(/^\[|\]$/g, "");
  } catch {
    return tr("历史地址");
  }
}

export function savedScanTarget(task: ScanTask): ScanTarget | undefined {
  if (task.target_redacted || isRedacted(task.target_url)) return;
  const host = scanTargetLabel(task.target_url);
  const bracketed = host.includes(":") ? `[${host}]` : host;
  let origin: string;
  if (task.target_scheme) {
    const port = task.target_port ? `:${task.target_port}` : "";
    origin = `${task.target_scheme}://${bracketed}${port}`;
  } else {
    try {
      origin = new URL(task.target_url).origin;
    } catch {
      return undefined;
    }
  }
  return {
    host,
    url: origin + "/",
    removed_prefix: false,
    removed_suffix: false,
  };
}

// The input shows only the host after preparation. Explicit URLs can still
// select a different scheme or port, even when their displayed hosts match.
export function matchesScanTarget(previous: ScanTarget, value: string) {
  try {
    const url = new URL(
      /^https?:\/\//i.test(value) ? value : "https://" + value,
    );
    return (
      !url.username &&
      !url.password &&
      url.origin === new URL(previous.url).origin
    );
  } catch {
    return false;
  }
}

const scanMessages: Record<string, string> = {
  get dns_not_found() {
    return tr("找不到这个域名，请检查拼写。");
  },
  get dns_no_address() {
    return tr("这个域名没有可用的网址记录，请检查拼写。");
  },
  get dns_timeout() {
    return tr("域名解析超时，请检查网络后重试。");
  },
  get dns_failed() {
    return tr("暂时无法解析这个域名，请检查网络后重试。");
  },
  get dns_non_public() {
    return tr("这个域名解析到了非公网地址，请检查域名或 DNS 设置。");
  },
  get target_internal() {
    return tr("请输入公网域名。当前地址属于本机或内网。");
  },
  get target_non_public() {
    return tr("请输入公网 IP 地址。");
  },
  get target_port() {
    return tr("这个网站端口暂时不可用，请检查输入。");
  },
  get browser_start_failed() {
    return tr("采集浏览器未能启动，请检查浏览器设置。");
  },
};

export function scanAddressIssue(error: unknown) {
  if (error instanceof APIError) {
    return scanMessages[error.code] || serviceMessage(error.message);
  }
  return tr("暂时无法检查地址，请确认应用服务正在运行。");
}
