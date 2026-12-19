# Shizuku（雫）产品需求文档（PRD · V1）

> **一滴一滴随手攒下来的好图，最后汇成一墙。**
> 上游唯一需求真相源：[docs/specs/2026-12-02-shizuku-design.md](./docs/specs/2026-12-02-shizuku-design.md)
> 唯一视觉与交互动效宪法：[DESIGN.md](./DESIGN.md) · [docs/animation-spec.md](./docs/animation-spec.md)

---

## 1. 产品背景与核心价值

日常刷视频、刷 X 或逛图站时随手保存的插画、壁纸、表情包、梗图与截图，若散落在聊天记录里极难找回且容易丢失。**Shizuku（雫）** 定位为独立开源的**个人收图库与纯白克莱因蓝画册式精选图墙（Light-only 蓝白纯浅色体系）**，聚焦两个核心体验：

1. **收图零摩擦**：在 Android 手机端通过系统分享菜单 1 秒丢入 Shizuku，端侧离线 OCR 自动提取图内文字、后台静默直传 Cloudflare R2，不比“顺手发给朋友”多一步负担。
2. **找图零焦虑 + 顺手展示**：通过合集、标签、来源链接与中英文图内 OCR 全文检索秒翻图片并无污染一键转发好友；暴露干净的 Bearer Token API 供外部 AI Agent 翻看缩略图协助找图整理；精选合集或单图可一键公开，以干净克制的蓝白纯浅色图墙与动态 OpenGraph 卡片分享给朋友。

---

## 2. 用户角色、路由清单与权限边界

### 2.1 角色与权限

| 角色 | 鉴权方式 | 能力范围 | 严格禁止 |
| --- | --- | --- | --- |
| **公开访客** | 无须登录 | 只读访问公开图墙 `/`（含公开 `q`/`tag` 检索）、公开合集 `/c/:slug`、具备公开路径的单图 `/m/:id`；复制/查看公开桶高清展示图与非空公开元信息（`title`、`tags`、`source_url`） | 不可见任何私密图片、私密合集、回收站、`note`（个人备注）、`ocr_text`、`agent_summary` 与私有原件路径 `original_key`；公开检索严禁触及 `note`/`ocr_text` |
| **单人管理员（Web）** | 密码 / OAuth + HttpOnly Session Cookie | 全库浏览（全部收藏 / 未整理 / 已公开 / 回收站）、合集管理、拖拽与剪贴板上传、中英文 OCR 全文检索、合集与标签整理、单图/批量可见性切换、回收站恢复与彻底删除、下载私有无损原件、管理 API Token 与自定义 S3 兼容图床（查看状态、连通测试、热切换） | 不可绕过 R2 双桶同步规则留存孤立公开副本；不可删除仍有图片或正在使用的图床 |
| **Android 端 / 外部 AI Agent** | 可吊销 Bearer API Token（`read` / `write` 作用域） | 按 Token 作用域检索图库、获取短有效期缩略图/原图签名链接、上传入库、回写 `ocr_text` / `agent_summary` / `tags` / `collectionIds` / 批量整理 | `read` Token 严禁执行写操作；Token 严禁操作 `/api/v1/tokens` 与 `/api/v1/storage/*`（仅管理员 Web Session 可访问）；吊销后即刻失效 |

### 2.2 Web 前端完整路由清单（7 条）

| 路由 | 面向对象 | 核心内容 |
| --- | --- | --- |
| `/` | 公开访客 | 蓝白纯浅色公开图墙首页（`64px` 极简顶栏 + 流动合集胶囊 + 公开搜索 + 全幅 4 列纯图片瀑布流） |
| `/c/:slug` | 公开访客 | 公开合集图墙页（私密或不存在由服务端与接口返回真实 `404`） |
| `/m/:id` | 公开访客 / 管理员 | 单图详情与全屏灯箱直达页（有效公开可访；管理员登录态可看私密图并改标题和备注） |
| `/login` | 管理员 | 登录页（GitHub / Google 登录，只放行 `ADMIN_EMAILS` 里已验证的邮箱；口令登录作备用；样式见 `DESIGN.md` 第三部分第 5 节） |
| `/library` | 管理员（未登录跳转 `/login`） | 私人收图库主视图（`232px` 浅灰侧栏 + 全部收藏 / 未整理 / 已公开 / 回收站视图 + `⌘K` 全文/OCR 搜索 + 拖拽/`Ctrl+V` 上传 + 浮动多选操作条） |
| `/library/collections/:slug` | 管理员（未登录跳转 `/login`） | 私库内合集详情页（合集元数据编辑、公开开关与链接复制、合集内图片整理与移出） |
| `/library/settings` | 管理员（未登录跳转 `/login`） | 私库设置页：图床状态卡与自定义 S3 兼容图床配置/测试/热切换 + API Token 管理（创建一次性展示、作用域说明、吊销与账号退出） |

---

## 3. V1 里程碑范围与边界

### 3.1 V1 包含范围（M1 – M3）

- **M1 · 后端与 R2 存储闭环（`packages/shared` + `apps/server`）**
  - TypeScript + Hono + Drizzle ORM + SQLite（`better-sqlite3 ^12.0.0`，WAL 模式 + FTS5 trigram 中文全文检索）+ `sharp ^0.34.0`（串行防 OOM、25MB 断流、`limitInputPixels` 防像素炸弹、EXIF `.rotate()`、GIF 仅取首帧静态缩略图）+ Cloudflare R2 私有/公开双桶抽象与显式 CORS。
  - 内容哈希去重（通过 `uploads` 会话表完成 `init` → `complete` 绑定复核与服务端流式实算 `sha256`，含回收站自动复原合并）、预签名 PUT 强制签 `ContentLength`、单一幂等 `syncPublicObjects` 公开副本同步/回收（公开桶有界缓存 `public, max-age=3600`）、动态 OpenGraph `<meta>` HTML 注入（内置无 `dist/index.html` 安全 Fallback 壳，4 条私库路由返回零私密数据 SPA 壳、未知路径 `404`）、公开合集胶囊接口与公开检索严格仅搜公开字段、管理员 Session 鉴权、分权可吊销 Bearer API Token、外部 Agent 协作 API、每日清理任务（30 天回收站 + 过期 `uploads`/孤儿暂存 + 公开状态脏记录补偿）。
  - 提前在表结构、对象存储路径与路由中预留 V2 **视频（`video`）** 与 **帖子链接抓图（`POST /api/v1/ingest/url` 返回 `501`）** 坑位。
- **M2 · Web 蓝白公开图墙、私密管理端与实机验证闭环（`apps/web` + `.claude/skills/verify/`）**
  - 全面落地 [DESIGN.md](./DESIGN.md) 蓝白纯浅色体系与 [docs/animation-spec.md](./docs/animation-spec.md) Continuity 连续动效：`64px` 极简顶栏 + 全幅 4 列原比例无裁切公开图墙、ThumbHash 渐进显图、GIF 首帧静置与悬停/灯箱播放、FLIP 0px 跳变全屏灯箱与 `340px` `#FFFFFF` 实底信息栏、`/c/:slug` 与 `/m/:id` 分享页。
  - 极简纯白 `/login`、`232px` `#F5F5F7` 浅灰无框侧栏私密图库（`/library`、`/library/collections/:slug`、`/library/settings`）、拖拽/`Ctrl+V` 上传、1~2 字及 3 字+ 中文 OCR 检索、按意图显露次要操作、桌面多级菜单安全三角形、`#FFFFFF` 实底浮层与批量底栏、回收站与 API Token 管理。
  - 完整 `.claude/skills/verify/` 自动化实机验证脚本（Vite `4191` 代理 `/api` 与 `/_mock-s3` + 直连服务端 `4190` 核验真实动态 OG 与私密 `404`）及桌面（`1440×900`）/移动（`390×844`）默认态 + hover 态双视口全量扫雷。
