<p align="center">
  <img src="./assets/icon/icon-light.svg" alt="Shizuku 雫" width="112" height="112" />
</p>

<h1 align="center">Shizuku（雫）</h1>

<p align="center">
  <strong>一滴一滴随手攒下来的好图，最后汇成一墙。</strong><br />
  蓝白纯浅色个人收图库与精选图墙 · 原生 Android (Kotlin + Compose) + React Web + Hono / SQLite + Cloudflare R2
</p>

---

## 为什么做 Shizuku

平时刷视频、刷 X 或逛图站看到好看的插画、壁纸、表情包与截图，总习惯顺手发给朋友当“临时图床”，过阵子想再翻出来，却要在冗长的聊天记录里往上滑很久。

**Shizuku（雫）** 专注解决这件事：

- **手机端零摩擦收图**：原生 **Android（Kotlin + Jetpack Compose，蓝白纯浅色 Material 3）**，注册系统 `ACTION_SEND` / `ACTION_SEND_MULTIPLE`，滑出圆角 `28dp` `#FFFFFF` 纯白半屏面板 1 秒丢进图库；点击后 `<= 100ms` 关闭交 Room + `WorkManager` 后台执行，端侧 `ImageDecoder` 自动硬件转码 HEIC、Google ML Kit 动态模块离线提取中英文 OCR 文字、静默直传 R2；找图后通过 `FileProvider` 私有缓存一键转发微信/QQ，**绝不污染手机系统相册**。
- **默认私密，按需公开**：所有入库图片默认 `private` 仅自己可见；挑出来的精选合集或单图一键公开后，幂等同步 640w 缩略图与 1920w/原 GIF 展示图到公开桶（原件永留私有桶），呈现在克制纯净的**蓝白纯浅色画册图墙**上（整幅拼版、零裁切、三种展陈可切换，图片加载时先蓝白再显色），分享链接自动携带动态 OpenGraph 卡片。
- **极简低配部署**：服务端采用单文件 **SQLite（WAL + FTS5 trigram 中文子串全文检索 + 1~2 字 LIKE 兜底）+ Hono**，图片 100% 落 **Cloudflare R2（标准 S3 抽象）**，流式 25MB 断流与串行 `sharp` 缩放防 OOM，一台 2 核 2G 轻量服务器即可稳跑。
- **面向外部 AI Agent 协作**：提供分权可吊销 Bearer API Token（`read` / `write`）与扩展元数据槽位（`ocrText` / `agentSummary` / `tags` / `collectionIds`），让你的 AI Agent 随时帮你翻缩略图找图、打标或整理未整理图库。

---

## 架构与仓库结构

```text
shizuku/
├── apps/
│   ├── server/          # TypeScript + Hono + Drizzle ORM + SQLite (WAL/FTS5) + Sharp + R2 双桶 / Local S3 Mock + 动态 OG
│   ├── web/             # React 19 + Vite + Tailwind CSS v4 + Motion（蓝白纯浅色公开图墙 + 7 路由私密管理库）
│   └── android/         # Kotlin + Jetpack Compose + Material 3 + Coil 3 + Room + WorkManager + ML Kit 中文动态 OCR
├── packages/
│   └── shared/          # Web 与 Server 共用的 Zod Schema、公私隔离 DTO 契约、Workflow/R8 守卫测试
├── scripts/
│   ├── backup-sqlite.mjs    # 基于 better-sqlite3 在线 .backup() 的 SQLite WAL 安全备份与旧文件轮转
│   ├── check-file-lines.mjs # 全仓单文件 <= 1000 行、禁 npm/npx、脱敏隐私静态守卫
│   └── fake-s3.mjs          # 零依赖最小路径风格 S3 服务（供单测与 verify 4192 多图床验证共用）
├── Dockerfile               # node:22-bookworm-slim 多阶段生产镜像（Corepack pnpm 12 + 非 root + HEALTHCHECK）
├── .dockerignore            # 排除 .env、本地数据、Git 元数据与 Android 工程
├── docker-compose.prod.yml  # 单容器生产部署模板（127.0.0.1:4180:4180、512m 内存上限、./data 持久化）
├── .github/workflows/
│   ├── ci.yml           # Node 24/pnpm 12 全仓校验 + JDK 17 Android 单测/Lint/Debug & unsigned R8 Release APK/Roborazzi
│   └── android-release.yml # v* Tag & 手动触发 R8 Release APK（条件签名 + 体积/SHA-256 报告 + signed-only GitHub Release）
├── .claude/skills/verify/ # 隔离端口 4190/4191 双视口实机验证套件、生产路由壳 curl 校验与 5 张功能卡
├── assets/icon/         # 定稿图标（方案 M：叠影相片一雫）SVG / PNG / Android Adaptive Icon 资产
├── docs/                # 终审设计文档、6 模块连续动效规范与开发工作流手册
├── DESIGN.md            # 蓝白纯浅色视觉与交互动效宪法（蓝白显色）
├── PRD.md               # V1 产品需求、7 路由清单与可证伪验收标准（AC-1..AC-14）
├── TechStack.md         # 技术选型、SQLite/FTS5、R2 双桶与 API 契约
├── TASKS.md             # M1–M4 串行任务清单（T01..T22）
├── Agent.md             # 工程红线与 Structural Invariants & Enforcers 防线表
└── CLAUDE.md            # 单行引用 @Agent.md
```

