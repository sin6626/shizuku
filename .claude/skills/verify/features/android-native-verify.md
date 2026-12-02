# Android 原生端验证

## What it is
验证原生 Kotlin + Jetpack Compose Android App 的可构建性、系统分享秒收、HEIC 前置转码、ML Kit 端侧离线 OCR 及降级路径、无污染转发与 Release APK 打包链路。

## Entry points
- `apps/android/` Gradle 工程
- Android 系统 `ACTION_SEND` / `ACTION_SEND_MULTIPLE`（`image/*`）分享入口
- App 内瀑布流、OCR 搜索、大图查看与转发微信/QQ 按钮
- GitHub Actions Android 构建与 Release 工作流

## Observable behavior
- `./gradlew testDebugUnitTest lintDebug assembleDebug` 全绿且无高危 Lint 警告，Release APK 体积保持轻量。
- 系统分享单图/多图（含附带 `EXTRA_TEXT` 来源 URL）时，悬浮面板快速弹出并在点击“收下”后 `<= 100ms` 退出交由后台队列上传与断网重试。
- 遇到 HEIC 图片时在端侧通过系统 `ImageDecoder` 前置转码为 WebP/JPEG 后再上传。
- ML Kit 动态模块就绪时离线提取中英文 OCR 文本随上传提交；若动态模块尚未就绪，绝不阻塞收图，先完成上传并标记 `ocr_status = 'pending'`。
- 在 App 内点击转发给好友时，通过 `FileProvider` 临时缓存文件调起系统分享发送原图，不向系统相册写入冗余副本。

## How to verify
1. 在具备 Gradle/Android SDK 的 CI（GitHub Actions）或本地环境中执行 `./gradlew testDebugUnitTest lintDebug assembleDebug`，验证核心单元与契约测试（Share Intent 解析、URL 提取、HEIC 转码分发、OCR 降级、去重重试）全绿。
2. 验证 GitHub Actions Release 工作流可稳定产出签名 APK 并核查包体大小。
3. 真机实装 APK 完成一次完整冒烟：从相册/X 分享图片 → 确认秒退回原 App 且后台入库成功 → App 内搜图内文字命中 → 一键转发给微信好友并确认手机相册无多余副本。
