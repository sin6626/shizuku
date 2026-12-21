# Shizuku（雫）串行开发任务清单（TASKS）

> 执行原则：M1–M3（`T01 → T17`）严格单线串行完结，M4（`T18 → T22`）按上线与高定收口阶段逐项验收。
> **UI/UX 与连续动效第一原则门禁**：凡标注 **[UI/UX 门禁]** 的任务，Main 自验后必须严格对照 [DESIGN.md](./DESIGN.md)（Light-only 蓝白纯浅色体系）与 [docs/animation-spec.md](./docs/animation-spec.md) 经过 **`Claude Opus 5.5 (high)` UI/UX 专项打磨 + 复跑实机验证与默认态/hover 态截图目检**，再提交只读 Reviewer（`Claude Opus 5.5 xhigh`）终审。
> 仅在 Reviewer 输出 `VERDICT: PASS` 后勾选 `[x]`，并使用**英文 Conventional Commits**（不加 `Co-Authored-By`）提交并推送。
> **公开仓脱敏铁律**：本文档及仓库内所有配置、脚本与示例严禁写入任何真实私人域名、IP、账号 ID、密钥或本机路径，统一使用 `gallery.example.com` / `media.example.com` 等占位符。

---

## Milestone 1 · 工程基建、后端核心与 R2 双桶闭环（`packages/shared` + `apps/server`）

- [x] **T01 · 初始化 pnpm Monorepo 基建（Node 24/pnpm 12 兼容）、`@shizuku/shared` 公共契约包与静态质量守卫**
  - **交付内容**：
    - 创建 `pnpm-workspace.yaml`（显式配置 pnpm 11/12 规范的 `allowBuilds: { better-sqlite3: true, sharp: true, esbuild: true }`，防止 pnpm 12 拦截原生依赖编译）、根 `package.json`、`tsconfig.base.json`、`.env.example` 与基础 `.github/workflows/ci.yml`（`on.push.branches` 含 `main` 与 `ci/android-*`，并启用 `pull_request`）。
    - 创建 `scripts/check-file-lines.mjs`（`pnpm check:loc`）：校验全仓源码与脚本单文件 `<= 1000` 行，并阻断 `npm`/`npx` 违纪调用。
    - 落地 `packages/shared`：公开/私密严格隔离的 Zod Schema 与 TS 类型（`PublicMediaDTO` 白名单显式包含 `sizeBytes` 且彻底剔除 `note`/`ocrText`/`ocrStatus`/`agentSummary`/`originalKey`/`visibility`/`deletedAt`、`PublicCollectionDTO`、`AdminMediaDTO`、公开检索参数 `q`/`tag`/`cursor`/`limit`、合集/标签/Token/上传/检索/批量操作契约、统一错误结构与常量 `MAX_UPLOAD_BYTES = 25MB`）。
  - **验证门禁**：在 Node 24 + pnpm 12 下 `pnpm install` 退出码 `0` 且 `pnpm ignored-builds` 为空，`pnpm typecheck && pnpm test && pnpm check:loc` 全绿。
  - **对应验收**：`AC-2`, `AC-14`

- [x] **T02 · 搭建 `apps/server` SQLite WAL + Drizzle Schema、FTS5 trigram 与公私隔离中英文检索引擎**
  - **交付内容**：
    - 初始化 `apps/server` 工程，使用 `better-sqlite3 ^12.0.0`（支持 Node 24 ABI 137）建立数据库连接层（开启 `WAL`、`foreign_keys = ON`、`busy_timeout = 5000`、`cache_size = -16000`）。
    - 定义 Drizzle 表结构与幂等迁移：`media`（含 V2 `media_type`/`duration_ms`/`poster_key`/`ingest_source` 预留字段）、`collections`、`collection_media`、`tags`、`media_tags`、`api_tokens`、`sessions`、`uploads`（`id`, `sha256`, `size_bytes`, `mime_type`, `meta_json`, `created_at`, `expires_at` 及索引 `idx_uploads_expires`）及 `media_fts`（`tokenize='trigram'`）。
    - 实现事务内幂等 `rebuildMediaFts` 与双口径中英文检索引擎：
      - 管理员全字段检索：1~2 字走参数化 `LIKE`、3 字+ 走 FTS5 `trigram`（含标点转义），默认排除回收站；
      - 公开只读检索：1~2 字仅 `LIKE` 查公开 `title`/`tags_text`，3 字+ 走 FTS5 列限定 `{title tags_text} : "..."`，**严禁碰及私有 `note`、`ocr_text`、`agent_summary`**。
  - **验证门禁**：SQLite 迁移（含 `uploads` 表）与检索单测全绿（1 字/2 字/3 字+ 中文、英文、标点、多词 AND、回收站隔离，以及公开检索搜私有 `note`/`ocr_text` 关键词返回 0 条的自动化隔离测试）。
  - **对应验收**：`AC-2`, `AC-7`

- [x] **T03 · 实现 R2 私有/公开双桶存储抽象（签名 `ContentLength`、有界缓存与 CORS）、本地 S3 Mock 与幂等 `syncPublicObjects`**
  - **交付内容**：
    - 定义 `StorageAdapter` 接口，实现生产版 `R2StorageAdapter`（AWS SDK v3，预签名 PUT 显式传入 `signableHeaders: new Set(['content-length', 'content-type'])` 强制签入 `content-length <= 25MB` 与 `content-type`；`copyPrivateToPublic` 通过 `MetadataDirective: 'REPLACE'` 将公开桶对象覆写为有界缓存 **`Cache-Control: public, max-age=3600`**）与测试/实机版 `LocalS3MockAdapter`（HTTP HMAC 签名校验 `ContentLength`/`ContentType`、接收超 25MB 立即断流返回 `413`、公私双目录与完整 CORS 响应头含 `OPTIONS` 预检，支持浏览器直传与 `fetch` 复制图片）。
    - 提供生产 R2 双桶 CORS 配置说明与校验契约（私有桶支持站点源 PUT/GET/HEAD；公开桶支持 GET/HEAD 与前端 `fetch` 复制展示图）。
    - 实现单一幂等同步函数 `syncPublicObjects(mediaId)`：按有效公开状态（单图公开或属于任一公开合集且未软删）将 `thumb_key` 与 `display_key` 同步至公开桶或即时清除（原件永留私有桶）；**取消公开时仅在 R2 公开副本删除成功后才将 `public_synced` 置 `0`**，删除失败则保留 `1` 并抛错供重试/每日补偿任务收敛。
  - **验证门禁**：双桶与 CORS 集成单测全绿（断言预签名 URL 的 `X-Amz-SignedHeaders` 同时含 `content-length` 与 `content-type`、公开副本 `Cache-Control: public, max-age=3600`、删除公开副本失败时不将 `public_synced` 误置 `0`、Mock 25MB 断流、`OPTIONS`/CORS 响应头、单图与多合集公私切换、软删除即时回收、重复调用幂等）。
  - **对应验收**：`AC-3`, `AC-6`

- [x] **T04 · 实现管理员 Session 鉴权、分权可吊销 API Token 与权限中间件**
  - **交付内容**：
    - 实现 `crypto.scrypt` 密码校验、轻量防爆破限流、`POST /api/v1/auth/login`、`POST /api/v1/auth/logout`、`GET /api/v1/auth/me`（`HttpOnly; SameSite=Lax` Cookie + SQLite `sessions` 表）。
    - 实现 `GET/POST/DELETE /api/v1/tokens`（严格仅限管理员 Web Session 访问；创建时仅返回一次明文 Token，库内仅存 SHA-256 与脱敏前缀；删除即刻写 `revoked_at` 吊销）。
    - 实现 `requireAuth(scope)` 与 `requireAdminSession` 中间件，保障未登录返回 `401`、`read` Token 调写接口返回 `403`、已吊销 Token 立刻返回 `401`。
  - **验证门禁**：鉴权、作用域越权拦截与即时吊销单测全绿。
  - **对应验收**：`AC-1`, `AC-4`