- **M3 · 原生 Android Kotlin App + 前置 GitHub Actions CI & Release APK（`apps/android` + `.github/workflows/`）**
  - 纯原生 Kotlin + Jetpack Compose + Material 3（蓝白纯浅色主题）+ Coil 3 + WorkManager + Room 离线队列 + Google ML Kit Text Recognition（Chinese/Latin unbundled 动态模块）。
  - 系统 `ACTION_SEND` / `ACTION_SEND_MULTIPLE`（`image/*` + `EXTRA_TEXT` 来源 URL 提取）圆角 `28dp` `#FFFFFF` 纯白实底半屏 Share Sheet（`<= 100ms` 关闭交后台队列）、`IngestRequest` 密封类预留 `RemoteUrl` 分支、HEIC 端侧 `ImageDecoder` 硬件前置转码、ML Kit 离线 OCR 与未就绪 `pending` 优雅降级。
  - 顶部极简 `Shizuku` + 搜索、2 列无裁切原比例瀑布流（`12dp` 缝隙圆角）、底部单手悬浮纯白胶囊导航（图库 / 合集 / 深钴蓝 `+`）、`SharedTransitionLayout` + Predictive Back 共享元素看图、`FileProvider` 临时缓存一键转发原图给微信/QQ 好友（绝不污染系统相册）。
  - 自首条 Android 任务（`T13`）起经 `ci/android-*` 临时分支接入 GitHub Actions Android CI（JDK 17 + `gradle/actions/setup-gradle` + Gradle Wrapper + `testDebugUnitTest lintDebug assembleDebug`）、纯 JVM Compose 截图测试（Robolectric + Roborazzi 产出 Share Sheet / 主图库 / 看图页 PNG Artifact 供 UI 打磨与 Reviewer 目检）与条件签名配置（缺 Secrets 产出 unsigned APK 不失败），`T16` 完善 Tag 触发 R8 瘦身 Release APK 自动发布流水线。
- **M4 · 上线部署与外部 Agent 联动（留待项目所有者放行，不在本轮编码内自动上线）**
  - M1–M3 提供不含个人隐私的通用部署模板与 `.env.example` 契约；正式子域名绑定、生产 R2 凭证配置、VPS 部署上线与真机联调留待 M4 放行后执行。

### 3.2 非目标与反目标

- **非目标（Non-goals）**：
  - 不做多用户注册、评论、点赞、关注等社区功能；不做暗色模式（V1 专注 Light-only 蓝白纯浅色）。
  - 不做摄影师 EXIF 参数展示、胶片配方、GPS 地图、Live Photo 播放。
  - 不做服务端内置重型 AI 识图或向量检索管线（仅提供扩展字段与外部 Agent REST API）。
  - V1 不做视频上传/转码、不做帖子链接自动抓图（仅预留结构与路由坑位）、不做 iOS 客户端。
- **反目标（Anti-goals）**：
  - **绝不把原图或缩略图长期滞留 VPS 本地磁盘**（全部落 R2，VPS 仅做流式内存后处理并及时释放）。
  - **绝不用跨端套壳（WebView / React Native / Flutter）替代原生 Android**。
  - **品牌与文案完全围绕 Shizuku「雫 / 收集」建立**，不照搬摄影暗房/胶片词汇，严禁多余副标题与解释性废话。

---

## 4. UI / UX 与连续动效规范（唯一基准：`DESIGN.md`）

> 2026-12-03 起 Web 端改用「蓝白显色」定稿。本节与验收标准里涉及 Web 的旧数值（4 列瀑布流、`12px` 圆角、`16px` 缝隙、`#1D4ED8`、上传弹窗、移动端底部胶囊）以 `DESIGN.md` 第三部分为准；功能、权限与隐私要求不变。

**UI / UX 与连续动效第一原则是 Shizuku 最高工程优先级**：任何框套框、渐变重阴影、瀑布流插文字卡、原图强裁切、浮层透字、动效跳帧或移动端横向溢出均视为功能缺陷，必须根治。凡涉及 Web 或 Android 界面/交互的任务，Main 自验后均须通过 **`Claude Opus 5.5 (high)` UI/UX 专项打磨门禁**并复跑实机验证与默认态 + hover 态截图目检。

### 4.1 品牌资产（定稿方案 M：叠影相片一雫）

全部品牌图标资产位于 `assets/icon/`，各端须严格使用对应定稿文件，严禁临时手绘替代图标：

| 文件名 | 用途 |
| --- | --- |
| `icon-light.svg` / `icon-light-fullbleed.svg` | **蓝白纯浅色默认主标**（Web 顶栏、侧栏、`/login` 登录页与浅色界面） |
| `icon-monochrome.svg` | 单色线性徽标（通知、单色状态与极简场景） |
| `favicon-32.png` / `apple-touch-icon.png` | Web 浏览器 Favicon 与移动端主屏图标 |
| `shizuku-icon-light-1024.png` | 1024px 浅色高分辨率母图（默认 OG 回退图与浅色展示） |
| `android-background.svg` / `android-foreground.svg` | Android Adaptive Icon 背景层与前景层 |
| `icon.svg` / `icon-fullbleed.svg` / `shizuku-icon-1024.png` | 深色载体备用资产（如外部暗底展示场景） |

### 4.2 蓝白纯浅色静态视觉铁律（Light-only · 纯白克莱因蓝画册）

- **配色比例**：**90% 纯白与中性浅灰（`#FFFFFF` / `#F5F5F7`）+ 10% 单一深钴蓝强调色（`#1D4ED8`，悬停 `#1E40AF`，白底对比度 `6.7:1`）**；主文字 `#181818`，次级文字 `#6A6A6A`；分隔线与纯白图发丝线 `rgba(24, 24, 24, 0.08)`；语义色红 `#DC2626`、绿 `#15803D`。
- **绝对视觉禁区**：**零暗色主题、零渐变背景、零高饱和杂色、零重投影卡片、零框里套框、零多余分割线、零解释性副标题与废话文案**；**绝对禁止在瀑布流内插入文字介绍卡**；所有图片**严格按原图宽高比呈现，零裁切**（纯白底图加 `inset 0 0 0 1px rgba(24,24,24,0.08)` 区分画布）。
- **字体、网格与图标**：
  - 字体：`"Geist", -apple-system, BlinkMacSystemFont, "PingFang SC", "Noto Sans SC", sans-serif`（数字计数启用 `tabular-nums`）；标题 `18px` 粗体（`600`/`700`），正文 `14px`（或 `16px`）常规/中等（`400`/`500`）。
  - 间距与圆角：全站严格遵守 **`4px` 栅格**与 **1.5× 宽裕留白**；瀑布流缝隙桌面 `16px` / 移动 `12px`；圆角阶梯 `8px`（按钮/输入）→ `12px`（画片）→ `16px`（浮层/菜单）→ `24px–32px`（弹窗/Android 28dp Sheet）→ `999px`（胶囊），同心圆角。
  - 图标：统一 **`1.5px` 线性描边**，透明 `24×24` 框内居中 `18px` 图形。
