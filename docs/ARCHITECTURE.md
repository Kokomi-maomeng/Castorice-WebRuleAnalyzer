# 技术设计与接口

## 数据流

```mermaid
flowchart LR
  UI[React / Material UI] --> API[本地 HTTP API]
  API --> Tasks[单任务管理器 / Context]
  Tasks --> Browser[独立 Chrome Profile / chromedp]
  Browser --> Guard[受控 HTTP / CONNECT 代理]
  Guard --> Site[校验并固定目标 IP]
  Browser --> CDP[CDP Network 事件]
  CDP --> Recorder[请求 / 域名 / 页面 / 日志]
  Recorder --> SQLite[SQLite 增量批量保存]
  Recorder --> SSE[SSE 更新通知]
  SSE --> UI
  Source[GitHub Adapter / 固定 Commit] --> Rules[来源独立的分类缓存]
  Rules --> Merge[类型化合并与覆盖分析]
  Recorder --> Merge
  Merge --> Export[Clash / classical / sing-box]
```

`model` 定义 ScanTask、NetworkRequest、DomainRecord、RuleEntry、RuleOrigin、ExportJob。采集器不拼接客户端规则。`exporter` 根据统一类型生成 YAML、JSON 或纯域名 TXT，前端不解析上游规则或计算合并。

导出请求中的 `format` 可设为 `clash`、`provider`、`singbox` 或 `domains`。只有 `clash` 使用 `policy` 和 `list_only`。选用 `domains` 时，先按原始条目的键应用勾选，跳过关键词，再按域名去重并排序。`root_domains_only: true` 仅对该格式生效，按公共后缀表提取可注册域名，无法提取时跳过并提示。输出为 UTF-8 文本，每行一个名称，以 LF 结尾。来源说明单独提供。

## 采集与生命周期

