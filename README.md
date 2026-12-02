<p align="center">
  <img src="./assets/icon/icon-light.svg" alt="Shizuku 雫" width="112" height="112" />
</p>

<h1 align="center">Shizuku（雫）</h1>

<p align="center">
  <strong>一滴一滴随手攒下来的好图，最后汇成一墙。</strong><br />
  蓝白纯浅色个人收图库与精选图墙 · 原生 Android (Kotlin) + Web + Hono / SQLite + Cloudflare R2
</p>

---

## 为什么做 Shizuku

平时刷视频、刷 X 看到好看的插画、壁纸、表情包或截图，总习惯顺手发给朋友当“临时图床”，过阵子想再翻出来，却要在冗长的聊天记录里往上滑很久。

**Shizuku（雫）** 专注解决这件事：
- **手机端零摩擦收图**：原生 **Android（Kotlin + Jetpack Compose，蓝白纯浅色 Material 3）**，系统分享菜单 1 秒丢进图库，端侧离线 OCR 自动提取图内文字，后台静默直传 R2；找到图后一键直转微信/QQ，不污染手机系统相册。
- **默认私密，按需公开**：所有收进来的图默认仅自己可见；挑出来的精选合集或单图可以一键设为公开，挂在网页上成为克制纯净的**蓝白纯浅色个人图墙**（`64px` 净白顶栏 + 4 列原比例纯图片瀑布流 + `#FFFFFF` 实底浮层 + Continuity 连续动效），甩链接给朋友看还带动态 OpenGraph 预览卡片。
- **极简低配部署**：后端为单文件 **SQLite（WAL + FTS5 中文子串全文检索）+ Hono**，图片 100% 落 **Cloudflare R2（标准 S3 抽象）**，一台 2 核 2G 小机器也能轻松稳跑。
- **面向 Agent 协作**：不在服务端硬塞重型 AI 识图管线，而是提供清晰的 Bearer Token REST API 与扩展元数据槽位，随时让你的 AI Agent 帮你翻缩略图找图、打标签或整理未整理图库。

---

## 计划架构与技术栈

```text
shizuku/
├── apps/
│   ├── server/          # TypeScript + Hono + Drizzle ORM + SQLite (FTS5) + Sharp + S3/R2
│   ├── web/             # React + Vite + Tailwind CSS v4（蓝白纯浅色公开图墙 + 私密管理库）
│   └── android/         # Kotlin + Jetpack Compose + Material 3（蓝白纯浅色）+ Coil 3 + WorkManager + ML Kit 端侧 OCR
├── packages/
│   └── shared/          # Web 与 Server 共用的 Zod Schema、API 契约与类型
├── assets/icon/         # 定稿图标全套资产（浅/深/单色 SVG、1024 母图、Android Adaptive Icon）
├── docs/
│   ├── specs/           # 终审设计文档（唯一需求真相源）
│   ├── animation-spec.md # 6 模块连续动效规范
│   └── workflow.md      # 多模型串行开发、UI/UX 打磨与实机验证工作流手册
├── .claude/skills/verify/ # Web + Android 实机验证技能与用户视角功能验证卡
├── DESIGN.md            # 蓝白纯浅色视觉与交互动效宪法（5+6 模块与定稿令牌）
├── PRD.md               # V1 产品需求、视觉骨架与可证伪验收标准（AC-1..AC-14）
├── TechStack.md         # 技术栈版本、SQLite/FTS5、R2 双桶与 API 契约
├── TASKS.md             # 串行执行任务清单（T01..T17）
├── Agent.md             # 项目总规矩、工程红线与结构化防线表
└── CLAUDE.md            # 引用 @Agent.md
```

---

## 核心文档导航（欢迎协作者先看这里）

| 文档 | 内容说明 |
| --- | --- |
| [视觉与动效宪法](./DESIGN.md) | 蓝白纯浅色设计系统（`#FFFFFF`/`#F5F5F7`/`#1D4ED8`、Geist、4px 栅格、三大视口骨架）与 [连续动效规范](./docs/animation-spec.md) |
| [终审设计文档](./docs/specs/2026-12-02-shizuku-design.md) | 完整产品定位、R2 双桶隐私隔离、SQLite 数据模型、端侧 OCR、Agent API 与 M1–M4 里程碑 |
| [产品需求与验收（PRD）](./PRD.md) | 角色权限、7 条前端路由、双端交互与可证伪验收标准 `AC-1..AC-14` |
| [技术架构与任务清单](./TechStack.md) | Monorepo 依赖、SQLite/FTS5、R2 安全与 CORS 契约及 [串行任务清单](./TASKS.md) |
| [开发与验证工作流](./docs/workflow.md) | 芽衣工作流（单线串行）、**UI/UX 第一原则 + Claude Opus 5.5 打磨门禁**、Reviewer/Advisor 机制与实机验证闭环 |
| [Agent 与工程指南](./Agent.md) | 仓库铁律、独立验证端口隔离、初始 `correct` 结构化防线表 |
| [实机验证技能](./.claude/skills/verify/SKILL.md) | `Launch → Doctor → Drive → Evidence → Cleanup` 实机验证规程与 [5 张功能验证卡](./.claude/skills/verify/features/README.md) |

---

## 交付里程碑

- **M0 · 仓库与规范初始化**（已完成）：图标资产定稿、蓝白设计系统定稿、设计文档、工作流与实机验证体系落盘。
- **M1 · 后端与 R2 存储闭环**：Hono API + SQLite FTS5 + R2 双桶（签名 `ContentLength`、有界缓存与 CORS）+ 缩略图/ThumbHash/主色 + 动态 OG + Agent API。
- **M2 · Web 蓝白公开图墙 & 私密管理端**：`64px` 净白顶栏、4 列原比例纯图片瀑布流、FLIP 连续全屏灯箱、`232px` 浅灰侧栏私库、`#FFFFFF` 纯实底浮层与实机扫雷验证。
- **M3 · Android 原生 App（Kotlin）**：蓝白纯浅色 Material 3、圆角 `28dp` 纯白半屏 Share Sheet 秒收、HEIC 端侧转码、ML Kit 端侧离线 OCR、底部单手悬浮纯白胶囊与一键转发 + 前置 GitHub Actions Android CI、Roborazzi 截图与自动发 APK。
- **M4 · 上线与 Agent 联动**：部署上线、接入 R2 与子域名、打通 Agent 协作找图闭环。

## License

[MIT](./LICENSE)