- **按意图显露与实底浮层**：
  - 桌面端图片卡片次要操作按钮（编辑、复制、移合集、删除等）**默认隐藏**，仅在 Hover、键盘 Focus 或多选态浮出；
  - 所有下拉菜单、筛选面板、灯箱侧栏、底部多选条与弹窗**严格 `#FFFFFF` 纯实底不透字**（仅配极轻 `--shadow-floating: 0 4px 16px rgba(24,24,24,0.06)` 与 `1px` 发丝边）；
  - 桌面多级菜单必须实现 **打开延迟 + 关闭延迟 + 安全三角形（Safe Triangle）**；点击空白画布或按 `Esc` 立即关闭非模态浮层，焦点归还且 `scrollY` 零跳动。

### 4.3 Continuity 连续动效铁律（对齐 `docs/animation-spec.md`）

- 只动画 `transform`、`opacity` 与同心圆角，严禁动画布局属性；
- 统一主曲线 **`cubic-bezier(0.32, 0.72, 0, 1)`**：Android 手机（全屏 `450–700ms` / 菜单 `350–500ms` / 胶囊 `400–450ms`），Web 桌面取 **2/3 时长**（全屏 `300–460ms` / 菜单 `230–330ms` / 胶囊 `260–300ms`）；菜单子项错峰 `25ms`；
- 流动合集/筛选胶囊前沿先动、后沿跟随；卡片到灯箱走 FLIP / View Transitions 连续展开，首尾帧 **0px 跳变**；下拉关闭 `1:1` 跟手（缩至 `0.82`）；中途新操作即时接管，绝不锁输入；
- 窗口缩放与响应式断点切换（`≥1280px` 4 列/超宽 5 列、`768–1279px` 3 列、`<768px` 2 列）**静态跳变、零过渡动画**；
- 开启 `prefers-reduced-motion: reduce` 时去掉位移与缩放，仅留 **`150ms` 纯淡入淡出**。

### 4.4 Web 三大核心视口交互

1. **公开图墙（`/` 与 `/c/:slug`）**：
   - `64px` 净白极简顶栏：左侧方案 M 浅色图标 + `Shizuku`、居中流动合集胶囊切换、右侧搜索图标（展开公开 `q`/`tag` 检索，严格仅匹配公开 `title` 与 `tags`）+「进入私库」入口。
   - 下方全幅 4 列（超宽上限 5 列 / 平板 3 列 / 移动 2 列）纯图片瀑布流，**零文字介绍卡**、原图比例零裁切；ThumbHash 柔化占位平滑显图；GIF 首帧静置并配高对比清晰 `GIF` 小徽标，悬停或进入灯箱流畅播放原 GIF。
2. **灯箱与单图页（`/m/:id` 及全屏灯箱）**：
   - 样式、手势和动效以 `DESIGN.md` 第三部分第 4 节为准。关闭后焦点归还原图块，`scrollY` 零跳动。
   - 详细只有标题、日期和尺寸、来源；管理员登录后多一条私人备注，标题和备注可以原处修改。公开访客视角严禁出现任何私有字段。
   - 标签、合集、公开开关和删除在私库里选中图片后操作，灯箱里先不做。
3. **私库登录（`/login`）与私人收图库（`/library`、`/library/collections/:slug`、`/library/settings`）**：
   - `/login` 用 GitHub 或 Google 登录，只放行服务商标记为已验证、且在 `ADMIN_EMAILS` 里的邮箱；被拒、取消或失败都退回登录页并说明原因。口令登录收在「用口令登录」里，没有配置第三方登录时直接显示。样式见 `DESIGN.md` 第三部分第 5 节。
   - `/library` 采用左侧 `232px` `#F5F5F7` 浅灰无框侧栏（品牌标、`+ 上传图片` 深钴蓝按钮、视图导航「全部收藏 / 未整理 / 已公开 / 回收站」、合集清单、底部「设置与 API Token」与「查看公开图墙」；`768–1279px` 收起为 `#FFFFFF` 纯白实底抽屉）+ 右侧 `#FFFFFF` 主画布（`64px` 顶栏：`⌘K` 全文/OCR 搜索框 +「全部 / 仅私密 / 已公开」流动胶囊 + 筛选菜单；下方 4 列原比例瀑布流）。
   - 已公开图片左上角展示 `#FFFFFF` 纯白蓝点药丸「已公开」；右上角次要操作默认隐藏、Hover/Focus 浮出；支持拖拽文件与全局 `Ctrl+V` 剪贴板粘贴批量上传（实时反馈去重合并/回收站复原/超 25MB 拦截）；多选时底部滑出 `#FFFFFF` 纯白实底浮动操作条（批量归集合集、打标、切公开/私密、移入回收站）。

### 4.5 Android 原生端交互（Material 3 蓝白纯浅色）

- **主图库与看图**：2 列原比例零裁切图墙，底部一条单手可达的控件（合集名 / 搜索 / 收图），形态与数值见 [DESIGN.md](./DESIGN.md) 第四部分；点击进入 `SharedTransitionLayout` 共享元素全屏看图并接入 Predictive Back 手势返回；长按多选；一键转发好友走 `FileProvider` 临时缓存直调系统 `ACTION_SEND`，**严禁写入系统相册（MediaStore）**。
- **Share Intent 1 秒收图**：注册 `ACTION_SEND` 与 `ACTION_SEND_MULTIPLE`（`image/*`），从 `EXTRA_TEXT` 自动提取来源 URL；Transparent Activity 滑出 `#FFFFFF` 纯白实底半屏面板（缩略图、尺寸与识别到的字数、默认私密的公开开关、合集点选、标签/来源/备注输入、底部「存入 Shizuku」主按钮）；**点击后 `<= 100ms` 面板关闭**交由 `WorkManager` 后台转码（HEIC 走 `ImageDecoder`）、离线 OCR（ML Kit 未就绪降级 `pending` 不阻塞）与断网重试上传。

---

## 5. 核心功能与安全规则摘要

1. **可见性与 R2 双桶同步规则**：
   - 单图有效公开条件：`deleted_at IS NULL` 且（`media.visibility = 'public'` 或 归属于至少一个 `visibility = 'public'` 的合集）。
   - 公开图墙首页 `/` 仅展示 `media.visibility = 'public'` 的精选图与公开合集胶囊；公开合集页 `/c/:slug` 展示该合集全部未删除图片；单图页 `/m/:id` 仅当图片满足有效公开条件时可访。
   - 原件永远仅存于私有桶（私有桶对象设 `private, max-age=3600` 或 `immutable`）；任何影响有效公开状态的操作均须触发单一幂等函数 `syncPublicObjects(mediaId)`，同步至公开桶时覆盖写入有界缓存 **`Cache-Control: public, max-age=3600`**，取消公开时仅在 R2 公开副本删除成功后才将 `public_synced` 置 `0`（公开 API 与源站直链即刻 `404`，边缘缓存最长延迟 `<= 1 小时`，M4 预留 Cloudflare 按 URL purge 优化）。
