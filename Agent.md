# Shizuku（雫）Agent 与工程指南

## 1. 项目定位

**Shizuku（雫）** 是一个独立个人收图库与纯浅色蓝白精选图墙项目，寓意 **「一滴一滴随手攒下来的好图，最后汇成一墙」**。

- **视觉基调**：**蓝白色调**，浅色为本、深色是同一套令牌的夜间镜像（跟随系统 / 浅色 / 深色，默认跟随系统），以仓库根目录 [DESIGN.md](./DESIGN.md)（合并静态 5 模块视觉底线 + 6 模块连续动效规范）与 Ryugi 设计系统为全端唯一视觉与交互宪法。
- **Android 原生端（Kotlin + Jetpack Compose）**：系统 Share Intent 1 秒收图、端侧离线 OCR 提字、原生态丝滑瀑布流（`SharedTransitionLayout` + `Modifier.animateItem` + Predictive Back）与一键转发原图给好友（不污染系统相册）。
- **Web 端（React + Vite + Tailwind CSS v4）**：面向访客的蓝白纯浅色公开精选图墙 + 面向管理员的私密全库管理视图（View Transitions API / FLIP 连续过渡）。
- **服务端（TypeScript + Hono + Drizzle + SQLite WAL/FTS5）**：极轻单文件数据库，适配低配 2 核 2G VPS；全部图片 100% 存入 **Cloudflare R2（标准 S3 抽象）**；向外部 AI Agent 暴露干净的 Bearer Token 协作 API。

完整产品与架构设计见 [docs/specs/2026-12-02-shizuku-design.md](./docs/specs/2026-12-02-shizuku-design.md)。

---

## 2. 仓库结构（pnpm Monorepo）

```text
shizuku/
├── apps/
│   ├── server/          # Hono API + Drizzle SQLite + R2 双桶 + Sharp 缩略图/ThumbHash + 公开页 OG 注入
│   ├── web/             # React + Vite + Tailwind CSS v4（公开图墙 + 私密管理库）
│   └── android/         # Kotlin + Jetpack Compose 原生 Android 工程（Gradle）
├── packages/
│   └── shared/          # Web 与 Server 共用的 Zod Schema、API 契约与类型
├── assets/icon/         # 定稿图标（方案 M：叠影相片一雫）全套 SVG / PNG / Android Adaptive 资产
├── docs/
│   ├── specs/           # 终审设计文档（唯一需求真相源）
│   └── workflow.md      # 多模型串行开发、UI/UX 打磨与验证工作流手册
├── .claude/skills/verify/ # Web + Android 实机验证技能与用户视角功能卡
├── PRD.md               # V1 产品需求、视觉规范与可证伪验收标准（AC-1..AC-N）
├── TechStack.md         # 技术栈选型、API 契约、SQLite/FTS5 与 R2 双桶架构
├── TASKS.md             # 串行执行任务清单（T01..Tn）
├── Agent.md             # 本文档（唯一工程指南真相源）
└── CLAUDE.md            # 单行引用 @Agent.md
```

---

## 3. 核心工程红线与第一原则

1. **UI / UX 与连续动效第一原则（最高优先级）**：
   - 全端严格执行 [DESIGN.md](./DESIGN.md)：Web 公开页是**「晴空水光」**（白纸 + 一整条天空色阶 `--color-sky-*`、磨砂玻璃顶栏、水滴渐变主按钮、蓝色水影），私库后台是**「克制工作台」**（实底白 `56px` 顶栏、平铺雾色侧栏、同高 `8px` 控件、纯色主按钮，零渐变零发光零大药丸，令牌与覆盖规则在 `apps/web/src/styles/workbench.css`），深色只在 `apps/web/src/styles/dark.css` 里重画令牌（静夜石板蓝灰、发丝线代替阴影、照片零光晕零纯黑），Android 仍是「蓝白显色」；零框套框、`4px` 网格、三声部字体（展示：霞鹜文楷屏幕版 + Instrument Serif 斜体，只给名字、合集名、那句话和标题，绝不进按钮菜单表单；界面：系统苹方 / SF；数据：Xanh Mono 的滴号 `№ 025`、尺寸、日期、计数；`/login` 定稿仍是 Geist）、`24×24` 框内 `18px` / `1.5px` 线性图标（Web 是 Kubai Icons Line，一律经 `components/Icon.tsx`，整颗按钮悬停时微动）、次要操作按意图显露、Base UI 子菜单安全多边形，以及全部连续过渡动效与 Reduce Motion 降级。
   - Web 的浮层和高频控件一律从 `apps/web/src/components/ui/` 取（Base UI + Motion 的 Animate UI 写法、Sonner、Vaul），业务组件不再手写遮罩、焦点、Esc 和 Toast。`/login` 是 Sin 定稿的独立画面，改版不碰它（`.sz-login .sz-btn` 保留原样）。
   - **凡涉及 UI 或 UX 的任务，均须经独立 UI Agent 视觉打磨并复跑真实渲染自查与截图目检，再交由只读 Reviewer 终审**（当前迭代各角色模型与思考等级以仓库 [`.workflow/config.md`](./.workflow/config.md) 为唯一真相源）——**Reviewer 必须对照 `DESIGN.md` 严抓 UI/UX 与动效质感，视觉粗糙、框套框、浮层透字或动效割裂一律直接 `REJECT`**。