---

## 本地开发与验证（统一使用 `pnpm`）

环境要求：**Node.js >= 22（推荐 24）**、**pnpm >= 10（推荐 12）**。全仓严禁使用 `npm` / `npx`。

### 1. 安装依赖与启动本地开发

```bash
# 安装全仓依赖（pnpm-workspace.yaml 已显式配置 allowBuilds 放行 better-sqlite3 / sharp / esbuild）
pnpm install
pnpm ignored-builds

# 复制环境变量模板并按需修改（默认本地 Local S3 Mock + SQLite，无需先配 R2）
cp .env.example .env

# 并行启动本地开发预览（API: http://127.0.0.1:4180，Web: http://127.0.0.1:4181）
pnpm dev
```

### 2. 类型检查、单测、构建与静态质量守卫

```bash
pnpm typecheck    # 全仓 TypeScript 严格类型检查
pnpm test         # @shizuku/shared + @shizuku/server + @shizuku/web 全部 Vitest 单测与集成测试
pnpm build        # 编译 shared、server 与 web 生产静态包（apps/web/dist）
pnpm check:loc    # 校验全仓源码/脚本/ProGuard 单文件 <= 1000 行、零 npm/npx 与零隐私路径泄露
pnpm backup:db    # 执行 SQLite WAL 在线安全备份与超期旧备份自动轮转
```

### 3. 隔离端口实机验证与生产路由壳断言（`4190 / 4191`）

自动化验证完全隔离于 `4190` / `4191` 端口，使用临时 SQLite 与本地 S3 Mock，不干扰 `4180` / `4181` 日常开发，全部截图与 `report.json` 落于仓库外 `/tmp/shizuku-verify-*/evidence/`：

```bash
# 方式一：全量双视口实机浏览器扫雷（1440x900 + 390x844，覆盖 5 张功能卡）
RUN_ID="local-$(date +%Y%m%d-%H%M%S)"
VERIFY_DIR="/tmp/shizuku-verify-${RUN_ID}"
export RUN_ID VERIFY_DIR API_PORT=4190 WEB_PORT=4191
bash .claude/skills/verify/scripts/launch.sh
bash .claude/skills/verify/scripts/doctor.sh
node .claude/skills/verify/scripts/verify-interactions.mjs --suite all --verify-dir "${VERIFY_DIR}"
bash .claude/skills/verify/scripts/cleanup.sh

# 方式二：直连 127.0.0.1:4190 生产模式路由壳与动态 OG / 404 curl 断言（需先 pnpm build）
bash .claude/skills/verify/scripts/verify-prod-shell.sh
```

---

## Android 构建、CI 与 R8 Release APK

Android 原生工程位于 `apps/android/`（`minSdk 28`、`compileSdk 35`、`targetSdk 35`、AGP 8.8、Kotlin 2.1、Compose BOM `2025.02.00`）。

- **CI 持续验证（`.github/workflows/ci.yml`）**：
  - 在 `main`、`ci/android-*` 与 Pull Request 上自动以 JDK 17 执行 `./gradlew testDebugUnitTest lintDebug assembleDebug assembleRelease` 及 `recordRoborazziDebug`；
  - 实测 R8 混淆 + 资源瘦身（`isMinifyEnabled = true` + `isShrinkResources = true`，精准覆盖 `OkHttp`、`kotlinx.serialization`、`Room`/`WorkManager`、`Coil 3 AnimatedImageDecoder` 与 `ML Kit` 动态模块）后 Release APK 体积约 **4.41 MB**，并产出 `android-roborazzi-screenshots`、`android-debug-apk` 与 `android-release-unsigned-apk` Artifact。
- **自动发布流水线（`.github/workflows/android-release.yml`）**：
  - 支持推送 `v*` Tag 或通过 GitHub Actions `workflow_dispatch` 手动触发（可选传入 `version_name` 与 `version_code`）；
  - 在仓库 Secrets 配置齐 `ANDROID_KEYSTORE_BASE64`、`ANDROID_KEYSTORE_PASSWORD`、`ANDROID_KEY_ALIAS`、`ANDROID_KEY_PASSWORD` 时，仅解码到 `$RUNNER_TEMP` 并于 `if: always()` 清理，产出**已签名 R8 Release APK**、生成 `SHA256SUMS.txt` 并于 `v*` Tag 自动发布至 GitHub Release；
  - 缺失任意签名 Secret 时，安全降级产出未签名 `android-release-apk` Artifact（不阻断流水线），同时硬门禁跳过公开 GitHub Release 发布并输出 `::warning::` 提示。
