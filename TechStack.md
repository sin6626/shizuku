# Shizuku（雫）技术架构与契约文档（TechStack）

> 本文件定义 Shizuku 的 Monorepo 目录结构、依赖版本策略、SQLite/FTS5 存储模型、R2 双桶同步与 CORS 机制、前后端 REST API 与路由契约、上传安全防 OOM 约束及端口代理闭环规范。
> 视觉与动效令牌唯一真源：[DESIGN.md](./DESIGN.md) · [docs/animation-spec.md](./docs/animation-spec.md)

---

## 1. Monorepo 结构与 Workspace 约定

Node/JS 生态统一使用 **`pnpm` Workspace**（严禁 `npm` / `npx`）；Android 原生工程独立使用 Gradle Wrapper（Kotlin DSL + Version Catalog），不混入 JS 依赖树。

```text
shizuku/
├── package.json                    # 根 scripts: dev, build, typecheck, test, check:loc
├── pnpm-workspace.yaml             # packages + allowBuilds 原生构建白名单（pnpm 11/12）
├── tsconfig.base.json              # 严格 TypeScript 基准配置（strict, noUncheckedIndexedAccess）
├── .env.example                    # 无隐私通用环境变量模板
├── scripts/
│   ├── backup-sqlite.mjs           # SQLite WAL 在线 .backup() 与旧备份自动轮转
│   ├── check-file-lines.mjs        # 静态守卫：单文件 <= 1000 行 + 禁 npm/npx 扫描
│   └── fake-s3.mjs                 # 零依赖最小路径风格 S3 服务（vitest 与 verify 4192 共用）
├── packages/
│   └── shared/                     # @shizuku/shared：Zod Schema、公开/私密隔离 DTO、错误码、常量
├── apps/
│   ├── server/                     # @shizuku/server：Hono + Drizzle SQLite + R2/S3 + Sharp + OG SSR
│   ├── web/                        # @shizuku/web：React + Vite + Tailwind CSS v4（蓝白纯浅色）+ Motion
│   └── android/                    # 原生 Kotlin + Jetpack Compose（蓝白纯浅色 Material 3）Gradle 工程
├── .github/
│   └── workflows/
│       ├── ci.yml                  # Web/Server CI + Android CI（T13 起接入，on.push 含 main 与 ci/android-* 及 pull_request）
│       └── android-release.yml     # Tag/手动触发 R8 瘦身 Release APK 自动发布（条件签名）
├── .claude/skills/verify/          # 实机验证技能、5 张功能卡与 scripts/ 自动化套件（M2 落地）
├── assets/icon/                    # 定稿方案 M 全套品牌图标资产
└── docs/                           # 设计文档、连续动效规范与工作流手册
```

### `pnpm-workspace.yaml` 强制原生编译白名单（Node 24 + pnpm 12）

pnpm 11/12 默认拦截依赖的原生构建脚本，必须在 `pnpm-workspace.yaml` 显式配置 `allowBuilds`（并验证 `pnpm install` 退出码 `0` 且 `pnpm ignored-builds` 为空）：

```yaml
packages:
  - "packages/*"
  - "apps/server"
  - "apps/web"

allowBuilds:
  better-sqlite3: true
  sharp: true
  esbuild: true
```

---

## 2. 核心技术选型与版本策略

- **运行时基线**：Node.js `>= 22.0.0`（完整兼容 **Node 24 LTS / ABI 137**）、`pnpm >= 10`（兼容 **pnpm 12**）、JDK `17`（Android Gradle）。
- **版本策略**：根与子包采用主版本锁定（`^`）+ `pnpm-lock.yaml` 精确锁定；Android 采用 `gradle/libs.versions.toml` 集中锁版本。

### 2.1 Shared & Backend（`packages/shared` + `apps/server`）

| 领域 | 选型 | 版本策略 | 选型说明 |
| --- | --- | --- | --- |
| 语言与校验 | `typescript`, `zod` | `^5.8`, `^3.24` | 端到端强类型与运行时入参校验，公开 DTO 严格字段白名单 |
| HTTP 框架 | `hono`, `@hono/node-server` | `^4.7`, `^1.13` | 极轻零臃肿、原生中间件体系、兼顾 API 与动态 OG HTML 输出 |
| 数据库与 ORM | `drizzle-orm`, `drizzle-kit`, `better-sqlite3` | `^0.41`, `^0.30`, **`^12.0.0`** | `better-sqlite3 ^12.0.0` 原生支持 Node 24（ABI 137）；单文件 SQLite（WAL + FTS5 trigram），适配 2C2G VPS |
| 图像处理 | `sharp`, `thumbhash` | **`^0.34.0`**, `^0.1.1` | `sharp ^0.34.0` 适配 Node 24/pnpm 12，预编译产出 640w/1920w WebP、`.rotate()` EXIF 纠偏与像素上限保护；`thumbhash` ~30B 占位 |
| 对象存储 | `@aws-sdk/client-s3`, `@aws-sdk/s3-request-presigner` | `^3.750` | 标准 S3 抽象接入 Cloudflare R2（预签名 PUT 强制签 `ContentLength`），可无缝迁移任意 S3 兼容存储 |
| 标识与安全 | `ulid`, Node `crypto`（`scrypt` + `sha256`） | `^2.3`, 内置 | ULID 按时间自然有序；服务端流式实算校验 `sha256`；零原生加密编译负担 |
| 测试与运行 | `vitest`, `tsx` | `^3.0`, `^4.19` | 毫秒级单测与集成测试（临时 SQLite + 本地 S3 Mock） |

### 2.2 Web 前端（`apps/web`）

| 领域 | 选型 | 版本策略 | 选型说明 |
| --- | --- | --- | --- |
| UI 框架与构建 | `react`, `react-dom`, `vite` | `^19.0`, `^6.2` | 快速开发与极简构建产物；Vite dev/verify 反向代理 `/api` 与 `/_mock-s3` |
| 样式体系 | `tailwindcss`, `@tailwindcss/vite` | `^4.0` | CSS-first 映射 `DESIGN.md` 蓝白纯浅色令牌（`#FFFFFF`/`#F5F5F7`/`#1D4ED8`/`#181818`/`#6A6A6A`、`Geist`、`4px` 栅格、`12px` 圆角、零渐变、纯实底浮层） |
| 动效与路由 | `motion`, `react-router` | `^12.0`, `^7.2` | 落实 `docs/animation-spec.md`（`cubic-bezier(0.32, 0.72, 0, 1)`、桌面 2/3 时长、FLIP/View Transitions 0px 跳变、流动胶囊、菜单 25ms 错峰、安全三角形、`prefers-reduced-motion` 150ms 淡入淡出） |
| 占位与图标 | `thumbhash`, `kubai-icons-react` | `^0.1.1`, `0.24.2` | 客户端零延迟解码 ThumbHash；图标只从 `kubai-icons-react/line` 取、只经 `components/Icon.tsx` 渲染，纯线性 `outline`、`strokeWidth={1.5}`、`24×24` 透明框内 `18px` 图形、`trigger="auto"`（整颗按钮悬停时微动，状态图标与减少动态效果时不动） |