2. **VPS 轻量化与 R2 隐私铁律**：
   - 原图与缩略图 100% 落 Cloudflare R2（标准 S3 抽象），严禁长期占用 VPS 本地磁盘；
   - 原件永留私有桶；公开桶仅同步公开可见媒体的缩略图（640w WebP）与展示大图（1920w WebP / 原 GIF），取消公开即删公开副本；
   - 公开接口与公开页面严禁透出 `note`（个人备注）、`ocr_text` 与 `original_key`。
3. **代码质量与工具纪律**：
   - 严禁吞错与静默降级；文档/契约不清时先确认再动代码；
   - 单源码/脚本文件严格 `<= 1000` 行，触及超限文件须干净拆分；
   - Node / JS 生态一律使用 `pnpm`（严禁 `npm` / `npx`）；
   - 严禁 `rm -rf` 或批量递归删文件；
   - **Git 提交规范**：本公开开源仓库所有后续提交一律使用**英文 Conventional Commits**（如 `feat(server): add R2 dual-bucket sync`，小颗粒度分步提交），严禁添加 `Co-Authored-By` 等署名前缀；
   - **文档同步**：架构、契约、防线或主要里程碑变更时必须同步更新本 `Agent.md`（`CLAUDE.md` 始终保持 `@Agent.md` 同源）。

---

## 4. 开发工作流（芽衣工作流 + UI/UX 打磨与严审门禁）

完整执行细则见 [docs/workflow.md](./docs/workflow.md)，当前迭代各角色所选模型与轨道配置以 [`.workflow/config.md`](./.workflow/config.md) 为唯一真相源，核心节奏为单线串行：

1. **Step 0 · Ryugi 设计系统先行**：编码前先完成 `ryugi:design-system`（Direction → Tokens → Layout → Rules + Whole Product）或增量画板，视觉令牌与布局获批后再落地界面代码。
2. **Step 1 · 计划账本定稿**：Main 起草或更新 `PRD.md`（含可证伪 `AC-1..AC-N`）、`TechStack.md`、`TASKS.md`（`T01..Tn`）→ 只读 Advisor Checkpoint `(a)` 审阅 → 吸收 Must-Fix 后单独提交计划文档。
3. **Step 2 · 单线串行闭环（`T01 → Tn`）**：
   - Main（非 UI 任务）与 UI Agent（UI/交互任务）按 `TASKS.md` 逐条串行推进并完成各自实机/截图自验；
   - 只读 Reviewer（模型见 `.workflow/config.md`，最多 5 轮）审完整 `git diff` 与截图证据——**严格把关正确性、安全与 UI/UX 质感（UI 粗糙或动效违规直接打回）** → `VERDICT: PASS` 后勾选 `[x]`、使用英文 Conventional Commits（禁 `Co-Authored-By`）按 `.workflow/config.md` 推送节奏提交并推送。
4. **Advisor 硬节点（模型见 `.workflow/config.md`）**：`(a)` 开工前审计划、`(b)` 同任务连拒 2 次根因定案、`(c)` 同 Bug 调试 2 轮未解会诊、`(d)` 全部收口后全局终审。

---

## 5. 交付验证门禁（`.claude/skills/verify/`）

每次涉及后端权限、Web 界面/浮层/灯箱或 Android 原生交互的交付前，必须按 [.claude/skills/verify/SKILL.md](./.claude/skills/verify/SKILL.md) 执行完整实机验收：

- **独立端口隔离**：
  - 本地开发预览：API `127.0.0.1:4180`、Web `127.0.0.1:4181`
  - 自动化实机验证：API `127.0.0.1:4190`、Web `127.0.0.1:4191`、Fake S3 `127.0.0.1:4192`（独立临时 SQLite + 本地 S3 Mock + 假 S3 供多图床验证，证据输出至仓库外 `/tmp/shizuku-verify-$RUN_ID/evidence/`）
- **流程**：`Launch → Doctor → Drive（verify-interactions.mjs --suite all 覆盖全量 5 张验证卡）→ Prod Shell（verify-prod-shell.sh 直连 127.0.0.1:4190 生产路由壳 curl 断言）→ Evidence（目检全部默认/hover 双视口截图与 report.json）→ Cleanup（仅杀记录 PID，绝不删证据目录，绝不使用 pkill）`。

---

## 6. Structural Invariants & Enforcers（`correct` 结构化防线表）

每类已确认风险或已根治缺陷均已下沉为自动化守卫（优先级：架构消除 → 类型约束 → Lint/AST → 单测/实机断言 → 文档），严禁只靠口头注意：

