# Shizuku（雫）设计文档

> **一滴一滴随手攒下来的好图，最后汇成一墙。**
> 独立个人收图库：Android 原生秒收与端侧 OCR + Cloudflare R2 + Web 蓝白纯浅色公开精选图墙 & 私密管理 + AI Agent 协作找图。
> 全端唯一视觉与交互动效宪法：[DESIGN.md](../../DESIGN.md) · [docs/animation-spec.md](../animation-spec.md)

---

## 1. 背景与意图（Intent & Why）

平时在手机上刷视频、刷 X 时经常看到喜欢的图片（插画、壁纸、表情包、梗图、截图等）。之前的习惯是顺手发给朋友当“临时图床”，回头想找回某张图时不得不翻极长的聊天记录，耗时且容易弄丢。

**Shizuku（雫）** 解决两件事：
1. **收图零摩擦**：在 Android 手机上刷到图时，入库不能比“顺手转发给朋友”更麻烦——系统分享菜单 1 秒丢进 Shizuku，端侧自动提字、后台安静传上云端。
2. **找图零焦虑 + 顺手展示**：图攒到几百几千张后，靠合集、标签、来源链接和图内 OCR 文字随时秒翻，并一键转发给微信/QQ 好友；遇到只记得模糊画面却搜不到关键词的图，直接让外部 AI Agent 调 API 翻缩略图帮你捞出来。挑出来的精选合集或单图可一键公开，挂在纯白克莱因蓝画册式网页图墙上，随时甩链接给朋友看。

---

## 2. 目标、非目标与反目标

### 目标（Goals）
- **独立开源项目**：独立公开仓库与独立子域名（如 `shizuku.<domain>`）。
- **双端闭环**：
  - **Android 原生 App（Kotlin + Jetpack Compose）**：极致轻量包体积、蓝白纯浅色 Material 3 原生丝滑瀑布流、系统 Share Intent 1 秒收图、端侧离线 OCR 提字、一键转发原图给好友。
  - **Web 端（React + TypeScript）**：面向访客的**蓝白纯浅色公开精选图墙** + 面向管理员的**私密全库管理视图**。
- **默认私密、按需公开**：所有新入库图片默认仅管理员登录可见；单个合集或单张图片可手动设为 `public`，出现在公开图墙或独立分享链接中。
- **低配 VPS 极致轻量化**：适配 2 核 2G 内存、磁盘空间紧张的小型 VPS——SQLite 单文件 + FTS5 全文索引、图片 100% 存 Cloudflare R2（标准 S3 抽象）、OCR 放 Android 端侧执行。
- **面向 Agent 协作**：服务端不内置重型 AI 识图管线，改为提供清晰鉴权的 Agent REST API 与扩展元数据字段，由外部 AI Agent 按需代查、看缩略图、帮整理标签与合集。
- **格式范围与演进坑位**：
  - V1 完整支持静图（JPG / PNG / WebP / HEIC）+ GIF 动图；
  - 数据库表结构与对象存储路径提前预留**视频（`video`）**坑位；
  - Android 分享与后端入库架构提前预留 **V2 帖子链接（`text/plain` URL）自动抓图**坑位。

### 非目标（Non-goals）
- 不做多用户注册、点赞评论、关注等社区功能（单人管理员 + 访客只读公开图墙）。
- 不做暗色主题切换（V1 专注 **Light-only 蓝白纯浅色体系**，确保双端视觉一致性与细节密度）。
- 不做摄影师 EXIF 参数展示、胶片配方、GPS 地图、Live Photo 播放。
- 不做服务端内置 AI 识图/向量检索管线（只留扩展字段与 Agent API）。
- V1 不做视频上传与转码（仅占好坑位）。
- V1 不做帖子链接自动爬图（仅占好坑位，V1 收图片文件 + 可选附带来源链接）。
- V1 不做 iOS 客户端。

### 反目标（Anti-goals）
- **绝不把原图或缩略图长期留在 VPS 本地磁盘**（全部落 R2）。
- **绝不用跨端套壳替代原生 Android**（坚持纯原生 Kotlin + Jetpack Compose）。
- **品牌与文案完全围绕 Shizuku 自己的「雫 / 收集」建立**，不照搬摄影馆的胶片/暗房概念词汇，不写多余副标题与解释性废话。

