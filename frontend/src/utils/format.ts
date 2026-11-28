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
  quick: "快速",
  explore: "深度",
  interactive: "自行交互",
};
export const statusNames: Record<string, string> = {
  starting: "准备浏览器",
  running: "正在采集",
  stopping: "正在停止",
  completed: "扫描完成",
  partial: "部分页面未成功",
  cancelled: "已停止",
  timed_out: "达到时间上限",
  failed: "扫描失败",
};
export const reasonNames: Record<string, string> = {
  completed: "完成当前扫描队列",
  user_stopped: "用户主动停止",
  browser_closed: "受控浏览器已关闭",
  time_limit: "达到最大扫描时间",
  page_limit: "达到页面数量上限",
  request_limit: "达到请求数量上限",
  resource_limit: "达到页面或请求数量上限",
  navigation_failed: "页面无法完成导航",
  browser_start_failed: "浏览器启动失败",
  browser_port_failed: "浏览器调试端口未就绪",
  browser_cdp_failed: "浏览器 CDP 接入失败",
  browser_sandbox: "Linux 浏览器沙箱未能启动",
  browser_exited: "受控浏览器已退出",
  service_interrupted: "服务异常中断",
  database_error: "数据库写入失败",
  service_shutdown: "服务关闭",
  unsafe_target: "目标被安全策略阻止",
  origin_changed: "跳转到不同站点，仅观察当前页；可用最终地址重新分析",
};
export const pageNames: Record<string, string> = {
  visiting: "访问中",
  visited: "已访问",
  queued: "待访问",
  pending: "未访问",
  skipped: "已跳过",
  blocked: "已阻止",
  failed: "访问失败",
  interrupted: "已中断",
};
export const active = (t?: ScanTask | null) =>
  !!t && ["starting", "running", "stopping"].includes(t.status);
export const time = (value?: string) =>
  value ? new Date(value).toLocaleTimeString("zh-CN", { hour12: false }) : "—";
export const date = (value?: string) =>
  value
    ? new Date(value).toLocaleString("zh-CN", { hour12: false })
    : "尚未更新";
export const errorMessage = (e: unknown) =>
  e instanceof Error ? e.message : String(e);
export const tipText = (message: string) =>
  message.trimEnd().replace(/(?:。+|(?<!\.)\.)$/u, "");

const diagnosticStages: Record<string, string> = {
  input: "地址输入",
  browser: "采集浏览器",
  storage: "保存结果",
  dns: "DNS 解析",
  safety: "地址安全检查",
  proxy: "代理连接",
  connection: "网络连接",
  tls: "HTTPS",
  http: "网站响应",
  http3: "HTTP/3",
  navigation: "页面加载",
  scan: "扫描任务",
  application: "应用",
};

export function diagnosticDetails(diagnostic: Diagnostic) {
  if (!(diagnostic.detail || diagnostic.addresses?.length || diagnostic.host)) {
    return "";
  }
  return [
    `阶段：${diagnosticStages[diagnostic.stage] || diagnostic.stage}`,
    diagnostic.host && `目标：${diagnostic.host}`,
    diagnostic.addresses?.length &&
      `解析地址：${diagnostic.addresses.join("、")}`,
    diagnostic.detail && tipText(diagnostic.detail),
    `诊断代码：${diagnostic.code}`,
  ]
    .filter(Boolean)
    .join("\n");
}