| 缺陷类 / 不变量 | 架构与代码约束 | 自动化执行器 | 状态 |
| --- | --- | --- | --- |
| **私密数据泄漏至公开接口、搜索或生产路由壳** | 公开响应强制走 `PublicMediaDTO` / `PublicCollectionDTO` 白名单（剔除 `note`/`ocrText`/`agentSummary`/`originalKey`），公开合集列表里的署名 `PublicOwnerDTO` 只有 `name` + `avatarUrl`（不含邮箱和服务商 Token，`/api/v1/owner` 仅管理员 Session）；公开搜索严格限定 `{title tags_text}`；私密 `/c/:slug`、`/m/:id` 及未知路径返回真实 `404` + `noindex`，4 条私库路由返回零私密 SPA 壳 | `packages/shared/src/__tests__/public-dto.test.ts`、`apps/server/src/public/__tests__/public-api.test.ts`、`apps/server/src/owner/__tests__/owner-api.test.ts`、`apps/server/src/auth/__tests__/oauth.test.ts`（署名只在管理员邮箱通过后记下、公开答复不含邮箱）、`apps/server/src/web/__tests__/og-and-spa.test.ts`、`.claude/skills/verify/scripts/verify-private-admin.mjs`、`.claude/skills/verify/scripts/verify-prod-shell.sh` | 已落地并验证 |
| **公开/私密 R2 副本失步与 S3/R2 兼容漂移** | 单一幂等 `syncPublicObjects`（`apps/server/src/storage/sync.ts`）维护公开副本并写 `Cache-Control: public, max-age=3600`（删除成功后才置 `public_synced = 0`）；`R2StorageAdapter`（`apps/server/src/storage/r2.ts`）显式配置 `requestChecksumCalculation: 'WHEN_REQUIRED'` / `responseChecksumValidation: 'WHEN_REQUIRED'` 及 `signableHeaders: content-length & content-type`，避免 AWS SDK v3 默认 checksum 破坏 R2 预签名直传；每日补偿任务自动收敛脏状态 | `apps/server/src/storage/__tests__/r2-storage.test.ts`、`apps/server/src/storage/__tests__/local-mock.test.ts`、`apps/server/src/storage/__tests__/sync-public.test.ts`、`apps/server/src/maintenance/__tests__/daily-maintenance.test.ts` | 已落地并验证 |
| **切换图床后旧图 404、图床密钥泄漏、连通测试被用来探内网** | 每张图和每次上传会话记住自己的图床（`media.storage_profile_id`、`uploads.storage_profile_id`，`NULL` 为 `.env` 内置项，外键挡误删）；业务代码只拿得到 `StorageRouter`，必须按行取适配器；密钥 AES-256-GCM + HKDF 落库（AAD 绑 profile id）且任何响应不含密钥；`/api/v1/storage/*` 仅管理员会话；自定义端点在静态校验和建连 `lookup` 钩子各拦一次内网/元数据地址 | `apps/server/src/storage/__tests__/multi-profile.test.ts`、`apps/server/src/storage/__tests__/storage-profiles-api.test.ts`、`apps/server/src/storage/__tests__/secret-box.test.ts`、`apps/server/src/storage/__tests__/endpoint-guard.test.ts`、`apps/server/src/storage/__tests__/registry.test.ts`、`apps/server/src/storage/__tests__/probe.test.ts`、`apps/server/src/db/__tests__/migration.test.ts`、`.claude/skills/verify/scripts/verify-prod-shell.sh`、`.claude/skills/verify/scripts/verify-storage.mjs`（桌面与手机：状态卡、测试零位移、内网地址拦截、切换后新图落进 fake S3、新旧图同屏、禁删原因、留空密钥改名）、`apps/web/src/__tests__/storage-copy.test.ts`（检查项与 reason 文案全覆盖、开发日志打码 `secretAccessKey`） | 已落地并验证 |
| **鉴权并发绕过、API 载荷滥用与 Token 越权** | `LoginRateLimiter.consume`（`apps/server/src/auth/rate-limit.ts`）同步原子扣减配额防并发爆破绕过；`/api/*` 统一施加 `1MB` `bodyLimit`（`apps/server/src/app.ts`）不影响 `/_mock-s3` 25MB 直传；`read`/`write` 作用域中间件与 `/api/v1/tokens` 仅管理员 Session 门禁，吊销即刻 `401`；GitHub / Google 登录（`apps/server/src/auth/oauth.ts`）走 PKCE `S256` + 随机 `state`，state 存 10 分钟 HMAC 签名 Cookie、恒定时间比对，只认服务商标记已验证且在 `ADMIN_EMAILS` 白名单里的邮箱 | `apps/server/src/auth/__tests__/auth.test.ts`、`apps/server/src/auth/__tests__/oauth.test.ts`、`apps/server/src/__tests__/app-hardening.test.ts`、`.claude/skills/verify/scripts/verify-admin-lifecycle.mjs` | 已落地并验证 |
| **中文 OCR 检索失效与上传后处理 OOM** | 1~2 字走参数化 `LIKE` 兜底、3 字+ 走 SQLite FTS5 `trigram`（`apps/server/src/db/search.ts`）；`uploads` 会话表 + 服务端流式 25MB 断流与真实 `sha256` 复核、`concurrency = 1` 串行队列、Sharp `limitInputPixels` + `.rotate()` EXIF 纠偏 + GIF 首帧静图（`apps/server/src/uploads/service.ts`） | `apps/server/src/db/__tests__/migration.test.ts`、`apps/server/src/db/__tests__/search.test.ts`、`apps/server/src/uploads/__tests__/uploads.test.ts`、`.claude/skills/verify/scripts/verify-private-admin.mjs` | 已落地并验证 |
| **蓝白浮层透字、连续动效跳帧与空白关闭失效** | Web 端「晴空水光」（天空色阶令牌在 `apps/web/src/index.css`，见 `DESIGN.md` 第三部分）、零框套框/零裁切；A/B/C 三种展陈可切换并记忆；菜单、弹出层、对话框、多选底栏、上传卡、Toast、手机抽屉严格实底不透字（浅色 `#FFFFFF`、深色 `#171C23`），只有公开页顶栏是玻璃（私库顶栏实底白）；浮层来自 `components/ui/`（Base UI 管焦点、键盘、避让与子菜单安全多边形，Motion `SPRINGS` 管弹簧，`springOrFade` 管减少动态效果）；点击空白/`Esc` 关闭零跳滚并还原焦点；桌面 `1440×900` 与移动 `390×844` 零横向溢出 | `.claude/skills/verify/scripts/verify-interactions.mjs --suite all`（含 `verify-public-wall.mjs`、`verify-view-modes.mjs`、`verify-lightbox.mjs`、`verify-private-admin.mjs`、`verify-mobile-layout.mjs`、`verify-overlays.mjs`、`verify-feeds.mjs`、`verify-guards.mjs`、`verify-storage.mjs`、`verify-empty-states.mjs`、`verify-dark.mjs`）+ 全量默认/hover 截图目检 | 已落地并验证 |
| **字体各说各话、滴号四处四样（含私库灯箱按已载入张数数号）、多选发灰、展厅合集名被作品压住、浅色头像发白与同名类串样式** | 字体只经 `index.css` 的三个令牌 `--font-display` / `--font-text` / `--font-data`（`--font-sans` 与思源宋体已移除；Geist 只在 `styles/login.css` 里给 `/login`）；展示声部的中文切片 `@font-face` 在首屏之后才取（`main.tsx`），西文斜体注册成独立正体字族，回退字按实测宽高 `size-adjust`；滴号只经 `components/DropNo.tsx`（`dropNumber(index, total, loaded)` = 服务端总数（还没回就用已载入张数）− 下标，从这一列最早那张数起；`chosenDropNumbers` 给批量栏；`formatDropNo` 补零到三位，读屏另给一句话）；灯箱的路由状态 `LightboxRouteState.total` 必填，私库两页都经 `libraryViewerState`（`lib/admin-helpers.ts`）把 `snapshot.total` 交给灯箱；设置页署名表单是 `.sz-byline`，不和灯箱的 `.sz-owner` 同名；多选时没选中的图 `keepMono` 并把 `.sz-color` 退到 `0`，露出同一张蓝白影；展厅合集名按 `--name-em` 在自己那一格里定字号、可折行，不再 `nowrap` 溢出；头像不垫底色，蓝白影直接落在 `--color-cyan` 上 | `apps/web/src/__tests__/routes-and-tokens.test.ts`（展示声部的选择器不许碰 `button`/`input`/`textarea`/`select`/`.sz-btn`/`.sz-menu`/`.sz-field`/`[role`，三个令牌都在，Geist 只出现在 `login.css`）、`apps/web/src/__tests__/gallery-primitives.test.ts`（滴号与日期标签）、`apps/web/src/__tests__/admin-management.test.ts`（私库 60 张只载入 48 张时，灯箱与批量栏给同一张图同一个号）、`.claude/skills/verify/scripts/verify-feeds.mjs`（`feed-*-viewer-numbers-from-the-server-total`：每页缩成 3 张时，图墙、公开合集、私库、私库合集打开第一张都是服务端总数那一号）、`.claude/skills/verify/scripts/verify-view-modes.mjs`（`*-view-hall-lead-stands-clear-of-the-first-work`：桌面 `1440×900` 与手机 `390` 每个公开合集的名字整段在自己格子里、用的是文楷、与第一件作品零相交）、`verify-guards.mjs`（`guard-choosing-leaves-the-rest-blue-and-white`：选中的显色不发灰，其余 `.sz-color` 为 `0`、底下是 screen 的灰度图落在青蓝上；`guard-face-…` 顶栏写 `№ 0NN`、读屏念「已攒 N 滴」、头像底色就是青蓝；`guard-viewer-follows-the-order-of-the-wall` 封面的滴号等于这一列的总数）、`verify-lightbox.mjs`（`desktop-1440-lightbox-walk-up` 墙签滴号用服务端总数）、`verify-admin-lifecycle.mjs`（`t12-batch-bar-solid-white-and-count`：批量栏写 `№ 0NN · 0NN`、读屏念「已选 2 张」；`t12-lightbox-owner-words-stack-in-one-column`：桌面管理员灯箱的标题在上、备注在下，各占面板宽度九成以上） | 已落地并验证 |
| **图标各画各的：尺寸、线宽、悬停不统一或旧图标库残留** | Web 图标只从 `kubai-icons-react/line` 取（纯线性 `outline`，不开双色），只经 `components/Icon.tsx` 渲染：默认 `24px` 框内 `18px`、`1.5px`、`trigger="auto"`（最近的按钮、链接、菜单项被指向或键盘聚焦时微动，勾 / chevron / loader 不动，减少动态效果时不动）；胶囊、角标、相纸角这类自带尺寸的小图标传 `size`，不带框；同一控件里的第二枚图标传 `trigger="none"`；`lucide-react` 已移出依赖 | `apps/web/src/__tests__/icons.test.ts`（只许 `kubai-icons-react/line`，不许绕过 `Icon` 直接写 `<X />`）、`pnpm typecheck` | 已落地并验证 |
| **后台回潮成果冻、上传双重提示、手机栏挤爆与设置弹窗截断** | 私库控件只走 `styles/workbench.css`（作用域限定 `.sz-library` 与它打开的浮层，公开页/灯箱/`/login` 不受影响）：纯色主按钮、同高 `32px`（手机 `44px`）`8px` 控件；上传只在右下角一张固定小卡里说话（`UploadTray`，不插托盘、不发 Toast、不推动图墙，干净收完自己收起）；Toast 在右上角（无顶栏的设置页升到角落）；手机多选时顶栏换成「已选 N 张 · 全选」、批量栏只留四个动作；回收站只能经批量栏放回或彻底删除；弹窗固定标题 + 内滚 + 贴底操作栏（手机 `90dvh`）；设置页记住上一次的图床与 Token 答复（`lib/settings-cache.ts`），指针移向「设置」就预取 | `verify-private-admin.mjs`（`private-desktop-1440-library-default` 量控件高度、按钮无渐变/投影/文字阴影/`8px`；`private-desktop-1440-upload-single-corner-dock`）、`verify-admin-lifecycle.mjs`（设置首屏与常显行操作、Token 不被 Toast 盖住、回收站无贴脸按钮）、`verify-guards.mjs`（Toast 右上角、`guard-phone-choosing-bars-fit-a-thumb`）、`verify-mobile-layout.mjs`（合集页头一行、合集批量栏不溢出且 `≥44px`、设置顶栏实底零透字、新增图床弹窗 `90dvh` 内按钮可见且占位符不截断） | 已落地并验证 |
| **深色冷刷新白闪、漏网白块与深浅漂移** | 主题写在 `html[data-theme]`：`index.html` 的 `<head>` 内联样式 + 同步脚本在第一帧前定好主题、`color-scheme`、`theme-color`，`lib/theme.ts`（`shizuku-theme`，跟随系统 / 浅色 / 深色，`startThemeSync` 跟系统和别的标签页）和它读同一个键、同一组画布色；颜色一律走令牌，`styles/dark.css` 只重画令牌和少数实底规则；阴影与蓝线写成通道 `rgb(var(--shade) / a)`；蓝当字用 `--color-accent-ink`、当底用 `--color-accent`；验证器把整机外观钉成浅色，深色由深色套件自己设 | `apps/web/src/__tests__/theme.test.ts`（真跑 `index.html` 内联脚本对照 `resolveTheme`、画布色三处一致、每个 `--color-*` 都有深色值、样式里不许手写白底、退出登录清空 `settingsCache`）、`.claude/skills/verify/scripts/verify-dark.mjs`（设置 / 侧栏 / 公开顶栏三处切换与持久化、跟随系统实时翻转；`180ms` 禁缓存冷刷新逐帧取色零白帧；桌面与手机 21 个画面零大白块、文字对比 `≥ 4.5`） | 已落地并验证 |
| **公开墙的展览仪式走样：刊头一滚就推着顶栏动、水位不准、展陈切换回到图标、展厅重投影压展签、看片台又成了平涂色块、墙底没有结尾** | 字标 `BrandMark` 和水位线 `WaterLine`（`components/BrandMark.tsx`，水位 = 页面滚过的比例 × 已载入的比例，写在 `data-level`）都在顶栏里，顶栏仍是 `68px`（手机 `60px`）粘顶；刊头 `Masthead`（`components/Masthead.tsx`）只在没有公开合集时作为整面墙的开场，在页面流里滚走，不改顶栏；`墙 · 廊 · 目` 是 `Segmented` 的文字形态（`styles/masthead.css` 的 `.sz-views`），手机是一个字的菜单按钮；展厅整间一种墙色、`--horizon` 发丝地平线、作品只有一道接触阴影，展签由 `HallView` 用 `dropNumber` 编号；索引看片台是 `--color-bg` 加左侧发丝线，裁切标记是 `.sz-plate figure > div::after` 的八段渐变；版权页 `Colophon` 只在 `!hasMore`、非空且不是搜索时出现 | `.claude/skills/verify/scripts/verify-guards.mjs`（`guard-masthead-folds-under-a-bar-that-does-not-move`：桌面与手机刊头先在顶栏下面，滚 `480px` 后整段在顶栏后面，顶栏高度、水位线位置和锁的坐标都不动；`guard-face-develops-…`：刊头的署名、那句话、`№ 001 — 0NN`，手机上标题完整可见；`guard-water-line-fills-as-the-wall-is-seen`：顶上不满、墙底到齐才满、展厅按横向走的比例）、`verify-view-modes.mjs`（`desktop-1440-view-switch-says-each-way-in-a-word-and-the-line-follows`；`*-view-hall-labels-hang-under-each-work-above-the-horizon`：每件完整在屏内的作品都有 `№ 0NN` 展签，在作品下方、不超出作品宽度、在地平线以上，作品只有一道阴影；`desktop-1440-view-index-sheet-…` 加看片台同纸、八段裁切标记、说明在标记之外）、`verify-feeds.mjs`（`feed-{wall,hall,index,public-collection}-ends-on-its-last-page`：没到齐不出版权页，到齐后「汇成一墙」、`№ 001 — 0NN`、日期跨度、在视野里、水位满格）、`verify-dark.mjs`（展厅的画布是墙色） | 已落地并验证 |
| **看图、关菜单、删图时页面不按人想的来** | 灯箱走近看：主图居中显色，墙上的前后两张在屏幕边缘各露一条蓝白（深色里是压暗的原图），墙签页码写服务端给的总数（公开列表回 `total`、合集列表回 `wallCount`），压不到主图和它的字（`standAt`、`hangAround`，`apps/web/src/lib/lightbox-math.ts`），控件都在墙签里：图让得出一小角就在图左下角，全景、长截图这种让不出的就挂在图下面（`placeSign`），打开、关上详细时墙签从它自己在屏幕上的位置移过去（`MediaLightbox` 的 `depart`），灯箱按自己的宽度排（`useViewport`），放大时 `Esc` 先回整张图，灯箱开着时背后的墙是 `inert`；菜单和弹出层是 Base UI modal，关掉它的那一下不会点到图，第一下 `Esc` 只关浮层、第二下才清多选；搜索面板开着时第一下点图就打开那张，标签面板只在空框或 `#` 时出现；私库筛选写进地址，私库角标用 `shownByCollections`（私密但在公开合集里不挂锁）；展厅用鼠标能拖、滚、按方向键走，都停在作品正中（`useHallWalk`）；进出私库是从锁晕开、收回「公开图墙」的视图过渡（`lib/page-turn.ts`），回到墙上第一屏按左上到右下显色（`lib/arrival-sweep.ts`），切换展陈时顶栏不动；索引是接触印样（`IndexView`：按天的矮行小图走 `computeRows` 零裁切，只有正在看的那张显色，方向键按顺序走）；批量删除有 6 秒撤销；私库行高只认滑杆（`computeRows`，±15%）；上传失败能重试；没复制的 Token 关闭前先问 | `.claude/skills/verify/scripts/verify-guards.mjs`、`verify-lightbox.mjs`、`verify-lightbox-shapes.mjs`（全景、长截图、手机截图逐帧跟墙签，第一帧不许跳）、`verify-view-modes.mjs`（`desktop-1440-view-hall-walks-by-key-wheel-and-drag`：展厅的方向键、滚轮、拖动都停在作品正中，拖完不打开图；`desktop-1440-view-index-sheet-uncropped-and-only-the-one-on-show-in-colour`：索引的小图零裁切、只有正在看的那张显色、指到另一张右边就换）、`verify-turns.mjs`（进出私库各有一次过渡、回墙显色不乱序、减少动态效果只交叉淡入）、`verify-view-modes.mjs` 的 `view-switch-keeps-the-top-bar-still`、`desktop-1440-view-switch-says-each-way-in-a-word-and-the-line-follows`（`墙 · 廊 · 目` 三个字、读屏是全名、水线在选中的字下面，方向键加回车也能换）、`gallery-primitives.test.ts`、`lightbox-primitives.test.ts` | 已落地并验证 |
| **登录页跳动、图层叠加发灰与被网络卡住** | 版面与图无关：桌面固定两栏、手机固定底部面板，登录图是打包进前端的固定图（`login-shin.webp`），没到或坏了就是一面 `--color-mist` 空墙；登录栏只等 `/me`（5s 超时）且出现后不再隐藏；水渍只增不减（`soak`，`apps/web/src/lib/water-stain.ts`）；口令错误行预留一行；图只有一层（`apps/web/src/components/WaterPrint.tsx`，蓝底上 screen 一次、整层淡入）；口令框是真正的 `type="password"`，只在点了「用口令登录」后获得焦点 | `.claude/skills/verify/scripts/verify-login.mjs`（网络场景表：`/me` 慢、失败、不回 × 登录图拿不到 × 输错口令再打字，登录栏出现后标题、口令框、图位逐帧零位移；图只有一层且单调淡入；重试时按钮忙、面板不隐藏；只有口令时不抢焦点）、`apps/web/src/__tests__/water-stain.test.ts`（水渍不会被删） | 已落地并验证 |
| **图一多，后面的图看不到** | 所有图列表共用 `useMorePages`（`apps/web/src/lib/use-more-pages.ts`）翻页、`LoadMore` 触发，页面里不再各写一份；刷新后看图页停在靠后的图时，底下会一直加载到那张 | `.claude/skills/verify/scripts/verify-feeds.mjs`（每页缩成 3 张，逐个列表滚到底核对总数） | 已落地并验证 |
| **Node 24/pnpm 12 原生依赖拦截、单文件膨胀与隐私泄露** | `pnpm-workspace.yaml` 显式声明 `allowBuilds`（`better-sqlite3`、`sharp`、`esbuild`）并在 CI 断言 `pnpm ignored-builds` 为空；源码/脚本/ProGuard 单文件 `<= 1000` 行；全仓禁 `npm`/`npx`；阻断本机绝对路径、私有密钥、Chrome Profile 与个人主机别名 | `scripts/check-file-lines.mjs`（`pnpm check:loc`）、`packages/shared/src/__tests__/check-loc.test.ts`、`.github/workflows/ci.yml`（`web-server` Job） | 已落地并验证 |
| **Android 零阻塞收图、Intent URI 安全与任务栈隔离** | `ShareIntentParser`（`apps/android/.../ShareIntentParser.kt`）仅接受外部 `content://` URI 并拒绝 `file://` 与本应用自身 `FileProvider` authority；`ShareIngestActivity` 声明 `android:taskAffinity=""` + `excludeFromRecents="true"` 隔离分享任务栈；半屏面板 `<= 100ms` 关闭交 Room + `WorkManager`，HEIC 走 `ImageDecoder` 转码，ML Kit 动态模块未就绪安全降级 `pending` | `apps/android/app/src/test/.../ShareIntentParserTest.kt`、`StagedIngestStorageTest.kt`、`HeicAndOcrPipelineTest.kt`、`UploadQueueTest.kt`、`ShareIngestSheetGestureTest.kt`、`ShizukuBottomSheetTest.kt`（面板 1:1 跟手）、`ShareIngestSheetScreenshotTest.kt` | 已落地并验证 |
| **Android 无污染原图转发、看图手势与配置变更保活** | `ForwardShareManager`（`apps/android/.../ForwardShareManager.kt`）仅经 `FileProvider` 私有缓存转发原图、严禁写入 MediaStore、获取原图失败直接抛错绝不静默降级 `displayUrl`；看图页自定义 `awaitEachGesture` 在 `1x` 不吞水平切图、`GalleryController` 继承 `ViewModel` 经配置变更保活、`ThumbHashDecoder` 防 alpha 越界 | `apps/android/app/src/test/.../ForwardShareManagerTest.kt`、`MediaViewerSwipeTest.kt`、`GalleryControllerTest.kt`、`ThumbHashDecoderTest.kt`、`GalleryWallScreenshotTest.kt`（含全部空状态）、`GalleryDockTest.kt`（多合集、超长合集名）、`MediaViewerScreenshotTest.kt` | 已落地并验证 |
| **Android 真实手指下的画面：点错图、放大飞走、下拉不跟手、图墙乱序** | 看图器每次按点中的图新建 `PagerState`（不随实例状态恢复）；缩放、平移、下拉作用在图片自身布局（`PrintStage.kt`、`ViewerPage.kt` 的 `standingAt`），共享元素只在飞行或手里拿着时画在浮层；图墙按行配对（`WallHanging.kt`） | `apps/android/app/src/test/.../MediaViewerTouchTest.kt`（真实触摸 + 像素断言，旧实现必红）、`PrintStageTest.kt`、`WallHangingTest.kt` | 已落地并验证 |
| **Android 图片反复重下、冷启动白墙、升级丢待传图** | Coil 缓存键只认图片 id（`PrintRequests.kt`）；仍有效的签名地址不换（`SignedAddress.kt`，用服务端时间判断）；首屏列表落 Room（`WallCache.kt`）；数据库只许显式迁移，禁止 destructive fallback | `SignedAddressTest.kt`、`GalleryControllerTest.kt`、`ShizukuDatabaseMigrationTest.kt` | 已落地并验证 |
| **Android R8 瘦身误裁剪与未签名 APK 误发公开 Release** | `apps/android/app/proguard-rules.pro` 精准覆盖 `OkHttp`、`kotlinx.serialization`（`$$serializer`/`@Serializable`）、`Room`/`WorkManager`、`Coil 3`（`AnimatedImageDecoder`）与 `ML Kit` 动态模块且零未选用框架脏规则；`.github/workflows/android-release.yml` 仅在 `$RUNNER_TEMP` 解码临时 keystore 并 `if: always()` 清理，且 `publish-github-release` 硬门禁 `signing_mode == 'signed'`（缺失 Secrets 时安全降级产出 unsigned Artifact 并发出 `::warning::` 跳过公开 Release） | `packages/shared/src/__tests__/android-release.test.ts`、`.github/workflows/ci.yml`（`android` Job 实跑 `assembleRelease` 与 `android-release-unsigned-apk` 体积校验）、`.github/workflows/android-release.yml` | 已落地并验证 |
| **Android CI 随机变红：测试时下载 SDK、协程和真实时钟赛跑、关库死锁** | Robolectric 要的两个 android-all jar（API 34 跑测试、API 35 读资源）由 Gradle 的 `prepareRobolectricSdk` 取到 `app/build/robolectric-sdk`（只从 Google 的 Maven Central 镜像取，`settings.gradle.kts` 的 `exclusiveContent`；CI 用 `actions/cache` 留着这个目录，jar 都在时这一步不解析、不连网），测试以 `robolectric.offline` 只读本地，不在测试中途连 Maven Central（以前一个 429 就整片红）；冷缓存时 Gradle 遇到 429 按 5、10、20、40、80 秒退避重试（`gradle.properties`）；DataStore `>= 1.1.3`（首次写盘时并发读不再抛 `FileNotFoundException`）；图墙先摆上次的墙再去问服务端（`GalleryController` 的 `showLastWall` 在 `refreshAll` 之前）；`GalleryControllerTest` 先等控制器读到设置再写（DataStore 1.2 及以前，写到一半开始的读会拿到新版本号和旧值，从此看不到这次写），控制器里死掉的协程让 `waitUntil` 带原因失败；测试用的内存库一律经 `openTestDatabase` 先打开（Room 2.6 打开时和 `close()` 拿锁顺序相反，tearDown 撞上后台第一次查询会互等到超时）；`LocalImageIngestSessionTest` 的排队调度器在取消窗口前只跑已排队的任务 | `apps/android/app/build.gradle.kts`、`core/queue/OpenTestDatabase.kt`、`GalleryControllerTest.kt`、`LocalImageIngestSessionTest.kt`、`.github/workflows/ci.yml`（失败时上传单测 XML，含每个测试的 stdout/stderr） | 已落地并验证 |
| **Android 剪贴板误触系统提示、MIME 冒充自吞与收图孤儿文件** | `AndroidClipboardGateway.peekMetadata()` 仅访问 `hasPrimaryClip()` 与 `primaryClipDescription`（严禁调用 `getPrimaryClip()`，消除 Android 12+ 前台预检系统提示）；`ClipboardImageParser` 在 IO 线程按 4 行 MIME 表分类（自动浮条仅认具体 `image/*`，手动粘贴对 `text/uri-list`/`application/octet-stream`/`*/*` 落盘后以 `StagedIngestStorage` 魔数+边界解码验真伪，失败即删盘），复用 `ShareIntentParser.isSafeExternalContentUri` 拦截 `file://` 与本应用 `FileProvider`（含 `.debug` 与 `0@` 多用户前缀）防自吞；`ShizukuConfigStore` 强类型仅持久化 `timestamp > 0` 签名（`timestamp <= 0` 仅内存抑制）；`LocalImageIngestSession` 以 `Dispatchers.IO` 内 `onStaged` 原子登记 + 全链路 `Throwable` 清理、`Committed`/`Cancelled` 互斥终态与 `deferredCancelRequested` 杜绝孤儿文件，并设 `deferPublishUntilStaged = true` 防落盘失败闪现空面板，`GalleryController.onCleared()` 取消未提交会话 | `apps/android/app/src/test/.../ClipboardImageParserTest.kt`、`ClipboardIngestActionsTest.kt`、`ShizukuConfigStoreTest.kt`、`LocalImageIngestSessionTest.kt`、`StagedIngestStorageTest.kt`、`ShareIngestActivityTest.kt` | 已落地并验证 |
| **Android 剪贴板浮条遮挡位移、380ms 面板退场穿透与窄屏裁切** | 方案 C 将常驻「粘贴图片」紧挨 `+` 并排在 `GalleryDock` 右侧（1 步直达，未配置时一并隐藏），`ClipboardPasteBanner` 从 `GalleryDock` 顶部自然长高 `56dp` 且底栏底边与既有控件零位移，`360dp` 窄屏合集横滚零裁切、可点热区 `≥ 44dp`；`ShizukuMainShell` 仅在「窗口获焦且主图墙无覆盖层」时轻预检并以单一可空 `ShareIngestUiState?`（不镜像进 `GalleryUiState`）挂载共享 `ShareIngestSheet`，存入成功直接滑出不走 `onDismiss` 且不弹冗余顶部文字条；`ShizukuBottomSheet` 在 `380ms` 退场滑出窗口内保持 `ingestShown` 独占 `BackHandler` 防止误触底层路由，滑出中途收到新粘贴则立刻取消退场并重开新图 | `apps/android/app/src/test/.../ClipboardPasteUiTest.kt`、`GalleryDockTest.kt`、`ThemeContractTest.kt`、`GalleryWallScreenshotTest.kt`、`DarkThemeScreenshotTest.kt` | 已落地并验证 |
| **Android 新版本悄悄发了却没人知道、同一版本反复提醒** | 不发系统通知、不要通知权限：`GalleryController.start()`（每次打开主界面查一次，`GalleryController` 是 ViewModel、旋转屏幕不重查）在后台请求一次 GitHub `releases/latest`（`fetchLatestRelease`，通用 `User-Agent: Shizuku-Android`，只认 `https://github.com/` 发布页），`UpdateReminder`（`apps/android/.../core/update/UpdateCheck.kt`）把标签去 `v`、本机版本去 `-后缀` 后逐段按数字比，较新且不是 `ShizukuConfigStore` 里记的「已关掉的版本标签」才亮；网络或解析失败只 `Log.w`、什么都不显示；提醒是 `GalleryDock` 顶部长出来的同一条 `56dp` 行（`DockBanner`，与 `ClipboardPasteBanner` 共用样式、动效与减少动态效果降级）「有新版本 x.y.z · 下载」：整行点开发布页（`ACTION_VIEW`，打开成功才记标签），`×` 关掉也记标签；刚复制的图片优先、更新行等它收起再出来，主图墙被盖住时一并收起 | `apps/android/app/src/test/.../UpdateCheckTest.kt`（`0.1.10 > 0.1.9`、相等、后缀、畸形标签、较新未关才显示、关掉后同版本不再显示而更新的版本会、旧或相同不显示、取不到或读不懂不显示、请求头与解析失败）、`UpdateBannerUiTest.kt`（底栏零位移、`×` 对齐 `+`、`≥ 44dp`、剪贴板行优先、被盖住收起、深色、`360dp` 不截断） | 已落地并验证 |