2. **上传安全、去重与每日清理规则**：
   - 预签名 PUT 强制签入 `ContentLength`（`<= 25MB`）与 `ContentType`；`uploads/init` 写入 `uploads` 会话表绑定 `sha256`、`size_bytes`、`mime_type` 与过期时间；`uploads/complete` 流式读取超过 25MB **立即断流中止**并清理暂存返回 `413`，同时实算 `sha256` 与会话表复核（不匹配返回 `400` 防伪造）；魔数校验后进入 `concurrency = 1` 串行队列，Sharp 设置 `limitInputPixels` 防像素炸弹、静图强制 `.rotate()` 纠正 EXIF 方向并剥离 EXIF、GIF 仅取首帧生成静态缩略图；双桶与本地 `/_mock-s3` 显式配置 CORS 支持浏览器直传与 `fetch` 复制图片。
   - 全局 `sha256 UNIQUE`。重复上传已存在正常图复用并合并合集/标签/非空元数据；命中回收站记录（`deleted_at IS NOT NULL`）自动恢复并合并元数据；软删除立即隐藏并清理公开副本，每日定时任务统一物理清理超 30 天回收站记录及 R2 全部对象、过期 `uploads` 会话及 `staging/<uploadId>` 孤儿对象，并重扫补偿 `public_synced = 1` 但实际不再公开的脏记录。
3. **搜索防泄漏规则**：
   - 1~2 字关键词走参数化 `LIKE` 兜底，3 字及以上走 SQLite FTS5 `trigram`；
   - 公开合集胶囊列表由 `GET /api/v1/public/collections` 提供；`GET /api/v1/public/wall` 与 `GET /api/v1/public/collections/:slug` 均支持 `q`、`tag`、`cursor`、`limit`，且**严格只查询有效公开记录的 `title` 与 `tags_text`**，严禁触及私有 `note`、`ocr_text` 与 `agent_summary`。

---

## 6. 可证伪验收标准（AC-1 .. AC-14）

| 编号 | 维度 | 可证伪验收条件 | 验证方式 |
| --- | --- | --- | --- |
| **AC-1** | 默认私密、未登录隔离与生产路由壳 | 新入库图片默认 `visibility = 'private'`；未登录直接向服务端（`4190`）请求私密单图 `/m/:id`、私密合集 `/c/:slug` 或未知路径必须返回真实 `404`（不被 SPA 壳掩盖）；生产模式下 4 条私库路由（`/login`、`/library`、`/library/collections/:slug`、`/library/settings`）返回零私密数据 SPA 壳（`HTTP 200`）；未登录请求回收站或任意 `/api/v1/media*`、`/api/v1/collections*`、`/api/v1/tokens*` 返回 `401`/`404`，零私密元数据泄露。 | 后端权限单测 + 服务端 `4190` `curl` 与实机 `verify-private-admin.mjs` |
| **AC-2** | 公开响应脱敏与公开检索隔离 | 未登录访客访问 `/api/v1/public/wall`、`/api/v1/public/collections`、`/api/v1/public/collections/:slug`（均支持 `q`/`tag`/`cursor`/`limit`）、`/api/v1/public/media/:id` 及公开 HTML 时，`PublicMediaDTO` 含 `sizeBytes` 等显式白名单字段且**完全不含** `note`、`ocr_text`、`agent_summary`、`original_key`；且对公开墙或公开合集以仅存于私有 `note`/`ocr_text` 的词检索返回空结果，仅公开 `title`/`tags` 可命中。 | 共享白名单类型 + 后端检索隔离单测 + 实机断言 |
| **AC-3** | R2 私有/公开双桶幂等同步、有界缓存与 CORS | 原件始终仅存私有桶；单图切公开或私密图入公开合集后，公开桶立即存在带 `Cache-Control: public, max-age=3600` 有界缓存的 640w 与 1920w/原 GIF；移出公开合集、合集切私密或软删除后仅在公开副本删除成功后置 `public_synced = 0`，公开 API 与公开桶源站直链即刻 `404`（边缘缓存最长延迟 `<= 1h`，M4 留按 URL purge 优化）；多次重入 `syncPublicObjects` 幂等无错且每日任务自动补偿脏记录；双桶与 `/_mock-s3` 返回正确 CORS 头支持浏览器直传与 `fetch` 复制图片。 | R2 Mock 集成测试 + 实机公私切换与复制验证 |
| **AC-4** | API Token 作用域与即时吊销 | `read` 作用域 Token 可查询 `/api/v1/media` 等只读接口，调用写接口返回 `403`；`write` Token 可执行上传、元数据更新、OCR 补写与批量整理；API Token 严禁访问 `/api/v1/tokens`（仅管理员 Session 可访问）；吊销后即刻返回 `401`。 | 后端鉴权集成测试 + 实机 Token 吊销流程 |
| **AC-5** | 上传会话复核、去重复原与定时清理 | `uploads/init` 写入 `uploads` 会话表，`uploads/complete` 服务端重新实算 `sha256` 与会话绑定值复核（不符返回 `400` 防伪造）；同 `sha256` 重复上传复用并合并合集/标签；命中回收站记录自动恢复并合并；彻底删除或每日定时清理后，超 30 天回收站记录、过期 `uploads` 行及其 R2 `staging/<uploadId>` 孤儿对象全部清除。 | 后端上传/回收站/定时清理集成测试 + 实机验证 |
| **AC-6** | VPS 防 OOM、EXIF 纠偏与 V2 坑位 | 预签名 PUT 强制签入 `content-length`（`<=25MB`）与 `content-type`，超 25MB 请求返回 `413` 且 `complete` 流式超限立即断流中止；后处理严格 `concurrency = 1`；Sharp 限制 `limitInputPixels` 防像素炸弹并强制 `.rotate()` 纠正 EXIF 方向（存旋转后真实宽高）；静图产 640w + `<=1920w` WebP + ThumbHash + 主色，GIF 仅取首帧产静态 640w WebP + 原 GIF 直出；预留 V2 字段且 `POST /api/v1/ingest/url` 返回 `501`。 | 后端图像安全/EXIF/并发单测 + 路由契约测试 |
| **AC-7** | 1~2 字与 3 字+ 中英文全文检索 | 管理员搜索 1 字中文、2 字中文、3 字+ 中文词组、英文词与标点，准确命中 `title`/`note`/`ocr_text`/`agent_summary`/`tags`，默认排除回收站；公开墙与公开合集 `q`/`tag` 检索同样支持 1~2 字与 3 字+ 中英文但严格只查公开 `title`/`tags_text`。 | SQLite FTS5 + LIKE 回归单测 + 实机搜索验证 |
| **AC-8** | 公开分享页动态 OpenGraph（含 Fallback） | 直接向服务端（`4190`）对 `/c/:slug` 与 `/m/:id` 发起原始 HTTP GET（无 JS）返回 `200` HTML 且 `<head>` 含与当前合集/图片一致的动态 `og:title`、`og:description`、`og:image` 与 `og:url`；无 `dist/index.html` 时安全 Fallback HTML 壳同样有效；私密或不存在返回真实 `404` 且零泄密。 | 后端 SSR Meta 单测 + `4190` `curl` 实机断言 |
| **AC-9** | Web 蓝白公开图墙与 FLIP 灯箱体验 | `/` 与 `/c/:slug` 严格执行 `DESIGN.md`：`64px` 净白极简顶栏（品牌标 + 居中来自 `/api/v1/public/collections` 的流动合集胶囊 + 搜索图标 &「进入私库」）、4 列原比例无裁切纯图片瀑布流（**严禁文字介绍卡**、纯白图 `1px` 发丝线）、ThumbHash 渐进显图、GIF 首帧静置配清晰角标且悬停/灯箱播放；点击触发 FLIP `0px` 跳变展开灯箱（左 `#F5F5F7` 舞台 + 右 `340px` `#FFFFFF` 实底信息栏展示标题与分辨率/格式/`sizeBytes` 大小），支持缩放、`←`/`→` 切图、`Esc`/点击关闭归还焦点且 `scrollY` 零跳动，并通过 CORS `fetch` 一键复制高清展示图。 | 实机 `verify-public-wall.mjs` + 双视口默认/hover 截图目检 |
| **AC-10** | Web 私密管理与 7 路由闭环 | `/login` 纯白登录页登录后可完整访问 `/library`（`232px` `#F5F5F7` 浅灰无框侧栏：全部收藏/未整理/已公开/回收站/合集清单/底部设置与 API Token 与查看公开图墙）、`/library/collections/:slug` 与 `/library/settings`（API Token 管理）；`⌘K` 搜索、公开筛选流动胶囊、已公开蓝点药丸、Hover/Focus 浮出次要操作、拖拽与 `Ctrl+V` 上传（遇不支持的 HEIC 给出温和提示）、底部 `#FFFFFF` 实底多选条与灯箱管理员编辑插槽刷新后持久一致。 | 实机 `verify-private-admin.mjs` |
| **AC-11** | 蓝白实底浮层、Continuity 动效与双视口扫雷 | 全站零暗色/零渐变/零框套框/零多余副标题；展开菜单/面板/弹窗/底栏严格 `#FFFFFF` 实底不透字，子项 `25ms` 错峰，桌面多级菜单具备开闭延迟与安全三角形；点击空白/`Esc` 关闭零跳滚与焦点归还；断点切换静态跳变无 resize 过渡；`prefers-reduced-motion: reduce` 降级 `150ms` 纯淡入淡出；桌面 `1440×900` 与移动 `390×844` 全路由零横向溢出、`0` 控制台/网络报错；默认态 + hover 态截图目检通过。 | 实机 `verify-interactions.mjs --suite all` + 截图目检 |
| **AC-12** | Android Share 秒收、HEIC 转码与 ML Kit 降级 | `AndroidManifest` 声明 `ACTION_SEND`/`ACTION_SEND_MULTIPLE`（`image/*`）并从 `EXTRA_TEXT` 提取来源 URL；`IngestRequest` 实现 `LocalImages` 预留 `RemoteUrl`；圆角 `28dp` `#FFFFFF` 纯白实底半屏 Share Sheet 显示缩略图、OCR 字数微标、合集胶囊、标签备注与深钴蓝「存入 Shizuku」按钮，点击后 `<= 100ms` 关闭交 `WorkManager`；HEIC 走 `ImageDecoder` 转码；ML Kit 未就绪不阻塞上传并标 `pending`；产出 Share Sheet Roborazzi PNG Artifact 供目检。 | Android Gradle 单元测试 + Roborazzi 截图测试（CI 实跑） |
| **AC-13** | Android 蓝白图墙、无污染转发与前置 CI APK | Material 3 蓝白纯浅色 2 列无裁切瀑布流（`12dp` 缝隙圆角）+ 底部单手悬浮纯白胶囊（图库 / 合集 / 深钴蓝 `+`）+ `SharedTransitionLayout` & Predictive Back；转发好友严格走 `FileProvider` 私有缓存不落系统相册；自 `T13` 起经 `ci/android-*` 临时分支触发 GitHub Actions Android CI 实跑 `testDebugUnitTest lintDebug assembleDebug` 与 Roborazzi 截图测试（上传主图库与看图页 PNG Artifact 供 UI 打磨与 Reviewer 目检）全绿，签名 Secrets 齐全时签发 Release APK，缺失时安全产出 unsigned APK 不失败。 | GitHub Actions Android CI + Roborazzi PNG Artifact + Release 工作流验证 |
| **AC-14** | 工程纪律、Node 24/pnpm 12 兼容与脱敏 | 全仓强制 `pnpm`（零 `npm`/`npx`），`pnpm-workspace.yaml` 显式配置 `allowBuilds`（`better-sqlite3: true`、`sharp: true`、`esbuild: true`），Node 24 + pnpm 12 下 `pnpm install` 退出码 `0` 且 `pnpm ignored-builds` 为空；源码与脚本单文件 `<= 1000` 行；`pnpm typecheck && pnpm test && pnpm build && pnpm check:loc` 全绿；仓库零本机绝对路径、零个人服务器别名、零隐私或公司名泄露。 | `pnpm ignored-builds` + `pnpm check:loc` + CI + 全仓脱敏扫描 |
| **AC-15** | 多图床热切换、零断链、密钥加密与防 SSRF | 设置页可查看当前图床状态（含只读 `.env` 内置项）并新增/编辑/测试/热切换自定义 S3 兼容图床，保存与切换前强制通过真实 7 步连通性探针（`cors` 仅警告不阻断）；切换图床后老图、跨图床合集封面、公开同步、回收站清理及 `init`→切换→`complete` 均按各自所属图床路由且零断链；密钥经 AES-256-GCM + HKDF 加密落库，API 响应与日志永不出现明文或密文；`/api/v1/storage/*` 仅管理员 Session 可访（有效 Bearer 返回 `403`）；自定义端点在静态校验与建连 `lookup` 钩子双重阻断私网与云元数据地址。 | `multi-profile.test.ts` + `storage-profiles-api.test.ts` + `secret-box.test.ts` + `endpoint-guard.test.ts` + `probe.test.ts` + `verify-prod-shell.sh` + `verify-storage.mjs` |