### 2.3 Android 原生端（`apps/android`）

| 领域 | 选型 | 版本策略 | 选型说明 |
| --- | --- | --- | --- |
| 语言与 SDK | Kotlin `2.3.x`（AGP 内置 Kotlin，不再用 `kotlin-android` 插件）, AGP `9.5.x`, Gradle `9.6.x`, KSP `2.3.x`, Room `2.8.x` | `minSdk 28`, `targetSdk 35`, `compileSdk 37.2`（Compose 1.13 / Material3 1.5 要 37.1，Backdrop 2.0 要 37.2） | API 28+ 原生支持 `ImageDecoder` 硬件解码 HEIC，零第三方编解码包体积 |
| UI 与图片 | Jetpack Compose BOM `2026.12.x`（Compose 1.13、Material3 1.5）, Material 3（蓝白纯浅色主题）, Navigation Compose, `coil3` (`coil-compose`, `coil-network-okhttp`, `coil-gif`) | Version Catalog 锁定 | 2 列无裁切原比例瀑布流（`12dp` 缝隙圆角）、底部单手悬浮纯白胶囊、圆角 `28dp` 纯白半屏 Share Sheet、`SharedTransitionLayout` + Predictive Back |
| 网络与存储 | `okhttp 4.12`, `kotlinx-serialization-json`, `androidx.room` (KSP), `androidx.datastore` | Version Catalog 锁定 | 轻量 HTTP 直传 R2（带精确 `Content-Length`）、持久化离线入库队列、Token 安全存储 |
| 后台与 OCR | `androidx.work:work-runtime-ktx`, `com.google.android.gms:play-services-mlkit-text-recognition-chinese` | Version Catalog 锁定 | `WorkManager` 断网重试上传；ML Kit unbundled 动态模块离线提字（不增 APK 体积） |
| CI、截图测试与条件签名 | JUnit, MockK, Coroutines Test, Robolectric, **Roborazzi**（纯 JVM Compose 截图测试）, R8（`isMinifyEnabled = true`, `isShrinkResources = true`）, GitHub Actions（JDK 17 + `gradle/actions/setup-gradle`） | Version Catalog 锁定 | 自 `T13` 起经 `ci/android-*` 临时分支与 `main` / `pull_request` 触发 CI 实跑 `testDebugUnitTest lintDebug assembleDebug` 与 Roborazzi 截图测试（上传 PNG Artifact 供 UI 打磨与 Reviewer 目检）；Gradle 仅当签名 Secrets 全部齐全时绑定 `signingConfig`，否则产出 unsigned APK 不让构建失败 |

---

## 3. SQLite 表结构、PRAGMA 与 FTS5 中文检索

### 3.1 SQLite 启动参数（适配 2C2G 低配 VPS）

连接打开后立即执行：
```sql
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 5000;
PRAGMA synchronous = NORMAL;
PRAGMA temp_store = MEMORY;
PRAGMA cache_size = -16000; -- ~16MB 页缓存，严控常驻内存
```

### 3.2 核心表与索引

