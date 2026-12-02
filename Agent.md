# Shizuku（雫）Agent 与工程指南

## 1. 项目定位

**Shizuku（雫）** 是一个独立个人收图库与暗夜玻璃精选图墙项目，寓意 **「一滴一滴随手攒下来的好图，最后汇成一墙」**。

- **Android 原生端（Kotlin + Jetpack Compose）**：系统 Share Intent 1 秒收图、端侧离线 OCR 提字、原生态丝滑瀑布流与一键转发原图给好友（不污染系统相册）。
- **Web 端（React + Vite + Tailwind CSS v4）**：面向访客的暗夜玻璃公开精选图墙 + 面向管理员的私密全库管理视图。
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
├── Agent.md             # 本文档（唯一工程指南真相源）
└── CLAUDE.md            # 单行引用 @Agent.md
```

---

## 3. 核心工程红线与第一原则

1. **UI / UX 第一原则（最高优先级）**：
   - Web 公开图墙与 Android 原生端均以视觉克制、材质质感与交互丝滑度为第一原则。
   - **凡涉及 UI 或 UX 的任务，Main 实现自验后必须再经 `Claude Opus 5.5 (high)` 专项打磨一遍**，打磨后复跑实机验证并目检截图，再进入只读 Reviewer 终审。
2. **VPS 轻量化与 R2 隐私铁律**：
   - 原图与缩略图 100% 落 Cloudflare R2（标准 S3 抽象），严禁长期占用 VPS 本地磁盘；
   - 原件永留私有桶；公开桶仅同步公开可见媒体的缩略图（640w WebP）与展示大图（1920w WebP / 原 GIF），取消公开即删公开副本；
   - 公开接口与公开页面严禁透出 `note`（个人备注）、`ocr_text` 与 `original_key`。
3. **代码质量与工具纪律**：
   - 严禁吞错与静默降级；文档/契约不清时先确认再动代码；
   - 单源码/脚本文件严格 `<= 1000` 行，触及超限文件须干净拆分；
   - Node / JS 生态一律使用 `pnpm`（严禁 `npm` / `npx`）；
   - 严禁 `rm -rf` 或批量递归删文件；
   - **Git 提交规范**：使用中文 Conventional Commits（小颗粒度分步提交），个人项目严禁添加 `Co-Authored-By: Claude` 等署名前缀；
   - **文档同步**：架构、契约、防线或主要里程碑变更时必须同步更新本 `Agent.md`（`CLAUDE.md` 始终保持 `@Agent.md` 同源）。

---

## 4. 开发工作流（芽衣工作流 + UI/UX 打磨门禁）

完整执行细则见 [docs/workflow.md](./docs/workflow.md)，核心节奏为单线串行：

1. **Step 1 · 计划三件套双模型定稿**：Main（`gemini-4-neon-high`）起草 `PRD.md`（含可证伪 `AC-1..AC-N`）、`TechStack.md`、`TASKS.md`（`T01..Tn`）→ 只读 Advisor（`gemini-4-carbon-high`）Checkpoint `(a)` 审阅 → 吸收 Must-Fix 后单独提交计划文档。
2. **Step 2 · 单线串行闭环（`T01 → Tn`）**：
   - Main 实现与自验（含构建、类型、单测与实机验证）；
   - **UI/UX 专项打磨**：凡触及界面/交互的任务，由 `claude/claude-opus-5-5`（`high`）精修 UI/UX 并复跑实机验证与截图目检；
   - 只读 Reviewer（`codex/gpt-6.2-sol high`，额度耗尽自动切换 `claude/claude-opus-5-5 xhigh`，最多 5 轮，不以优化建议打回）审完整 `git diff` → `VERDICT: PASS` 后 Main 勾选 `[x]`、commit & push。
3. **Advisor 4 个硬节点**：`(a)` 开工前审计划、`(b)` 同任务连拒 2 次根因定案、`(c)` 同 Bug 调试 2 轮未解会诊、`(d)` 全部推送后全局终审。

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
| **暗夜玻璃浮层透底与空白关闭失效** | 滚动菜单滚底不透底、点击空白画布/`Esc` 关闭零跳滚、灯箱关闭还原焦点、桌面与 `390×844` 零横向溢出 | 实机浏览器 `overlays` 与 `public-wall` 套件 + 协调者目检截图 | M2 落地 |
| **单文件膨胀与工具链违纪** | 源码与脚本严格 `<= 1000` 行；全仓强制 `pnpm`；VPS 上传后处理串行且上限 25MB 防 OOM | CI 静态守卫脚本 + `pnpm typecheck && pnpm test` | M1 落地 |
| **Android 零阻塞收图与无污染转发** | Share Intent 面板 `<= 100ms` 交由 `WorkManager` 异步执行；ML Kit 未就绪降级 `pending` 不阻塞上传；HEIC 端侧 `ImageDecoder` 转码；转发走 `FileProvider` 不落系统相册 | `./gradlew testDebugUnitTest lintDebug assembleDebug` + GitHub Actions Release APK 门禁 | M3 落地 |