---

## 3. 技术栈与硬约束

| 维度 | 选型与约束 |
| --- | --- |
| 仓库与部署 | 独立公开 GitHub 仓库 + 独立子域名，后端跑在轻量 2C2G VPS |
| 运行时与包管理 | Node.js `>= 22.0.0`（完整兼容 Node 24 / ABI 137）、`pnpm >= 10`（兼容 pnpm 12，严禁 `npm` / `npx`）；`pnpm-workspace.yaml` 显式配置 `allowBuilds`（`better-sqlite3: true`、`sharp: true`、`esbuild: true`） |
| 对象存储 | Cloudflare R2（标准 S3 SDK 抽象，后续可无痛切任意 S3 兼容存储），显式配置双桶及本地 Mock 的 CORS 策略 |
| 后端技术栈 | TypeScript + Hono + Drizzle ORM + SQLite（`better-sqlite3 ^12.0.0`，WAL 模式 + FTS5 全文检索）+ `sharp ^0.34.0` |
| Web 端技术栈 | React + Vite + Tailwind CSS v4 + Motion + React Router（Light-only 蓝白纯浅色公开图墙 + 私密管理视图 + Continuity 连续动效） |
| Android 原生 | Kotlin + Jetpack Compose + Material 3（蓝白纯浅色主题）+ WorkManager + Coil 3 + Google ML Kit Text Recognition（Chinese/Latin, Play Services unbundled 动态模块） |
| Android 构建分发 | GitHub Actions（JDK 17 + `gradle/actions/setup-gradle`）自首条 Android 任务起持续执行单测/Lint/构建，条件签名产出签名或 unsigned APK，Tag 触发 Release 发布 |
| 鉴权体系 | 单人管理员（Web 用密码 + HttpOnly Session Cookie；Android App 与外部 Agent 用可随时吊销的 Bearer API Token） |

---

## 4. 架构总览与关键数据流

### 4.1 托管、前端路由与动态分享卡片（OpenGraph）
- 前端完整路由固定为 7 条：`/`（公开图墙首页）、`/c/:slug`（公开合集页）、`/m/:id`（单图公开分享页）、`/login`（管理员登录页）、`/library`（私人收图库主视图）、`/library/collections/:slug`（私库合集管理页）、`/library/settings`（私库设置与 API Token 管理页）。
- 静态 JS/CSS 资源走静态缓存托管；
- 公开分享路由（`/`、`/c/:slug`、`/m/:id`）的 HTML 壳由 **Hono 服务端直接返回并按 SQLite 数据动态注入转义后的 OpenGraph `<meta>`（`og:title`、`og:description`、`og:image`、`og:url`）**，私密或不存在路由直接返回真实 `404`；未构建 `dist/index.html` 时服务端内置最小安全 Fallback HTML 壳，确保纯后端测试与独立启动同样稳定输出 OG 与 `404`。
- 生产/直连模式下，4 条私库路由（`/login`、`/library`、`/library/collections/:slug`、`/library/settings`）由服务端返回不含任何私密数据的 SPA HTML 壳（`HTTP 200`，前端挂载后再按登录态跳转），其余未知路径一律返回真实 `HTTP 404`。

### 4.2 图片入库全链路（Android Share Intent 核心路径）

1. **触发（V1 收图片文件 + 预留 V2 链接坑位）**：
   - V1 注册 `ACTION_SEND` 与 `ACTION_SEND_MULTIPLE`（`mimeType="image/*"`），支持单图、多图及截图分享，同时读取附带的 `EXTRA_TEXT` 自动提取来源 URL（如 `x.com/...`）。
   - **V2 链接抓图坑位**：客户端入库抽象为 `IngestRequest` 密封类（`IngestRequest.LocalImages` 已实现，预留 `IngestRequest.RemoteUrl` 分支）；后端预留 `ingest_source` 字段与 `POST /api/v1/ingest/url` 占位路由（返回 `501`）。
