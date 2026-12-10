# v2.4 测试报告

## 平台验收

| 环境 | 实际覆盖 |
| --- | --- |
| Windows 11 x64，原生 WebView2 | 实体 Ctrl+F 打开应用内查找，焦点进入查找框。验证规则库宽度、设置面板过渡和编辑器文字匹配。实扫及三种规则格式通过。正常关闭、采集中关闭与强制退出验证进程和监听清理，重启验证中断任务恢复。 |
| Chrome、Edge、Firefox、Playwright WebKit | 用隔离测试站验证采集、域名和请求筛选、历史、规则库、三种导出及全页查找。覆盖横竖屏、短窗和 50%～200% 缩放。 |
| Debian 13 x64 VMware | 无头服务和原生 GTK/WebKitGTK 分别预检、实扫和导出三种规则格式。在隔离 X11 图形会话验证实体 Ctrl+F 和可见 Chromium。 |
| Docker x64，Debian 13 VMware | 用发行包构建镜像，从 Compose 回环端口启动。验证认证、非 root Chromium、AppArmor、seccomp、渲染进程沙箱、实际采集及三格式导出。自行交互选项置灰。深色界面下载并查找 MetaCubeX 原文通过。 |
| macOS Intel 与 Apple 芯片 | 交叉构建两种架构，检查 Mach-O、启动脚本、可执行权限和校验值。Mac 实机运行留空。 |

## 间距、动效与规则回归

- 验证规则库设置侧栏收起时的中间宽度、减少动态效果、分隔条鼠标及方向键操作、最小显示区域、窄窗布局和重新展开后保留原文草稿。
- 验证查找栏初始位置、拖动后的窗口边界、命中计数、下一处与上一处、规则编辑器原文高亮、Esc 和焦点恢复。
- 实际下载 v2fly、MetaCubeX 精简域名集和 blackmatrix7 的固定 Commit 快照，验证原文、许可证、断网缓存及匹配转换。验收当日 MetaCubeX 下载 23 个分类，匹配转换保留精确域名与 `+.` 后缀语义。
- 47 项前端测试、Go 全包测试和 vet。验证真实 Chromium、规则源和 DNS。npm 与 Go 依赖检查通过。发布前检查源码历史、版本信息和发行附件的敏感内容。

每套包的 `BUILD-INFO.json` 记录源码提交、目标架构和程序 SHA-256。校验文件随发布附件提供。本次移动端版式使用浏览器模拟覆盖，运行环境以表中记录为准。

[v2.3 历史报告](https://github.com/Kokomi-maomeng/Castorice-WebRuleAnalyzer/blob/v2.3/docs/TEST-REPORT.md)