- [x] **T05 · 实现上传入库安全闭环（`uploads` 会话表、流式 25MB 断流、服务端实算 `sha256`、`sharp ^0.34` 防像素炸弹与 EXIF 纠偏）与 V2 占位路由**
  - **交付内容**：
    - 实现 `POST /api/v1/uploads/init`：参数拦截 `> 25MB` 返回 `413`；`sha256` 命中正常记录复用并合并合集/标签/非空元数据（`deduplicated`）；命中回收站记录自动恢复并合并（`restored`）；新图写入 `uploads` 会话表（记录 `id`, `sha256`, `size_bytes`, `mime_type`, `meta_json`, `expires_at`）并签发绑定 `content-length` 与 `content-type` 的私有桶暂存 Presigned PUT（`upload_required`）。
    - 实现 `POST /api/v1/uploads/complete`：
      - 查 `uploads` 会话表校验 `uploadId` 存在且未过期；
      - 流式读取暂存对象，累计超过 `25MB` **立即断流中止并删除暂存与会话返回 `413`**；
      - 流式同步**实算真实 `sha256`** 并与 `uploads.sha256` 复核（不一致立即清理暂存返回 `400 SHA256_MISMATCH` 防伪造；并发冲突按实算 `sha256` 安全去重合并）；
      - 校验文件魔数 → 进入 `concurrency = 1` 进程内串行队列（`sharp ^0.34.0`，`sharp.concurrency(1)` + 低缓存 + `limitInputPixels: 100_000_000` 防像素炸弹）；
      - 静图强制 **`.rotate()`** 纠正 EXIF 旋转并剥离隐私 EXIF（记录纠正后真实宽高），产出 640w WebP + `<=1920w` WebP + ThumbHash + `#RRGGBB` 主色；
      - GIF 严格 `animated: false, page: 0` **仅取首帧**产出静态 640w WebP 缩略图 + ThumbHash，并保留原 GIF 作为 `display_key`；
      - 落私有桶并删除暂存对象与 `uploads` 会话行 → 事务写 SQLite & FTS5 → 按需调 `syncPublicObjects`。
    - 预留 `POST /api/v1/ingest/url` 返回 `501 Not Implemented`。
  - **验证门禁**：集成测试覆盖 `uploads` 会话过期/复用/清理、静图/GIF 首帧静态缩略图/EXIF 旋转图尺寸纠偏/超 25MB 流式断流/伪造 `sha256` 拒绝/像素炸弹拦截/伪造扩展名/去重/回收站复原/并发串行队列。
  - **对应验收**：`AC-5`, `AC-6`

- [x] **T06 · 实现私密图库管理 API、外部 Agent 协作 API、合集/标签管理与每日定时清理补偿任务**
  - **交付内容**：
    - 实现 `GET /api/v1/media`（多维筛选 + `unorganized=true` + `trash` 模式 + cursor 分页 + 短时效缩略图签名）、`GET /api/v1/media/:id`（含原图签名）、`PATCH /api/v1/media/:id`、`PATCH /api/v1/media/:id/ocr`、`POST /api/v1/media/batch`、`DELETE /api/v1/media/:id`（软删 & `?permanent=true` 彻底删）、`POST /api/v1/media/:id/restore`。
    - 实现 `GET/POST/PATCH/DELETE /api/v1/collections` 与 `GET /api/v1/tags`，合集可见性变更或删除时完整重算关联媒体 `syncPublicObjects`。
    - 实现每日定时清理与补偿任务（支持测试注入时钟）：① 物理清除超 30 天回收站记录与 R2 私有/公开桶全部对象；② 清理过期 `uploads` 会话行及其对应的 R2 `staging/<uploadId>` 孤儿暂存对象；③ 重扫补偿「`public_synced = 1` 但实际不再满足 `effectivePublic`」的脏记录并收敛公开状态。
  - **验证门禁**：Agent API 筛选分页、批量操作、合集联动与三项每日清理/补偿任务测试全绿。
  - **对应验收**：`AC-3`, `AC-4`, `AC-5`, `AC-7`

- [x] **T07 · 实现公开只读与检索隔离 API、动态 OpenGraph 注入、生产 4 路由 SPA 壳与服务端启动入口**
  - **交付内容**：
    - 实现 `GET /api/health`、`GET /api/v1/public/collections`（返回公开合集名、`slug`、简介、封面与公开图数，供公开顶栏流动合集胶囊使用）、`GET /api/v1/public/wall`（支持 `q`/`tag`/`cursor`/`limit`）、`GET /api/v1/public/collections/:slug`（补齐 `q`/`tag`/`cursor`/`limit` 分页与检索）、`GET /api/v1/public/media/:id`；所有公开检索**严格只查公开 `title`/`tags_text`，严禁触及私有 `note`/`ocr_text`/`agent_summary`**，响应强制走含 `sizeBytes` 的 `PublicMediaDTO` 白名单脱敏，私密或不存在一律 `404`。
    - 实现静态资源托管、动态 OG 注入与生产路由壳：
      - `/`、`/c/:slug`、`/m/:id` 注入转义后的 `og:title` / `og:description` / `og:image` / `og:url`（私密或不存在返回真实 `404` 且零泄密）；
      - 生产/直连模式下对 4 条私库路由（`/login`、`/library`、`/library/collections/:slug`、`/library/settings`）返回不含任何私密数据的 SPA HTML 壳（`HTTP 200`）；
      - 其他未知路径一律返回真实 `HTTP 404`；
      - **无 `apps/web/dist/index.html` 时统一使用内置最小安全 Fallback HTML 壳**确保纯后端测试与独立启动不崩。
    - 完善服务入口、优雅退出（SIGTERM/SIGINT 关闭 SQLite）及 `4180`（开发）/ `4190`（验证）端口隔离配置。
  - **验证门禁**：公开脱敏单测（含 `sizeBytes`）+ 公开墙与公开合集 `q`/`tag` 检索隐私隔离单测 + 动态 OG（含无 `dist/index.html` Fallback 与私密 404）及 4 条私库路由 `200`/未知路径 `404` 集成测试 + M1 全量 `pnpm typecheck && pnpm test && pnpm check:loc` 全绿。
  - **对应验收**：`AC-1`, `AC-2`, `AC-7`, `AC-8`, `AC-14`

---

## Milestone 2 · Web 蓝白公开图墙、私密管理端与实机验证闭环（`apps/web` + `.claude/skills/verify/`）

- [x] **T08 · 初始化 `apps/web` 蓝白纯浅色设计系统、7 路由骨架、代理闭环与 `.claude/skills/verify/` 实机冒烟 [UI/UX 门禁]**
  - **交付内容**：
    - 搭建 React + Vite + Tailwind CSS v4 + Motion + React Router 工程，接入 `assets/icon/`（`favicon-32.png`、`apple-touch-icon.png`、`icon-light.svg`、`icon-monochrome.svg`）。
    - 100% 落地 [DESIGN.md](./DESIGN.md) 蓝白纯浅色令牌（`#FFFFFF`/`#F5F5F7`/`#1D4ED8`/`#181818`/`#6A6A6A`、`Geist` + CJK 回退、`4px` 栅格、1.5× 留白、`16px`/`12px` 缝隙、`12px` 圆角、`1.5px` 线性图标 `24×24` 框内 `18px` 图形、零渐变、零暗色、零框套框）与 [docs/animation-spec.md](./docs/animation-spec.md) 动效原语（`cubic-bezier(0.32, 0.72, 0, 1)`、桌面 2/3 时长、断点静态切换零过渡、`prefers-reduced-motion` 150ms 淡入淡出）。
    - 完整声明 7 条前端路由骨架：`/`、`/c/:slug`、`/m/:id`、`/login`、`/library`、`/library/collections/:slug`、`/library/settings`；实现统一请求封装（开发态接口日志）。
    - 配置 Vite（`4181`/`4191`）反向代理 `/api` 与 `/_mock-s3` 至后端端口（`4180`/`4190`）；验证体系明确对动态 OG（`AC-8`）与私密路由 `404`（`AC-1`）直连服务端 `127.0.0.1:4190` 验证，防止 Vite SPA fallback 掩盖真实状态码。
    - **首条 UI 任务同步落地 `.claude/skills/verify/scripts/`**：`launch.sh`、`doctor.sh`、`cleanup.sh`、`verify-interactions.mjs` 单入口（支持 `--suite smoke|all|<domain>`、literal config 注入与 `finally` 自动 `task.finish({ keep: [] })`）与 `verify-public-wall.mjs` 冒烟，并在独立端口 `4190/4191` 跑通 `Launch → Doctor → 1 drive (smoke) → Cleanup`（证据落 `/tmp/shizuku-verify-$RUN_ID/evidence/`）。
  - **UI/UX 专项门禁**：经 **`Claude Opus 5.5 (high)` UI/UX 专项打磨**蓝白纯浅色令牌、字体层级与首屏观感 → 复跑 `4190/4191` 实机冒烟并目检默认态 + hover 态截图 → 进入只读 Reviewer 终审。
  - **对应验收**：`AC-9`, `AC-11`, `AC-14`