2. **原生悬浮面板（Transparent Activity + 圆角 `28dp` 纯白实底半屏 Share Sheet）**：
   - 底部连续滑出圆角 `28dp` `#FFFFFF` 纯白实底半屏 `ModalBottomSheet`：缩略图预览、尺寸与「端侧 OCR 已识别 N 字」微标、默认私密提示（公开开关默认关）、合集胶囊点选（不选默认进入未整理）、标签/来源链接/备注输入、底部深钴蓝 `#1D4ED8`「存入 Shizuku」主按钮。
   - **点「存入 Shizuku」后 `<= 100ms` 面板关闭**，立即回到原 App；后续由 `WorkManager` 后台队列执行并支持断网重试。
3. **HEIC 上传端前置转码**：
   - 遇到 HEIC/HEIF 时由 **Android 系统原生 `ImageDecoder`（API 28+ 硬件加速）在上传前转为高质量 WebP/JPEG**；Web 端按浏览器支持轻量转换或提示。VPS 侧仅用标准预编译 `sharp`，避免低配机器编译 `libheif` 或 WASM OOM。
4. **端侧离线 OCR 提字（Google ML Kit Unbundled）**：
   - 使用 `play-services-mlkit-text-recognition-chinese` 动态模块：APK 自身不塞入 15~20MB 模型，首次使用时由手机 GMS 静默拉取模型缓存在系统公共区，此后**完全离线在本地芯片识别中英文**，图片不发往外部服务。
   - **优雅降级**：若首次初始化时模块尚未下载就绪，不阻塞收图——先照常完成上传并标记 `ocr_status = 'pending'`，后续自动或按需补提。GIF 取首帧提字。
5. **去重、R2 直传、安全复核与后处理**：
   - 客户端算 `SHA-256`，请求 `POST /api/v1/uploads/init`：
     - 文件体积超过 `25MB` 直接返回 `413`；
     - 已正常存在：复用原记录并合并本次合集/标签；
     - 在回收站中（`deleted_at IS NOT NULL`）：自动恢复原记录并合并本次合集/元数据（保持全局 `sha256 UNIQUE`）。
   - 新图由后端签发**强制绑定 `ContentLength`（`<= 25MB`）的 R2 私有桶预签名 PUT URL**，客户端直传 R2（不经 VPS 中转大流量）。
   - 完成后调 `POST /api/v1/uploads/complete`：
     - 流式读取暂存对象，一旦累计字节超 `25MB` **立即断流中止**并删除暂存对象返回 `413`；
     - 流式读取同步**实算真实 `sha256`** 并与 `init` 声明复核（不一致则拒绝并清理暂存防伪造），校验真实文件魔数；
     - 进入单并发串行队列（`concurrency = 1`），`sharp` 强制设置像素上限（`limitInputPixels` 防像素炸弹）：
       - 静图：先执行 **`.rotate()`** 按 EXIF Orientation 纠正方向并剥离敏感 EXIF，再生成 WebP 缩略图（640w）+ WebP 展示大图（1920w，原图更小则复用）+ **ThumbHash**（~30B）+ 主色 hex；
       - GIF：保留原 GIF 直出播放 + **仅取首帧**生成静态 WebP 缩略图（640w）+ ThumbHash；
     - 写入私有桶与 SQLite/FTS5，立即删除暂存对象并释放内存缓冲。

### 4.3 Web 端上传与可选 OCR
- Web 私密库支持拖拽 / 粘贴（`Ctrl+V`）与侧栏「+ 上传图片」按钮批量上传，复用同一套 `uploads/init` → R2 直传 → `uploads/complete` 链路。
- Web 上传默认 `ocr_status = 'pending'`，提供 `PATCH /api/v1/media/:id/ocr` 接口供轻量 OCR 钩子或外部 Agent 补齐。

### 4.4 隐私边界、公开检索、R2 双桶与 CORS 策略
- **可见性规则**：
  - 公开图墙首页 `/` 展示所有 `media.visibility = 'public'` 的精选图与公开合集胶囊，并支持公开搜索（`q` 与 `tag` 参数）；
  - 公开合集页 `/c/:slug` 展示该合集内全部未删除图片（即使单图默认 `private`，只要主动放进公开合集即在该合集页可见；移出或关闭合集公开即收回）；
  - 单图公开页 `/m/:id` 仅当图片满足有效公开条件时可访问。