- `manager.Start` 规范化/解析目标、校验参数、获取单任务槽，先保存任务再启动 Context 限时扫描。
- 浏览器由服务从已检测的 Chrome、Edge、Chromium 列表选取。管理员可通过 CLI 指定可执行文件，网页输入只用于选择已有条目。引擎为每个任务创建临时 Profile 和逐连接校验代理。自行交互使用服务端可见窗口，缺少图形会话时对应选项置灰。
- 监听 requestWillBeSent、responseReceived、loadingFinished、loadingFailed、webSocketCreated、webSocketWillSendHandshakeRequest、webSocketHandshakeResponseReceived、webSocketClosed、webSocketFrameError，以及 SPA 路由/主框架导航事件。
- 同 CDP RequestID 的重定向各跳生成不同记录 ID。耗时使用同一单调时钟差值；未完成请求不推测成功或完整耗时。WebSocket 不保存帧正文。
- 采集代理分别限制在途建连和已接入的请求或隧道。每个任务最多同时建连 64 个、接入 256 个，满载后允许 64 个请求排队至多 5 秒。任务取消会释放等待。安全 DNS 按任务与主机合并并发查询。自动模式仍逐次检查系统解析结果，连接前仍校验每个目标地址并固定到已校验的 IP。
- 取得响应按浏览器是否报告 HTTP 状态码统计。请求失败按最终状态统计，含超时。同一个请求收到响应后加载失败，可同时计入这两项。请求的 `state=timed_out` 对应 `status=timed_out` 筛选，`status=failed` 同时返回失败和超时。任务摘要的 `timed_out` 是 `connection_failed` 的子集，实时、历史与中断恢复沿用同一口径。
- 事件回调只更新受互斥保护的内存记录。750ms 将脏请求、脏域名、新日志及小任务快照在一个 SQLite 事务批量写入；结束强制最终写入。
- 实时图标仅利用本次隔离浏览器的已完成请求。采集事件回调向有容量上限的队列投递候选，请求采集和静默时钟不等待图标。单个后台协程经本机调试端口核对标签 ID、当前页和浏览器实际选用的 favicon URL。只从已完成的图标资源取图，位图交由 Chromium 转成 PNG，小型静态 SVG 限制内容后仅用于图片元素。内联图标无需额外请求。临时图标只附加到任务显示副本，未写入扫描表。
- 采集浏览器关闭后、清理临时目录前，只读查询本次 Profile 的 Favicons 缓存。按脱敏后的已访问地址及跳转落点匹配，校验尺寸后重新编码为 PNG。任务内去重，编码后合计最多 96 KiB，索引从 1 开始。没有图标、缓存不可用和旧记录均使用通用图标。界面不从外部加载图标，浏览器原本发起的请求仍按原规则统计。
- 超时、停止和浏览器退出都会写入终态、关闭代理、清除临时 Profile，再释放任务槽。自行交互关闭最后一个受控网页标签后记为已停止。Windows 用 Job Object 管理本次进程，Linux 使用独立进程组，并把 XDG 配置和缓存放入临时 Profile。强制退出后，下次启动在事务内将活动任务标为中断，同步收尾未结束的请求和页面并重算统计。
- 自行交互中，起始页由 chromedp 监听，其他网页标签通过本次独立浏览器的 CDP 会话自动接入。先启用网络与页面事件，再放行新标签加载。各标签分别跟踪请求 ID、主文档响应和同文档路由，任务统一合并域名、按地址去重并执行页数及请求限制。切换前台标签本身不会产生访问记录。
- 页面记录的 `first_visited_at` 来自第一次成功访问对应的主文档请求起始时间，使用与请求相同的 CDP 时间戳。自行交互按重定向最终地址记录，自动扫描按队列中的请求地址记录。同文档路由使用切换事件的采集时间并设置 `first_visit_route`。重访保留较早的成功时间，旧记录无时间时不推算。
- 页面身份在任务内用规范导航地址的摘要索引，并按脱敏后的地址显示。不同分页查询可保留独立的访问记录。`visits` 仅累计成功的导航。自行交互模式下再次访问已记录的页面会更新最近状态并保留累计次数。达到不同地址数上限时立即通知采集循环，将当前页固定为最后接纳的地址，已有请求仍可收尾。暂停期间的新文档只跟踪请求标识和响应是否成功，继续记录后才接纳同文档内的新地址。快速、深度模式会记录页面实际观察时长和结束原因。
- 快速和深度扫描达到单页导航时限时，核对顶层框架、加载器、主文档 HTTP 状态和正文完成事件。文档已成功提交且收完时保留访问次数、首次时间，标记同一加载器中仍在等待的图片、样式、脚本和字体。继续观察异步请求并提取链接。主文档 HTTP 4xx/5xx、未收完或导航失败保留诊断。页面间隔仅在下一次实际访问之前生效。大量请求不会每条写数据库或渲染全表。

## 地址和 API 保护

自动 DNS 默认使用系统解析，仅对包含已知双栈 Fake-IP、且其余地址全部属于公网的答案，通过固定 1.1.1.1 的 Cloudflare HTTPS DNS Wireformat 重新查询 A/AAAA，再次执行原有公网校验。TLS 证书正常验证，拒绝 DNS HTTP 重定向、截断/不匹配消息及过大响应，缓存上限 60 秒。私网/公私混合答案不会借此放行，用户可选择仅系统 DNS。不会改变系统配置。

仅导航 HTTP(S)，拒绝 URL 凭据、非法端口和含混主机。HTTP CONNECT/普通 HTTP/WebSocket 每次建立 TCP 前校验所有 DNS 地址，并连接字面 IP，不进行第二次域名解析；任一私网答案即拒绝。重定向和子资源同样经过该代理。隐式 loopback bypass、QUIC、非代理 WebRTC UDP 关闭；不使用 `--no-sandbox` 或忽略证书错误。