---

## 7. v0.1.4 增量需求：Android 剪贴板图片粘贴收图

本节仅覆盖 `apps/android/`。Web 端、服务端与共享协议包保持不变。

### 7.1 目标场景与交互范围

用户在手机 X（Twitter）长按图片并选择「复制照片」后，图片以 `content://` URI 写入 Android 系统剪贴板（X 手机端「分享」只给出推文链接，不给原图）。用户切回 Shizuku 后，需要通过两条路径在 1 秒内把图片送入收图流程。

1. **切回前台轻检测自动浮条（方案 C · 底部 Dock 自然长高）**
   - 当「主窗口持有焦点且主图墙处于常态」由 `false` 变为 `true` 且已配置服务端时，应用只读剪贴板元数据判断是否存在未处理的 `image/*` 快照。这样从看图器复制公开链接后返回主图墙，旧浮条会即时撤下而不残留。
   - 若存在新的未处理图片快照，主图墙常态下 `ClipboardPasteBanner` 从 `GalleryDock` 顶部自然长高 `56dp`，展示双空白相片叠影图标、「刚复制的图片」、`accentInk`「粘贴」按钮与 `48dp` 关闭按钮。
   - 若切入搜索模式、多选模式、看图器、设置页、回收站或其他底部弹窗，自动浮条自动收起，待回到主图墙常态且快照仍有效时再恢复显示。
   - 用户关闭浮条、取消收图面板或完成入队提交后，若当前快照带有效时间戳（`timestamp > 0`），应用将其签名持久化至 `ShizukuConfigStore`；若 `timestamp <= 0`，仅记入内存会话抑制。相同快照在剪贴板内容变化前不再重复弹出。
