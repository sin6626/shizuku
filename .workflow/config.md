# Workflow Config

- **Project**: Shizuku
- **Default Track**: Track 2（已有项目迭代，当前里程碑：Android v0.1.4 剪贴板图片粘贴收图）
- **Branch Strategy**: `main`（本地始终在 `main` 分支提交，不建本地分支或 worktree，零额外磁盘占用）
- **Commit Convention**: 沿用仓库 `Agent.md` 规范，使用英文 Conventional Commits，严禁添加 `Co-Authored-By` 署名，且遵守已有提交不改写历史原则。
- **Production Red Line**: 严禁擅自打 `v*` Release Tag 触发正式发版，严禁擅自部署生产 VPS，严禁修改 Web 端与服务端业务代码，严禁改动或导出签名凭证。

## CI 与推送节奏（无本地 JDK / Android SDK 环境）

1. 规划文档变更先单独提交，再开始业务编码。
2. 每次需要跑 Android Gradle 单测、Lint、R8 构建与 Roborazzi 截图验证时，在本地 `main` 提交后执行 `git push --force-with-lease origin HEAD:refs/heads/ci/android-v014` 触发 GitHub Actions `CI`（`ci.yml` 已监听 `ci/android-*`，同 ref 自动取消旧 run）。
3. 若 CI 失败，按不改写已有提交历史原则追加小步修复提交并再次推送 `ci/android-v014`，严禁对已有提交做 amend 或 rebase 改写。
4. 仅当 CI 全绿且 Reviewer 输出 `VERDICT: PASS` 后，才将当前 `HEAD` 快进推送 `git push origin main`，确保 `origin/main` 不出现失败提交。
5. 下载的 Roborazzi 截图与 Debug/Release APK Artifact 一律落 `/tmp`，严禁落入仓库；`T27` 通过后使用 `android-debug-apk` 完成 Sin 真机验收（`.debug` 包可与正式版并存，重复装 debug 包前须先卸载旧 debug 包）。
6. 里程碑收口后执行 `git push origin --delete ci/android-v014` 清理远端临时验证分支。

## Models（按本项目确认）

- **Model Policy**: `auto-latest`
- **Main Agent**: `antigravity/gemini-4-neon-xhigh`
- **UI Agent** (`--keep-open`): `claude/claude-opus-5-6` (`--effort xhigh`)
- **Reviewer Agent**: `antigravity/gemini-4-carbon-high`
- **Sweep Agent** (fresh each run): `antigravity/gemini-4-neon-xhigh`
- **Advisor Agent** (fresh each run): `claude/claude-fable-5-2` (`--effort high`)
- **Benchmark Agent** (optional, fresh each run): `antigravity/gemini-4-neon-xhigh`

## UI 禁碰核心功能清单（Protected Core Flows）

- [ ] Android 系统分享收图（`ACTION_SEND` / `ACTION_SEND_MULTIPLE`、`ShareIngestActivity` 独立 `taskAffinity=""` 与 `excludeFromRecents="true"`、`ShareIntentParser` URI 安全校验与 `EXTRA_TEXT` 来源提取）
- [ ] `FileProvider` 无污染原图转发（`ForwardShareManager`，严禁写入 MediaStore）
- [ ] 全屏看图器手势与连续过渡（`MediaViewerScreen`、`PrintStage`、`ViewerPage`、`SharedTransitionLayout`、Predictive Back）
- [ ] 2 列原比例无裁切瀑布流、合集切换、搜索、多选批量操作与回收站（`GalleryWall`、`GalleryDock` 在 360dp 窄屏零裁切与 48dp 触控区、`TrashActions`）
- [ ] 蓝白显色暗亮双主题与令牌契约（`ShizukuTheme.colors`、`ShizukuTokens`、`ThemeContractTest` 零硬编码色值门禁）
- [ ] 服务端地址配置、Bearer Token 鉴权与连接校验（`ShizukuConfigStore`、设置页）
- [ ] 仓库内非 Android 区域（`apps/web/`、`apps/server/`、`packages/shared/` 与生产部署配置）

## 选定的标杆参考站与视觉锚点（Taste Anchors）

- Shizuku 既有视觉宪法与设计系统：`DESIGN.md` 第四部分（Android 蓝白显色、暗亮双主题、4dp 网格、Lucide 1.5dp 线性图标、Continuity 曲线与 Reduce Motion 降级）及 Ryugi `shizuku-atelier` 语言体系。