HTTP/3 网络诊断独立于浏览器采集。诊断可读取 HTTPS 初始响应的 Alt-Svc，并在同一次解析所得的已校验地址上，对原站主机和原端口执行限时 QUIC 握手和 HTTPS 请求。它校验证书，展示实际 ALPN 和响应状态。Alt-Svc 的声明与原站的实测独立呈现。若本地代理没有 UDP 转发，用户可以明确选择经系统网络单独探测。

普通运行无法从 GUI/API 放开私网。测试程序只为精确 loopback IP:port 或 `.test:port → loopback IP` 开启显式内存白名单；既不接受网段或通配符，也不保存为用户偏好。

桌面和默认服务绑定回环。配置 `--public-url` 会对页面、API 与 SSE 启用单用户 HTTP Basic 认证，同时校验 Host 与 Origin。远程来源使用 HTTPS，写操作需要同源获取的服务令牌。服务自动生成独立密码或接受管理员配置的密码文件。开发来源通过 `--dev-origin` 显式配置。

请求记录保留浏览器上报的 HTTP、HTTPS、WS 和 WSS 原始 URL，包含查询参数和浏览器提供的片段。请求列表 API、请求详情、SQLite 和备份可能包含敏感令牌。请求头、正文和 Cookie 不进入记录。来源页面、页面摘要、诊断和运行日志仍使用脱敏地址。历史数据保持原样。

## 分类与合并

上游按来源、分类、固定 Commit 保存。blackmatrix7 和 MetaCubeX 通过 Git trees 下钻到 Clash 和 `geo-lite/geosite` 子树，拒绝 GitHub 截断结果。v2fly 的 tar 只读取常规 `data/文件名`。上游目录变化或下载错误时保留已有缓存。

`include` 递归查找，检测栈循环、深度与条数；包含 `@attr` 与 `@-attr` 时先过滤，再最终去重，避免重复域名的属性并集改变 include 语义。`&分类` affiliation 在解析所有文件时补到目标分类。regexp 等不支持项保留警告。

扫描结束时只整理采集结果。合并导出使用用户明确选中的分类，按类型与规则值去重，按域名标签边界核对后缀覆盖关系。原始条目与来源可在预览中查看，导出前复核规则版本。通用分类提示与关键词风险说明保留。

## 数据库

SQLite WAL、busy_timeout、单连接事务；任务、请求、域名、事件、规则来源、分类与设置独立表。请求 `(task_id,id)` 主键，索引 `(task_id,host,time)` 与 `(task_id,time)`；事件 ID 按任务递增；历史按开始时间倒序。结构化 payload 是统一 Go model 的 JSON，查询条件使用专用索引列及参数绑定。

服务在绑定端口和打开数据库前持有规范化数据目录的跨进程锁。崩溃恢复由成功取得锁和监听权的实例执行。Linux 数据目录需要 `0700`，SQLite 主文件与伴随文件使用 `0600`。

运行时只保留一个活动任务，请求上限 20,000，默认每页 50。日志内存窗口为 2,000，新任务的持久化日志默认保留最近 2,000 条，可调整或设为 0 保留全部。SSE 每 500ms 检查是否需要推送快照，每 10s 发送心跳，终态提交后发送并结束连接。前端在状态事件停滞时主动取快照，终态再补取结果。打开已结束的历史时直接读取快照、域名、日志和请求，跳过实时订阅与补取提示。切换任务会取消旧读取。网址栏跟随活动任务，下方结果跟随正在查看的记录。

## HTTP API

返回 `{ "data": ... }` 或 `{ "error": { "code": "...", "message": "..." } }`。除 SSE 外均 JSON。未知键、过大请求、多余 JSON 数据被拒绝。写操作带 `X-Castorice-Token`。

普通 API 请求、较重的规则或导出运算、SSE、规则同步各有独立并发槽。槽满返回 503 `operation_busy` 并携带 `Retry-After`。服务器限制请求正文与各类处理时长，SSE 使用单次写入期限。健康请求不占用槽。

