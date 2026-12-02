# Android 原生端验证

## What it is
验证原生 Kotlin + Jetpack Compose（蓝白纯浅色 Material 3）Android App 的可构建性、前置 GitHub Actions CI、系统分享半屏秒收、HEIC 前置转码、ML Kit 端侧离线 OCR 及降级路径、底部单手悬浮纯白胶囊、`FileProvider` 无污染转发与条件签名 Release APK 打包链路。

## Entry points
- `apps/android/` Gradle 工程（`minSdk 28` / `targetSdk 35` / `compileSdk 35`）
- Android 系统 `ACTION_SEND` / `ACTION_SEND_MULTIPLE`（`image/*`）分享入口
- App 内顶部极简 `Shizuku` + 搜索、2 列原比例瀑布流、底部单手悬浮纯白胶囊（图库 / 合集 / 深钴蓝 `+`）、共享元素看图与转发微信/QQ 按钮
- GitHub Actions Android CI（自 `T13` 前置接入）与 Release 自动发布工作流

## Observable behavior
- 自首条 Android 任务（`T13`）起经临时分支（如 `ci/android-t13`）与 `main` / `pull_request` 触发 GitHub Actions Android CI（JDK 17 + `gradle/actions/setup-gradle`），持续执行 `./gradlew testDebugUnitTest lintDebug assembleDebug` 全绿且无高危 Lint 警告；签名 Secrets 齐全时签发签名 APK，缺失时安全产出 unsigned APK 而不失败。
- 通过纯 JVM Compose 截图测试（**Robolectric + Roborazzi**，无需模拟器），在 `T14` / `T15` 分别为圆角 `28dp` 纯白半屏 Share Sheet、蓝白主图库 2 列瀑布流（含底部单手悬浮纯白胶囊）与全屏看图页产出真实 PNG 并上传为 GitHub Actions CI Artifact，供 UI 打磨与 Reviewer 下载目检。
- 系统分享单图/多图（含附带 `EXTRA_TEXT` 来源 URL）时，圆角 `28dp` `#FFFFFF` 纯白实底半屏 Share Sheet 快速弹出（展示缩略图、尺寸与「端侧 OCR 已识别 N 字」微标、默认私密开关、合集胶囊、标签备注与深钴蓝 `#1D4ED8`「存入 Shizuku」按钮），点击后 `<= 100ms` 退出交由 `WorkManager` 后台上传与断网重试。
- 遇到 HEIC 图片时在端侧通过系统 `ImageDecoder` 前置转码为 WebP/JPEG 后再上传。
- ML Kit 动态模块就绪时离线提取中英文 OCR 文本随上传提交；若动态模块尚未就绪，绝不阻塞收图，先完成上传并标记 `ocr_status = 'pending'`。
- 在 App 内（2 列无裁切 `12dp` 缝隙瀑布流、`SharedTransitionLayout` + Predictive Back）点击转发给好友时，通过 `FileProvider` 临时缓存文件调起系统分享发送原图，不向系统相册写入冗余副本。

## How to verify
1. 推送临时分支 `ci/android-*` 触发 GitHub Actions Android CI（JDK 17 + `gradle/actions/setup-gradle`，解决本机无 JDK/Android SDK 限制），执行 `./gradlew testDebugUnitTest lintDebug assembleDebug` 与 Roborazzi 截图测试，验证核心单元与契约测试（Share Intent 解析、URL 提取、HEIC 转码分发、OCR 降级、去重重试、`FileProvider` 转发）全绿。
2. 下载 CI 产出的 Roborazzi PNG Artifact，供 UI/UX 打磨（`Claude Opus 5.5 high`）与只读 Reviewer（`Claude Opus 5.5 xhigh`）逐张目检 Share Sheet、主图库 2 列瀑布流与看图页的蓝白纯浅色质感；CI 全绿且 Reviewer PASS 后再合并回 `main` 并清理临时分支。
3. 验证 `.github/workflows/android-release.yml` 在签名 Secrets 齐全与缺失两种条件下均可稳定产出对应签名 / unsigned Release APK 并核查包体大小。
4. 真机实装 APK 完成一次完整冒烟：从相册/X 分享图片 → 确认圆角 `28dp` 纯白半屏 Sheet 秒退回原 App 且后台入库成功 → App 内搜图内文字命中 → 一键转发给微信好友并确认手机相册无多余副本。