- [x] **T09 · 实现公开图墙（`/`、`/c/:slug`）`64px` 极简顶栏、4 列原比例纯图片瀑布流、公开搜索与 ThumbHash/GIF [UI/UX 门禁]**
  - **交付内容**：
    - 实现 `64px` 净白极简顶栏（左方案 M 浅色标 + `Shizuku`、居中来自 `GET /api/v1/public/collections` 的流动合集胶囊切换、右搜索图标展开公开 `q`/`tag` 检索 +「进入私库」入口），`/c/:slug` 接入 `GET /api/v1/public/collections/:slug` 的 `q`/`tag`/`cursor`/`limit` 分页与检索。
    - 实现响应式纯图片瀑布流（`≥1280px` 4 列/超宽 5 列、`768–1279px` 3 列、`<768px` 2 列；桌面 `16px`/移动 `12px` 缝隙、`12px` 圆角；断点静态切换零过渡）：**严禁插入任何文字介绍卡**；每张图按原图比例渲染零裁切；纯白底图加极轻 `inset 0 0 0 1px rgba(24,24,24,0.08)` 发丝线。
    - 实现 ThumbHash 平滑渐进显图（零转圈骨架）、GIF 首帧静置 + 清晰高对比 `GIF` 角标（悬停流畅播放原 GIF）、克制 404/空态页。
    - 补全 `verify-public-wall.mjs` 覆盖 `/`、`/c/:slug`、合集胶囊与公开检索、`127.0.0.1:4190` 动态 OG 与私密 `404` 实测、双视口无破图检查。
  - **UI/UX 专项门禁**：经 **`Claude Opus 5.5 (high)` UI/UX 专项打磨**顶栏留白、流动合集胶囊曲线、瀑布流纯图呼吸感、发丝线与 `390×844` 窄屏观感 → 复跑实机验证并目检默认态 + hover 态双视口截图 → 进入只读 Reviewer 终审。
  - **对应验收**：`AC-1`, `AC-8`, `AC-9`, `AC-11`

- [x] **T10 · 实现公开态 Continuity FLIP 全屏灯箱与单图公开分享页（`/m/:id`） [UI/UX 门禁]**
  - **交付内容**：
    - 基于 Motion / View Transitions 实现列表卡片到全屏灯箱的 Continuity FLIP 展开与收起（`cubic-bezier(0.32, 0.72, 0, 1)`，桌面 2/3 时长 `300–460ms`，首尾帧 `0px` 跳变，中途输入立刻接管不锁死，开启 `prefers-reduced-motion` 降级 `150ms` 淡入淡出）。
    - 专注落地**公开访客态灯箱与 `/m/:id` 信息栏**（不依赖 `/login` 与编辑接口）：左侧 `#F5F5F7` 呼吸舞台完整呈现原图（左上角 `#FFFFFF` 药丸返回、右上角计数与 `Esc` 提示）；右侧 `340px` `#FFFFFF` 纯白实底信息栏展示标题、分辨率/格式/`sizeBytes` 大小、经 CORS `fetch` 一键复制高清展示图、复制公开链接与非空公开 `tags`/`source_url`，并**预留管理员动作插槽（供 T12 接入）**。
    - 支持滚轮/双指缩放拖拽、下拉 `1:1` 跟手关闭（缩至 `0.82`）、键盘 `←`/`→` 切图、`Esc`/点击背景关闭归还焦点且 `scrollY` 零跳动、GIF 自动流畅播放。
    - 扩展 `verify-public-wall.mjs` 验证灯箱 0px 跳变、中途按 `Esc` 打断、键盘切图、CORS 复制图片、焦点归还与零跳滚。
  - **UI/UX 专项门禁**：经 **`Claude Opus 5.5 (high)` UI/UX 专项打磨** FLIP 曲线、舞台留白、`340px` 信息栏排版与窄屏布局 → 复跑实机验证并目检灯箱截图 → 进入只读 Reviewer 终审。
  - **对应验收**：`AC-3`, `AC-9`, `AC-11`

- [x] **T11 · 实现极简纯白登录页（`/login`）、私人收图库（`/library`）、拖拽/粘贴上传与中文 OCR 检索 [UI/UX 门禁]**
  - **交付内容**：
    - 实现 `/login` 极简纯白居中登录表单（方案 M 浅色标 + `Shizuku` + 管理口令 + 深钴蓝 `#1D4ED8`「进入私人图库」+「返回公开图墙」文字链）。
    - 实现 `/library` 私人收图库骨架（与 `DESIGN.md` 完全一致）：左侧 `232px` `#F5F5F7` 浅灰无框侧栏（品牌标、`+ 上传图片` 深钴蓝按钮、全部收藏 / 未整理 / 已公开 / 回收站导航、合集清单、底部「设置与 API Token」与「查看公开图墙」；`768–1279px` 收起为 `#FFFFFF` 纯白实底抽屉）+ 右侧 `#FFFFFF` 主画布（`64px` 顶栏：`⌘K` 全文/OCR 搜索框 +「全部 / 仅私密 / 已公开」流动胶囊 + 筛选菜单；4 列原比例瀑布流）。
    - 已公开图片左上角展示 `#FFFFFF` 纯白蓝点药丸「已公开」；右上角次要操作默认隐藏，Hover/Focus 按意图浮出；桌面多级菜单具备打开/关闭延迟、安全三角形（Safe Triangle）与子项 `25ms` 错峰；所有展开面板严格 `#FFFFFF` 纯实底不透字，点空白/`Esc` 关闭零跳滚。
    - 实现拖拽文件、选图与全局 `Ctrl+V` 粘贴上传队列（端侧算 SHA-256 → `uploads/init` → R2 Presigned PUT 直传 → `uploads/complete`，反馈去重/复原/25MB 拦截）；**遇到 HEIC/HEIF 文件且当前浏览器不支持原生解码时，不静默失败，给出清晰温和提示建议经 Android 端收图（硬件转码）或先转码再上传**；实现实时 1~2 字及 3 字+ 中文 OCR 检索。
    - 落地 `verify-private-admin.mjs`（覆盖 `4190` 未登录权限与 404 隔离、公开墙与公开合集 `q` 搜私密 `note`/`ocr_text` 零命中、公开脱敏、上传去重、1/2/4 字中文检索）。
  - **UI/UX 专项门禁**：经 **`Claude Opus 5.5 (high)` UI/UX 专项打磨** `232px` 浅灰侧栏、`⌘K` 搜索条、次要操作 Hover 浮出、实底菜单对比度与安全三角形手感 → 复跑实机验证并目检默认态 + hover 态截图 → 进入只读 Reviewer 终审。
  - **对应验收**：`AC-1`, `AC-2`, `AC-5`, `AC-7`, `AC-10`, `AC-11`

- [x] **T12 · 实现私库合集页（`/library/collections/:slug`）、设置与 API Token 页（`/library/settings`）、灯箱管理员态插槽、多选底栏与回收站 [UI/UX 门禁]**
  - **交付内容**：
    - 接入 T10 灯箱预留的**管理员态动作插槽**：在右侧 `340px` `#FFFFFF` 实底信息栏实现「公开展出」开关、标题/标签/合集/私密 `note` 编辑、端侧 OCR 只读查看与按需校对、私有无损原图签名下载与移入回收站。
    - 实现多选模式与底部 `#FFFFFF` 纯白实底浮动操作条（批量归集合集、打标、切换公开/私密、移入回收站）。
    - 实现 `/library/collections/:slug`（合集元数据编辑、排序、公开切换与公开链接复制、图片管理）、回收站视图（一键恢复 / 二次确认彻底删除）、`/library/settings`（API Token 一次性创建复制、作用域展示、即时吊销与退出登录）。
    - 扩展 `verify-private-admin.mjs` 与 `overlays` 套件：覆盖公私切换 R2 副本同步/回收、批量刷新持久化、回收站恢复与彻底删除、Token 吊销即刻 `401`、全部实底浮层滚底不透字、菜单 25ms 错峰与安全三角形、点击空白/`Esc` 关闭零跳滚及 `prefers-reduced-motion` 150ms 降级。
  - **UI/UX 专项门禁**：经 **`Claude Opus 5.5 (high)` UI/UX 专项打磨**灯箱管理员态编辑区、浮动多选条、合集详情页、回收站与 `/library/settings` 蓝白纯浅色视觉一致性 → 复跑实机验证并目检截图 → 进入只读 Reviewer 终审。
  - **对应验收**：`AC-1`, `AC-3`, `AC-4`, `AC-5`, `AC-10`, `AC-11`