- **本地有 JDK 17 / Android SDK 时手动构建**：

```bash
cd apps/android
./gradlew testDebugUnitTest lintDebug assembleDebug assembleRelease
```

---

## Docker 生产部署与 SQLite 备份（M4）

Shizuku 面向 2 核 2G 轻量 Linux VPS 提供独立单容器部署方案（容器默认非 root `node` 用户运行，仅监听宿主机回环 `127.0.0.1:4180`，内存上限 `512m`，不干扰宿主机现有服务）：

### 1. 准备 Cloudflare R2 双桶、CORS 与站点 DNS

- 创建私有桶（如 `shizuku-private`，禁止公开读）与公开桶（如 `shizuku-public`，绑定公开媒体域名如 `https://media.example.com`）；
- 按 [TechStack.md](./TechStack.md) 配置双桶 CORS：私有桶允许站点源 `https://gallery.example.com` 发起 `PUT`/`GET`/`HEAD`（供浏览器预签名直传）；公开桶允许站点源 `GET`/`HEAD`（供灯箱 `fetch` 一键复制高清展示图）；
- 创建最小权限双桶 R2 API Token，并将主站域名 `gallery.example.com` DNS A 记录指向 VPS。

### 2. 构建镜像并配置生产环境变量（`.env`）

在 VPS 部署目录（如 `/srv/shizuku`）中，先准备持久化数据目录并构建镜像，再利用镜像内编译产物生成口令哈希，避免依赖宿主机安装 Node/pnpm：

```bash
# 1) 提前创建持久化数据目录并赋予容器 node 用户（UID/GID 1000）写权限
mkdir -p data/backups
chown -R 1000:1000 data

# 2) 构建生产镜像
docker build -t shizuku:latest .

# 3) 生成 scrypt 管理员口令哈希（输出写入 .env 的 ADMIN_PASSWORD_HASH）
docker run --rm shizuku:latest node -e "import('./apps/server/dist/auth/password.js').then(m=>m.hashPassword(process.argv[1])).then(console.log)" 'your-strong-password'
```

随后基于 `.env.example` 创建 `.env` 并填入生产配置：

- `SITE_BASE_URL=https://gallery.example.com`、`PUBLIC_MEDIA_BASE_URL=https://media.example.com`；
- `STORAGE_MODE=r2`，并填入 `R2_ENDPOINT`、`R2_REGION=auto`、`R2_ACCESS_KEY_ID`、`R2_SECRET_ACCESS_KEY`、`R2_PRIVATE_BUCKET`、`R2_PUBLIC_BUCKET`；
- 填入强随机 `SESSION_SECRET`（64 字符 hex）与上一步生成的 `ADMIN_PASSWORD_HASH`；
- 建议在网页里新建第一个自定义 S3 兼容图床之前配置 `STORAGE_ENCRYPTION_KEY`（至少 32 字符强随机值，推荐 64 字符 hex），使自定义图床的 Secret Access Key 使用独立密钥以 AES-256-GCM 加密落库，日后轮换 `SESSION_SECRET` 时不会牵连图床；如未配置则自动回退由 `SESSION_SECRET` 派生，日后补配后会自动重加密迁移；
- 如需接入自建内网 MinIO（私网地址或 `http://`），可显式设置 `STORAGE_ALLOW_PRIVATE_ENDPOINTS=true`（默认 `false`；即使开启，云厂商元数据与链路本地网段 `169.254.0.0/16`、`fe80::/10` 仍始终阻断）；
- 在 HTTPS 反向代理后设置 `SECURE_COOKIE=true` 与 `TRUST_PROXY=true`（Docker 桥接网络下若设为 `TRUST_PROXY=false`，服务端看到的往往是同一网关地址导致所有访客共用登录限流额度；开启 `TRUST_PROXY=true` 时，反代必须按第 3 节严格覆写客户端 IP 请求头）；
- `docker-compose.prod.yml` 已在 `environment` 中锁定容器内 `NODE_ENV=production`、`HOST=0.0.0.0`、`PORT=4180`、`WEB_DIST_DIR=/app/apps/web/dist` 与 `DATABASE_PATH=/app/data/shizuku.db`，避免本地开发态 `.env` 误覆盖容器绑定地址。

### 3. 启动单容器与反向代理