```sql
-- 自定义图床配置表（仅存自定义 S3 兼容图床；.env 内置项在 API 中 id 固定为 'env'，在库中以 NULL 表示）
CREATE TABLE storage_profiles (
  id                TEXT PRIMARY KEY,                -- ULID
  name              TEXT NOT NULL,
  provider          TEXT NOT NULL DEFAULT 's3',      -- 'r2' | 's3'
  endpoint          TEXT NOT NULL,                   -- 已规范化：无尾斜杠、无 userinfo/query/hash
  region            TEXT NOT NULL DEFAULT 'auto',
  force_path_style  INTEGER NOT NULL DEFAULT 1 CHECK (force_path_style IN (0, 1)),
  access_key_id     TEXT NOT NULL,
  secret_ciphertext TEXT NOT NULL,                   -- 'v1.<iv>.<tag>.<ct>'（AES-256-GCM，AAD 绑 id）
  private_bucket    TEXT NOT NULL,
  public_bucket     TEXT NOT NULL,
  public_base_url   TEXT NOT NULL,                   -- 已规范化：无尾斜杠
  is_active         INTEGER NOT NULL DEFAULT 0 CHECK (is_active IN (0, 1)),
  created_at        INTEGER NOT NULL,
  updated_at        INTEGER NOT NULL,
  CHECK (private_bucket <> public_bucket)
);

-- 媒体主表（预留 V2 video 与 url 抓取字段；storage_profile_id NULL 表示 .env 内置图床）
CREATE TABLE media (
  id              TEXT PRIMARY KEY,                  -- ULID
  sha256          TEXT UNIQUE NOT NULL,              -- 全局内容哈希去重（服务端流式实算复核）
  media_type      TEXT NOT NULL,                     -- 'image' | 'gif' | 'video' (V2)
  mime_type       TEXT NOT NULL,
  size_bytes      INTEGER NOT NULL,
  width           INTEGER NOT NULL,                  -- EXIF .rotate() 纠正后的真实宽
  height          INTEGER NOT NULL,                  -- EXIF .rotate() 纠正后的真实高
  duration_ms     INTEGER,                           -- V2 预留
  original_key    TEXT NOT NULL,                     -- 私有桶原件 key，严禁对公开端透出
  display_key     TEXT NOT NULL,                     -- 展示图 key（1920w WebP / 原 GIF）
  thumb_key       TEXT NOT NULL,                     -- 缩略图 key（640w WebP，GIF 取首帧静图）
  poster_key      TEXT,                              -- V2 视频封面预留
  public_synced   INTEGER NOT NULL DEFAULT 0,        -- 0 | 1，公开桶同步状态标记
  thumbhash       TEXT NOT NULL,                     -- Base64 ThumbHash
  dominant_color  TEXT,                              -- #RRGGBB
  title           TEXT,
  note            TEXT,                              -- 管理员私密备注，严禁对公开端透出或被公开检索命中
  source_url      TEXT,
  source_app      TEXT,
  ingest_source   TEXT NOT NULL DEFAULT 'upload',    -- 'upload' | 'url' (V2)
  ocr_text        TEXT NOT NULL DEFAULT '',          -- 严禁对公开端透出或被公开检索命中
  ocr_status      TEXT NOT NULL DEFAULT 'pending',   -- 'done' | 'pending' | 'skipped'
  agent_summary   TEXT NOT NULL DEFAULT '',          -- 外部 Agent 画面描述槽位（私密）
  ext_metadata    TEXT NOT NULL DEFAULT '{}',        -- JSON 扩展槽位
  visibility      TEXT NOT NULL DEFAULT 'private',   -- 'private' | 'public'
  storage_profile_id TEXT REFERENCES storage_profiles(id), -- NULL = .env 内置图床；外键防止有图时误删图床
  created_at      INTEGER NOT NULL,                  -- Unix epoch ms
  updated_at      INTEGER NOT NULL,
  deleted_at      INTEGER                            -- 软删除时间戳，30 天后物理清理
);

CREATE TABLE collections (
  id              TEXT PRIMARY KEY,
  slug            TEXT UNIQUE NOT NULL,
  name            TEXT NOT NULL,
  description     TEXT NOT NULL DEFAULT '',
  cover_media_id  TEXT REFERENCES media(id) ON DELETE SET NULL,
  visibility      TEXT NOT NULL DEFAULT 'private',   -- 'private' | 'public'
  sort_order      INTEGER NOT NULL DEFAULT 0,
  created_at      INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL
);

CREATE TABLE collection_media (
  collection_id   TEXT NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
  media_id        TEXT NOT NULL REFERENCES media(id) ON DELETE CASCADE,
  added_at        INTEGER NOT NULL,
  PRIMARY KEY (collection_id, media_id)
);

CREATE TABLE tags (
  id              TEXT PRIMARY KEY,
  name            TEXT UNIQUE NOT NULL,
  created_at      INTEGER NOT NULL
);

CREATE TABLE media_tags (
  media_id        TEXT NOT NULL REFERENCES media(id) ON DELETE CASCADE,
  tag_id          TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  PRIMARY KEY (media_id, tag_id)
);

CREATE TABLE api_tokens (
  id              TEXT PRIMARY KEY,
  name            TEXT NOT NULL,
  token_prefix    TEXT NOT NULL,                     -- 前 10 位脱敏展示，如 shz_ab12cd
  token_hash      TEXT UNIQUE NOT NULL,              -- SHA-256 hex
  scopes          TEXT NOT NULL,                     -- JSON 数组：["read"] 或 ["read","write"]
  last_used_at    INTEGER,
  created_at      INTEGER NOT NULL,
  revoked_at      INTEGER
);

CREATE TABLE sessions (
  id              TEXT PRIMARY KEY,
  token_hash      TEXT UNIQUE NOT NULL,
  expires_at      INTEGER NOT NULL,
  created_at      INTEGER NOT NULL
);

-- 上传预检会话表（支撑 uploads/init -> uploads/complete 绑定复核与过期孤儿暂存清理）
CREATE TABLE uploads (
  id              TEXT PRIMARY KEY,                  -- uploadId (ULID)
  sha256          TEXT NOT NULL,                     -- 客户端声明哈希，供 complete 实算比对
  size_bytes      INTEGER NOT NULL,                  -- 客户端声明大小（<= 25MB），绑定预签名 ContentLength
  mime_type       TEXT NOT NULL,
  meta_json       TEXT NOT NULL DEFAULT '{}',        -- init 阶段提交的可选元数据快照
  storage_profile_id TEXT REFERENCES storage_profiles(id), -- init 时锁定本次上传会话的目标图床
  created_at      INTEGER NOT NULL,
  expires_at      INTEGER NOT NULL                   -- 超时后由每日清理任务同步删除行与 R2 staging/<id>
);

-- 公开页署名（单行 id = 1）：显示名 = custom_name ?? login_name；头像只存内置（.env）图床公开桶里的 key
CREATE TABLE site_owner (
  id              INTEGER PRIMARY KEY CHECK (id = 1),
  login_name      TEXT,                              -- 每次 GitHub / Google 登录通过 ADMIN_EMAILS 后刷新
  custom_name     TEXT,                              -- 设置页改的名字；NULL 跟随 login_name
  avatar_key      TEXT,                              -- site/owner-<sha256 前 12 位>.webp（128×128）
  avatar_provider TEXT,                              -- 头像来自 github / google
  updated_at      INTEGER
);

-- FTS5 trigram 中文子串全文检索虚表
CREATE VIRTUAL TABLE media_fts USING fts5 (
  media_id UNINDEXED,
  title,
  note,
  ocr_text,
  agent_summary,
  tags_text,
  tokenize = 'trigram'
);
```

- **高频索引**：`idx_media_list (deleted_at, visibility, created_at DESC, id DESC)`、`idx_media_storage_profile (storage_profile_id) WHERE storage_profile_id IS NOT NULL`、`idx_collection_media_media (media_id, collection_id)`、`idx_media_tags_tag (tag_id, media_id)`、`idx_collections_public (visibility, sort_order ASC, created_at DESC)`、`idx_sessions_expires (expires_at)`、`idx_uploads_expires (expires_at)`、`idx_uploads_storage_profile (storage_profile_id) WHERE storage_profile_id IS NOT NULL`、`idx_storage_profiles_active (is_active) WHERE is_active = 1`（唯一部分索引，至多 1 个活跃自定义图床）、`idx_storage_profiles_name (name)`（唯一名称索引）。

### 3.3 FTS5 同步、1~2 字中文检索与公开检索隔离