---

## Milestone 3 · Android 原生 App（`apps/android`）与前置 GitHub Actions CI/Release

> **M3 CI 实跑分支约定**：因本机无 JDK / Android SDK，Android 任务（`T13–T16`）在完成本地编码后允许推送至临时分支（如 `ci/android-t13`）触发 GitHub Actions CI（`ci.yml` 的 `on.push.branches` 包含 `main` 与 `ci/android-*`，并启用 `pull_request`）实跑单测、Lint、构建与 Roborazzi 截图测试；待 CI 全绿、下载 PNG 截图 Artifact 完成 UI/UX 打磨且只读 Reviewer 输出 `VERDICT: PASS` 后，再合并回 `main`、勾选 `[x]` 并清理临时分支。

- [x] **T13 · 搭建 `apps/android` Kotlin + Compose 蓝白骨架、API/离线队列、Roborazzi 截图基建并前置接入 Android CI**
  - **交付内容**：
    - 创建 Gradle Kotlin DSL 工程（`gradle/libs.versions.toml`、Gradle Wrapper、`minSdk 28`、`targetSdk 35`、`compileSdk 35`、R8 瘦身配置），集成 `assets/icon/android-background.svg` 与 `android-foreground.svg` 为 Adaptive Icon。
    - 配置条件签名规则：仅当签名 Secrets（`ANDROID_KEYSTORE_BASE64` 等）全部完整时才绑定 `signingConfig`，否则自动降级产出 unsigned APK 而不让构建失败。
    - 引入纯 JVM Compose 截图测试基建（**Robolectric + Roborazzi**，无需模拟器），支持在 CI 中渲染 Compose 界面为真实 PNG 并作为 Artifact 上传供视觉打磨与 Reviewer 目检。
    - **前置接入 `.github/workflows/ci.yml` Android Job**：`on.push.branches` 覆盖 `main` 与 `ci/android-*` 并启用 `pull_request`，配置 JDK 17 + `gradle/actions/setup-gradle`，实跑 `./gradlew testDebugUnitTest lintDebug assembleDebug` 及 Roborazzi 截图任务并上传 PNG Artifact。
    - 实现蓝白纯浅色 Material 3 主题（映射 `DESIGN.md` `#FFFFFF` / `#F5F5F7` / `#1D4ED8` / `#181818` / `#6A6A6A`、1.5px 线性图标）、服务端地址与 Bearer Token 安全持久化（DataStore）、OkHttp + Kotlinx Serialization API 客户端（含 SHA-256 与带精确 `Content-Length` 的 R2 Presigned PUT 直传）。
    - 设计 `IngestRequest` 密封类（实现 `LocalImages`，预留 `RemoteUrl` 分支）与 Room + `WorkManager` 持久化后台上传队列（断网自动重试、退避策略与状态观测）。
  - **验证门禁**：推送临时分支 `ci/android-t13` 触发 GitHub Actions Android CI 实跑 `testDebugUnitTest lintDebug assembleDebug` 与 Roborazzi 冒烟全绿（核心单测覆盖 API 契约、Token 鉴权头、去重/复原分支与 `IngestRequest` 映射）。
  - **对应验收**：`AC-12`, `AC-13`, `AC-14`

- [x] **T14 · 实现 Android Share Intent 蓝白半屏秒收面板、HEIC 硬件转码与 ML Kit 离线 OCR 降级 [UI/UX 门禁]**
  - **交付内容**：
    - 在 `AndroidManifest.xml` 注册 `ACTION_SEND` 与 `ACTION_SEND_MULTIPLE`（`mimeType="image/*"`），解析单/多图 URI 并从 `EXTRA_TEXT` 自动提取来源 URL。
    - 实现 Transparent Activity + 圆角 `28dp` `#FFFFFF` 纯白实底半屏 `ModalBottomSheet`（缩略图、尺寸与「端侧 OCR 已识别 N 字」微标、默认私密提示与开关、合集胶囊点选、标签/来源链接/备注输入、底部深钴蓝 `#1D4ED8`「存入 Shizuku」主按钮），点击后 `<= 100ms` 关闭并交由 `WorkManager` 后台执行。
    - 在后台 Worker 集成 Android `ImageDecoder`（API 28+）将 HEIC/HEIF 硬件转码为高质量 WebP/JPEG，并集成 `play-services-mlkit-text-recognition-chinese`（unbundled 动态模块）离线识别中英文（GIF 取首帧），动态模块未就绪时不阻塞入库并标记 `ocr_status = 'pending'`。
    - 编写 **Robolectric + Roborazzi** Compose 截图测试，为 Share Sheet（含缩略图、OCR 微标、合集胶囊与深钴蓝主按钮）产出真实 PNG 并上传为 CI Artifact。
  - **UI/UX 专项门禁**：推送 `ci/android-t14` 跑通单测、Lint 与 Roborazzi 截图 → 下载 CI PNG Artifact 经 **`Claude Opus 5.5 (high)` UI/UX 专项打磨**圆角 `28dp` 纯白实底 Share Sheet 排版、OCR 微标、触控热区与连续动效 → 复跑 CI 产出新版截图并交付只读 Reviewer（`Claude Opus 5.5 xhigh`）下载目检终审。
  - **对应验收**：`AC-12`

- [x] **T15 · 实现 Android 蓝白 2 列瀑布流、底部单手悬浮胶囊、`SharedTransitionLayout` 看图与 `FileProvider` 无污染转发 [UI/UX 门禁]**
  - **交付内容**：
    - 实现 Jetpack Compose 蓝白纯浅色主图库：顶部极简 `Shizuku` + 搜索图标，中间 2 列无裁切原比例瀑布流（`12dp` 缝隙、`12dp` 圆角、Coil 3 + GIF + ThumbHash 占位、`Modifier.animateItem`），底部单手悬浮 `#FFFFFF` 纯白实底胶囊导航（`图库` / `合集` / 深钴蓝 `#1D4ED8` 圆形 `+` 收图按钮），支持 1~2 字与 3 字+ OCR 检索与长按多选。
    - 实现 `SharedTransitionLayout` + Predictive Back 共享元素全屏看图（双指缩放、下拉跟手关闭、左右切图、编辑备注与标签、公开开关、复制公开链接与设置页）。
    - 实现 `FileProvider` 临时私有缓存下载原图并调起系统 `ACTION_SEND` 一键转发给微信/QQ 好友，严格不写入系统相册（MediaStore），并自动清理过期临时分享缓存。
    - 编写 **Robolectric + Roborazzi** Compose 截图测试，为主图库 2 列瀑布流（含底部单手悬浮纯白胶囊）与全屏看图页产出真实 PNG 并上传为 CI Artifact。
  - **UI/UX 专项门禁**：推送 `ci/android-t15` 跑通单测、Lint 与 Roborazzi 截图 → 下载 CI PNG Artifact 经 **`Claude Opus 5.5 (high)` UI/UX 专项打磨**蓝白瀑布流质感、底部单手悬浮胶囊、看图页与设置页体验 → 复跑 CI 产出新版截图并交付只读 Reviewer（`Claude Opus 5.5 xhigh`）下载目检终审。
  - **对应验收**：`AC-13`

- [x] **T16 · 完善 GitHub Actions Android Release APK 自动发布与 R8 体积报告流水线**
  - **交付内容**：
    - 创建 `.github/workflows/android-release.yml`：支持 `v*` Tag 与手动触发，使用 JDK 17 + `gradle/actions/setup-gradle` 执行单测、Lint、R8 瘦身 Release 构建并输出 APK 包体大小摘要；当签名 Secrets 全部完整时自动签名并发布至 GitHub Release，缺失 Secrets 时安全降级产出 unsigned Release Artifact 不失败，严禁仓库内残留任何硬编码密钥或本机路径。
    - 校验 ProGuard / R8 混淆规则覆盖实际使用的 **`OkHttp`、`kotlinx.serialization`、`Room`、`Coil 3` 与 `ML Kit` 动态模块**（不引入未选用框架规则），确保 Release APK 可无崩溃运行。
  - **验证门禁**：推送 `ci/android-t16` 验证 Release 工作流 YAML、R8 规则与条件签名构建通过 CI，单文件与脱敏守卫通过。
  - **对应验收**：`AC-13`, `AC-14`

