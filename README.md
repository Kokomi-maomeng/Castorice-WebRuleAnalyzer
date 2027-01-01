# Castorice-WebRuleAnalyzer v3.2

**[English quick start and troubleshooting](docs/QUICKSTART.md)** · Analyze browser traffic and export domain rules. The app uses English unless your system language is Chinese. Choose **Settings → Language → English → Save settings** to keep English across restarts.

Web 分流规则分析器。输入网址，用独立 Chrome / Edge / Chromium 采集实际网络请求，查看域名、已访问页面与完整请求 URL，导出 Clash/Mihomo、Rule Provider、sing-box 规则或纯域名 TXT。

## 下载与运行

Windows 版使用便携 ZIP。**解压到可写目录后双击 `Castorice-WebRuleAnalyzer.exe`**，需要 Edge WebView2 Runtime 和 Chrome、Edge 或 Chromium。v3.2 提供 Windows x64、Linux x64、Docker x64、macOS Apple Silicon，各包附 SHA-256。 [发行验签](docs/RELEASE-WORKFLOW.md#发行来源核验) [最新发行版](https://github.com/Kokomi-maomeng/Castorice-WebRuleAnalyzer/releases/latest)

换电脑时，先安装新电脑所需的浏览器和系统组件，退出旧程序，再把便携版的 `data/` 和 `exports/` 备份并复制到新解压的目录。可在全新目录直接开始使用。Windows、Linux、macOS 与 Docker 使用同一工作区。无可用图形会话时，自行交互置灰，快速与深度模式可继续使用。 [用户运行说明](docs/用户运行说明.md) · [导出接入说明](docs/EXPORT-INTEGRATION.md)

## 工作区功能

- 首次启动默认为快速模式。切换模式会自动保存，重新打开时保留选择，网址和结果区仍为空。采集结束后，网址和模式都与当前结果相同时显示「重新采集」，否则显示「开始采集」。
- 网址栏以主题色显示采集进度。查看其他历史时，点击栏内的「返回运行中的采集」可切回当前任务。
- 点击顶栏设置右侧的问号打开帮助。先看正常加载，再切换图片、样式表或主文档超时示例，对照网页和请求记录。下拉帮助页顶端的把手、再点问号或按 Esc 可收起。示例离线运行，采集和当前视图保持不变。
- 按住 Ctrl 并向上滚动鼠标滚轮可放大，向下滚动可缩小。标题栏同步显示缩放百分比，控件展开时点击百分比或按 Ctrl+0 可恢复 100%。桌面工作区缩放时，标题栏保持原位。浏览器窗口过窄时，右侧工具收进下拉卡片。
- 「运行记录」按行显示事件和时间。点击带箭头的扫描状态可查看采集时间、完成时间和本次配置。「当前页面」和「已访问页面」在采集期间显示浏览器已取得的标签图标。点击「已访问页面」中的任意一行可复制该行地址。
- 扫描历史打开后自动更新，支持检索、范围选择和单条删除。完成状态与时间在同一行，弹窗退出后打开选中的记录。
- 观察域名支持搜索、排序和范围选择。域名栏全选按钮与 Ctrl+A（macOS 上为 ⌘A）均按当前筛选操作。文字输入和编辑框使用系统全选行为。
- Ctrl+F（macOS 上为 ⌘F）或标题栏的放大镜可查找当前页面和弹窗中的文字。查找栏显示匹配数量，可在窗口内拖动。再次点击放大镜即可收起。
- 导出范围与输出格式均可直接单选。条目可整行勾选，文件内容可按行分页或完整显示，也可点击页签旁的铅笔编辑后复制或保存。
- 再次点击已选的「Clash / Mihomo YAML」可修改本次策略组。选择「纯域名 TXT」可导出每行一个域名的清单，再次点击可勾选「仅保留主域名」。
- 在 Windows、Linux 桌面窗口的「数据与日志」中，点击目录行可打开当前数据或导出文件夹，点击右侧图标可复制路径。程序每次启动时都会重新确定这两个目录。
- 「软件设置」第一项为「语言」，默认跟随系统。中文环境显示简体中文，其他环境显示英文。选择简体中文或 English 可预览，保存后重启仍生效。
- 「扫描配置」「浏览器与会话」「主题风格」「数据与日志」可独立折叠。DNS 和代理放在三个模式上方，扫描数值直接在卡片中输入。导出和日志分组显示。主题风格可以预览三种显示模式和十种主题色。本次运行会记住各项的展开状态，重启后全部收起。标题栏中央是开源规则库，设置底栏显示版本、项目主页和 MIT 许可证。

[历次更新](CHANGELOG.md) · [历版验收记录](https://github.com/Kokomi-maomeng/Castorice-WebRuleAnalyzer/blob/main/docs/README.md)

## 操作

1. 在网址左侧选择「快速」「深度」或「自行交互」，悬停或点击模式可查看说明。输入 URL 或域名并开始采集。快速观察首个页面，深度自动访问同源链接，自行交互支持在本次受控浏览器的多个网页标签之间操作，点击链接打开新标签也会继续记录。
2. 左侧显示本次实际观察的域名。点击一行可查看该主机的相关请求。也可通过复选框或 Ctrl、Shift 选择需导出的域名。
3. 在「已访问页面」查看首次访问时间和成功访问次数。主文档已打开、个别资源超时时，页面仍计为已访问。点击分析面板的超时提示可定位具体请求。展开「其他页面记录」可查看未成功访问的原因。
4. 从标题栏打开「开源规则库」。拖动分类与原文之间的分隔条可调整宽度。窄窗切换为上下布局。右侧设置栏可下载、更新或删除单个来源，工具栏会记住手动开合状态。点击已下载的来源卡片或右下角筛选按钮可多选来源，再按分类名或域名离线搜索。
5. 选择域名，预览并导出。默认使用「抓取结果」和精确 DOMAIN。选择「抓取结果+开源规则库」后，可搜索已有分类，或从分类框右侧的「下载规则库」补齐缺少的来源。两处规则库面板均可点击刷新图标检查更新，发现变更后再手动更新。「重置工作区」可开始一轮新的工作，历史记录可在标题栏重新打开。

规则原文中保留全部条目。合并导出支持 DOMAIN、DOMAIN-SUFFIX、DOMAIN-KEYWORD。IP、进程、逻辑、正则等保留在原文中，不伪装成域名。v2fly 原文保留 include，合并导出使用经过有界递归解析的规则。

## 浏览器与部署位置

| 使用场景 | 浏览器 |
| --- | --- |
| 打开工作区 | Windows 桌面用 WebView2，Linux 桌面用 WebKitGTK。网页入口可用近期 Chrome、Edge、Firefox 或 Safari。 |
| 执行采集 | 由运行服务的电脑或容器启动 Chrome、Edge 或 Chromium。在远程网页选择自行交互时，受控窗口在服务端打开。 |

网页构建目标为 Chrome / Edge 111、Firefox 114、Safari / iOS 16.4 起。建议使用仍接收安全更新的版本，实际通过验收的环境见测试报告。缺少 CSS `zoom` 的浏览器保留浏览器菜单中的缩放。 [Vite 构建目标](https://vite.dev/config/build-options.html#build-target) · [本版实测](docs/TEST-REPORT.md)

## 规则来源

| 来源 | 缓存方式 | 许可证 |
| --- | --- | --- |
| [v2fly/domain-list-community](https://github.com/v2fly/domain-list-community) | 固定 Commit 源码快照、分类原文、解析后的 include | MIT |
| [MetaCubeX/meta-rules-dat](https://github.com/MetaCubeX/meta-rules-dat) | 固定 Commit 的 `geo-lite/geosite` 精简域名原文。可转换的精确域名和 `+.` 后缀参与合并导出 | GPL-3.0，另见上游来源说明 |
| [blackmatrix7/ios_rule_script](https://github.com/blackmatrix7/ios_rule_script) | 固定 Commit 的 Clash 分类 YAML。上游于 2026-11-28 停止维护并归档，仍可下载归档分类 | GPL-2.0，另见上游声明 |

下载时校验上游许可证。原文件、Commit、许可证可在界面查看；再分发外部规则需遵守其许可证。成品与源码不预装外部规则快照。详见 [第三方说明](docs/THIRD-PARTY-NOTICES.md)。更新下载失败不会覆盖已有缓存。

## Linux

从版本页选择 Linux amd64 包并解压。桌面需要 Python 3、PyGObject、GTK 3、WebKitGTK 4.1、中文字体和采集用的 Chromium。Debian 13 的组件可通过系统包管理器安装。

```sh
sudo apt install python3-gi gir1.2-gtk-3.0 gir1.2-webkit2-4.1 chromium fonts-noto-cjk
chmod +x castorice start.sh
./start.sh
# 或启动服务而不打开网页
./castorice --server --no-open --listen 127.0.0.1:19110 --data-dir ./data
# 检查浏览器能否在当前环境中启动并启用沙箱
./castorice --doctor --data-dir ./data
```

在图形会话下，以普通用户运行 `./start.sh` 或 `./castorice --desktop` 可打开原生窗口。Linux 网页和桌面沿用 Windows 的界面与操作。能否使用自行交互取决于采集服务所在机器能否打开图形浏览器。系统服务应采用专用普通用户并启用 Chromium 沙箱。备份 Linux 数据时保留目录所有者及 `0700` 权限，Windows 与 Linux 均可继续读取既有历史和设置。 [Linux 服务与反向代理说明](deploy/README.md)

## macOS

Apple 芯片使用 macos-arm64。安装 Chrome、Edge 或 Chromium，解压后在终端进入目录并运行：

```sh
./start.sh
```

程序启动本机服务并在默认浏览器打开同一套应用界面。可按 Ctrl+C 停止服务。macOS 包采用交叉编译，实机验证状态见测试报告。

## Docker 网页版

使用 Docker x64 独立附件时，先解压并进入含 Dockerfile 与 compose.yaml 的目录。该附件内附已编译的 Linux 可执行文件、Compose 配置和沙箱策略。默认容器使用无头采集，保留快速、深度和导出操作，自行交互在界面中置灰。

```sh
docker compose up -d --build
# 浏览器访问 http://127.0.0.1:19110，用户名为 castorice
docker compose exec -T analyzer cat /data/access-password
# 可选，输出浏览器预检结果
docker compose exec -T analyzer castorice --doctor --data-dir /data
```

Compose 默认发布到宿主机回环地址，持久卷保存数据和首次生成的密码。用 `CASTORICE_PORT` 同时调整宿主端口及所需的精确来源。旧部署通过 `docker compose -p 原项目名` 沿用旧卷。停止旧版并备份后，可用同一项目的新配置运行 `docker compose -p 原项目名 run --rm --no-deps --entrypoint chmod analyzer 700 /data`，再启动新容器。

如果宿主机的 `docker-default` AppArmor 策略拒绝 Chromium 创建用户命名空间，请加载随包提供的 `castorice-browser` 策略，并用 `compose.apparmor.yaml` 启动。 [AppArmor 配置步骤](deploy/README.md)

远程访问可用 SSH 转发，或在受控 HTTPS 反代后运行。指定 `--public-url` 会对页面、API 和事件流启用认证；可由权限受限的 `--access-password-file` 提供既有密码。AppArmor 可选配置、Caddy 示例及宿主机条件见部署说明。仓库 Dockerfile 从源码构建，Linux 包中的 Dockerfile 使用成品二进制。 [Linux 容器与反代说明](deploy/README.md)

## 开发与验证

在新检出目录准备 Go 1.26.12、Node 24、Python 3 和 PowerShell。首次安装和下载 Go 模块需要网络。前端会嵌入 Go 程序，按顺序执行。测试时关掉会改写前端产物的开发构建。

```powershell
npm.cmd --prefix frontend ci
npm.cmd --prefix frontend run build
go -C backend mod download
node scripts/sync-version.mjs --check-preview
npm.cmd --prefix frontend run format:check
./scripts/test.ps1
```

完成依赖准备后，基础测试不需要访问真实站点。以下验收按需要选择。四浏览器检查需要本机 Chrome 和 Edge，Firefox 和 WebKit 由 Playwright 安装。`-LiveRules` 和 `-LiveDNS` 会访问上游服务。打包步骤使用上一轮构建的页面。

```powershell
node frontend/node_modules/playwright-core/cli.js install firefox webkit
./scripts/test.ps1 -Browser
./scripts/test.ps1 -LiveRules -LiveDNS
node scripts/verify-local.mjs chrome msedge firefox webkit
./scripts/build.ps1 -BrowserTests
./scripts/build-linux.ps1 -SkipFrontend -DockerPackage
./scripts/build-linux.ps1 -SkipFrontend -Platform darwin -Architecture arm64
$tag = 'v' + ((Get-Content VERSION -Raw).Trim() -replace '\.0$','')
python scripts/audit-release.py --zip "./dist/Castorice-WebRuleAnalyzer-$tag-windows-amd64.zip"
python scripts/verify-release.py ./dist --preview
```

`VERSION` 是版本号唯一来源；前端构建前自动同步 UI、Go 与 Windows 资源，CI 检查漂移。`npm run format` / `format:check` 维护源码格式。Linux 可原生构建：

```sh
cd frontend && npm ci && npm run build
cd ../backend && CGO_ENABLED=0 go build -trimpath -o castorice ./cmd/castorice
```

`verify-local.mjs` 使用已构建的前端、安装好的 Playwright 浏览器和采集浏览器，自动启动隔离测试站、临时服务和数据库，并将 JSON 报告写入 `.runtime/`。上游检查通过显式开关启用。服务限制私网地址、IANA 特殊用途范围和云平台内部地址，管理员可用 `--deny-cidr` 增加组织范围。

[测试报告](docs/TEST-REPORT.md) · [发布流程模板](docs/RELEASE-WORKFLOW.md) · [架构、安全边界与 API](docs/ARCHITECTURE.md) · [贡献指南](https://github.com/Kokomi-maomeng/Castorice-WebRuleAnalyzer/blob/main/CONTRIBUTING.md) · [私密安全报告](https://github.com/Kokomi-maomeng/Castorice-WebRuleAnalyzer/security/advisories/new)

## 边界

- 采集范围限于本次受控浏览器的 CDP 网络事件，包含失败请求。自行交互会合并多个网页标签的结果。独立 Worker、登录后功能和未操作流程的覆盖有限。扫描通过不证明整个应用完整覆盖。
- **请求详情与本机数据库保存完整请求 URL**，其中可能有令牌和个人信息。请保护历史、备份和截图。应用不保存请求头、Cookie 或正文，日志和诊断仍对 URL 做脱敏处理。
- 浏览器采集通过 HTTP(S) 与 WebSocket 保护代理，采集进程禁用 QUIC。独立网络诊断会显示选定 TCP 路径、Alt-Svc 和原站 HTTP/3 探测结果。
- 系统 DNS 含已知 Fake-IP 且其余均为公网地址时，自动模式使用固定 Cloudflare HTTPS DNS 重新验证公网地址；真实私网及其与公网混合的答案继续拒绝。不修改系统网络配置。
- Windows 包没有代码签名。未在全新无 WebView2 的 Windows 10/11 安装上实测；第三方登录、支付等流程未执行。
- 合并时手动选择本地分类。规则库由用户手动下载和更新，清理后不会自行下载。

本项目采用 MIT。
