# Shizuku（雫）设计文档

> **一滴一滴随手攒下来的好图，最后汇成一墙。**
> 独立个人收图库：Android 原生秒收与端侧 OCR + Cloudflare R2 + Web 公开精选图墙 & 私密管理 + AI Agent 协作找图。

---

## 1. 背景与意图（Intent & Why）

平时在手机上刷视频、刷 X 时经常看到喜欢的图片（插画、壁纸、表情包、梗图、截图等）。之前的习惯是顺手发给朋友当“临时图床”，回头想找回某张图时不得不翻极长的聊天记录，耗时且容易弄丢。

**Shizuku（雫）** 解决两件事：
1. **收图零摩擦**：在 Android 手机上刷到图时，入库不能比“顺手转发给朋友”更麻烦——系统分享菜单 1 秒丢进 Shizuku，端侧自动提字、后台安静传上云端。
2. **找图零焦虑 + 顺手展示**：图攒到几百几千张后，靠合集、标签、来源链接和图内 OCR 文字随时秒翻，并一键转发给微信/QQ 好友；遇到只记得模糊画面却搜不到关键词的图，直接让外部 AI Agent 调 API 翻缩略图帮你捞出来。挑出来的精选合集或单图可一键公开，挂在网页上当个人图墙，随时甩链接给朋友看。

---

## 2. 目标、非目标与反目标

### 目标（Goals）
- **独立开源项目**：独立仓库（`sin6626/shizuku`）与独立子域名（如 `shizuku.<domain>`）。
- **双端闭环**：
  - **Android 原生 App（Kotlin + Jetpack Compose）**：极致轻量包体积、原生丝滑瀑布流、系统 Share Intent 1 秒收图、端侧离线 OCR 提字、一键转发原图给好友。
  - **Web 端（React + TypeScript）**：面向访客的**公开精选图墙** + 面向管理员的**私密全库管理视图**。
- **默认私密、按需公开**：所有新入库图片默认仅管理员登录可见；单个合集或单张图片可手动设为 `public`，出现在公开图墙或独立分享链接中。
- **低配 VPS 极致轻量化**：适配 2 核 2G 内存、磁盘空间紧张的小型 VPS——SQLite 单文件 + FTS5 全文索引、图片 100% 存 Cloudflare R2（标准 S3 抽象）、OCR 放 Android 端侧执行。
- **面向 Agent 协作**：服务端不内置重型 AI 识图管线，改为提供清晰鉴权的 Agent REST API 与扩展元数据字段，由外部 AI Agent 按需代查、看缩略图、帮整理标签与合集。
- **格式范围与演进坑位**：
  - V1 完整支持静图（JPG / PNG / WebP / HEIC）+ GIF 动图；
  - 数据库表结构与对象存储路径提前预留**视频（`video`）**坑位；
  - Android 分享与后端入库架构提前预留 **V2 帖子链接（`text/plain` URL）自动抓图**坑位。

### 非目标（Non-goals）
- 不做多用户注册、点赞评论、关注等社区功能（单人管理员 + 访客只读公开图墙）。
- 不做摄影师 EXIF 参数展示、胶片配方、GPS 地图、Live Photo 播放。
- 不做服务端内置 AI 识图/向量检索管线（只留扩展字段与 Agent API）。
- V1 不做视频上传与转码（仅占好坑位）。
- V1 不做帖子链接自动爬图（仅占好坑位，V1 收图片文件 + 可选附带来源链接）。
- V1 不做 iOS 客户端。

### 反目标（Anti-goals）
- **绝不把原图或缩略图长期留在 VPS 本地磁盘**（全部落 R2）。
- **绝不用跨端套壳替代原生 Android**（坚持纯原生 Kotlin + Jetpack Compose）。
- **品牌与文案完全围绕 Shizuku 自己的「雫 / 收集」建立**，不照搬摄影馆的胶片/暗房概念词汇。

---

## 3. 技术栈与硬约束

| 维度 | 选型与约束 |
| --- | --- |
| 仓库与部署 | 独立公开 GitHub 仓库 `sin6626/shizuku` + 独立子域名，后端跑在轻量 2C2G VPS |
| 对象存储 | Cloudflare R2（标准 S3 SDK 抽象，后续可无痛切任意 S3 兼容存储） |
| 后端技术栈 | TypeScript + Hono + Drizzle ORM + SQLite（WAL 模式 + FTS5 全文检索）+ Sharp |
| Web 端技术栈 | React + Vite + Tailwind CSS v4 + Motion（暗夜玻璃公开图墙 + 私密管理视图） |
| Android 原生 | Kotlin + Jetpack Compose + Material 3 + WorkManager + Coil 3 + Google ML Kit Text Recognition (Chinese/Latin, Play Services unbundled 动态模块) |
| Android 构建分发 | GitHub Actions 自动编译签名 Release APK 并发布至 GitHub Release |
| 包管理 | Node/JS 侧一律使用 `pnpm`（严禁 `npm` / `npx`） |
| 鉴权体系 | 单人管理员（Web 用密码 + HttpOnly Session Cookie；Android App 与外部 Agent 用可随时吊销的 Bearer API Token） |