---

## Milestone 收官 · 全量双视口实机扫雷与防线固化

- [x] **T17 · 全量双视口实机扫雷（5 张功能卡）+ 生产壳直连验证 + 同步更新 `Agent.md` 防线表与文档 [UI/UX 复核门禁]**
  - **交付内容**：
    - 在隔离端口 `4190/4191` 运行完整实机验证 `scripts/verify-interactions.mjs --suite all`（完整覆盖 5 张功能验证卡、桌面 `1440×900` 与移动 `390×844` 双视口、默认态 + hover 态截图、直连 `4190` 动态 OG 与私密 `404`、公开墙与公开合集 `q`/`tag` 检索隐私隔离、R2 双桶同步与有界缓存/CORS 复制图片、中英文检索、蓝白 `#FFFFFF` 实底浮层不透字、Continuity 连续动效与 `prefers-reduced-motion` 150ms 降级、零横向溢出与 `0` 控制台/网络报错）。
    - 执行 `pnpm build` 后追加直连服务端 `127.0.0.1:4190` 的 `curl` 生产模式路由断言：验证 `/`、`/c/:slug`、`/m/:id`（动态 OG 与私密 `404`）、4 条私库路由 `/login`、`/library`、`/library/collections/:slug`、`/library/settings`（`HTTP 200` 且零私密数据）以及未知路径（真实 `HTTP 404`）。
    - 对全部留存截图执行视觉终检（严查零暗色/零渐变/零框套框/零瀑布流文字卡/原图零裁切）；如发现任何 UI/UX 瑕疵，触发 **`Claude Opus 5.5 (high)` 专项精修**并复跑全量实机验证与截图目检。
    - 运行全仓 `pnpm typecheck && pnpm test && pnpm build && pnpm check:loc`，复查公开仓库零私人路径/隐私配置泄露。
    - 同步更新 `Agent.md` 第 6 节 `Structural Invariants & Enforcers` 防线表（更新状态、落地执行器路径及新增防线）与 `README.md`，汇总 `AC-1..AC-14` 达成表，交付 Advisor `(d)` 全局终审并等待项目所有者放行 M4 上线。
  - **对应验收**：`AC-1..AC-14`

---

## Milestone 4 · 生产上线、外部 AI Agent 找图闭环与 Android 高定收口

- [x] **T18 · 完成 Cloudflare R2 双桶、双桶 CORS、公开媒体域与站点 DNS 配置**
  - **交付内容**：
    - 在 Cloudflare R2 创建私有桶（`shizuku-private`，严格禁公开读，仅允许站点源 `https://gallery.example.com` 发起 `PUT`/`GET`/`HEAD` CORS 预签名直传与读取）与公开桶（`shizuku-public`，绑定公开媒体域名 `https://media.example.com`，允许站点源 `GET`/`HEAD` CORS 供灯箱 `fetch` 一键复制高清展示图）。
    - 签发最小权限双桶 R2 API Token，仅授权对应私有桶与公开桶对象读写。
    - 配置主站域名 `gallery.example.com` 指向生产 VPS 的 DNS A 记录。
  - **验证门禁**：双桶隔离、公开媒体域 TLS 访问与站点 DNS 解析校验通过。

- [x] **T19 · 完成 Docker 容器化、VPS 部署与 HTTPS 反代线上验收**
  - **交付内容**：
    - 落地生产多阶段 `Dockerfile`（`node:22-bookworm-slim` + Corepack `pnpm@12.6.0` + 生产依赖裁剪 + 非 root `node` 用户 + 内置 `/api/health` `HEALTHCHECK`）、`.dockerignore` 与 `docker-compose.prod.yml`（绑定 `127.0.0.1:4180:4180`、`mem_limit: 512m`、`./data:/app/data` 持久化卷）。
    - 落地基于 `better-sqlite3` 在线 `.backup()` API 的 WAL 安全备份脚本 `scripts/backup-sqlite.mjs`（默认保留 14 天自动轮转、`pnpm backup:db` 与单测），并在 VPS 配置定时任务按日备份，严禁使用 `cp` 拷贝运行中 SQLite。
    - 在目标 2GB VPS 上以独立单容器部署启动，前置 OpenResty / Nginx 开启 `https://gallery.example.com` HTTPS 反向代理至 `127.0.0.1:4180`（不触碰宿主机其他服务），完成线上 `/api/health`、登录鉴权、R2 预签名上传、公开图墙与动态 OG 卡片实测验收。
  - **验证门禁**：本地 `pnpm typecheck && pnpm test && pnpm build && pnpm check:loc` 全绿，且生产域名 `https://gallery.example.com` 端到端健康检查、上传、公私切换与 WAL 在线备份验证通过。

- [x] **T20 · 打通外部 AI Agent 只读 Token 找图闭环**
  - **交付内容**：
    - 在生产私库 `/library/settings` 为外部 AI Agent 签发最小权限 `read` 作用域 Bearer API Token。
    - 联调外部 AI Agent 通过 `GET /api/v1/media`（含中英文关键词/OCR 检索、标签/合集筛选、分页与短时效缩略图签名）完成端到端自主找图闭环。
    - 验证 `read` Token 调用写接口被严格拦截返回 `403`，以及吊销后即刻返回 `401`。
  - **验证门禁**：外部 AI Agent 基于线上 `https://gallery.example.com` 实测找图命中预期图片，权限隔离与吊销行为全部符合契约。

- [x] **T21 · Android 同步 Web 新版「蓝白显色」高定视觉与 CI Roborazzi 过审 [UI/UX 门禁]**
  - **交付内容**：
    - 对照 [DESIGN.md](./DESIGN.md) 第三部分「蓝白显色」体系，同步更新 `apps/android` Material 3 色彩令牌（`#FFFFFF` / `#F2F7FC` / `#0A53BE`）、图片加载显色过渡、2 列纯图瀑布流发丝线、Share Sheet 与底部单手悬浮胶囊视觉质感。
    - 更新并复跑 Robolectric + Roborazzi 截图测试，上传真实 PNG Artifact。
  - **UI/UX 专项门禁**：推送临时分支跑通 Android CI 单测、Lint 与 Roborazzi 截图 → 下载 PNG Artifact 经 **`Claude Opus 5.5 (high)` UI/UX 专项打磨** → 复跑 CI 并交付只读 Reviewer（`Claude Opus 5.5 xhigh`）终审。

- [x] **T22 · 完成 Android Release 签名配置与 `v0.1.0` APK 发布**
  - **交付内容**：
    - 在 GitHub 仓库 Secrets 配置完整 4 项 Android Keystore 签名凭证（`ANDROID_KEYSTORE_BASE64`、`ANDROID_KEYSTORE_PASSWORD`、`ANDROID_KEY_ALIAS`、`ANDROID_KEY_PASSWORD`）。
    - 推送 `v0.1.0` Tag 触发 `.github/workflows/android-release.yml`，产出已签名 R8 瘦身 Release APK 与 `SHA256SUMS.txt` 并发布至 GitHub Release。
    - 真机安装签名版 APK，配置 `https://gallery.example.com` 与 `write` API Token，实测系统分享 1 秒收图、HEIC 硬件转码、离线中文 OCR 与 `FileProvider` 无污染转发闭环。
  - **验证门禁**：GitHub Release 产出可校验 SHA-256 的正式签名 `v0.1.0` APK，且真机全链路联调通过。

---

## Milestone 5 · 图床状态卡与多 S3 兼容图床热切换

