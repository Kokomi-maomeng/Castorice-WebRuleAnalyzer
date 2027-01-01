# 发布流程模板

适用于 Windows x64 便携版、Linux x64、macOS Apple Silicon 和 Docker x64 网页版发布。每次重新验证当前代码与环境，并在当前测试报告中记录各平台的实际覆盖。

## 1. 定范围与基线

- 读取用户本轮要求、仓库约束和先前报告；检查 Git 工作区、当前版本、构建工具、浏览器和目标环境。
- 保留用户未提交内容。使用 `codex/` 分支；不触碰与本任务无关的服务。
- 用户为排查问题提供的网址只用于当次复现。默认工作区保持空白；通用回归使用保留示例域或隔离测试站。实际规则源验收按上游分类验证。
- 本机 Docker 与 eNSP 冲突时，只在用户指定虚拟机运行 Docker；不启用本机虚拟化或改动代理/DNS。
- 虚拟机空间不足时，优先将测试目录放在足够大的 tmpfs。不要为测试清理用户数据或重启其他服务。
- 本地验证版只构建和验收，推送、发布、覆盖既有部署由发布范围单独决定。

## 2. 实现与针对性回归

- 先复现用户问题：真实上游原文、实际请求、匹配依据、真实窗口布局。
- 区分输入网址身份和共享第三方依赖；用精确/后缀边界、关键词、歧义与空缓存等案例回归。
- 更新规则时核对最新 Commit 和许可证。整源成功再替换；断网、取消、损坏、重启均需保留可用旧缓存。
- UI 不增加无用统计或成段解释；高级选项用弹窗，密集列表在卡片内滚动。手机/缩放/短窗口要保留主要操作。

## 3. 构建顺序

前端构建会清理/重写 Go Embed 资源，**不能和 Go 测试、vet、编译并行执行**。

```powershell
./scripts/test.ps1 -Browser -LiveRules -LiveDNS
node scripts/verify-local.mjs chrome msedge firefox webkit
./scripts/build.ps1 -BrowserTests
./scripts/build-linux.ps1 -SkipFrontend -DockerPackage
./scripts/build-linux.ps1 -SkipFrontend -Platform darwin -Architecture arm64
```

检查所有外部程序的退出码。不要把编译成功、健康接口或旧测试截图写成实际功能已经通过。

首次运行网页验收前，执行 `npm --prefix frontend ci`、`npm --prefix frontend run build`，并用 `node frontend/node_modules/playwright-core/cli.js install firefox webkit` 安装所需浏览器。验收脚本自动使用随机回环端口、保留域测试站和临时数据目录，结果写入 `.runtime/local-acceptance-*/acceptance.json`。如 CI 已构建前端，可直接调用验收脚本。便携窗口验收使用同一打包二进制。

更新根目录 `VERSION` 后，执行 `node scripts/sync-version.mjs` 同步 Go、前端、npm 根版本和 Windows 资源，再用 `node scripts/sync-version.mjs --check` 核对。锁文件只同步项目自身的根版本，第三方依赖仍以各自锁定的版本、下载地址与完整性摘要为准。用空 npm 缓存或干净 CI 验证公开安装。

## 4. 平台验收

- Windows 使用发布 EXE 的测试副本，测试中文和空格路径、实际浏览器扫描、四种导出、目录打开与复制、设置及历史和规则持久化、重复实例。
- 主窗口正常关闭、扫描中关闭、强制退出后恢复：检查所属进程归零、监听关闭、临时 Profile 清理，用户浏览器保持独立。
- 自动关闭测试可用 `verify-desktop.ps1 -AutoClose`；显式测试环境才启用 WebView2 调试与本窗口 WM_CLOSE 钩子，普通启动没有这些测试接口。
- Linux：在用户指定 Debian 的真实 GUI 会话测试采集、取消、超时、私网重定向与清理；SSH 无 GUI 测试不能代替可见交互。
- macOS：交叉编译 darwin/arm64，检查 Mach-O 架构、包内权限及校验值。有设备时验证启动和采集。
- Docker：非 root Chromium、自身沙箱、持久卷、精确 Host/Origin、真实公网扫描与导出。记录实际网络模式；默认 Compose 端口映射另外验证。
- 空缓存、实际完整缓存、真实扫描结果之外，再单独使用明确标注的密集/缺失数据测试夹具检查布局；不要将夹具当真实采集证据。

```powershell
# 独立服务已启动且已初始化规则库
node scripts/verify-ui.mjs
python scripts/smoke.py --base-url http://127.0.0.1:19110
$tag = 'v' + ((Get-Content VERSION -Raw).Trim() -replace '\.0$','')
$package = "./dist/Castorice-WebRuleAnalyzer-$tag-windows-amd64"
./scripts/verify-desktop.ps1 -PackageDirectory $package -Scenario normal -AutoClose
./scripts/verify-desktop.ps1 -PackageDirectory $package -Scenario active-close -AutoClose
./scripts/verify-desktop.ps1 -PackageDirectory $package -Scenario force-crash
```

测试数据只放 `.runtime/` 或外部临时目录；不在正式发布目录启动 EXE，避免个人历史进入 ZIP。

## 5. 隐私与包检查

- 扫描当前待上传文件和全部待推送 Git 历史。检查凭据、密钥、账号目录、真实访问资料、日志、数据库、浏览器 Profile、截图、压缩包。
- `audit-release.py` 只输出文件身份与规则名，不输出命中的秘密值；它是有限的辅助检查，仍须人工审阅 diff 和附件内容。
- ZIP 中只包含 EXE、公开文档、许可证与校验值；不包含 `data/`、`exports/`、`.git/`、`.runtime/`、真实账号资料或规则快照。
- 从干净 ZIP 再次解压启动，核对最终 EXE/ZIP SHA256。签名、系统组件依赖、未测平台应明确写入报告。