| 方法/路径 | 作用 |
| --- | --- |
| GET /api/health | 名称、版本、健康 |
| GET /api/session | 当前服务写操作令牌 |
| GET /api/browsers | 已安装浏览器检测 |
| POST /api/network/diagnose | 地址、DNS、TCP 诊断及可选 HTTP/3 探测 |
| POST /api/scans | `{url, options?, root_only?}` 创建任务 |
| POST /api/scans/target | `{url, root_only?}` 计算实际起始地址 |
| GET /api/scans | 最近 100 条任务，包含当前运行状态 |
| GET /api/scans/history | 按 `q` 搜索历史，使用 `limit` 和 `offset` 分页 |
| GET /api/scans/active | 当前活动任务，空闲时返回 `null` |
| DELETE /api/scans | 传入 `ids` 删除指定历史，或用 `all_finished` 清空已结束历史 |
| GET /api/scans/{id} | 任务、参数、统计、页面、首次访问时间和访问次数 |
| POST /api/scans/{id}/stop | Context 取消并释放资源 |
| POST /api/scans/{id}/recording | 更改自行交互的记录状态 |
| GET /api/scans/{id}/domains | 观察域名和关联请求 ID |
| GET /api/scans/{id}/requests | `host/method/type/status/limit/offset` 过滤分页，`exact_host=true` 使用完整主机名 |
| GET /api/scans/{id}/events | SSE `update` 任务快照及心跳 |
| GET /api/scans/{id}/logs | `after=0` 取最近 2,000 条，正数取该 ID 后至多 2,000 条 |
| GET /api/scans/{id}/logs/page | 结束后读取最近一页。传 `before` 读取严格小于该 ID 的一页，返回 `items, total, first_id, last_id` |
| GET /api/scans/{id}/logs/download | 下载全部保留日志。成功返回 UTF-8 TXT，按 512 条一批读取 |
| POST /api/scans/{id}/logs/save | 桌面版写入导出目录，返回 `path` |
| GET /api/rules/sources | 状态、许可证、Commit、更新时间。轮询传 `compact=true` 省略许可正文 |
| GET /api/rules/sources/{source}/license | 按需获取本地来源和许可正文，按来源、版本和许可证地址区分 |
| GET /api/rules/categories | 真实分类索引，`q` 搜索 |
| POST /api/rules/check | `{source}` 手动检查提交号和时间，不下载规则文件 |
| POST /api/rules/sync | `{source}` 下载或手动更新 |
| POST /api/rules/load | `{id}` 加载按需分类 |
| DELETE /api/rules/sources/{source} | 仅重置指定来源和分类，返回最新来源列表 |
| DELETE /api/rules/cache | 清除所有规则库的本地缓存，返回 `cleared` 和重置后的 `sources` |
| DELETE /api/browser/sessions | 空闲时清理本程序残留会话 |
| POST /api/export | ExportJob，返回内容、逐条来源、统计、来源说明 |
| GET / PUT /api/settings | 读取、校验和保存设置，含显示模式 `theme` 和主题色 `theme_color` |
| PUT /api/settings/rule-panel | `{collapsed: boolean}` 仅保存规则库侧栏偏好。随原数据目录迁移，整表设置表单不改写该项 |
| PUT /api/settings/scan-mode | 主界面切换扫描模式时只保存 `scan.mode`，不修改其他设置 |
| PUT /api/settings/theme | 单独更新显示模式，保留已有主题色 |
| GET /api/storage | SQLite 占用及可回收空间 |
| POST /api/storage/compact | 在空闲时压缩 SQLite |

界面通过活动任务接口定位正在运行的扫描，因此查看历史时仍可停止该任务。可见的历史窗口在当前页有活动任务时每 1.2 秒更新，否则每 5 秒更新。窗口重新获得焦点时立即检查。搜索、翻页和关闭取消旧请求，删除确认期间暂停刷新。