- **公开检索隔离**：公开顶栏合集胶囊来自 `GET /api/v1/public/collections`；`GET /api/v1/public/wall` 与 `GET /api/v1/public/collections/:slug` 均支持 `q`、`tag`、`cursor`、`limit`，且**严格仅匹配有效公开图片的 `title` 与 `tags_text`**，严禁触及私有 `note`、`ocr_text` 与 `agent_summary`，杜绝盲搜泄露。
- **R2 双桶隔离（私有桶 + 公开桶）、有界缓存与 CORS**：
  - 原件永远稳留**私有桶**（私有桶对象可设 `private, max-age=3600` 或 `immutable`）；
  - 图片具备公开访问路径时，服务端通过单一幂等函数 `syncPublicObjects(mediaId)` 调用 R2 `CopyObject`（替换元数据设置**有界缓存 `Cache-Control: public, max-age=3600`**）将缩略图（640w WebP）与展示大图（1920w WebP / 原 GIF）同步到公开桶；取消所有公开路径后仅在 R2 公开副本删除成功后才将 `public_synced` 置 `0`，此时公开 API 与源站直链即刻返回 `404`，边缘缓存最长残留延迟 `<= 1 小时`（M4 预留 Cloudflare 按 URL Cache Purge 优化）；
  - 生产双桶与本地 `/_mock-s3` 均显式配置 CORS 响应头，保障浏览器直传私有桶及前端通过 `fetch` 拉取公开桶展示图写入剪贴板（一键复制图片）；
  - **复制/下载口径**：公开访客获取公开桶高清展示图；管理员登录后可复制/下载私有桶无损原件（短有效期 Presigned GET URL）。
- **公开页字段脱敏**：`note`（个人私密备注）、`ocr_text`、`agent_summary` 与 `original_key` 绝不对公开访客暴露；`title`、`tags`、`source_url` 仅在非空时按需展示。

---

## 5. 数据模型（SQLite + Drizzle + FTS5）

```sql
media (
  id              TEXT PRIMARY KEY,          -- ULID，按时间有序
  sha256          TEXT UNIQUE NOT NULL,      -- 全局内容哈希去重（服务端实算校验）
  media_type      TEXT NOT NULL,             -- 'image' | 'gif' | 'video' (V2 预留)
  mime_type       TEXT NOT NULL,
  size_bytes      INTEGER NOT NULL,
  width           INTEGER NOT NULL,          -- EXIF .rotate() 纠正后的真实宽
  height          INTEGER NOT NULL,          -- EXIF .rotate() 纠正后的真实高
  duration_ms     INTEGER,                   -- V2 视频/动图时长预留
  original_key    TEXT NOT NULL,             -- 私有桶原件 key
  display_key     TEXT NOT NULL,             -- 展示大图 key（WebP 1920w / 原 GIF）
  thumb_key       TEXT NOT NULL,             -- 缩略图 key（WebP 640w）
  poster_key      TEXT,                      -- V2 视频封面帧预留
  public_synced   INTEGER NOT NULL DEFAULT 0,-- 公开桶副本状态
  thumbhash       TEXT NOT NULL,             -- Base64 ThumbHash 占位
  dominant_color  TEXT,                      -- 内容主色 #RRGGBB
  title           TEXT,
  note            TEXT,                      -- 仅管理员可见，绝不公开
  source_url      TEXT,
  source_app      TEXT,
  ingest_source   TEXT NOT NULL DEFAULT 'upload', -- 'upload' | 'url' (V2 预留)
  ocr_text        TEXT DEFAULT '',           -- 严禁对公开端透出或被公开检索命中
  ocr_status      TEXT NOT NULL DEFAULT 'pending', -- 'done' | 'pending' | 'skipped'
  agent_summary   TEXT DEFAULT '',           -- 预留给外部 Agent 回写画面描述
  ext_metadata    TEXT DEFAULT '{}',         -- JSON 扩展槽位
  visibility      TEXT NOT NULL DEFAULT 'private', -- 'private' | 'public'
  created_at      INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL,
  deleted_at      INTEGER                    -- 软删除（回收站，30 天自动物理清理）
)

collections      (id TEXT PRIMARY KEY, slug TEXT UNIQUE NOT NULL, name TEXT NOT NULL, description TEXT DEFAULT '', cover_media_id TEXT, visibility TEXT NOT NULL DEFAULT 'private', sort_order INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)
collection_media (collection_id TEXT, media_id TEXT, added_at INTEGER, PRIMARY KEY (collection_id, media_id))
tags             (id TEXT PRIMARY KEY, name TEXT UNIQUE NOT NULL, created_at INTEGER NOT NULL)
media_tags       (media_id TEXT, tag_id TEXT, PRIMARY KEY (media_id, tag_id))
api_tokens       (id TEXT PRIMARY KEY, name TEXT NOT NULL, token_prefix TEXT NOT NULL, token_hash TEXT UNIQUE NOT NULL, scopes TEXT NOT NULL, last_used_at INTEGER, created_at INTEGER NOT NULL, revoked_at INTEGER)
uploads          (id TEXT PRIMARY KEY, sha256 TEXT NOT NULL, size_bytes INTEGER NOT NULL, mime_type TEXT NOT NULL, meta_json TEXT DEFAULT '{}', created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL)

-- SQLite FTS5 trigram 中文子串全文检索（1~2 字短词自动走 LIKE 兜底；公开检索严格限定 title / tags_text）
media_fts USING fts5 (media_id UNINDEXED, title, note, ocr_text, agent_summary, tags_text, tokenize='trigram')
```