2. **主界面常驻手动粘贴入口（方案 C · 与 `+` 并排 1 步直达）**
   - 已配置服务端时，常驻手动粘贴入口放在 `GalleryDock` 右侧，紧挨着 `+`（相册选图）并排放，两个收图动作均为 1 步直达。即使用户此前关闭了自动浮条，或已存入过同一张图，仍可随时手动触发。
   - 手动触发时若剪贴板为空、不含图片、落盘读取被拒绝或内容命中安全拦截，应用通过主壳反馈条 `UiFeedback(isError = true)` 给出明确中文原因，不弹出空收图面板，也不静默吞错。
3. **统一复用半屏收图面板**
   - 点击自动浮条或点击常驻手动粘贴入口读到合法图片后，均直接打开现有 `ShareIngestSheet` 半屏收图面板。
   - 面板保留现有全部能力：缩略图蓝白显色预览、尺寸与格式体积信息、端侧 OCR 识别微标、默认私密的公开开关、合集选择与新建（在特定合集视图内触发时默认预选当前合集）、标签/来源/备注输入，以及底部「存入 Shizuku」按钮。
   - 点击「存入 Shizuku」后 `<= 100ms` 关闭面板并交由既有 Room + `WorkManager` + `AndroidHeicTranscoder` + ML Kit 离线 OCR + R2 后台上传链路处理。**存入成功后不再弹出顶部「已加入上传队列」冗余文字提示条**，直接由图墙头部蓝白显色上传卡与顶栏待同步状态自然反馈；仅在出错时通过 `UiFeedback(isError = true)` 明确提示。

### 7.2 剪贴板安全红线与 Android 10+ / 12+ 行为规范

1. **Android 10+ 窗口焦点行为**
   - Android 10（API 29）起应用失焦时调用 `hasPrimaryClip()`、`getPrimaryClipDescription()`、`getPrimaryClip()` 会返回 `false` 或 `null`，而非抛出 `SecurityException`。
   - 因此自动轻检测仅在主窗口持有焦点时触发；剪贴板层无法区分「空剪贴板」与「失焦不可读」，两者均按无剪贴板内容处理。
   - 真正的 `SecurityException` 发生在读取 URI 字节流的 `ContentResolver.openInputStream` 阶段（例如来源 App 给出无法跨进程授权的 MediaStore URI）。此时在前台落盘阶段捕获异常、清理任何临时文件并展示明确中文提示（如「读不到这张图，回到原来的 App 再复制一次」）。
2. **Android 12+ 零无谓系统粘贴提示与 MIME 判定表**
   - Android 12（API 31）起调用 `ClipboardManager.getPrimaryClip()` 会触发系统级「已粘贴」提示。
   - 自动轻检测阶段严格仅调用 `hasPrimaryClip()` 与 `primaryClipDescription`，禁止调用 `getPrimaryClip()`。
   - 预检与手动粘贴遵循以下 4 类 MIME 判定表（`ClipDescription.hasMimeType("image/*")` 仅匹配具体 `image/*` 声明）：

| 剪贴板声明的 MIME | 常见来源场景 | `image/*` 预检 | 自动浮条 | 手动粘贴 |
| --- | --- | --- | --- | --- |
| `image/jpeg`、`image/png`、`image/webp`、`image/gif`、`image/heic`、`image/heif` 等具体图片类型 | `ClipData.newUri` 且来源 Provider 声明具体图片 MIME | 命中 | 弹出 | 直接收取 |
| `text/uri-list` | `ClipData.newRawUri` 或来源 Provider `getType` 为空 | 不命中 | 不弹 | 读出后再判 |
| `application/octet-stream` | `FileProvider` 指向无扩展名缓存文件 | 不命中 | 不弹 | 读出后再判 |
| `*/*` | 少数通配 MIME 写入方 | 不命中 | 不弹 | 读出后再判 |

   - 自动浮条保持严格，仅认第一行具体 `image/*` 声明，避免猜错触发打扰；后三行由手动粘贴入口兜底。
   - 手动粘贴的确定性判定顺序（`ContentResolver.getType` 等跨进程调用在 IO 线程执行）：
     1. 过滤掉非 `content://` 与不安全 URI 后，若 `ContentResolver.getType(uri)` 返回以 `image/` 开头的具体类型，直接接受；若返回明确的非图片类型（如 `video/*`、`audio/*`、`application/pdf`、`text/*`），直接拒绝。
     2. 若 `ContentResolver.getType(uri)` 为空或泛类型（`application/octet-stream`、`*/*`、`text/uri-list`），检查 `ClipDescription` 是否含具体 `image/*` 或 URI 路径扩展名是否为已知图片扩展名（`.jpg`/`.jpeg`/`.png`/`.webp`/`.gif`/`.heic`/`.heif`），命中则接受。
     3. 仍无法从元数据判定时，先拷贝到临时文件并复用 `StagedIngestStorage` 的图片边界解码探测（`BitmapFactory` 宽高 `> 0`）验证真伪；解码失败则立刻删除临时文件并返回「剪贴板里的内容不是图片」，绝不把非图片强行当作 `image/jpeg` 入队。
   - 预检快照签名规则：结合 `ClipDescription.getTimestamp()`（本项目 `minSdk = 28`，全版本支持）、排序后的图片 MIME 列表与 `label` 生成元数据签名。当 `timestamp > 0L` 时签名可持久化至 `ShizukuConfigStore`；当 `timestamp <= 0L`（主要见于 Robolectric 或极少数异常 ROM）时**严禁写入 DataStore 持久化，仅进内存会话抑制**，直到检测到 `timestamp > 0L` 的新剪贴板或剪贴板先清空/切换非图后再重新出现图片。
   - 仅当用户显式点击自动浮条的「粘贴」或常驻手动粘贴入口时，才调用一次 `getPrimaryClip()` 读取真实 `ClipData`。
3. **URI 安全过滤（继承 `ShareIntentParser` 红线）**
   - 支持单图与多图 `ClipData`（遍历全部 item 并按 URI 去重），覆盖 `image/png`、`image/jpeg`、`image/webp`、`image/gif`、`image/heic`、`image/heif` 常见图片格式。
   - 复用 `ShareIntentParser.isSafeExternalContentUri` 规则：只接受合法外部 `content://` URI，严格拒绝所有 `file://` URI，并严格拒绝属于本应用包名与 `FileProvider` authority 的 URI（含 `.debug` 后缀与 `0@` 多用户前缀），防止将 Shizuku 自身通过系统分享面板复制出去的图片循环自吞。
   - 若同一 `ClipData` 附带文本或 HTML 中的 `http(s)` 链接，复用 `ShareIntentParser.extractFirstHttpUrl` 预填半屏面板的「来源」输入框。
4. **前台立即落盘与未提交清理**
   - 外部剪贴板 URI 的临时读权限在 `getPrimaryClip()` 时授予并持续到剪贴板被替换，且来源 App 的临时缓存文件随时可能被清理。因此读取到合法图片 URI 后，必须立刻在前台通过 `StagedIngestStorage.stageFromUri` 拷贝到应用私有目录 `filesDir/staged_ingest/`，并遵守单张 `<= 25MB` 与非空校验。
   - 提交至 `UploadQueueRepository.enqueue` 的 `IngestRequest.LocalImages` 仅允许携带私有 `file://.../staged_ingest/...` URI，并标记 `sourceApp = "clipboard"`。严禁把外部 `content://` URI 写入 Room 队列或延迟到 `WorkManager` 再读取。
   - 用户取消关闭半屏面板或 Activity / ViewModel 销毁时，若会话未提交，必须先取消进行中的落盘子任务再通过 `StagedIngestStorage.deleteIfOwned` 删除本次暂存文件。

