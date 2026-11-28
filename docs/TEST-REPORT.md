# v2.3 测试报告

## 平台验收

| 环境 | 实际覆盖 |
| --- | --- |
| Windows 11 x64，原生 WebView2 | 从候选 ZIP 解压运行，实际扫描与三种规则格式通过。正常关闭、采集中关闭、强制退出后重启均检查进程、端口与临时 Profile。 |
| Chrome、Edge、Firefox、Playwright WebKit | 隔离测试站采集、请求及域名筛选、历史、规则库与三种导出。四种分析视图在多种窗口及 50%～200% 缩放下可切换，含 640×360 短窗与 200% 组合。 |
| Android 13 真机 Chrome | 竖屏 384×771、横屏 827×303，均为 CSS 像素。检查模式提示、规则库侧栏、实际采集、任务状态与规则预览。 |
| Debian 13 x64 VMware | 无头服务预检、实扫与三格式导出。原生 GTK/WebKitGTK 在隔离 X11 中实扫，验证缩放、临时窗口、规则保存和关闭。 |
| Docker x64，Debian 13 VMware | 使用发行包的 Dockerfile 构建。默认 AppArmor 限制触发浏览器沙箱诊断，使用附带的 AppArmor 与 seccomp 策略后通过非 root 浏览器预检、渲染进程沙箱、认证、扫描与导出。 |
| Caddy 与 Nginx | Debian 13 上的临时 HTTPS 代理均验证认证、实扫、三格式和终态 SSE。代理保持连接但不转发状态事件时，页面主动取回终态。 |
| macOS Intel 与 Apple 芯片 | 双架构交叉构建，检查 Mach-O 类型、启动脚本与权限。未在 Mac 上运行。 |

## 审计回归

- URL 脱敏与持久化、同脱敏文本的分页身份、规范跳转的目标匹配、任务中断恢复、日志保留与 SQLite 压缩。
- 系统路径与按选项实际采用的 TCP 路径、HTTPS DNS 查询状态、未向外部解析的受限目标，以及 HTTP/3 原站范围。HTTPS 代理测试中，系统 Fake-IP 路径被拒绝，自动 DNS 回退后的 TCP 与原站 HTTP/3 成功。
- 规则草稿切换、筛选全选、深浅主题、键盘交互和减少动态效果。结合桌面、手机横竖屏及短窗口验证主要控件和对话框滚动。
- 47 项前端测试、Go 全包测试与 vet。运行真实 Chromium、上游规则源、DNS 检查及依赖漏洞扫描。npm 和 Go 源码扫描未报告漏洞。

每套包的 `BUILD-INFO.json` 记录源码提交、目标架构和程序 SHA-256。校验文件随发布附件提供。Windows 代码签名和 macOS 运行验收不在本次验证范围。其他 Linux 发行版、旧版 Windows、iOS Safari 实机及需要真实账号的业务流程未逐项运行。

[v2.2 历史报告](https://github.com/Kokomi-maomeng/Castorice-WebRuleAnalyzer/blob/v2.2/docs/TEST-REPORT.md)