```bash
# 后台启动独立单容器（内置 /api/health HEALTHCHECK；后续代码更新可附加 --build）
docker compose -f docker-compose.prod.yml up -d

# 校验宿主机回环健康检查
curl -fsS http://127.0.0.1:4180/api/health
```

宿主机前置 OpenResty / Nginx / Caddy 为 `https://gallery.example.com` 开启 TLS，并将流量反向代理至 `http://127.0.0.1:4180`（大图上传经 R2 预签名直传，不占用 VPS 代理大包缓冲）。

> **登录限流与反代头防伪造**：启用 `TRUST_PROXY=true` 时，服务端登录限流（`apps/server/src/auth/rate-limit.ts`）优先读取 `CF-Connecting-IP`，其次取 `X-Forwarded-For` 首个值。在**非 Cloudflare 代理（仅 DNS 解析直连 VPS）**场景下，反代**必须覆写而非透传**客户端 IP 请求头，防止访客伪造这两个头绕过限流：
>
> ```nginx
> proxy_set_header Host $host;
> proxy_set_header X-Real-IP $remote_addr;
> proxy_set_header X-Forwarded-For $remote_addr;
> proxy_set_header X-Forwarded-Proto $scheme;
> proxy_set_header CF-Connecting-IP "";
> ```

### 4. SQLite WAL 在线安全定时备份

由于数据库运行于 WAL 模式，**严禁直接 `cp` 运行中的 `shizuku.db`**。请使用内置的 `scripts/backup-sqlite.mjs`（调用 `better-sqlite3` 在线 `.backup()` API，先写临时文件再原子重命名；`BACKUP_DIR` 默认跟随 `DATABASE_PATH` 同级 `backups` 目录，容器内即 `/app/data/backups`，默认保留 `BACKUP_RETENTION_DAYS=14` 天并自动清理超期旧备份）：

> **多图床密钥备份与回滚说明**：自定义图床表 `storage_profiles` 位于同一个 SQLite 文件中，密钥以 AES-256-GCM 密文落库（备份文件不含明文密钥）。将备份恢复到新机器时请同步携带同一把 `STORAGE_ENCRYPTION_KEY`（未配置专用密钥时为 `SESSION_SECRET`），否则自定义图床会进入只读锁定态（公开图墙仍不受影响，在设置页重填 Secret 即可解锁）。若需回滚至引入多图床之前的旧版镜像，请先确保当前默认图床已切回 `.env` 且自定义图床中无图片记录。

```bash
# 生产容器内立即执行一次 WAL 在线安全备份（输出到宿主机 ./data/backups/）
docker exec shizuku node scripts/backup-sqlite.mjs

# 宿主机 cron 示例（每日 03:00 自动执行，按需覆盖 BACKUP_RETENTION_DAYS）
0 3 * * * docker exec shizuku node scripts/backup-sqlite.mjs >> /var/log/shizuku-backup.log 2>&1
```

### 5. 外部 AI Agent 协作与 Android 正式签名发布

- 在生产私库 `/library/settings` 按最小权限签发 `read`（只读找图）或 `write`（Android 收图与整理）API Token；
- 在仓库 GitHub Actions Secrets 配齐 4 项 Android Keystore 签名凭证后推送 `v0.1.0` Tag，即可从 GitHub Release 下载正式签名 R8 Release APK 与 `SHA256SUMS.txt` 并连接 `https://gallery.example.com`。

---

## 核心文档导航

| 文档 | 内容说明 |
| --- | --- |
| [视觉与动效宪法](./DESIGN.md) | 蓝白纯浅色设计系统（蓝白显色、三种展陈、设计令牌）与 [连续动效规范](./docs/animation-spec.md) |
| [终审设计文档](./docs/specs/2026-12-02-shizuku-design.md) | 完整产品定位、R2 双桶隐私隔离、SQLite 数据模型、端侧 OCR、Agent API 与 M1–M4 里程碑 |
| [产品需求与验收（PRD）](./PRD.md) | 角色权限、7 条前端路由、双端交互与可证伪验收标准 `AC-1..AC-14` |
| [技术架构与任务清单](./TechStack.md) | Monorepo 依赖、SQLite/FTS5、R2 安全与 CORS 契约及 [串行任务清单](./TASKS.md) |
| [开发与验证工作流](./docs/workflow.md) | 单线串行工作流、UI/UX 打磨门禁、Reviewer/Advisor 机制与实机验证闭环 |
| [Agent 与工程指南](./Agent.md) | 仓库铁律、独立验证端口隔离与已落地的 `correct` 结构化防线表 |
| [实机验证技能](./.claude/skills/verify/SKILL.md) | `Launch → Doctor → Drive → Prod Shell → Evidence → Cleanup` 实机验证规程与 [5 张功能验证卡](./.claude/skills/verify/features/README.md) |

## License

[MIT](./LICENSE)