- [x] **T23 · 实现多图床后端闭环（Shared 契约、幂等迁移、AES-256-GCM 密钥盒、SSRF 双重防线、`StorageRouter` 重构、7 步真实探针、7 个仅管理员接口与 Fake S3）**
  - **交付内容**：
    - `packages/shared/src/storage.ts` 与 `errors.ts`：定义严格 `.strict()` 脱敏 `StorageProfileDTO`、`Create/Update/Test` Schema 及 `STORAGE_TEST_FAILED` / `STORAGE_UNAVAILABLE` 错误码。
    - `apps/server/src/db/migrate.ts` & `schema.ts`：新增 `storage_profiles` 表（含 `is_active = 1` 唯一部分索引）、`media.storage_profile_id` 与 `uploads.storage_profile_id` 可空外键列及部分索引（老库升级零数据改动）。
    - `apps/server/src/storage/secret-box.ts` & `endpoint-guard.ts`：AES-256-GCM + HKDF 密钥盒（`STORAGE_ENCRYPTION_KEY` 优先、回退 `SESSION_SECRET` 自动重加密、AAD 绑 id）与静态 + 建连 `lookup` 钩子双重 SSRF 防线。
    - `apps/server/src/storage/registry.ts`：全仓业务从 `StorageAdapter` 编译期强制切换为 `StorageRouter`，覆盖媒体、上传两段式会话、公开墙/合集封面、同步与每日清理。
    - `apps/server/src/storage/probe.ts`、`profiles.ts`、`profile-routes.ts`、`r2.ts`（`forcePathStyle` + `requestHandler`）：7 步真实探针与 7 个 `/api/v1/storage/*` 仅管理员 Session 接口。
    - `scripts/fake-s3.mjs` 与 `.claude/skills/verify/scripts/` 接线（端口 `4192` 启停探活 + `verify-prod-shell.sh` 401/403 curl 断言）及全套文档同步。
  - **验证门禁**：`pnpm typecheck && pnpm test && pnpm build && pnpm check:loc` 与 `verify-prod-shell.sh` 全绿（含老库升级、零断链多图床回归、防 SSRF 与脱敏集成测试）。
  - **对应验收**：`AC-15`

- [x] **T24 · 实现 Web `/library/settings` 图床状态卡、图床列表与新增/编辑弹窗 + `verify-storage.mjs` [UI/UX 门禁]**
  - **交付内容**：
    - 在 `/library/settings` API Token 上方新增「图床」面板（`StoragePanel`、`StorageProfileDialog`、`StorageTestReport`、`storage-copy.ts`、`storage-settings.css`），补齐 `api.ts` 客户端方法与 `sanitizeLoggedBody` 打码。
    - 接入 `.claude/skills/verify/scripts/verify-storage.mjs` 至 `verify-interactions.mjs --suite all`，在桌面 `1440×900` 与移动 `390×844` 验证完整新增、测试、切换、上传、双图床并存加载与删除拦截。
  - **UI/UX 专项门禁**：经 `Claude Opus 5.5 (high)` 打磨并复跑实机验证与默认态 + hover 态截图目检，随后交付只读 Reviewer 终审。
  - **对应验收**：`AC-11`, `AC-15`

---

## Milestone 6 · Android v0.1.4 剪贴板图片粘贴收图（`apps/android`）

> **串行与 CI 节奏约定（sin-workflow Track 2）**：
> - 本里程碑仅改 `apps/android/` 及关联 CI/文档，严禁修改 `apps/web/`、`apps/server/` 与 `packages/shared/` 业务代码。
> - 规划文档（`.workflow/config.md`、`.gitignore`、`PRD.md`、`TASKS.md`、`Agent.md`）先单独提交，再动业务代码；从 `T25` 到 `T28` 严格单线串行推进，同一时刻仅一个写手（`[Main]` 或 `[UI]`）修改工作区。
> - 本地始终在 `main` 分支提交（不建本地分支或 worktree，零额外磁盘占用）。本机未安装 JDK 与 Android SDK，每次需要跑 Android 单测、Lint、R8 构建与 Roborazzi 截图验证时，执行 `git push --force-with-lease origin HEAD:refs/heads/ci/android-v014` 触发 GitHub Actions `CI`（`android` Job，同 ref 旧 run 自动取消）。
> - CI 失败后严格遵守「已有提交不改写历史」原则，以新增小步修复提交继续推进并再次推送 `ci/android-v014`。只有 CI 全绿且 Reviewer 输出 `VERDICT: PASS` 的 `HEAD` 才快进推送 `git push origin main`。里程碑收口后执行 `git push origin --delete ci/android-v014` 清理远端临时分支。
> - 从 CI 下载的 Roborazzi PNG 与 APK Artifact 统一落 `/tmp`，严禁落入仓库；未经 Sin 明确放行，严禁打 `v0.1.4` Tag 触发正式发布。

- [x] **T25** `[Main]` 补齐 `ShareIngestActivity` 特征测试、抽离共享收图状态机 `LocalImageIngestSession` 并重构 `ShareIngestActivity`
  - **范围**：`apps/android/app/src/test/java/app/shizuku/gallery/ui/share/ShareIngestActivityTest.kt`（新）、`apps/android/app/src/main/java/app/shizuku/gallery/ui/share/LocalImageIngestSession.kt`（新）、`apps/android/app/src/main/java/app/shizuku/gallery/ui/share/ShareIngestActivity.kt`、`apps/android/app/src/main/java/app/shizuku/gallery/core/share/StagedIngestStorage.kt`（新增向后兼容的可选 `fallbackMimeType` 参数与边界解码校验辅助）、`apps/android/app/src/test/java/app/shizuku/gallery/ui/share/LocalImageIngestSessionTest.kt`（新）。
  - **交付内容**：
    - **第一步（特征测试先行）**：在重构前先新增 `ShareIngestActivityTest`（Robolectric），覆盖 `ACTION_SEND` 带图出现面板并落盘、无图直接 `finish`、未提交销毁清空暂存、`onNewIntent` 换图清理旧暂存；先推 `ci/android-v014` 跑绿确立基线，再实施抽离。
    - **第二步（抽离 `LocalImageIngestSession`）**：统一承载初始预览态构建、并发拉取合集、前台经 `StagedIngestStorage.stageFromUri` 立即落盘、预览 OCR 识别与降级、合集新建回调同步、`<= 100ms` 提交入队（`UploadQueueRepository.enqueue`）与未提交暂存清理；支持按来源区分 `SecurityException` 落盘失败提示（系统分享保留「回到原来的 App 再分享一次」，剪贴板来源使用「回到原来的 App 再复制一次」）。
    - **互斥终态与生命周期契约**：每次打开新建独立会话实例并带独立子 `Job`；仅接收 `applicationContext` / `ContentResolver`（严禁持有 `Activity` 引用）；互斥终态严格二选一（`Committed` / `Cancelled`），提交后任何路径不再删文件；`dismiss` 先取消子 `Job` 再删未提交文件；会话存活期间重复 `start` 为空操作（防连点与二次系统提示）。
    - 重构 `ShareIngestActivity` 为薄宿主壳，保持 `taskAffinity=""`、`excludeFromRecents="true"`、`onNewIntent`、`ShareIntentParser` 解析与退出无闪烁动画不变。
  - **验收**：`ShareIngestActivityTest` 先绿且重构后仍全绿；`LocalImageIngestSessionTest` 覆盖落盘、OCR 预览与 `pending` 降级、合集预选与新建同步、互斥终态（提交后再调 `dismiss` 不删文件、取消先停子 `Job` 再删文件、存活时重复 `start` 为空操作）、提交入队仅含私有 `staged_ingest` `file://` URI、Activity 销毁零暂存残留；既有 `ShareIntentParserTest`、`StagedIngestStorageTest`、`ShareIngestSheetGestureTest`、`ShareIngestSheetScreenshotTest` 零回退全绿；`pnpm check:loc` 全绿。
  - **对应验收**：`AC-18`, `AC-19`