> **回收站与每日清理行为**：Web 私密库带轻量「回收站」筛选视图（支持恢复与彻底删除）；服务端每日定时任务同步完成三项清理：物理清理 `deleted_at` 超过 30 天的记录及其 R2 私有/公开对象、清理过期的 `uploads` 会话行及对应 R2 `staging/<uploadId>` 孤儿对象、重扫补偿 `public_synced = 1` 但实际不再公开的脏记录。

---

## 6. 外部 Agent 协作 API

Bearer Token 鉴权（支持只读 `read` / 读写 `write` 分权 Token）：
- `GET /api/v1/media`：支持 `q`（搜 `title` / `note` / `ocr_text` / `agent_summary` / `tags`）、`collection`、`tag`、`mediaType`、`visibility`、`sourceApp`、`from`/`to`、`unorganized=true`、`trash`、`cursor` 分页，返回元信息及短有效期缩略图签名 URL 供 Agent 看图辨认。
- `GET /api/v1/media/:id`：单图详情 + 缩略图/原图签名链接 + 所属合集与标签。
- `PATCH /api/v1/media/:id`：补写 `title`、`note`、`tags`、`ocr_text`、`agent_summary`、`visibility`、`collectionIds`。
- `POST /api/v1/media/batch`：批量移动合集、批量打标、批量切换公开/私密、移入/恢复/清理回收站。

---

## 7. 视觉规范与双端交互（Light-only 蓝白纯浅色体系）

全端严格以 [DESIGN.md](../../DESIGN.md)（5 模块静态底线 + 6 模块连续动效 + 第三部分精确令牌与骨架）及 [docs/animation-spec.md](../animation-spec.md) 为唯一视觉与动效宪法：

- **色彩与留白（纯白克莱因蓝画册）**：
  - 90% 纯白与中性浅灰（`#FFFFFF` / `#F5F5F7`）+ 10% 单一深钴蓝强调色 `#1D4ED8`（纯白底 `6.7:1`，悬停 `#1E40AF`）；文字主色 `#181818`、次级 `#6A6A6A`；
  - **严格禁区**：零暗色主题、零渐变背景、零重投影卡片、零框里套框、零多余分割线与解释性副标题废话、**瀑布流严禁插入文字介绍卡**；
  - 统一 `Geist` + CJK 系统黑体回退，`18px` 粗体标题 / `14px` 正文，4px 栅格，1.5× 宽裕留白，瀑布流缝隙桌面 `16px` / 移动 `12px`、画片圆角 `12px`；全站统一 `1.5px` 线性描边图标（`24×24` 透明框内居中 `18px` 图形）；
  - 品牌图标为定稿 **方案 M（叠影相片一雫）**（浅色蓝白界面优先用 `assets/icon/icon-light.svg`、`icon-monochrome.svg`、`shizuku-icon-light-1024.png`、`android-background.svg`、`android-foreground.svg`）。