```powershell
python scripts/audit-release.py --zip ($package + '.zip')
```

## 6. 发布与下载复验

1. 更新版本、变更记录、用户说明、架构、安全边界和测试报告。
2. 使用公开贡献者 Git 身份提交；检查推送目标和可见性，不能夹带其他项目资料。
3. 推送分支后等待 CI；需要修复则重新验证，不能以绿色健康接口替代失败检查。
4. 从固定提交和受控构建环境生成成品，保留 `BUILD-INFO.json`，验收后上传 Windows x64 ZIP、Linux x64、macOS Apple Silicon 和 Docker x64 tar.gz 及包级 SHA-256。版本来源为根 VERSION。发布前核对仓库的分支规则、必需 CI、依赖提醒、签名来源与不可变 Release 设置。
5. 从 GitHub 下载附件，比较 SHA256，再次解压启动真实成品。确认 Release 标签与附件对应相同源码版本。
6. 保存脱敏报告。关闭本次临时服务与测试浏览器；验证虚拟机原有服务未被改动。不要停止用户日常浏览器、代理或无关容器。

隐私检查接受 `--zip` 和 `--tar`。Linux 打包脚本设置可执行权限并排除运行目录。构建后运行源码与成品 govulncheck。CI 分别审计生产依赖和完整依赖，阻止高危及严重告警。下载 GitHub 附件后再次比对 SHA-256 并试运行。

## 针对性回归检查

- 复现先检查实际使用的数据目录和来源状态；开发测试缓存正常不代表用户便携目录已有规则。
- 规则源更新共享互斥写入器，多个来源应依次执行；不能用并发初始化测试掩盖只成功一套的情况。
- `node scripts/verify-export-ui.mjs` 检查真实分类、完整导出、分页、清空、八种尺寸、字体放大、按压与减少动效。使用 `CASTORICE_INIT_RULES=1` 测试从空缓存下载并确认可搜索的分类目录已出现。单来源缓存也可直接用于合并导出。
- 界面脚本支持 `CASTORICE_UI_CDP` 与 `CASTORICE_PLAYWRIGHT_MODULE`，可在 Debian 内直接控制本机 GUI Chromium，避免新增转发；只连接专属测试 Profile。
- Debian 临时浏览器需要与真实会话匹配；Wayland 使用 `--ozone-platform=wayland`。临时 Docker 必须连同 containerd 一起隔离在同一挂载命名空间，不能借用系统 containerd；记录并对比原有容器 PID/启动时间。
- 原生关闭脚本使用稳定的“关闭导出”标签，截图前等待包含本机保存路径的通知消失。
- `verify-local.mjs` 同时检查模式说明、规则库侧栏、列表和文字的全选，以及多个视口下对话框与主要控件是否可达。浏览器视口模拟与 Android 真机结果分别记录。
- `node scripts/verify-export-compact-ui.mjs` 使用 2560×1600 / 200% 的等效浏览器内容区，检查输入跨轮询保留、选择过程逐帧位移、提示浮窗、来源筛选和多分类输入宽度。`CASTORICE_UI_CHANNEL=msedge` 可检查 Edge；截图与报告放在 `.runtime/`。这不等于已在另一台物理笔记本实测。
- 最终包的 EXE 先完成正常/扫描中/强制退出与恢复，文档更新后重新打包并检查 EXE SHA256 不变；ZIP 校验值放在包外，避免自引用。

## 发行来源核验

本地试用的四个包和四个同名 `.sha256` 放在同一个独立目录。`python scripts/verify-release.py ./dist --preview` 检查平台组合、外部摘要、包内可执行文件与摘要、构建记录、源码基线、两份依赖锁和 Linux 与 Docker 二进制的一致性。此模式明确允许未提交源码，只能用于试用验收。它无法证明工作树改动的来源。

正式发行前按以下顺序核验。

1. 在仓库规则中限制 `v*` 标签的新增、改写和删除。核实发布账号、审核规则、签名身份和受信密钥。合入已验证的提交，移除试用标识并同步正式支持版本。使用项目专用 SSH 发行密钥签署带说明的标签。在可信的主分支工作树中，运行 `git -c gpg.ssh.allowedSignersFile=.github/release-signers verify-tag <标签>` 并确认指向目标提交。公钥以受保护的主分支中 `.github/release-signers` 为准，轮换时保留旧公钥以核对历史标签。私钥不得放进仓库、构建或工作流。GitHub 账号的签名徽章和项目独立验签是两套不同的机制。
2. 在该提交的干净工作树构建四个目标。执行 `node scripts/sync-version.mjs --check` 和 `python scripts/verify-release.py ./dist`。默认模式要求标签签名可在本机验证、工作树干净、构建记录的 `source_dirty` 为 false。逐包运行隐私检查，从干净副本试启动，先演练恢复旧版与配套数据备份。
3. 仓库维护者确认启用[不可变发行](https://docs.github.com/en/code-security/concepts/supply-chain-security/immutable-releases)后，在草稿中一次备齐八个附件再发布。发布后若需更正，准备新版本。保留原有历史包。
4. 发布后只读工作流核验标签、附件集合和 GitHub 证明。另从正式发行页把八个文件下载到单独的空目录，在受信工作树运行 `python scripts/verify-release.py <下载目录> --published`。脚本会检查不可变状态、[发行证明](https://cli.github.com/manual/gh_release_verify)及[逐文件证明](https://cli.github.com/manual/gh_release_verify-asset)。保存核验日志、回退位置和实际支持范围。该流程与 Windows Authenticode 签名、Apple 公证分开记录。