- [x] **T26** `[Main]` 腾出 `GalleryController` 行数余量，实现剪贴板安全解析、Android 10+/12+ 轻预检与 `ClipboardIngestActions`
  - **范围**：`apps/android/app/src/main/java/app/shizuku/gallery/core/share/ClipboardImageParser.kt`（新）、`apps/android/app/src/main/java/app/shizuku/gallery/core/config/ShizukuConfigStore.kt`、`apps/android/app/src/main/java/app/shizuku/gallery/ui/gallery/ClipboardIngestActions.kt`（新）、`apps/android/app/src/main/java/app/shizuku/gallery/ui/gallery/GalleryUiState.kt`、`apps/android/app/src/main/java/app/shizuku/gallery/ui/gallery/GalleryController.kt`、`apps/android/app/src/main/java/app/shizuku/gallery/ui/gallery/ShizukuMainShell.kt`（仅迁移 `enqueuePickedPhotos` 调用点）、`apps/android/app/src/main/java/app/shizuku/gallery/ShizukuApp.kt`、`apps/android/app/src/test/java/app/shizuku/gallery/core/share/ClipboardImageParserTest.kt`（新）、`apps/android/app/src/test/java/app/shizuku/gallery/ui/gallery/ClipboardIngestActionsTest.kt`（新）、`apps/android/app/src/test/java/app/shizuku/gallery/core/config/ShizukuConfigStoreTest.kt`、`apps/android/app/src/test/java/app/shizuku/gallery/core/queue/UploadQueueTest.kt`（适配 `ShizukuContainer` 新增成员）。
  - **交付内容**：
    - **第一步（先腾出行数余量）**：将 `GalleryController.kt` 中的 `enqueuePickedPhotos`（约 40 行）迁移进新协作者并同步 `ShizukuMainShell.kt` 唯一调用点，再挂载 `val clipboard: ClipboardIngestActions` 并补充 `GalleryController.onCleared()` 取消活跃收图会话，确保 `GalleryController.kt` 远低于 `1000` 行上限。
    - 定义可注入的 `ClipboardGateway` 接口与 `AndroidClipboardGateway`：`peekMetadata()` 仅访问 `hasPrimaryClip()` 与 `primaryClipDescription`（绝不调用 `getPrimaryClip()`）；`readPrimaryClip()` 仅在用户显式触发粘贴时读取 `ClipData`。
    - 实现 `ClipboardImageParser`：严格按 PRD 7.2 四行 MIME 判定表在 IO 线程执行 `ContentResolver.getType` 与分类（自动预检仅认具体 `image/*`；手动粘贴支持单/多图 `ClipData`，遇 `text/uri-list` / `application/octet-stream` / `*/*` 且元数据不确定时落盘后以 `StagedIngestStorage` 边界解码真伪为准，解码失败即删文件并报非图片）；复用 `ShareIntentParser.isSafeExternalContentUri` 拦截 `file://` 与本应用自身 `FileProvider` authority（含 `.debug` 与 `0@` 前缀），并复用 `extractFirstHttpUrl` 提取附带来源链接。
    - 在 `ShizukuConfigStore` 持久化 `lastHandledClipboardSignature`（仅当 `timestamp > 0L` 时持久化；`timestamp <= 0L` 退化签名严禁落盘，仅进内存会话抑制）。
    - 在 `ClipboardIngestActions` 中编排轻预检、签名去重、手动粘贴读取、启动共享 `LocalImageIngestSession`（传入 `applicationContext`、合集页内默认预选当前合集、`sourceApp = "clipboard"`、剪贴板落盘失败文案「回到原来的 App 再复制一次」）；提交成功后不弹出「已加入上传队列」顶部 `UiFeedback` 文字提示条（由图墙头部蓝白显色上传卡与顶栏待同步状态自然反馈），空/非图/自吞/权限失败仍经 `UiFeedback(isError = true)` 明确提示；直接暴露 `StateFlow<ShareIngestUiState?>` 作为单一面板状态源（不镜像进 `GalleryUiState`）。
  - **验收**：单测证明自动预检调用 `readPrimaryClip()` 为 `0` 次；覆盖 4 行 MIME 判定表（含未知类型边界解码成功与失败删文件）、单/多图格式、`file://` 与本应用 `FileProvider` 拒绝、`openInputStream` `SecurityException` 返回「再复制一次」文案、`timestamp > 0` 持久化与 `timestamp <= 0` 仅内存抑制、手动粘贴无视已忽略签名、提交入队 URI 均为私有 `staged_ingest` 路径、`GalleryController.onCleared()` 清理未提交暂存；`UploadQueueTest` 与 `pnpm check:loc` 全绿。
  - **对应验收**：`AC-16`, `AC-17`, `AC-18`, `AC-19`

- [x] **T27** `[UI]` 落地底部 Dock 方案 C（自动长高浮条 + 并排手动粘贴入口）、主壳半屏收图面板接入与暗亮 Roborazzi 截图 [UI/UX 门禁]
  - **前置画板**：Sin 已拍板的底部 Dock 方案 C Ryugi 画板（`ClipboardPasteBanner` 从 `GalleryDock` 顶部自然长高 `56dp`，常驻手动粘贴入口与 `+` 在 `GalleryDock` 右侧并排 1 步直达，存入成功后不弹顶部冗余文字提示条）。
  - **禁碰核心功能清单**：系统分享 `ACTION_SEND`/`ACTION_SEND_MULTIPLE`、`ForwardShareManager` 无污染转发、`MediaViewerScreen` 看图器手势与共享元素、`GalleryWall` 2 列瀑布流、`GalleryDock` 360dp 窄屏合集横滚与搜索/收图可达性、深浅主题切换、服务端配置与鉴权、Web/Server 代码。
  - **范围**：`apps/android/app/src/main/java/app/shizuku/gallery/ui/gallery/ClipboardPasteBanner.kt`（新）、`apps/android/app/src/main/java/app/shizuku/gallery/ui/theme/ShizukuIcons.kt`、`apps/android/app/src/main/java/app/shizuku/gallery/ui/gallery/GalleryDock.kt`、`apps/android/app/src/main/java/app/shizuku/gallery/ui/gallery/GalleryHomeScreen.kt`、`apps/android/app/src/main/java/app/shizuku/gallery/ui/gallery/ShizukuMainShell.kt`、`apps/android/app/src/main/java/app/shizuku/gallery/ui/share/ShareIngestSheet.kt`（仅按需要增加向后兼容可选标题）、`apps/android/app/src/test/java/app/shizuku/gallery/ui/ClipboardPasteUiTest.kt`（新）、`apps/android/app/src/test/java/app/shizuku/gallery/ui/GalleryDockTest.kt`、`apps/android/app/src/test/java/app/shizuku/gallery/ui/GalleryWallScreenshotTest.kt`、`apps/android/app/src/test/java/app/shizuku/gallery/ui/DarkThemeScreenshotTest.kt`。
  - **交付内容**：
    - 按方案 C 实现蓝白显色暗亮双主题 `ClipboardPasteBanner`：从 `GalleryDock` 顶部自然长高 `56dp`（双空白相片叠影图标 +「刚复制的图片」+ `accentInk`「粘贴」+ `48dp` 关闭按钮），切入搜索/多选/看图/弹窗自动收起，无硬编码色值、4dp 网格、1.5dp 线性图标、`>= 44dp` 热区、`ShizukuTokens.ContinuityEasing` 与 Reduce Motion `150ms` 降级。
    - 按方案 C 在 `GalleryDock` 右侧紧挨 `+`（相册选图）并排放常驻手动粘贴入口，两个收图动作均为 1 步直达，并处理 `360dp` 窄屏适配与合集栏横滚零裁切、交互控件零位移。
    - 在 `ShizukuMainShell` 监听「`LocalWindowInfo.current.isWindowFocused` 且主图墙处于常态」的复合状态变化触发轻预检（避免在看图器复制公开链接返回主图墙后旧浮条残留）；直接向 `ShizukuMainContent` 传入可空 `clipboardIngestState: ShareIngestUiState?` 单一状态源，挂载共享 `ShareIngestSheet` 覆层并处理 `BackHandler` 优先级互斥；主壳内点击「存入 Shizuku」提交成功后直接关闭覆层且不弹顶部冗余文字提示条，严禁走 `onDismiss -> 清理` 路径。
    - 补齐 `ClipboardPasteUiTest`（覆盖未配置服务端隐藏浮条、看图器/设置/回收站/弹窗/多选/搜索覆盖层收起浮条、浮条关闭与粘贴、宽窄屏 390dp/360dp、触控热区 `>= 44dp` 与主壳半屏面板交互）与亮/暗双主题 Roborazzi 截图用例。
  - **验收**：CI 上先确保 `ThemeContractTest`、`GalleryDockTest`（含 `360dp` 窄屏）、`ClipboardPasteUiTest` 与全部单测全绿（截图步骤排在单测之后），再将 `android-roborazzi-screenshots` Artifact 下载至 `/tmp` 肉眼目检亮/暗 PNG 截图（热区、对齐、暗底发丝边、零遮挡与零 AI Slop）。
  - **对应验收**：`AC-16`, `AC-19`, `AC-20`

