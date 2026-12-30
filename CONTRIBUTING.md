# 开发与贡献

从 [README](README.md) 的开发步骤安装 Node 24 和 Go 1.26.12 或更新的兼容补丁版本。前端通过构建嵌入 Go 程序，运行开发或验收服务前先构建前端。不要同时运行会改写嵌入资源的构建和 Go 检查。

Windows 首次使用按 [开发与验证](README.md#开发与验证) 顺序执行。基础测试、隔离浏览器验收、外网集成可单独选择。试用分支使用 `node scripts/sync-version.mjs --check-preview`，发布前必须通过 `--check`。脚本接入参见 [返回结构和错误处理](docs/ARCHITECTURE.md#调用约定与失败恢复) 和 [English quick start](docs/QUICKSTART.md)。

提交变更以前，请运行前端测试、版本和格式检查以及 Go 测试与 vet。界面变更可用 [四浏览器回归](scripts/verify-local.mjs) 的回环检查。使用保留示例域或隔离站提交回归。运行数据、浏览器资料和导出不属于贡献内容。

说明问题时请给出应用版本、操作系统、打开应用的浏览器和实际采集浏览器。提交修复时请描述影响和验证范围。涉及安全，请使用 [私密安全报告](SECURITY.md)。
