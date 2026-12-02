# Shizuku 功能验证地图（Feature Maps）

按用户心智分组的 5 张可观察行为验证卡。每张卡均严格描述用户能看到、点到和验证到的外部行为，不耦合内部代码符号。

| 功能卡 | 覆盖范围 | 落盘里程碑 |
| --- | --- | --- |
| [公开图墙、灯箱与动态 OG](./public-gallery-and-lightbox.md) | 首页与公开合集无边瀑布流、渐进模糊顶栏、ThumbHash 显图、FLIP 全屏灯箱、GIF 静帧/播放、微信/QQ/X 分享动态 OG 卡片 | M2 |
| [隐私权限与 R2 隔离](./privacy-and-auth-isolation.md) | 未登录访客严禁看到私密图/回收站/私人备注/OCR、公开与私密切换时的公开副本同步与回收、管理员登录与 API Token 吊销 | M1 / M2 |
| [私密图库、上传、中文检索与回收站](./private-library-and-search.md) | 收件箱、拖拽/粘贴上传与去重、合集/标签批量整理、1~2 字与 3 字+ 中文 OCR 检索、回收站 30 天恢复与彻底删除 | M1 / M2 |
| [暗夜玻璃浮层与双视口扫雷](./overlays-and-glass-chrome.md) | 滚动下拉/筛选浮层不透底、点击空白画布/`Esc` 关闭零跳滚、桌面 `1440×900` 与移动 `390×844` 零横向溢出与零控制台报错 | M2 |
| [Android 原生端验证](./android-native-verify.md) | Kotlin/Compose 工程编译、单测、Lint、Share Intent 秒收、HEIC 前置转码、ML Kit 端侧 OCR 降级、`FileProvider` 无污染转发与 CI APK 产物 | M3 |