### 7.3 架构复用、会话终态与视觉约束

1. **单一收图状态机与互斥终态契约**
   - 从 `ShareIngestActivity` 抽离共享状态机 `LocalImageIngestSession`（位于 `ui/share/`），统一承载预落盘、合集加载与新建、预览 OCR、入队提交与未提交暂存清理。`ShareIngestActivity` 与主壳剪贴板协作者共同调用该状态机。
   - 会话生命周期与互斥终态硬约束：
     - 每次打开新建独立会话实例并绑定独立子 `Job`，旧实例迟到的协程只写自身状态，不影响新会话；
     - 会话只接收 `applicationContext` 或 `ContentResolver`，严禁持有 `Activity` 引用；
     - 终态严格二选一：`Committed` 或 `Cancelled`。进入 `Committed` 后任何关闭回调或清理路径都不再删除已入队文件；`dismiss` 或取消时先取消子 `Job` 再清理未提交文件；
     - 会话存活期间再次触发 `start` 为空操作，防止快速连点导致竞态及 Android 12+ 重复弹出系统粘贴提示；
     - 主壳内点击「存入 Shizuku」提交成功后直接关闭面板，严禁走 `onDismiss -> 清理` 路径；
     - `GalleryController` 实现 `onCleared()`，在 ViewModel 销毁时取消未提交收图会话。
   - 面板状态只保留一份真相源：直接向 `ShizukuMainContent` 传入可空 `ShareIngestUiState?`，不将其镜像拷贝进 `GalleryUiState`。
   - 主壳本地收图逻辑（含既有 `enqueuePickedPhotos` 与新增剪贴板收图）独立封装为协作者（同 `TrashActions` 模式），让 `GalleryController.kt` 远低于 `1000` 行上限。
2. **蓝白显色暗亮双主题与可点击热区**
   - 新增浮条与常驻手动粘贴入口遵循 `DESIGN.md` 第四部分：全部颜色取自 `ShizukuTheme.colors`（通过 `ThemeContractTest` 零硬编码色值门禁），间距对齐 `4dp` 网格，图标采用 `ShizukuIcons` 1.5dp 线性风格，所有可点击控件热区 `>= 44dp`（推荐 `48dp`）。
   - 动态同步计数或合集名称变化时，常驻入口与既有导航控件位置保持稳定，不发生位移漂移。
   - 动效使用 `ShizukuTokens.ContinuityEasing` 与 `ShizukuTokens.motion(...)`，开启 Reduce Motion 时降级为 `150ms` 纯淡入淡出。

### 7.4 可证伪验收标准（AC-16 .. AC-22）

| 编号 | 维度 | 可证伪验收条件 | 验证方式 |
| --- | --- | --- | --- |
| **AC-16** | 前台轻检测零系统粘贴提示与去重 | 主窗口获焦且主图墙处于常态触发自动轻检测时，单测断言 `ClipboardGateway.readPrimaryClip()` 调用次数为 `0`，仅读取 `peekMetadata()`；仅具体 `image/*` 声明弹出自动浮条，非具体图片 MIME 不弹；关闭浮条、取消面板或提交入队后，`timestamp > 0` 快照签名持久化至 `ShizukuConfigStore` 不再重复弹出，`timestamp <= 0` 仅内存抑制绝不持久化；剪贴板出现新时间戳图片时重新弹出；未配置服务端或存在全屏/弹窗覆盖层时不展示自动浮条，切出看图器复制非图文本返回主图墙后旧浮条自动撤下。 | `ClipboardImageParserTest` + `ClipboardIngestActionsTest` + `ShizukuConfigStoreTest` + `ClipboardPasteUiTest` |
| **AC-17** | 剪贴板 URI 安全与 MIME 兜底 | 支持单图与多图 `ClipData`（覆盖 PNG/JPEG/WebP/GIF/HEIC/HEIF）并自动去重与提取附带 `http(s)` 来源链接；手动粘贴严格按 4 行判定表在 IO 线程分类，对 `text/uri-list` / `application/octet-stream` / `*/*` 无法凭元数据确定时以 `StagedIngestStorage` 边界解码为准，解码失败即删临时文件并提示非图片；严格拒绝 `file://`、本应用自身 `FileProvider` authority（含 `.debug` 与 `0@` 多用户前缀）以及明确的非图片类型；空剪贴板、非图、自吞、`file://` 场景下手动粘贴给出明确中文错误反馈且不打开空面板；`openInputStream` 抛出 `SecurityException` 时落盘层捕获并展示「再复制一次」中文提示且不崩溃。 | `ClipboardImageParserTest` + `ClipboardIngestActionsTest` + `LocalImageIngestSessionTest` |
| **AC-18** | 前台立即落盘、互斥终态与零残留 | 触发粘贴后在前台立即经 `StagedIngestStorage` 拷贝落盘；点击「存入 Shizuku」提交至 `UploadQueueRepository.enqueue` 的 `IngestRequest.LocalImages` 满足 `sourceApp == "clipboard"` 且全部 `uris` 均为私有 `staged_ingest` `file://` 路径（零外部 `content://`），提交成功后直接关闭面板且不弹出顶部「已加入上传队列」冗余文字提示条；`Committed` 与 `Cancelled` 终态严格互斥（提交后即使触发 `dismiss` 也不删文件；取消先停子 `Job` 再删未提交文件；Activity / ViewModel 销毁清理未提交暂存；会话存活时重复 `start` 为空操作）；单张超 `25MB` 或 0 字节返回明确错误并清理临时文件。 | `LocalImageIngestSessionTest` + `ClipboardIngestActionsTest` |
| **AC-19** | 共享状态机复用与系统分享零回退 | 先补齐 `ShareIngestActivityTest` 特征测试（`ACTION_SEND` 带图展示面板并落盘、无图 `finish`、未提交销毁清空暂存、`onNewIntent` 换图清旧暂存）并在 CI 跑绿，再重构 `ShareIngestActivity` 调用 `LocalImageIngestSession`；重构后系统分享与 `<= 100ms` 关闭行为保持零回退；主壳剪贴板粘贴复用同一 `ShareIngestSheet`，在合集页内粘贴默认预选当前合集，新建合集同步反映到主壳合集列表。 | `ShareIngestActivityTest` + `LocalImageIngestSessionTest` + 既有 `ShareIntentParserTest` / `ShareIngestSheetGestureTest` / `ShareIngestSheetScreenshotTest` |
| **AC-20** | 暗亮双主题视觉、方案 C 布局与热区合规 | 采用方案 C 落地：自动浮条 `ClipboardPasteBanner` 从 `GalleryDock` 顶部自然长高 `56dp`（双空白相片叠影图标 +「刚复制的图片」+ `accentInk`「粘贴」+ `48dp` 关闭按钮），常驻手动粘贴入口与 `+` 在 `GalleryDock` 右侧并排 1 步直达；全部新 UI 通过 `ThemeContractTest`（零硬编码颜色）与 `assertTouchTargetsAtLeast44dp()`；`360dp` 窄屏下 `GalleryDockTest` 全部断言保持通过且合集横滚与按钮零裁切；CI 产出亮色与深色 Roborazzi PNG 截图并通过肉眼审查。 | `ClipboardPasteUiTest` + `GalleryDockTest` + `ThemeContractTest` + `GalleryWallScreenshotTest` + `DarkThemeScreenshotTest` |
| **AC-21** | 版本号升级、R8 构建与单文件护栏 | `apps/android/app/build.gradle.kts` 默认版本升级至 `0.1.4`（`versionCode = 4`），`.github/workflows/ci.yml` 同步更新至 `0.1.4`；全仓 `pnpm check:loc` 通过（含 `GalleryController.kt <= 1000` 行）；GitHub Actions `android` Job 全绿（`testDebugUnitTest`、`lintDebug`、`assembleDebug`、`assembleRelease` 无签名 APK 校验与 `recordRoborazziDebug`）。 | `pnpm check:loc` + `pnpm --filter @shizuku/shared test` + GitHub Actions `CI` |
| **AC-22** | 真机端到端验收（X 与 Chrome 对照） | 使用 CI 产出的 `android-debug-apk`（包名 `.debug`，可与正式版并存；重复安装 debug 包前须先卸载旧 debug 包）在真机安装并由 Sin 实测：在 X Android 复制照片后切回 Shizuku，主图墙自动弹出浮条且点击「粘贴」前无系统「已粘贴」提示，点击「粘贴」后弹起半屏面板预览原图并成功入队上传至图库；以 Chrome「复制图片」重复对照验证通过，且手动粘贴入口在关闭浮条后仍可正常收图。 | Sin 真机实测（`T27` 之后、`T28` 正式发版前门禁） |