1. **事务内幂等同步**：单一函数 `rebuildMediaFts(tx, mediaId)` 在创建、编辑、补写 OCR、修改标签、恢复或彻底删除媒体时同步更新 `media_fts`（先 `DELETE FROM media_fts WHERE media_id = ?`，若记录仍存在则聚合 `tags_text` 并 `INSERT`）。
2. **中英文分词与路由规则**：
   - 将查询词 `q` 去首尾空白并按空白拆分为多个词项 `terms[]`（多词之间取 `AND` 交集）。
   - 对每个词项按 Unicode 码点长度 `Array.from(term).length` 判定：
     - **`length >= 3`**：走 FTS5 `media_fts MATCH`（用双引号包裹并将内部 `"` 转义为 `""`，防止标点触发 FTS 语法错误）。
     - **`length` 为 1 或 2**：走参数化 `LIKE '%' || escaped || '%' ESCAPE '\'` 兜底（同时转义 `%`、`_`、`\`）。
3. **严格的公私检索字段隔离（防盲搜泄露）**：
   - **管理员检索（`GET /api/v1/media`）**：匹配 `title`、`note`、`ocr_text`、`agent_summary`、`tags_text`；默认追加 `deleted_at IS NULL`（仅 `trash=only` 查回收站）。
   - **公开检索（`GET /api/v1/public/wall?q=...&tag=...` 与 `GET /api/v1/public/collections/:slug?q=...&tag=...`）**：
     - 仅允许查询 `deleted_at IS NULL AND visibility = 'public'`（或合集路由下该公开合集内未删除图片）；
     - **`length >= 3`** 必须使用 FTS5 列限定表达式 **`{title tags_text} : "..."`**；
     - **`length` 为 1 或 2** 必须仅对 `media.title` 与关联 `tags.name`（或 `media_fts.tags_text`）执行 `LIKE`；
     - **严禁触及 `note`、`ocr_text` 与 `agent_summary`**，并由自动化隔离测试验证对私密备注/OCR 关键词搜索必须返回 0 条结果。

---

## 4. R2 双桶存储抽象、上传安全与 CORS 策略

### 4.1 StorageAdapter 抽象

```ts
export interface StorageAdapter {
  createPresignedPutUrl(params: {
    bucket: 'private';
    key: string;
    contentType: string;
    contentLength: number;        // 强制签入 ContentLength，且 <= MAX_UPLOAD_BYTES (25MB)
    expiresInSeconds: number;
  }): Promise<string>;
  createPresignedGetUrl(params: {
    bucket: 'private';
    key: string;
    expiresInSeconds: number;
    downloadFilename?: string;
  }): Promise<string>;
  getObjectStream(bucket: 'private' | 'public', key: string): Promise<{
    stream: Readable;
    contentLength?: number;
    contentType?: string;
  }>;
  putObject(
    bucket: 'private' | 'public',
    key: string,
    body: Buffer | Uint8Array,
    contentType: string,
    cacheControl?: string,
  ): Promise<void>;
  copyPrivateToPublic(sourceKey: string, targetKey: string, options?: { contentType?: string; cacheControl?: string }): Promise<void>;
  deleteObject(bucket: 'private' | 'public', key: string): Promise<void>;
  headObject(bucket: 'private' | 'public', key: string): Promise<{ exists: boolean; contentLength?: number }>;
  getPublicUrl(key: string): string;
}
```

- **生产模式（`STORAGE_MODE=r2`）**：`R2StorageAdapter` 基于 `@aws-sdk/client-s3` + `@aws-sdk/s3-request-presigner` 操作 `R2_PRIVATE_BUCKET` 与 `R2_PUBLIC_BUCKET`，支持可配置 `forcePathStyle`（默认 `true`，适配阿里云 OSS / 腾讯云 COS 等虚拟主机风格 S3 时可关）与可选 `requestHandler`（自定义图床挂载带 SSRF `lookup` 钩子的 `http(s).Agent`）。签发预签名 PUT 时显式传入 `signableHeaders: new Set(['content-length', 'content-type'])`（并由单测直接断言生成 URL 的 `X-Amz-SignedHeaders` 同时包含 `content-length` 与 `content-type`），由 R2 服务端强制校验上传体积与类型；`copyPrivateToPublic` 复制对象至公开桶时通过 `MetadataDirective: 'REPLACE'` 显式覆写有界缓存 **`Cache-Control: public, max-age=3600`**。
- **测试/实机验证模式（`STORAGE_MODE=local-mock`）**：`LocalS3MockAdapter` 在临时目录下维护 `private/` 与 `public/` 双目录，挂载带 HMAC 签名校验的 `/_mock-s3/:bucket/*` 路由，校验签名中的 `contentLength` 与 `contentType`，流式接收超 25MB 立即断流返回 `413`，真实支持浏览器与客户端的 **Presigned PUT 直传**、**Presigned GET 读取**与**公开桶 URL 访问**。
- **多图床热切换路由（`StorageRouter` / `StorageRegistry`）**：所有业务服务与路由仅依赖不实现 `StorageAdapter` 的 `StorageRouter`（`forProfile(ref)` 与 `active()`），编译期强制每处对象读写/签名/公开 URL 按 `media.storage_profile_id` 或 `uploads.storage_profile_id` 路由；`StorageRegistry` 按 `updated_at` 缓存各自定义图床适配器并在每次写操作提交后同步 `reload()` 热生效；密钥使用 AES-256-GCM + HKDF-SHA256（优先 `STORAGE_ENCRYPTION_KEY`，回退 `SESSION_SECRET`，回退解密自动主密钥重加密；AAD 绑定 `profile.id`）落库，解不开时降级为 `LockedStorageAdapter`（公开 `getPublicUrl` 仍可用，其余调用映射 `503 STORAGE_UNAVAILABLE`）。

### 4.2 双桶与 `/_mock-s3` CORS 契约

- **生产 R2 双桶 CORS**：
  - 私有桶：允许配置站点源（`SITE_BASE_URL`）发起 `PUT`、`GET`、`HEAD`、`OPTIONS`，允许请求头 `Content-Type`、`Content-Length`，支持浏览器直传与管理员下载/复制原图；
  - 公开桶：允许 `GET`、`HEAD`、`OPTIONS` 并返回站点源（或 `*`）`Access-Control-Allow-Origin`，保障前端灯箱通过 `fetch(displayUrl)` 拉取 Blob 写入系统剪贴板（`AC-9` 一键复制高清展示图）。
- **本地 `/_mock-s3/:bucket/*` CORS**：
  - 统一处理 `OPTIONS` 预检请求（返回 `204`）并在 `GET` / `PUT` / `HEAD` 响应上附带 `Access-Control-Allow-Origin`（反射允许源或 `*`）、`Access-Control-Allow-Methods: GET, PUT, HEAD, OPTIONS`、`Access-Control-Allow-Headers: Content-Type, Content-Length`、`Access-Control-Max-Age: 86400`，确保开发（`4181 → 4180`）与验证（`4191 → 4190`）跨端口直传和剪贴板复制全链路真实跑通。

### 4.3 对象 Key 与 Cache-Control 规范

- 私有桶原件：`originals/<yyyy>/<mm>/<id>.<ext>`（**永不复制到公开桶**，私有桶对象可设 `Cache-Control: private, max-age=3600` 或 `immutable`）
- 缩略图：`thumbs/<yyyy>/<mm>/<id>_640.webp`（私有桶设 `private, max-age=3600` 或 `immutable`；同步至公开桶时覆写为有界缓存 **`public, max-age=3600`**）
- 展示大图：静图为 `display/<yyyy>/<mm>/<id>_1920.webp`；GIF 为 `display/<yyyy>/<mm>/<id>.gif`（保持完整动效直出；同步至公开桶时覆写为有界缓存 **`public, max-age=3600`**）
- 待上传暂存 Key：`staging/<uploadId>`（`uploads/complete` 处理完成后写入最终 `original_key` 并立即删除 `staging/<uploadId>` 与 `uploads` 表会话行；超时未完成者由每日清理任务回收）
- V2 视频封面预留：`posters/<yyyy>/<mm>/<id>.webp`
- 公开页头像：`site/owner-<源图 sha256 前 12 位>.webp`（128×128 cover WebP，只写内置图床的公开桶，`public, max-age=3600`；换了头像就删旧的）

### 4.4 单一幂等同步函数 `syncPublicObjects(mediaId)` 与公开副本有界缓存

```text
effectivePublic = (media.deleted_at === null) AND (
  media.visibility === 'public'
  OR EXISTS(SELECT 1 FROM collection_media cm JOIN collections c ON c.id = cm.collection_id
            WHERE cm.media_id = media.id AND c.visibility = 'public')
)
```

- 当 `effectivePublic === true`：检查并调用 `copyPrivateToPublic`（`MetadataDirective: 'REPLACE'`，写入有界缓存 **`Cache-Control: public, max-age=3600`**）同步 `thumb_key` 与 `display_key` 至公开桶，成功后再置 `public_synced = 1`。
- 当 `effectivePublic === false`：先对公开桶执行幂等 `deleteObject(thumb_key)` 与 `deleteObject(display_key)`，**仅在 R2 公开副本删除成功后才将 `public_synced` 置 `0`**（若存储删除失败则保留 `public_synced = 1` 并抛错，交由后续重试或每日清理任务补偿重扫「`public_synced = 1` 但实际不再满足 `effectivePublic`」的脏记录）。
- **取消公开的可见性边界**：撤销公开后，公开 API 与公开桶直链源站即刻返回 `404`；得益于公开桶有界缓存 `public, max-age=3600`，CDN 边缘缓存最长残留延迟 **`<= 1 小时`**（M4 上线阶段预留 Cloudflare 按 URL Cache Purge 优化项）。
- 触发点全覆盖：单图 `visibility` 修改、合集 `visibility` 修改（遍历该合集全部媒体）、媒体加入/移出合集、删除公开合集、软删除、回收站恢复、新图完成入库且直接公开或入公开合集。

### 4.5 Presigned URL 与访问口径

- **上传 PUT**：有效期 `900s`（15 分钟），限定 `Content-Type` 白名单（`image/jpeg`、`image/png`、`image/webp`、`image/gif`），并通过 `signableHeaders: new Set(['content-length', 'content-type'])` **强制签入 `ContentLength`（`1 <= sizeBytes <= 25MB`）与 `ContentType`**。
- **管理员私有 GET**：有效期 `900s`，按需签发私有桶 `thumb_key`、`display_key` 与 `original_key`（下载原件时附 `Content-Disposition: attachment`）。
- **访客公开读取**：仅返回 `${PUBLIC_MEDIA_BASE_URL}/${thumb_key}` 与 `${PUBLIC_MEDIA_BASE_URL}/${display_key}`，严禁生成私有桶签名或暴露 `original_key`。

---

## 5. 前端路由与前后端 REST API 契约

所有 JSON 错误遵循统一结构：`{ "error": { "code": "STRING_CODE", "message": "Human readable message", "details": {} } }`。

### 5.1 Web 前端完整路由契约（7 条）

| 路由 | 渲染与代理口径 | 鉴权要求 |
| --- | --- | --- |
| `/` | 公开图墙首页；服务端注入站点动态 OG 标签 | 公开只读 |
| `/c/:slug` | 公开合集页；服务端注入合集动态 OG 标签，私密或不存在返回真实 `404` | 公开只读 |
| `/m/:id` | 单图详情 / 灯箱页；服务端注入单图动态 OG 标签，非有效公开且未登录返回真实 `404` | 公开只读（管理员登录可看私密并编辑） |
| `/login` | 极简纯白居中管理员登录页；生产模式服务端返回零私密数据 SPA HTML 壳（`HTTP 200`） | 公开（已登录自动跳转 `/library`） |
| `/library` | 私人收图库主视图（全部收藏 / 未整理 / 已公开 / 回收站）；生产模式服务端返回零私密数据 SPA HTML 壳（`HTTP 200`） | 管理员 Session（未登录跳转 `/login`） |
| `/library/collections/:slug` | 私库合集详情与管理页；生产模式服务端返回零私密数据 SPA HTML 壳（`HTTP 200`） | 管理员 Session（未登录跳转 `/login`） |
| `/library/settings` | 私库设置与 API Token 管理页；生产模式服务端返回零私密数据 SPA HTML 壳（`HTTP 200`） | 管理员 Session（未登录跳转 `/login`） |

> **未知路径兜底**：除上述 7 条合法前端路由及 `/api/*`、`/_mock-s3/*`、静态资源 `/assets/*` 外，服务端对其他未知路径一律返回真实 **`HTTP 404`**。

### 5.2 公开、健康检查与动态 OG HTML 接口（无需鉴权）

| 方法与路径 | 说明 | 关键响应 / 约束 |
| --- | --- | --- |
| `GET /api/health` | 健康检查 | `200 { ok: true, db: "ok", storage: "ok", version }` |
| `GET /api/v1/public/collections` | 公开合集胶囊列表 | 供公开图墙顶栏居中流动合集胶囊使用；按 `sort_order ASC, created_at DESC` 返回 `PublicCollectionDTO[]`（`id`, `slug`, `name`, `description`, `coverThumbUrl`, `publicMediaCount`, `sortOrder`），另回 `wallCount`：整面公开墙的张数（顶栏「全部」旁的数字），以及 `owner: PublicOwnerDTO`（`{ name, avatarUrl }`，白名单只有这两项，都可为 `null`；`avatarUrl` = 公开媒体基址 + `avatar_key`），没有公开合集时顶栏用它署名 |
| `GET /api/v1/public/wall` | 公开图墙首页与检索数据 | 支持 `q`、`tag`、`cursor`、`limit`；仅返回 `PublicMediaDTO[]`（`visibility='public'`）、`nextCursor` 与 `total`（同一组筛选条件下的总张数，不受游标影响，灯箱页码用）；**`q` 严格仅查公开 `title` 与 `tags_text`，严禁碰 `note`/`ocr_text`/`agent_summary`** |
| `GET /api/v1/public/collections/:slug` | 公开合集页数据 | 非公开或不存在一律 `404`；支持 **`q`、`tag`、`cursor`、`limit`**（同样严格仅查公开 `title` 与 `tags_text`）；返回 `collection` + 合集内分页 `PublicMediaDTO[]`（含合集内私密图但严格脱敏）+ `nextCursor` + `total` |
| `GET /api/v1/public/media/:id` | 单图公开页数据 | 不满足 `effectivePublic` 一律 `404`；返回脱敏 `PublicMediaDTO` 与所属公开合集 |
| `GET /`, `/c/:slug`, `/m/:id` | 动态 OG HTML 壳 | 优先读取构建后的 `apps/web/dist/index.html` 注入转义后的 `og:title` / `og:description` / `og:image` / `og:url`；**无 `dist/index.html` 时自动回退至服务端内置安全 Fallback HTML 壳**（确保纯后端测试与独立启动不崩）；私密或不存在一律返回真实 `404` 且零泄密 |
| `GET /login`, `/library`, `/library/collections/:slug`, `/library/settings` | 私库 SPA HTML 壳 | 生产/直连模式下返回不含任何私密数据的 SPA HTML 壳（`HTTP 200`，同样支持无 `dist/index.html` 安全 Fallback），鉴权交由前端拉取 `/api/v1/auth/me` 后跳转；其余未知路径一律返回 `HTTP 404` |

> **`PublicMediaDTO` 显式白名单字段**：`id`, `mediaType`, `mimeType`, **`sizeBytes`**, `width`, `height`, `durationMs`, `thumbUrl`, `displayUrl`, `thumbhash`, `dominantColor`, `title`, `sourceUrl`, `tags`, `createdAt`。**类型层与序列化层均彻底剔除 `note`、`ocrText`、`ocrStatus`、`agentSummary`、`originalKey`、`visibility`、`deletedAt`。**

### 5.3 管理员登录与 Token 管理接口

| 方法与路径 | 鉴权要求 | 说明 |
| --- | --- | --- |
| `POST /api/v1/auth/login` | 无（带防爆破限流） | 校验管理员密码，写 `sessions` 表并下发 `HttpOnly; SameSite=Lax` Cookie |
| `POST /api/v1/auth/logout` | Session | 删除当前 Session 并清除 Cookie |
| `GET /api/v1/auth/me` | 可选 | 返回 `{ authenticated: boolean }`；未登录时附 `providers`（已配置的第三方登录，顺序 `github`、`google`），登录页据此显示按钮 |
| `GET /api/v1/auth/oauth/:provider` | 无 | `provider` 为 `github` / `google`，未知或未配置返回 `404`；下发 10 分钟签名 Cookie（`HttpOnly; SameSite=Lax; Path=/api/v1/auth/oauth`，含 `state` 与 PKCE verifier）后 `302` 去服务商授权页（`S256` challenge，`redirect_uri` 为 `${OAUTH_CALLBACK_BASE_URL}/api/v1/auth/oauth/:provider/callback`） |
| `GET /api/v1/auth/oauth/:provider/callback` | 无 | 一律清掉 state Cookie；拒绝授权 → `302 /login?error=cancelled`；Cookie 缺失/伪造/过期、服务商不符、`state` 不符、换 Token 或取邮箱失败 → `302 /login?error=failed` 并记一行脱敏日志；无已验证邮箱在 `ADMIN_EMAILS` → `302 /login?error=denied`；通过则先记下账号资料（GitHub 另请求 `GET https://api.github.com/user` 取 `name ?? login` 与 `avatar_url`；Google 的 scope 为 `openid email profile`，取 userinfo 的 `name` 与 `picture`）：写 `login_name`（截到 40 字，和设置页能填的一样长），下载头像（只从 `avatars.githubusercontent.com` 与 `*.googleusercontent.com` 取、`redirect: 'error'` 不跟跳转、只收 jpeg/png/webp/gif、10s 超时、超过 2MB 拒收）转 128×128 WebP 存进内置图床公开桶，换了头像就删旧的；这一步失败只记一行 `[shizuku] <provider> profile not updated: <原因>`（不含邮箱与 Token），旧头像删不掉时记 `[shizuku] <provider> profile updated, but the previous avatar … was not deleted`，照常登录。再同密码登录写 Session Cookie 并 `302 /library`。均 `Cache-Control: no-store` |
| `GET /api/v1/tokens` | **仅管理员 Session** | 返回 Token 列表（`id`, `name`, `tokenPrefix`, `scopes`, `lastUsedAt`, `createdAt`, `revokedAt`），绝不返回明文与哈希 |
| `POST /api/v1/tokens` | **仅管理员 Session** | 创建 Token，入参 `{ name, scopes: ('read' \| 'write')[] }`，仅本次响应返回一次性 `plainToken` |
| `DELETE /api/v1/tokens/:id` | **仅管理员 Session** | 写入 `revoked_at`，即刻吊销 |
| `GET /api/v1/owner` | **仅管理员 Session** | 返回 `{ name, loginName, customName, avatarUrl, provider }`（`provider` 为头像来源 `github` / `google` 或 `null`）；`Cache-Control: no-store`，有效 Bearer Token 返回 `403` |
| `PATCH /api/v1/owner` | **仅管理员 Session** | 入参 `{ customName: string \| null }`（去首尾空白后 1–40 字，`null` 改回跟随登录名），返回同 `GET`；校验失败 `400 VALIDATION_ERROR` |
| `GET /api/v1/storage/profiles` | **仅管理员 Session** | 返回 `{ items: StorageProfileDTO[], activeId }`，内置 `env` 永远排第一；永不返回 `secretAccessKey` 或密文，仅返回 `accessKeyIdMasked` 与 `hasSecret` |
| `POST /api/v1/storage/profiles` | **仅管理员 Session** | 新建自定义 S3 兼容图床（上限 20 个）；服务端先跑 7 步真实连通性探针（`endpoint` → `privateWrite` → `privateRead` → `publicCopy` → `publicUrl` → `cors`[warn] → `cleanup`[warn]），失败返回 `422 STORAGE_TEST_FAILED` 且不落库 |
| `PATCH /api/v1/storage/profiles/:id` | **仅管理员 Session** | 编辑自定义图床（`env` 返回 `409 ENV_READONLY`）；有图或活跃上传时锁死 `endpoint`/`privateBucket`/`publicBucket`/`forcePathStyle`（`409 IN_USE`）；修改 `endpoint` 或 `accessKeyId` 时须重填 `secretAccessKey`（否则 `400`）；保存前先跑探针 |
| `DELETE /api/v1/storage/profiles/:id` | **仅管理员 Session** | 删除非当前且无图（含回收站）/无活跃上传的自定义图床（自动清理该图床过期上传行）；否则返回 `409`（`ENV_READONLY` / `ACTIVE` / `IN_USE`） |
| `POST /api/v1/storage/profiles/:id/activate` | **仅管理员 Session** | 切换默认上传图床（`:id` 可为 `env`）；切换前先跑一次连通性探针，通过后热生效（不影响已有图所属图床） |
| `POST /api/v1/storage/profiles/:id/test` | **仅管理员 Session** | 对已保存图床（含 `env`）运行 7 步连通性探针，完成即返回 `200 StorageTestResult`（`locked` 返回 `409`） |
| `POST /api/v1/storage/test` | **仅管理员 Session** | 对表单草稿运行 7 步连通性探针（支持可选 `baseProfileId` 在未改 `endpoint`/`accessKeyId` 时复用已存密钥）；自定义端点在静态校验与建连 `lookup` 钩子双重阻断内网/云元数据地址 |

> 全部 `/api/v1/storage/*` 路由统一附 `Cache-Control: no-store`，有效 Bearer Token 访问返回 `403 FORBIDDEN`，无效/未登录返回 `401`。新增错误码：`STORAGE_TEST_FAILED`（422）、`STORAGE_UNAVAILABLE`（503）。

### 5.4 入库上传接口（管理员 Session 或 `write` Token）

| 方法与路径 | 说明 | 核心规则 |
| --- | --- | --- |
| `POST /api/v1/uploads/init` | 上传预检与签名 | 入参 `sha256`, `mimeType`, `sizeBytes`, 可选元数据（`collectionIds`, `tags`, `visibility`, `title`, `note`, `sourceUrl`, `sourceApp`, `ocrText`, `ocrStatus`）。超 25MB 返回 `413`；命中正常记录复用并合并返回 `status: "deduplicated"`；命中回收站记录自动恢复合并返回 `status: "restored"`；新图写入 `uploads` 会话表（记录 `id`, `sha256`, `size_bytes`, `mime_type`, `meta_json`, `expires_at`）并签发**强制绑定 `content-length` 与 `content-type` 的私有桶暂存 Presigned PUT**（`status: "upload_required"` + `uploadId` + `putUrl`） |
| `POST /api/v1/uploads/complete` | 安全复核与串行后处理 | 入参 `uploadId` + 可选补充元数据。查 `uploads` 会话表校验 `uploadId` 有效且未过期 → 流式拉取 `staging/<uploadId>`，**累计超 25MB 立即断流中止并删除暂存与会话返回 `413`**；同步流式**实算真实 `sha256`** 并与 `uploads.sha256` 比对（不匹配清理暂存返回 `400 SHA256_MISMATCH` 防伪造；若并发写入命中已有同 `sha256` 记录则安全去重合并）；校验魔数 → 进入 `concurrency = 1` 串行队列，`sharp` 设置像素上限 `limitInputPixels: 100_000_000` → 静图强制 `.rotate()` 纠正 EXIF 方向并剥离隐私 EXIF，产出 640w WebP + `<=1920w` WebP + ThumbHash + 主色；GIF 仅取首帧（`animated: false, page: 0`）产出静态 640w WebP + ThumbHash 并保留原 GIF 作为 `display_key` → 写私有桶并删暂存与 `uploads` 会话行 → 事务写 SQLite & FTS5 → 按需调 `syncPublicObjects` → 返回 `AdminMediaDTO` |
| `POST /api/v1/ingest/url` | V2 链接抓图占位 | 返回 `501 Not Implemented` + `code: "INGEST_URL_NOT_IMPLEMENTED"` |

### 5.5 私密图库与外部 Agent 协作接口

| 方法与路径 | 鉴权（Session 或 Token Scope） | 说明 |
| --- | --- | --- |
| `GET /api/v1/media` | `read` | 参数：`q`, `collection`, `tag`, `mediaType`, `visibility`, `sourceApp`, `from`, `to`, `unorganized=true`, `trash=exclude\|only\|include`, `cursor`, `limit`；返回 `AdminMediaDTO[]`（含短时效 `thumbUrl` / `displayUrl`）与 `nextCursor` |
| `GET /api/v1/media/:id` | `read` | 单图完整详情 + 短时效 `thumbUrl` / `displayUrl` / `originalUrl` + 所属合集与标签 |
| `PATCH /api/v1/media/:id` | `write` | 更新 `title`, `note`, `tags`, `ocrText`, `ocrStatus`, `agentSummary`, `extMetadata`, `visibility`, `collectionIds`；事务同步 FTS5 并触发 `syncPublicObjects` |
| `PATCH /api/v1/media/:id/ocr` | `write` | 专供 OCR 补齐或外部 Agent 回写 `{ ocrText, ocrStatus }` 并刷新 FTS5 |
| `POST /api/v1/media/batch` | `write` | `{ ids: string[], action: 'add_collections' \| 'remove_collections' \| 'add_tags' \| 'remove_tags' \| 'set_visibility' \| 'trash' \| 'restore' \| 'purge', payload? }`，逐项联动 FTS5 与 `syncPublicObjects` |
| `DELETE /api/v1/media/:id` | `write` | 默认软删除进回收站并清理公开副本；`?permanent=true` 彻底删除 DB 记录与私有/公开桶全部对象 |
| `POST /api/v1/media/:id/restore` | `write` | 从回收站恢复并同步 FTS5 / `syncPublicObjects` |
| `GET/POST/PATCH/DELETE /api/v1/collections` | 读 `read` / 写 `write` | 合集 CRUD 与排序；`visibility` 变更或删除合集时批量重算关联媒体 `syncPublicObjects` |
| `GET /api/v1/tags` | `read` | 返回全部标签及关联未删除图片计数 |

---

## 6. VPS 防 OOM、上传安全、单文件上限与工程守卫

1. **防 OOM 与上传安全硬约束（2 核 2G VPS）**：
   - 文件大小硬上限 `MAX_UPLOAD_BYTES = 25 * 1024 * 1024`（25MB）：`uploads/init` 参数拦截 + 预签名 PUT `ContentLength` 强制签名 + `uploads/complete` 流式读取超限立即 `destroy()` 断流中止并删除暂存对象，三层防护。
   - `uploads/complete` 服务端流式实算校验 `sha256` 防伪造，并发冲突安全去重。
   - Sharp 全局配置：`sharp.concurrency(1)`、`sharp.cache({ memory: 32, files: 0, items: 32 })`；每次解码强制 `limitInputPixels: 100_000_000` 防像素炸弹；静图强制 `.rotate()` 纠正 EXIF 旋转并自动剥离敏感 EXIF；GIF 严格 `animated: false, page: 0` 仅解码首帧生成静态缩略图；全部后处理走进程内单并发 FIFO 队列（`concurrency = 1`），处理完毕立即释放 Buffer。
   - 每日定时清理与补偿任务（启动后延迟执行 + 每 24 小时轮询）统一执行三项维护：
     1. 批量分片物理清理 `deleted_at < Date.now() - 30 * 86400_000` 的回收站记录及其 R2 私有/公开对象；
     2. 清理 `expires_at < Date.now()` 的过期 `uploads` 会话行及其对应的 R2 `staging/<uploadId>` 孤儿暂存对象；
     3. 重扫补偿「`public_synced = 1` 但实际不再满足 `effectivePublic`」的脏记录，执行公开副本删除并在删除成功后收敛 `public_synced = 0`。
2. **代码结构上限**：
   - 单源码/脚本文件严格 **`<= 1000` 行**，由 `scripts/check-file-lines.mjs`（`pnpm check:loc`）自动阻断超限文件与 `npm`/`npx` 违纪调用，并接入 GitHub Actions CI。
3. **开发环境调试日志**：
   - Web 前端统一请求封装仅在 `import.meta.env.DEV` 且非自动化验证静默开关下向控制台输出完整接口调用日志（含 `statusCode`、`method`、`url`、`params`、`response`），生产构建静默；自动化实机验证中确保 `0` 控制台错误与警告。

---

## 7. 端口隔离、Vite 代理闭环与环境变量契约

| 运行模式 | API 地址 | Web 地址 | 数据库与存储 |
| --- | --- | --- | --- |
| 本地交互开发 | `127.0.0.1:4180` | `127.0.0.1:4181` | 本地开发 SQLite + `local-mock` 或测试 R2 |
| 自动化实机验证（`.claude/skills/verify/`） | `127.0.0.1:4190` | `127.0.0.1:4191` | `/tmp/shizuku-verify-$RUN_ID/` 独立临时 SQLite + `local-mock` 双桶 + `127.0.0.1:4192` Fake S3，证据落 `${VERIFY_DIR}/evidence/` |

### Vite 代理与真实 OG / 404 验证闭环
- `apps/web/vite.config.ts` 按环境变量 `API_TARGET`（开发默认 `http://127.0.0.1:4180`，验证注入 `http://127.0.0.1:4190`）显式反向代理：
  - `/api` → `API_TARGET`
  - `/_mock-s3` → `API_TARGET`
- **防止 SPA Fallback 掩盖真实状态码与 OG 标签（`AC-1` / `AC-8` 真测不虚过）**：
  - 浏览器交互套件访问 `127.0.0.1:4191`（前端 SPA + API / Mock S3 代理）；
  - 针对**动态 OpenGraph `<meta property="og:*">` 断言（`AC-8`）**与**私密 `/c/:slug`、`/m/:id` 真实 `HTTP 404` 断言（`AC-1`）**，验证脚本与 `curl` **明确直连服务端 `127.0.0.1:4190`**（且生产构建由 `4190` 服务端直接托管 `dist/`），确保测试命中真实服务端 HTML 注入与 `404` 状态码，绝不被 Vite dev server 的 SPA `historyApiFallback` 吞成 `200`。

### 通用环境变量（`.env.example`，不含任何个人隐私值）

- 服务基础：`HOST`、`PORT`、`NODE_ENV`、`SITE_TITLE`、`SITE_DESCRIPTION`、`SITE_BASE_URL`、`WEB_DIST_DIR`
- 数据库与鉴权：`DATABASE_PATH`、`ADMIN_PASSWORD_HASH`、`SESSION_SECRET`、`SESSION_TTL_DAYS`
- 第三方登录（可选，均留空即仅密码）：`GITHUB_CLIENT_ID`、`GITHUB_CLIENT_SECRET`、`GOOGLE_CLIENT_ID`、`GOOGLE_CLIENT_SECRET`、`ADMIN_EMAILS`（逗号分隔，配置任一服务商时必填）、`OAUTH_CALLBACK_BASE_URL`（默认 `SITE_BASE_URL`，本地开发设 `http://127.0.0.1:4181` 走 Vite 代理）
- 对象存储：`STORAGE_MODE`（`r2` | `local-mock`）、`LOCAL_STORAGE_DIR`、`R2_ENDPOINT`、`R2_REGION`、`R2_ACCESS_KEY_ID`、`R2_SECRET_ACCESS_KEY`、`R2_PRIVATE_BUCKET`、`R2_PUBLIC_BUCKET`、`PUBLIC_MEDIA_BASE_URL`、`STORAGE_ENCRYPTION_KEY`（可选，>= 32 字符，用于加密 SQLite 内自定义图床密钥，缺省回落 `SESSION_SECRET`）、`STORAGE_ALLOW_PRIVATE_ENDPOINTS`（可选布尔，默认 `false`，放开私网/回环与 `http:` 端点，但始终拦 `169.254.0.0/16` 与 `fe80::/10`）