### 调用约定与失败恢复

JSON 成功响应为 `{"data":...}`。失败响应为 `{"error":{"code":"…","message":"…"}}`，部分含 `diagnostic`。客户端根据 HTTP 状态和 `code` 分支，避免匹配中文提示。事件流和文件下载有各自的内容格式。所有写操作需先取本次进程的 `/api/session`，通过 `X-Castorice-Token` 传入令牌。不要记录令牌和完整请求地址。仅在可信回环服务或已配置访问控制的入口调用。

| 操作 | 行为与恢复 |
| --- | --- |
| 校验地址与开始采集 | POST `/api/scans/target` 传 `{"url":"https://example.com"}` 查看解析结果。POST `/api/scans` 成功为 201，使用 `data.id` 查询。409 `scan_busy` 时读取活动任务。写操作超时应先检查任务，避免重复启动 |
| 任务与结果 | 详情、日志、请求和域名对不存在的任务返回 404 `not_found`。存在但为空时返回 200。结束后以 `logs/page` 覆盖实时缓存。409 `logs_pending` 表示仍在保存。每次用本页第一条 ID 向前翻页，直至 `first_id` |
| 写设置 | 读取后将 `revision` 与修改后的完整设置一起交回。409 `settings_conflict` 时重新读取，合并不同字段，用户确认同一字段冲突后再提交。无修订号的旧客户端只允许在采集模式一致时全量保存，其他字段仍可能相互覆盖。新客户端务必保留修订号。侧栏走独立接口 |
| 规则与导出 | `q` 最多 512 个 UTF-8 字节，400 `invalid_query` 时缩短查询。合并时传 `category_ids` 和对应的 `category_versions`，值为 `version:content_hash`，空摘要仍保留冒号。409 `rules_changed` 和 400 `category_unavailable` 时重新读取当前目录和预览。422 `export_too_large` 时缩小选择 |
| 连接和并发 | 403 `token_required` 重新获取会话。503 `operation_busy` 按 `Retry-After` 延迟。普通请求预算 28 秒，检查来源 35 秒，加载分类 95 秒，同步 610 秒，写出日志 110 秒。504 `operation_timeout` 后先查状态。SSE 断开时回读任务详情和结果 |

在新检出中先按 README 生成前端。`node scripts/verify-local.mjs chrome` 会启动单独的数据目录、随机回环端口和隔离的测试站，适合自动化验收。下面的域名示例会访问外网。

### 在独立回环服务中读写 API

启动 `castorice --server --no-open`。下例需要 curl 和 Python 3，使用公开保留示例域。其他选项可通过 `/api/settings` 查看。

```sh
base=http://127.0.0.1:19110
curl -fsS "$base/api/health"
token=$(curl -fsS "$base/api/session" | python3 -c 'import json,sys; print(json.load(sys.stdin)["data"]["token"])')
curl -fsS -H "X-Castorice-Token: $token" --json '{"url":"https://example.com","root_only":true}' "$base/api/scans"
curl -fsS "$base/api/scans/active"
```

经 HTTPS 代理或经认证的容器访问时，对所有调用使用配置的确切来源以及服务的 HTTP Basic 凭据。

## Linux 与 Docker

Linux 服务及桌面以普通用户运行 Chromium 沙箱。Compose 仅发布宿主回环端口，采用定向 seccomp 策略、no-new-privileges 和独占数据卷。无图形会话时使用无头采集。外部接入采用单用户认证和受控的 HTTPS 反代。

blackmatrix7 有界并发下载分类原文并复用未变更的 blob。v2fly 保存 data 原文及递归解析结果。MetaCubeX 保存精简域名原文，精确域名和 `+.` 后缀用于合并导出，其余通配保留在原文及转换提示中。单文件上限 2 MiB，blackmatrix7 原文总计 96 MiB，MetaCubeX 原文总计 16 MiB。整源下载和许可证校验成功后，在 SQLite 事务中切换。下载和检查只由手动操作触发。旧数据中的自动更新开关不再生效。完整缓存与远端提交相同时跳过内容和许可证下载，保持本地更新时间。已归档来源跳过检查，已有完整缓存时跳过同步。

