# Shizuku 功能验证地图（Feature Maps）

按用户心智分组的 5 张可观察行为验证卡。每张卡均严格描述用户能看到、点到和验证到的外部行为，不耦合内部代码符号。

| 功能卡 | 覆盖范围 | 落盘里程碑 |
| --- | --- | --- |
| [公开图墙、灯箱与动态 OG](./public-gallery-and-lightbox.md) | 一根 `64px` 三段顶栏（左署名、中合集、右工具）、A/B/C 三种展陈切换与记忆、零裁切等高行、蓝白显色加载、FLIP 0px 跳变全屏灯箱、GIF 静帧/播放、直连服务端 `4190` 动态 OG 卡片 | M2 |
| [隐私权限与 R2 隔离](./privacy-and-auth-isolation.md) | 未登录访客严禁看到私密图/回收站/私人备注/OCR、公开检索 `q`/`tag` 仅匹配 `title`/`tags_text` 隐私隔离、直连 `4190` 私密路由真实 `404`、公开副本同步与回收、API Token 即时吊销 | M1 / M2 |
| [私密图库、上传、中文检索与回收站](./private-library-and-search.md) | `232px` 冰蓝侧栏（`/library`、`/library/collections/:slug`、`/library/settings`）、拖拽/粘贴上传与去重、`⌘K` 中英文 OCR 检索、底部实底多选条、回收站 30 天恢复与彻底删除 | M1 / M2 |
| [实底浮层、连续动效与双视口扫雷](./overlays-and-glass-chrome.md) | `#FFFFFF` 纯实底浮层不透字、Base UI 菜单弹簧展开与子菜单安全多边形、点击空白/`Esc` 关闭零跳滚、断点静态切换零过渡、Reduce Motion 150ms 降级、默认态 + hover 态双视口零溢出零报错 | M2 |
| [Android 原生端验证](./android-native-verify.md) | 蓝白纯浅色 Material 3 工程、前置 GitHub Actions CI（JDK 17 + 条件签名）、圆角 `28dp` 纯白半屏 Share Sheet、HEIC 转码、ML Kit 降级、底部单手悬浮纯白胶囊与 `FileProvider` 无污染转发 | M3 |