- [x] **真机验收门禁（`T27` 之后、`T28` 正式发版前 · 已由 Sin 在 `V2339FA` 实测通过 `AC-22`）**
  - **前置条件**：`T27` 已通过 CI 与 Reviewer 终审，下载 CI 产出的 `android-debug-apk` 至本地 `/tmp` 并装机。注意 debug 包包名带 `.debug` 可与手机现有正式版并存；若重复安装新一次 CI 的 debug 包，因每次 CI 调试签名不同，安装前须先卸载手机上的旧 `.debug` 包。
  - **实测清单**：① 在 X Android 长按图片「复制照片」→ 切回 Shizuku 主图墙确认浮条出现，且点击「粘贴」前无系统「已粘贴」提示 → 点击「粘贴」弹起半屏收图面板预览原图 → 点「存入 Shizuku」入队并成功上传至图库；② 在 Chrome 长按图片「复制图片」重复对照验证；③ 关闭自动浮条后点击主界面常驻手动粘贴入口确认可正常收图，复制纯文本后点手动粘贴确认给出明确中文提示不弹空面板。
  - **对应验收**：`AC-22`（已由 Sin 在 `V2339FA` 真机验收通过并放行 `v0.1.4` 发版）

- [x] **T28** `[Main]` 升级 Android 默认版本至 `0.1.4`（`versionCode = 5`）、全量 CI 验证与防线文档收口
  - **范围**：`apps/android/app/build.gradle.kts`、`.github/workflows/ci.yml`、`Agent.md`、`DESIGN.md`。
  - **交付内容**：
    - 将 `apps/android/app/build.gradle.kts` 默认 `resolvedVersionName` 升至 `"0.1.4"`、`resolvedVersionCode` 升至 `5`（对齐已发布的 `v0.1.3` 正式包 `versionCode = 4`），同步更新 `.github/workflows/ci.yml` 中 `-PshizukuVersionName="0.1.4"`。
    - 在 `Agent.md` 第 6 节 `Structural Invariants & Enforcers` 追加 Android 剪贴板粘贴安全、Android 12+ 零误触预检与主壳收图复用防线行；在 `DESIGN.md` 第四部分补充定稿的剪贴板浮条与手动粘贴入口规范。
    - 执行本地 `pnpm check:loc` 与 `pnpm --filter @shizuku/shared test`，通过 `git push --force-with-lease origin HEAD:refs/heads/ci/android-v014` 跑通 GitHub Actions 全量 `android` Job（`testDebugUnitTest`、`lintDebug`、`assembleDebug`、`assembleRelease` 无签名 R8 APK 体积与 SHA-256 校验、`recordRoborazziDebug`）及 `web-server` Job；Reviewer PASS 后快进 `git push origin main` 并删除远端 `ci/android-v014`。
  - **验收**：`pnpm check:loc`、共享契约测试与 GitHub Actions 全量 `CI`（含无签名 Release APK 与亮/暗 Roborazzi PNG Artifact）全绿，`AC-22` 真机验收已通过；未擅自打 `v0.1.4` Release Tag。
  - **对应验收**：`AC-20`, `AC-21`, `AC-22`

---

## 待定 · Android 甲 真机扫测（2026-12-21，只看 UI 与动画）

Sin 看过截图和录屏再定修不修，证据在本机 `.workflow/sweep/2026-12-21-android/index.html`（不入库）。正在修的不在这里：看图页拉出详情跟手、目录顶部圆角与下滑离场、底栏变化时先变白、底栏阴影被盖住后要等动画完才回来、飞的图压在坞上。

- [ ] 04 玻璃坞在图上看不清：深色几乎全透明，浅色碰上花的图也发虚
- [ ] 05 多选批量栏上半截透出清楚的图，图标压在图上
- [ ] 06 回墙的图落位弹过头冲出屏幕右边；图飞走后裁切角标还停一会儿
- [ ] 07 顶栏模糊在字标下戛然而止；水位线悬在图上不贴边
- [ ] 08 从目录进设置时，背后叠着目录缩回的空白块和图墙
- [ ] 09 回收站进去空白约 1 秒，空状态突然冒出
- [ ] 10 横图在看片台上贴顶，下面空一大块
- [ ] 11 切换深浅色一帧硬切（水位升起本来还没做）
- [x] 12 一天只有一两张时右边大片空白，墙被切成一段段（2026-12-22 Sin 定：图墙不按日期分组，一整面大图墙，日期只在看图页）
- [x] 13 日期行：「周一」比数字低半行，「张」比数字大一号（日期行随分组一起去掉）
- [ ] 14 首页顶栏和第一天之间空得太多
- [ ] 15 多选顶栏号码倒序（`№ 035 · 034`）
- [ ] 16 切到下一张先蓝白再突然变彩色（可能是有意的显影）
- [ ] 17 深色看图页胶片条太暗
- [ ] 没扫到：双击放大、双指改行高、侧滑返回（adb 做不了）；分享收图面板、粘贴提示条、上传失败

## 待排期 · 等 Sin 的 Android 新设计定稿后再做

> 2026-12-20 Sin 定下的方向，**现在不要动代码**：Sin 正在重做 Android 设计，设计定稿后把这条并进新设计一起做。在那之前，任何 Agent 都不要按下面的「现状」去「修回」或提前实现。

- [ ] **T29** `[Main]` Android「复制图片」改成复制屏幕上那张展示图（不走网络），「转发原图」/下载继续给无损原图
  - **为什么**：现在看图器的「复制图片」走 `ViewerExportActions.copyImage` → `ForwardShareManager.prepareForwardFile(media.copy(originalUrl = null))`：先 `getMediaDetail` 拿签名原图地址，再整张下载到 `cacheDir/shared_forward/`（每次新随机文件名，同一张复制两次就下两次），原图大、网慢时要等好几秒。复制是「把眼前这张贴给别人」，屏幕上的展示图（`1920w` WebP / 原 GIF）已经在本机，够用；要无损原图的人走「转发原图」/下载。两个按钮从此各管一件事。
  - **Web 已经先做了一半**（`f3fd8ab`）：公开页的 `<img>` 一律 `crossOrigin="anonymous"`，复制直接读浏览器缓存、不再二次下载。私库的规格单里明写的「复制原图」保留，它就是要原图。
  - **怎么做（建议）**：
    - 展示图已在 Coil 磁盘缓存里：`cacheDir/pictures`，键是 `displayCacheKey(media.id, serverBaseUrl)`（`ui/gallery/PrintRequests.kt`）。复制时 `imageLoader.diskCache?.openSnapshot(key)` 取到文件，拷进 `cacheDir/shared_forward/`，照旧经 `FileProvider` 给 `content://` URI、`ClipData.newUri` 写剪贴板。现有的三道防自吞、`mediaId` 二次核验、MIME 嗅探、24h TTL 与 `40` 个 / `128MB` 上限全部沿用。
    - 缓存里没有（还没看清就点了、被淘汰了）：按同一个键让 Coil 下载 `displayUrl` 一次再取，不去下原图。
    - 粘贴兼容：微信、QQ 等对 WebP 剪贴板图不一定认。真机试贴，不认就在本机把展示图转成 JPEG（GIF 原样）再给 URI。
    - 可选：「转发原图」24 小时内同一张已下过就复用 `shared_forward/` 里那份，不再每次新随机名重下。
  - **会改到的现有防线**（做的时候同步改 `Agent.md` 第 6 节，别当回归修回去）：
    - 「Android 看图器复制图片污染相册…」那一行写的是复制走 `ForwardShareManager` 下载无损原图，改完后复制改读展示图。
    - 「Android 无污染原图转发…」那一行的「获取原图失败直接抛错绝不静默降级 `displayUrl`」**仍然成立**，它只管转发原图。复制用展示图是有意的另一条规则，不是降级。
  - **进度（2026-12-21）**：代码已改（`copyDisplayPrint` 读 Coil 磁盘缓存、`ForwardShareManager.prepareCopyFile`、`ViewerExportActionsTest` 的「复制零请求」），Agent.md 第 6 节已同步；还差真机往微信、QQ、相册里贴，WebP 不认再补转 JPEG。
  - **验收**：看过的图点复制，抓包零新请求、`≤ 300ms` 出蓝勾；没看过的图只下展示图、不下原图；转发原图仍是原图字节（sha256 对得上）；`ViewerExportActionsTest` 覆盖「缓存命中不联网」「缓存未命中只取 displayUrl」「转发仍取原图」；真机往微信、QQ、系统相册里贴得出来。