分类列表接口省略规则数组、原文与逐条转换提示。`q` 搜索分类名与缓存原文，名称命中优先。`GET /api/rules/content?id=...` 读取单类原文和提示，编辑草稿属于前端临时状态。`POST /api/rules/check` 读取提交版本和提交时间，仅保存检查结果。`POST /api/rules/sync` 手动下载或切换到新版本。应用健康响应报告图形会话能力，`--doctor` 在独立临时目录中实际启动空白采集浏览器并报告沙箱结果。

## 预览与工作区

导出设置与筛选属于前端临时状态。未选分类时先生成观察预览。导出通过实际的本地分类目录判断是否能直接选择，任一来源的分类均可用。规则源共享互斥的原子缓存写入器，初始化按来源依次执行。页面轮询来源元数据，分类版本或计数变化时才刷新完整分类索引。

条目默认每页 30 条，按规则键保存排除项。文件可按行分页或完整显示，行号和总行数与分页无关。复制与下载使用完整内容。合并复制先校验版本，再通过用户点击完成。预览、规则文件和来源说明采用 16 MiB 大小上限。合并还限制候选条目和来源数。普通 JSON 请求限制为 2 MiB，并执行单对象与未知字段校验。

清空解除当前任务与 SSE，丢弃迟到请求并重置面板。当前模式和配置继续用于下次采集。历史及默认设置存于 SQLite，软件设置中可永久保存参数。网络诊断可临时应用 DNS 和代理到下次扫描。系统减少动态效果同时影响主题和 CSS。

主题色使用预设标识，服务端仅接受十种有效值。读取旧设置时缺省使用 `violet`，旧客户端提交设置时省略该字段会保留原配色。软件设置在本地维护草稿，显示模式与颜色通过应用的 ThemeProvider 预览，保存成功后采用服务端返回值，关闭时清除预览。服务端将已保存的明暗模式和配色标识写入首页的 `color-scheme` 元数据。首页禁止缓存，首次绘制与加载设置期间沿用该配色，设置接口返回后按其结果更新。

## 统一窗口栏

Windows WebView2、Linux GTK 3/WebKitGTK 和网页共用 `frontend/src/components/AppTitleBar.tsx`。桌面外壳只在内嵌回环页面的顶层注入 `castoriceWindow`。前端通过它请求移动、最小化、最大化/还原和关闭。外壳用 `castorice-window-state` 事件回传最大化状态；边缘缩放由系统窗口层处理。网页共用品牌与工具入口，窗口按键按桥接对象的可用性渲染。

桌面外壳在关闭时将普通窗口边界和最大化状态写入 `data/window.json`。Windows 按显示设备和工作区偏移量恢复，缺屏时回到主屏，限制窗口不越出工作区。GTK 使用显示器逻辑坐标，Wayland 的实际位置由合成器决定。

新桌面平台可沿用此桥接约定和同一前端。验收时覆盖拖动、双击、系统最大化/还原、边缘缩放、焦点、窗口关闭时的服务和扫描清理。Linux `--desktop` 用单实例锁和回环随机端口运行服务，GTK 窗口退出后关闭服务。Linux 服务模式和 Docker 沿用独立入口。

## Windows 桌面生命周期（实现细节）

`cmd/castorice` 默认启动原生桌面；`--server` 显式保留独立 HTTP 开发模式。桌面不依赖 Rust/CGo，不执行 Node.js 开发服务器。