- **交互与 Continuity 连续动效**：
  - 桌面端图片卡片次要操作默认隐藏，仅在 Hover / Focus / 多选态按意图浮出；展开面板、下拉菜单、灯箱信息栏与底栏严格 `#FFFFFF` 纯实底不透字；桌面多级菜单具备打开延迟、关闭延迟与安全三角形；
  - 统一主曲线 `cubic-bezier(0.32, 0.72, 0, 1)`（桌面取手机 2/3 时长），只动 `transform`/`opacity`，菜单子项错峰 `25ms`，列表到灯箱 FLIP `0px` 跳变、下拉关闭 `1:1` 跟手（缩至 `0.82`）、随时可打断；窗口缩放与响应式断点切换**静态跳变、零过渡**；`prefers-reduced-motion: reduce` 降级为 `150ms` 纯淡入淡出。
- **三大已锁定视口骨架**：
  1. **Web 公开图墙（`/`、`/c/:slug`）**：`64px` 纯白极简顶栏（方案 M 图标 + `Shizuku`、居中流动合集胶囊、右搜索图标触发公开 `q`/`tag` 检索 +「进入私库」）+ 全幅 4 列（超宽 5 / 平板 3 / 移动 2）原比例零裁切纯图片瀑布流（纯白底图加极轻 `1px` 发丝线）；ThumbHash 渐进显图；GIF 停在首帧配清晰 `GIF` 角标，悬停/灯箱播放原 GIF。
  2. **Web 私人收图库（`/library`、`/library/collections/:slug`、`/library/settings`）**：`232px` `#F5F5F7` 浅灰无框侧栏（品牌标、`+ 上传图片` 深钴蓝按钮、全部收藏/未整理/已公开/回收站、合集清单、底部「设置与 API Token」与「查看公开图墙」）+ `#FFFFFF` 主画布（`64px` 顶栏：`⌘K` 搜索 +「全部 / 仅私密 / 已公开」流动胶囊 + 筛选菜单；4 列原比例瀑布流 + 已公开纯白蓝点药丸 + 拖拽/`Ctrl+V` 上传 + 底部 `#FFFFFF` 实底浮动多选条）；`/m/:id` 灯箱为左侧 `#F5F5F7` 呼吸舞台 + 右侧 `340px` `#FFFFFF` 实底信息栏；`/login` 为极简纯白居中登录表单。
  3. **Android 原生端（Material 3 蓝白纯浅色）**：顶部极简 `Shizuku` + 搜索，2 列无裁切原比例瀑布流（`12dp` 缝隙与圆角、`SharedTransitionLayout` + `Modifier.animateItem` + Predictive Back），底部单手悬浮 `#FFFFFF` 纯白实底胶囊（图库 / 合集 / 深钴蓝 `+`）；`ACTION_SEND` 系统分享走圆角 `28dp` 纯白实底半屏 Share Sheet；转发好友经 `FileProvider` 临时缓存直调 `ACTION_SEND`，不污染手机相册。

---

## 8. 交付里程碑与验证工作流

- **M1 · 后端与 R2 存储闭环（`apps/server` + `packages/shared`）**
- **M2 · Web 蓝白公开图墙 & 私密管理端（`apps/web` + `.claude/skills/verify/` 全量实机验证）**
- **M3 · Android 原生 App（`apps/android`，Kotlin + Jetpack Compose + GitHub Actions CI & Release APK）**
- **M4 · 上线部署与外部 Agent 联动**

开发全程遵循 [docs/workflow.md](../workflow.md)（芽衣工作流单线串行 + **UI/UX 第一原则与 `Claude Opus 5.5 (high)` 专项打磨** + `.claude/skills/verify/` 实机验证闭环）。