---

## 4. 架构总览与关键数据流

### 4.1 托管与动态分享卡片（OpenGraph）
- 静态 JS/CSS 资源走静态缓存托管；
- 公开分享路由（`/`、`/c/:slug`、`/m/:id`）的 HTML 壳由 **Hono 服务端直接返回并按 SQLite 数据动态注入 OpenGraph `<meta>`（`og:title`、`og:description`、`og:image`）**，确保把合集或单图链接甩给微信 / QQ / X 时展示精致预览卡片，同时几乎零额外内存开销。

### 4.2 图片入库全链路（Android Share Intent 核心路径）

1. **触发（V1 收图片文件 + 预留 V2 链接坑位）**：
   - V1 注册 `ACTION_SEND` 与 `ACTION_SEND_MULTIPLE`（`mimeType="image/*"`），支持单图、多图及截图分享，同时读取附带的 `EXTRA_TEXT` 自动提取来源 URL（如 `x.com/...`）。
   - **V2 链接抓图坑位**：客户端入库抽象为 `IngestRequest` 密封类（`IngestRequest.LocalImages` 已实现，预留 `IngestRequest.RemoteUrl` 分支）；后端预留 `ingest_source` 字段与 `POST /api/v1/ingest/url` 占位路由。
2. **原生悬浮面板（Transparent Activity + ModalBottomSheet）**：
   - 底部无缝滑出半透明原生面板：缩略预览、可选合集胶囊（不选默认进入收件箱）、公开开关（默认关）、来源链接与备注输入。
   - **点“收下”后 100ms 内面板关闭**，立即回到原 App；后续由 `WorkManager` 后台队列执行并支持断网重试。
3. **HEIC 上传端前置转码**：
   - 遇到 HEIC/HEIF 时由 **Android 系统原生 `ImageDecoder`（API 28+ 硬件加速）在上传前转为高质量 WebP/JPEG**；Web 端按浏览器支持轻量转换或提示。VPS 侧仅用标准预编译 `sharp`，避免低配机器编译 `libheif` 或 WASM OOM。
4. **端侧离线 OCR 提字（Google ML Kit Unbundled）**：
   - 使用 `play-services-mlkit-text-recognition-chinese` 动态模块：APK 自身不塞入 15~20MB 模型，首次使用时由手机 GMS 静默拉取模型缓存在系统公共区，此后**完全离线在本地芯片识别中英文**，图片不发往 Google。
   - **优雅降级**：若首次初始化时模块尚未下载就绪，不阻塞收图——先照常完成上传并标记 `ocr_status = 'pending'`，后续自动或按需补提。GIF 取首帧提字。
5. **去重、R2 直传与后处理**：
   - 客户端算 `SHA-256`，请求 `POST /api/v1/uploads/init`：
     - 已正常存在：复用原记录并合并本次合集/标签；
     - 在回收站中（`deleted_at IS NOT NULL`）：自动恢复原记录并合并本次合集/元数据（保持全局 `sha256 UNIQUE`）。
   - 新图由后端签发 **R2 私有桶预签名 PUT URL**，客户端直传 R2（不经 VPS 中转大流量）。
   - 完成后调 `POST /api/v1/uploads/complete`，VPS 串行（`concurrency=1`，单文件上限 25MB 防 OOM）流式生成：
     - 静图：WebP 缩略图（640w）+ WebP 展示大图（1920w，原图更小则复用）+ **ThumbHash**（~30B）+ 主色 hex；
     - GIF：保留原 GIF 直出播放 + 首帧静态 WebP 缩略图 + ThumbHash；
     - 写入 SQLite 并更新 FTS5 索引，随即释放内存缓冲。

### 4.3 Web 端上传与可选 OCR
- Web 私密库支持拖拽 / 粘贴（`Ctrl+V`）批量上传，复用同一套 `uploads/init` → R2 直传 → `uploads/complete` 链路。
- Web 上传默认 `ocr_status = 'pending'`，提供 `PATCH /api/v1/media/:id/ocr` 接口供轻量 OCR 钩子或外部 Agent 补齐。

### 4.4 隐私边界、公开可见性与 R2 双桶策略
- **可见性规则**：
  - 公开图墙首页 `/` 展示所有 `media.visibility = 'public'` 的精选图与公开合集列表；
  - 公开合集页 `/c/:slug` 展示该合集内全部图片（即使单图默认 `private`，只要主动放进公开合集即在该合集页可见；移出或关闭合集公开即收回）；
  - 单图公开页 `/m/:id` 仅当图片公开或属于任一公开合集时可访问。
- **R2 双桶隔离（私有桶 + 公开桶）**：
  - 原件永远稳留**私有桶**；
  - 图片具备公开访问路径时，服务端通过单一幂等函数 `syncPublicObjects(mediaId)` 调用 R2 `CopyObject` 将缩略图（640w WebP）与展示大图（1920w WebP / 原 GIF）同步到绑定自定义域名的公开桶；取消所有公开路径后立即 `DeleteObject` 清除副本。
  - **复制/下载口径**：公开访客获取公开桶高清展示图；管理员登录后可复制/下载私有桶无损原件（短有效期 Presigned GET URL）。
