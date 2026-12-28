import { serviceMessage } from "../i18n/service";
import { locale, tr } from "../i18n";
import type { Diagnostic, DomainRecord, RuleSource, ScanTask } from "../types";
export const isRedacted = (url: string) =>
  /(?:%5b|\[)REDACTED(?:%5d|\])/i.test(url);
export const isExportable = (domain: DomainRecord) =>
  domain.kind === "domain" && domain.hostname.includes(".");
export const ruleCatalogKey = (sources: RuleSource[]) =>
  JSON.stringify(
    sources.map(({ id, version, category_count, loaded_count }) => [
      id,
      version,
      category_count,
      loaded_count,
    ]),
  );
export const modeNames: Record<string, string> = {
  get quick() {
    return tr("快速");
  },
  get explore() {
    return tr("深度");
  },
  get interactive() {
    return tr("自行交互");
  },
};
export const statusNames: Record<string, string> = {
  get starting() {
    return tr("准备浏览器");
  },
  get running() {
    return tr("正在采集");
  },
  get stopping() {
    return tr("正在停止");
  },
  get completed() {
    return tr("扫描完成");
  },
  get partial() {
    return tr("部分页面未成功");
  },
  get cancelled() {
    return tr("已停止");
  },
  get timed_out() {
    return tr("达到时间上限");
  },
  get failed() {
    return tr("扫描失败");
  },
};
export const reasonNames: Record<string, string> = {
  get completed() {
    return tr("完成当前扫描队列");
  },
  get user_stopped() {
    return tr("用户主动停止");
  },
  get browser_closed() {
    return tr("受控浏览器已关闭");
  },
  get time_limit() {
    return tr("达到最大扫描时间");
  },
  get page_limit() {
    return tr("达到页面数量上限");
  },
  get request_limit() {
    return tr("达到请求数量上限");
  },
  get resource_limit() {
    return tr("达到页面或请求数量上限");
  },
  get navigation_failed() {
    return tr("页面无法完成导航");
  },
  get browser_start_failed() {
    return tr("浏览器启动失败");
  },
  get browser_port_failed() {
    return tr("浏览器调试端口未就绪");
  },
  get browser_cdp_failed() {
    return tr("浏览器 CDP 接入失败");
  },
  get browser_sandbox() {
    return tr("Linux 浏览器沙箱未能启动");
  },
  get browser_exited() {
    return tr("受控浏览器已退出");
  },
  get service_interrupted() {
    return tr("服务异常中断");
  },
  get database_error() {
    return tr("数据库写入失败");
  },
  get service_shutdown() {
    return tr("服务关闭");
  },
  get unsafe_target() {
    return tr("目标被安全策略阻止");
  },
  get origin_changed() {
    return tr("跳转到不同站点，仅观察当前页；可用最终地址重新分析");
  },
};
export const pageNames: Record<string, string> = {
  get visiting() {
    return tr("访问中");
  },
  get visited() {
    return tr("已访问");
  },
  get queued() {
    return tr("待访问");
  },
  get pending() {
    return tr("未访问");
  },
  get skipped() {
    return tr("已跳过");
  },
  get blocked() {
    return tr("已阻止");
  },
  get failed() {
    return tr("访问失败");
  },
  get interrupted() {
    return tr("已中断");
  },
};
export const active = (t?: ScanTask | null) =>
  !!t && ["starting", "running", "stopping"].includes(t.status);
const two = (n: number) => String(n).padStart(2, "0");
function clockText(d: Date) {
  return [d.getHours(), d.getMinutes(), d.getSeconds()].map(two).join(":");
}
// Keep display dates in local time, with the same field order in both languages.
// Source release dates have no time zone; keep their calendar day intact.
export const calendarDay = (value: string) =>
  value.replace(/^(\d{4})-(\d{2})-(\d{2})$/, "$1/$2/$3");
export function time(value?: string) {
  if (!value) return "—";
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? "—" : clockText(d);
}
export function date(value?: string) {
  if (!value) return tr("尚未更新");
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return (
    [d.getFullYear(), two(d.getMonth() + 1), two(d.getDate())].join("/") +
    " " +
    clockText(d)
  );
}
export const errorMessage = (e: unknown) =>
  e instanceof Error ? e.message : String(e);
export function displayMessage(message: string) {
  const ended = /^(扫描结束: |扫描已结束：)([a-z_]+)$/.exec(message);
  if (ended && Object.hasOwn(reasonNames, ended[2])) {
    const prefix =
      locale() === "en"
        ? serviceMessage(ended[1])
        : ended[1].replace(": ", "：");
    return prefix + reasonNames[ended[2]];
  }
  return serviceMessage(message);
}
export const tipText = (message: string) =>
  displayMessage(message)
    .trimEnd()
    .replace(/(?:。+|(?<!\.)\.)$/u, "");

const diagnosticStages: Record<string, string> = {
  get input() {
    return tr("地址输入");
  },
  get browser() {
    return tr("采集浏览器");
  },
  get storage() {
    return tr("保存结果");
  },
  get dns() {
    return tr("DNS 解析");
  },
  get safety() {
    return tr("地址安全检查");
  },
  get proxy() {
    return tr("代理连接");
  },
  get connection() {
    return tr("网络连接");
  },
  tls: "HTTPS",
  get http() {
    return tr("网站响应");
  },
  http3: "HTTP/3",
  get navigation() {
    return tr("页面加载");
  },
  get scan() {
    return tr("扫描任务");
  },
  get application() {
    return tr("应用");
  },
};

export function diagnosticDetails(diagnostic: Diagnostic) {
  if (!(diagnostic.detail || diagnostic.addresses?.length || diagnostic.host)) {
    return "";
  }
  return [
    tr("阶段：{0}", diagnosticStages[diagnostic.stage] || diagnostic.stage),
    diagnostic.host && tr("目标：{0}", diagnostic.host),
    diagnostic.addresses?.length &&
      tr("解析地址：{0}", diagnostic.addresses.join(tr("、"))),
    diagnostic.detail && tipText(diagnostic.detail),
    tr("诊断代码：{0}", diagnostic.code),
  ]
    .filter(Boolean)
    .join("\n");
}