### 7.5 非目标与既有功能禁碰区

- **不做项**：不修改 Web 端与服务端；不做后台常驻服务监听剪贴板；不做剪贴板纯文本或推文链接自动抓图；不修改 Room 数据库表结构与迁移版本；不自动打 `v0.1.4` Tag 发布正式 GitHub Release。
- **禁碰区**：系统分享 Intent 过滤与任务栈配置、`ForwardShareManager` 无污染转发、全屏看图器缩放与下拉手势、`GalleryWall` 2 列配对算法、`GalleryDock` 既有搜索与选图语义节点、深浅主题切换机制与服务端配置鉴权流程。

---

## 8. v0.1.6 增量需求：Android 看图器一键复制图片到系统剪贴板

本节仅覆盖 `apps/android/`。Web 端、服务端与共享协议包保持不变。

### 8.1 目标场景与交互要求

1. **看图器一键复制图片（零 MediaStore 污染）**：
   - 在全屏看图器收起态操作栏中，与「转发原图」并列提供语义清晰的「复制图片」次要操作按钮（与右侧仅公开图显示的「复制公开链接」图标及「详细」图标层次分明、互不混淆）。
   - 点击「复制图片」后在 `Dispatchers.IO` 下载无损原图到应用私有缓存 `cacheDir/shared_forward/`（绝不写入系统相册 `MediaStore`），按真实图片魔数与格式匹配扩展名（`.jpg` / `.png` / `.webp` / `.gif` / `.heic` / `.heif`）以保证 `FileProvider.getType(uri)` 返回精确 `image/*` MIME，随后经 `ClipData.newUri(contentResolver, label, contentUri)` 写入 `ClipboardManager`，支持直接粘贴到微信、QQ、X 与各类输入法。
   - 临时缓存维持 24 小时 TTL + 文件数/总容量上限兜底（默认 `40` 个文件 / `128MB`，启动与准备时异步清理旧文件并始终保护当前新落盘文件），避免切往目标 App 粘贴前被误删。
2. **防连点、防串图与失败兜底**：
   - 下载落盘期间按钮显示「复制中…」且禁用点击防连点；用户翻页切换图片、关闭看图器或 ViewModel 销毁时立即取消旧任务并在写入剪贴板前二次核验当前 `mediaId`，绝不把旧图片误写入剪贴板；下载或写入失败时恢复按钮并通过 `UiFeedback(isError = true)` 给出简洁中文错误提示。
3. **防自吞闭环**：
   - 写入剪贴板时在 `ClipDescription.extras` 写入自家标记并同步告知 `ClipboardIngestActions` 抑制本次快照；同时沿用 `ShareIntentParser.isSafeExternalContentUri` 拦截自家 `FileProvider` authority（含正式包、`.debug` 与 `0@` 多用户前缀）。在看图器复制图片后返回主图墙或切回前台，100% 不误弹「刚复制的图片」自动浮条，手动粘贴亦明确拦截不自吞。
4. **Android 13+ 反馈收敛与双主题窄屏合规**：
   - 复制成功后按钮原地切换为带勾的「已复制」（`1.8s` 后自动恢复「复制图片」）；Android 13（API 33）及以上因系统自带底部剪贴板预览浮窗，不再弹出冗余顶部提示条；Android 12 及以下补充轻量提示条。
   - 按钮、图标与状态色 100% 走 `ShizukuTheme.colors`、`4dp` 网格与 `>= 48dp` 触控热区，在 `360dp` 窄屏下与「转发原图 / 复制公开链接 / 详细」并排零裁切、零挤爆。

### 8.2 可证伪验收标准（AC-23 .. AC-26）

| 编号 | 维度 | 可证伪验收条件 | 验证方式 |
| --- | --- | --- | --- |
| **AC-23** | 一键复制原图、精确 MIME 与有界缓存 | 点击「复制图片」后原图落盘于 `cacheDir/shared_forward/`（零 MediaStore 写入）且扩展名匹配真实图片格式，经 `FileProvider` + `ClipData.newUri` 写入 `ClipboardManager` 携带精确 `image/*` MIME；`ForwardShareManager` 按 24h TTL + 数量/容量上限清理旧缓存且不误删刚复制的新文件；下载失败时抛错恢复按钮并给出中文错误提示。 | `ForwardShareManagerTest` + `ViewerExportActionsTest` + `ClipboardImageParserTest` |
| **AC-24** | 防连点、切页/关闭取消防串图与反馈收敛 | 复制进行中再次点击不触发重复请求；翻页切图或关闭看图器时立即取消旧下载任务且写入剪贴板调用次数为 `0`；API 33+ 成功仅原地切换按钮为「已复制」不弹冗余顶部提示条，API 32 及以下同步展示轻量提示条。 | `ViewerExportActionsTest` |
| **AC-25** | 防自吞闭环（正式包 / `.debug` / `0@`） | 在看图器复制自家 `FileProvider` 图片写入剪贴板后，回到主图墙触发前台轻检测时 `ClipboardIngestActions.bannerVisible` 保持 `false` 且 `readPrimaryClip()` 调用次数为 `0`；即便 ROM 剥离 `ClipDescription.extras` 仍被快照抑制拦截；手动点击粘贴亦因自家 authority（正式包 / `.debug` / `0@` 前缀）被拒绝不自吞。 | `ClipboardIngestActionsTest` + `ClipboardImageParserTest` + `ViewerExportActionsTest` |
| **AC-26** | 看图器操作栏亮暗双主题、360dp 窄屏与 CI 升版 | 看图器默认态、复制中、已复制三态通过 `ThemeContractTest` 与 `assertTouchTargetsAtLeast44dp()`，在亮/暗双主题及 `360dp` 窄屏公开图（最满操作栏）下「转发原图」「复制图片」文字零截断零裁切并通过 Roborazzi 截图肉眼审查；版本号升至 `0.1.6`（默认 `versionCode = 9`，严格高于线上 `v0.1.5` 的 `code 8`）且 `pnpm check:loc` 与 GitHub Actions `CI` 双 Job 全绿。 | `MediaViewerScreenshotTest` + `DarkThemeScreenshotTest` + `ViewerPanelTest` + `ThemeContractTest` + CI |