- **公开页字段脱敏**：`note`（个人私密备注）与 `ocr_text` 绝不对公开访客暴露；`title`、`tags`、`source_url` 仅在非空时按需展示。

---

## 5. 数据模型（SQLite + Drizzle + FTS5）

```sql
media (
  id              TEXT PRIMARY KEY,          -- ULID，按时间有序
  sha256          TEXT UNIQUE NOT NULL,      -- 全局内容哈希去重
  media_type      TEXT NOT NULL,             -- 'image' | 'gif' | 'video' (V2 预留)
  mime_type       TEXT NOT NULL,
  size_bytes      INTEGER NOT NULL,
  width           INTEGER NOT NULL,
  height          INTEGER NOT NULL,
  duration_ms     INTEGER,                   -- V2 视频/动图时长预留
  original_key    TEXT NOT NULL,             -- 私有桶原件 key
  display_key     TEXT,                      -- 展示大图 key（WebP 1920w / 原 GIF）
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
  ocr_text        TEXT DEFAULT '',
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
api_tokens       (id TEXT PRIMARY KEY, name TEXT NOT NULL, token_hash TEXT UNIQUE NOT NULL, scopes TEXT NOT NULL, last_used_at INTEGER, created_at INTEGER NOT NULL, revoked_at INTEGER)

-- SQLite FTS5 trigram 中文子串全文检索（1~2 字短词自动走 LIKE 兜底）
media_fts USING fts5 (media_id UNINDEXED, title, note, ocr_text, agent_summary, tags_text, tokenize='trigram')
```

> **回收站行为**：Web 私密库带轻量「回收站」筛选视图（支持恢复与彻底删除）；服务端每日定时任务自动清理 `deleted_at` 超过 30 天的记录及其 R2 私有/公开对象。

---

## 6. 外部 Agent 协作 API

Bearer Token 鉴权（支持只读 / 读写分权 Token）：
- `GET /api/v1/media`：支持 `q`（搜 OCR / 备注 / 标签 / `agent_summary`）、`collection`、`tag`、`mediaType`、`visibility`、`sourceApp`、`from`/`to`、`unorganized=true`、`cursor` 分页，返回元信息及短有效期缩略图签名 URL 供 Agent 看图辨认。
- `GET /api/v1/media/:id`：单图详情 + 缩略图/原图签名链接 + 所属合集与标签。
- `PATCH /api/v1/media/:id`：补写 `title`、`note`、`tags`、`ocr_text`、`agent_summary`、`visibility`、`collectionIds`。
- `POST /api/v1/media/batch`：批量移动合集、批量打标、批量切换公开/私密。

---

## 7. 视觉规范与双端交互

- **品牌图标**：定稿为 **方案 M（叠影相片一雫）**（见 `assets/icon/`：深色黑曜石主标 + 浅瓷白版 + 单色矢量 + Android Adaptive Icon）。
- **气质与材质**：沉静、克制、零打扰；以暗色中性静水与磨砂玻璃（`#1c1c1e` 基调）为核心材质，通过**半透明磨砂层 + 渐进式模糊（`LinearBlur`）+ 0.5px 渐隐发丝边框**建立层次，摒弃生硬卡片白框与沉重投影。
- **Web 公开图墙**：全屏极窄缝隙无边瀑布流，首格为极简「雫 · Shizuku」站点/合集信息卡，顶部以渐进模糊承接滚动画面；ThumbHash 柔和渐进显图；点图触发 **FLIP 共享元素过渡**展开全屏灯箱（缩放、键盘左右切换、复制图片、来源链接，边栏以图片主色做极低透明微光描边）；GIF 瀑布流停在首帧带极细毛玻璃角标，悬停/点开即动。
- **Web 私密管理**：访客只见纯净图墙；管理员登录后浮现「全部私密 / 收件箱 / 回收站 / 上传 / 批量整理 / Token 管理」入口。
- **Android 原生端**：Jetpack Compose 全屏无边瀑布流 + 底部悬浮半透明搜索/合集胶囊 + 共享元素全屏看图 + Share Intent 底部极速半透明 Sheet；转发给好友时通过 `FileProvider` 临时缓存直接调用系统 `ACTION_SEND`，不污染手机相册。

---

## 8. 交付里程碑与验证工作流

- **M1 · 后端与 R2 存储闭环（`apps/server` + `packages/shared`）**
- **M2 · Web 公开图墙 & 私密管理端（`apps/web` + `.claude/skills/verify/` 全量实机验证）**
- **M3 · Android 原生 App（`apps/android`，Kotlin + Jetpack Compose + GitHub Actions APK）**
- **M4 · 上线部署与外部 Agent 联动**

开发全程遵循 [docs/workflow.md](../workflow.md)（芽衣工作流单线串行 + **UI/UX 第一原则与 `Claude Opus 5.5 (high)` 专项打磨** + `.claude/skills/verify/` 实机验证闭环）。