1. 监督进程解析 EXE 所在目录，检查便携目录可写并取得单实例锁，将本进程 TEMP/TMP/SQLITE_TMPDIR 定向到 data/tmp。
2. 新建带 KILL_ON_JOB_CLOSE 的 Windows Job；相同 EXE 的窗口进程先等待继承管道，只有成功加入 Job 后才放行。因此 WebView2/采集浏览器启动前已有生命周期所有权。
3. 窗口进程在固定 OS 线程初始化 WebView2，独立 UDF 为 data/webview2；同进程启动随机回环端口的 Go API 和 SQLite。
4. 导出经本地 Host/Origin/CSRF 保护接口保存，仅限 exports 内 YAML/JSON/TXT、最大 16 MiB、独占创建自动编号。没有任意文件路径或原生命令执行接口。
5. 窗口关闭：取消请求和扫描、释放 chromedp、关闭 HTTP 监听及 SQLite。监督进程等候 Runtime 正常退出；仍有所属进程时仅终止该 Job。
6. 确认 Job 无活动进程后，清理有标记的 scan-* 会话和 data/tmp，记录 data/logs/last-exit.json，释放实例锁并退出。
7. 强制结束监督进程时 Windows 自动关闭 Job 句柄并回收所属进程；没有机会执行的磁盘清理在下次启动时完成，SQLite 标记异常中断的扫描。

不以进程名全局结束 Chrome/Edge/WebView2。系统自身的事件记录、Prefetch 及共享 Runtime 的系统更新不属于应用可重定向的数据。未签名的便携包不包含静默安装器。

## 一致性与资源边界

`VERSION` 经 `scripts/sync-version.mjs` 同步前端、Go、package/lock 根版本与 Win32 资源；CI 用 `--check` 阻止漂移。
合并导出接受可选的 `category_versions` 映射（`version:content_hash`），不匹配返回 409 `rules_changed`。GUI 在预览、复制、下载三个阶段传入此快照；历史和旧 API 客户端保持兼容。
规则原文编辑保留脏草稿，仅依赖所选来源版本刷新。清缓存事务同时移除来源版本、检查结果和缓存数据。
DLC 解析限制每分类 100,000 规则、10,000 提示、1,000,000 工作单元、24 层 include；每次解析有上下文取消与子树记忆化，并校验缓存子树深度。
规范探索仅允许相同主机或 www 变体、同端口或标准 HTTP→HTTPS，先通过目标安全校验；其他跨站跳转以 origin_changed 明确结束探索。

## 网络诊断、结果与历史

错误对象增加类型、阶段、建议、目标与脱敏详情，任务和页面记录保留诊断；DNS NXDOMAIN、无地址、服务失败、传输失败和响应不匹配分别处理。主文档响应、标题、最终地址及请求/页面统计作为观测证据，不能证明业务完整可用。部分页面失败使用 partial；停止与超时保留各自状态。

DNS 模式为 system、auto、secure。auto 保留原有混合地址拒绝；secure 明确使用独立 HTTPS DNS。两种内置服务均固定到预置 IP、正常验证 TLS、不接受 DNS HTTP 重定向。单个地址族的普通故障允许采用另一族的已校验地址；实际返回的任何受限地址仍由 Policy 拒绝。目标始终连接校验后的字面 IP。本机 HTTP/SOCKS5 上游仅接受无认证的回环 IP:端口；上游连接器与目标白名单完全分离，HTTP CONNECT 和 SOCKS 请求也发送字面目标 IP。

`POST /api/network/diagnose` 同时返回系统及选定路径的 TCP 状态。系统 DNS、HTTPS DNS 和实际探测共享本次各服务的地址快照。自动模式沿用扫描的 Fake-IP 回退条件，显式独立解析或 `compare_secure` 会报告真正执行的 HTTPS DNS 查询。内部名称以及系统解析已确认指向内部地址的名称留在本地。历史查询支持搜索和分页，删除事务级联清理任务关联数据。

弹窗通过 open 状态完成退出过渡后卸载；新增键控条目及面板切换动画不随每次 SSE 更新重播，系统减少动态效果继续生效。
