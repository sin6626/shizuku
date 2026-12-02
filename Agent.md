# Shizuku（雫）Agent 与工程指南

## 1. 项目定位

**Shizuku（雫）** 是一个独立个人收图库与纯浅色蓝白精选图墙项目，寓意 **「一滴一滴随手攒下来的好图，最后汇成一墙」**。

- **视觉基调**：**蓝白色调、纯浅色主题**（暂不做深色模式），在 Ryugi 设计系统（`dir-cobalt` 纯白展墙 + 蓝调强调）定稿后作为全端唯一视觉基准，并严格贯彻 [docs/animation-spec.md](./docs/animation-spec.md)（Interface Continuity Animation Spec）连续动效规范。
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
   - 整体锁定**蓝白纯浅色主题**（暂不做深色模式），Web 与 Android 原生端均以视觉审美、交互连续性与丝滑度为第一原则。
   - 所有页面切换、卡片展开灯箱、搜索过滤、浮层菜单、标签胶囊与瀑布流重排必须严格遵循 [docs/animation-spec.md](./docs/animation-spec.md)（只动 `transform`/`opacity`、展开面板实底不透字、可随时打断、`prefers-reduced-motion` 150ms 降级、首尾帧零像素跳动）。
   - **凡涉及 UI 或 UX 的任务，Main（`Gemini 4 Neon xhigh`）实现自验后必须再经 `Claude Opus 5.5 (high)` 专项打磨一遍**，复跑实机验证并目检截图；随后交由只读 Reviewer（**`Claude Opus 5.5 xhigh`**）终审——**Reviewer 必须严抓 UI/UX 与动效质感，视觉粗糙、浮层透底或动效割裂一律直接 `REJECT`**。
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

完整执行细则见 [docs/workflow.md](./docs/workflow.md)，核心节奏为单线串行：

1. **Step 0 · Ryugi 设计系统先行**：编码前先完成 `ryugi:design-system`（Direction → Tokens → Layout → Rules + Whole Product），视觉令牌与布局获批后再定稿计划三件套。
2. **Step 1 · 计划三件套双模型定稿**：Main（`gemini-4-neon-xhigh`）起草 `PRD.md`（含可证伪 `AC-1..AC-N`）、`TechStack.md`、`TASKS.md`（`T01..Tn`）→ 只读 Advisor（`claude/claude-fable-5-2 high`）Checkpoint `(a)` 审阅 → 吸收 Must-Fix 后单独提交计划文档。
3. **Step 2 · 单线串行闭环（`T01 → Tn`）**：
   - Main（`gemini-4-neon-xhigh`）实现与自验（含构建、类型、单测与实机验证）；
   - **UI/UX 专项打磨**：凡触及界面/交互/动效的任务，由 `claude/claude-opus-5-5`（`high`）对照设计系统与 [docs/animation-spec.md](./docs/animation-spec.md) 精修并复跑实机验证与截图目检；
   - 只读 Reviewer（**`claude/claude-opus-5-5 xhigh`**，最多 5 轮）审完整 `git diff` 与截图证据——**严格把关正确性、安全与 UI/UX 质感（UI 粗糙或动效违规直接打回）** → `VERDICT: PASS` 后 Main 勾选 `[x]`、使用英文 Conventional Commits（禁 `Co-Authored-By`）commit & push。
4. **Advisor 4 个硬节点（`claude/claude-fable-5-2 high`）**：`(a)` 开工前审计划、`(b)` 同任务连拒 2 次根因定案、`(c)` 同 Bug 调试 2 轮未解会诊、`(d)` 全部推送后全局终审。

---

## 5. 交付验证门禁（`.claude/skills/verify/`）

每次涉及后端权限、Web 界面/浮层/灯箱或 Android 原生交互的交付前，必须按 [.claude/skills/verify/SKILL.md](./.claude/skills/verify/SKILL.md) 执行完整实机验收：

- **独立端口隔离**：
  - 本地开发预览：API `127.0.0.1:4180`、Web `127.0.0.1:4181`
  - 自动化实机验证：API `127.0.0.1:4190`、Web `127.0.0.1:4191`（独立临时 SQLite + 本地 S3 Mock，证据输出至仓库外 `/tmp/shizuku-verify-$RUN_ID/evidence/`）
- **流程**：`Launch → Doctor → Drive（全量 5 张验证卡）→ Evidence（目检截图与 report.json）→ Cleanup（仅杀记录 PID，绝不删证据目录，绝不使用 pkill）`。

---

## 6. Structural Invariants & Enforcers（初始 `correct` 防线表）

每类已确认风险或已根治缺陷必须下沉为自动化守卫（优先级：架构消除 → 类型约束 → Lint/AST → 单测/实机断言 → 文档），严禁只靠口头注意：

| 缺陷类 / 不变量 | 架构与代码约束 | 自动化执行器 | 状态 |
| --- | --- | --- | --- |
| **私密数据泄漏至公开接口/搜索** | 公开 DTO 独立类型与显式白名单字段，严禁透出 `note`、`ocr_text`、`original_key` 与私密媒体 | 后端权限隔离单测 + 实机未登录请求断言（`verify-private-admin.mjs`） | M1/M2 落地 |
| **公开/私密 R2 副本失步** | 单一 `syncPublicObjects(mediaId)` 幂等函数按有效公开状态同步或删除公开桶对象 | R2 Mock 集成测试（单图公开、加入/移出公开合集、软删除回收） | M1 落地 |
| **中文 OCR 检索失效** | 1~2 字自动走 `LIKE` 兜底、3 字及以上走 SQLite FTS5 `trigram`，公开查询强制过滤私密记录 | SQLite 检索回归单测（中/英/短词/标点/回收站隔离） | M1 落地 |
| **蓝白浮层透字、连续动效跳帧与空白关闭失效** | 展开面板/菜单/底栏强制实底不透底、严格遵循 `docs/animation-spec.md`（只动 `transform`/`opacity`、`cubic-bezier(.32,.72,0,1)`、可中途打断、`prefers-reduced-motion` 150ms 降级、首尾帧零跳动）、点击空白/`Esc` 关闭零跳滚且还原焦点、桌面与 `390×844` 零横向溢出 | 实机浏览器 `overlays` 与 `public-wall` 套件 + `Claude Opus 5.5` 打磨与严审 + 协调者目检截图 | M2 落地 |
| **单文件膨胀与工具链违纪** | 源码与脚本严格 `<= 1000` 行；全仓强制 `pnpm`；VPS 上传后处理串行且上限 25MB 防 OOM | CI 静态守卫脚本 + `pnpm typecheck && pnpm test` | M1 落地 |
| **Android 零阻塞收图与无污染转发** | Share Intent 面板 `<= 100ms` 交由 `WorkManager` 异步执行；ML Kit 未就绪降级 `pending` 不阻塞上传；HEIC 端侧 `ImageDecoder` 转码；转发走 `FileProvider` 不落系统相册 | `./gradlew testDebugUnitTest lintDebug assembleDebug` + GitHub Actions Release APK 门禁 | M3 落地 |
