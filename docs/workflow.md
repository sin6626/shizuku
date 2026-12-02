# Shizuku（雫）开发、UI/UX 打磨与实机验证工作流

本文档面向所有参与 Shizuku 协作的开发者与 AI Agent，统一规范从需求规划、编码实现、UI/UX 专项打磨、只读审查到实机验证的闭环流程。

---

## 1. 核心原则

1. **UI / UX 第一原则**：Shizuku 的核心体验是「1 秒顺手收图 + 蓝白纯浅色画册图墙与秒找转发」。任何视觉粗糙、框套框、渐变重阴影、`#FFFFFF` 实底浮层透字、动画卡顿或交互割裂都被视为功能缺陷，而非次要优化。
2. **文档驱动、单线串行**：以 `docs/specs/` 终审设计稿为唯一上游，按 `PRD.md` → `TechStack.md` → `TASKS.md` 串行逐条推进，不在未过审的代码上并行堆叠分支。
3. **证据驱动交付**：不凭“能编译 / 单测绿”宣告完成；所有 UI 与交互改动必须经真实浏览器 / Android 工程验证并留存可复查证据。
4. **错误结构化固化**：每类抓出的真实 Bug 根治后，必须沉淀为架构约束、类型守卫、AST/Lint 检查或实机断言，写入 `Agent.md` 防线表，避免重复踩坑。

---

## 2. 角色分工与模型约定

| 角色 | 职责边界 | 固定模型 |
| --- | --- | --- |
| **Main Agent** | 唯一业务代码与测试编写者；执行构建、单测与实机自验；过审后勾选 `TASKS.md` 并以英文 Conventional Commits 提交推送 | **`antigravity/gemini-4-neon-xhigh`** |
| **UI/UX Polish Agent** | **凡涉及 Web 或 Android 界面/交互/动效的任务必经环节**：严格对照 [DESIGN.md](../DESIGN.md)（5 模块静态视觉底线 + 6 模块连续动效规范）与 Ryugi 蓝白设计系统精修视觉、1.5× 留白、按意图显露控件、实底浮层与连续动效，打磨后复跑实机验证并目检默认态 + hover 态截图 | **`claude/claude-opus-5-5`（`--effort high`）** |
| **Read-Only Reviewer** | 严格只读审查完整 `git diff` 与实机截图/报告，绝不改文件/提 commit；**除正确性与安全外，必须对照 [DESIGN.md](../DESIGN.md) 严抓 UI/UX 与动效质感，框套框、渐变重阴影、浮层透字、多余副标题或动效跳帧一律 `REJECT`** | **`claude/claude-opus-5-5`（`--effort xhigh`）** |
| **Read-Only Advisor** | 严格只读顾问，仅在 4 个硬检查点介入，每次提供自包含完整上下文 | **`claude/claude-fable-5-2`（`--effort high`）** |

---

## 3. 执行节奏

### Step 1：计划三件套双模型交叉定稿
1. Main 基于 [2026-12-02-shizuku-design.md](./specs/2026-12-02-shizuku-design.md) 起草：
   - `PRD.md`：目标、非目标、交互与视觉细节、可证伪验收标准 `AC-1..AC-N`
   - `TechStack.md`：技术栈版本、目录契约、安全与文件上限
   - `TASKS.md`：按依赖串行拆解 `T01..Tn`（全部 `[ ]` 未勾选）
2. 只读 Advisor 执行 **Checkpoint (a)**，核查任务顺序、漏项与隐藏架构风险。
3. Main 吸收全部 Must-Fix 后，单独提交计划文档，确保后续每个业务任务 diff 纯净。

### Step 2：单线串行开发闭环（`T01 → Tn`）
每条任务严格按以下顺序流转：
1. **Main 实现 + 自验**：完成编码、单测、类型检查及对应验证脚本（暂不勾选 `TASKS.md`、暂不提交）。
2. **UI/UX 专项打磨（UI/交互类任务必跑）**：
   - 派 `claude/claude-opus-5-5`（`high`）对照 Shizuku 视觉规范与双端体验细则精修 UI/UX；
   - 精修完成后重新跑通 `.claude/skills/verify/` 实机验证，并由协调者亲眼检查留存截图。
3. **只读 Reviewer 终审**：
   - 审完整 `git diff` 与验证证据，首行输出 `VERDICT: PASS` 或 `VERDICT: REJECT`；
   - 每条任务最多 **5 轮**，若第 5 轮仍未过则在 `TASKS.md` 标 `[!]` 记录阻塞后进入下一条。
4. **提交与推进**：`VERDICT: PASS` 后由 Main 勾选 `[x]`、使用**英文 Conventional Commits** 提交（严禁添加 `Co-Authored-By` 等署名前缀）并推送。
   - **M3 Android 任务（`T13–T16`）CI 验证分支特例**：因本机无 JDK / Android SDK，Android 任务允许先推送至临时分支（如 `ci/android-t13`）触发 GitHub Actions Android CI（`on.push.branches` 包含 `main` 与 `ci/android-*`，并启用 `pull_request`）实跑单测、Lint、构建与 Roborazzi 截图测试；待 CI 全绿、下载截图 Artifact 完成 UI/UX 打磨且只读 Reviewer 输出 `VERDICT: PASS` 后，再合并回 `main`、勾选 `[x]` 并清理临时分支。

### Advisor 的 4 个硬介入节点
- **(a) 开工前**：审 `PRD.md` + `TechStack.md` + `TASKS.md`；
- **(b) 连拒 2 次**：同一任务连续第 2 次被 Reviewer 打回时，先定性根因与最小根治方案，避免补丁打地鼠；
- **(c) 卡壳 2 轮**：同一 Bug 调试 2 轮未定位根因时先会诊；
- **(d) 全局终审**：一轮全部 `T01..Tn` 推送完成后，按全量 commit 范围做全局终审并输出 `FINAL REVIEW: APPROVE | CONCERNS`。

---

## 4. UI 与跨端实机验证闭环

- **首个 UI 里程碑（M2 起步）**：第一时间按 [.claude/skills/verify/SKILL.md](../.claude/skills/verify/SKILL.md) 落地完整自动化验证脚本，并跑通 `Launch → Doctor → 1 drive → Cleanup` 冒烟，确认证据留在仓库外且临时端口完全释放。
- **Web 必检范围**：蓝白纯浅色 `64px` 净白顶栏、4 列原比例无裁切公开图墙（禁插文字卡）、ThumbHash 占位、FLIP `0px` 跳变全屏灯箱、直连 `4190` 动态 OG 元标签与私密/未知路由 `404` 校验、未登录鉴权与公开检索/R2 隐私隔离、私密库 `232px` 浅灰侧栏与上传/搜索/回收站、`#FFFFFF` 纯实底浮层滚底不透字、桌面多级菜单安全三角形与 `25ms` 错峰、点击空白/`Esc` 关闭零跳滚、断点静态切换与 `prefers-reduced-motion` `150ms` 降级、桌面 `1440×900` 与移动 `390×844` 默认态/hover 态截图与零横向溢出、`0` console error / pageerror / 4xx-5xx。
- **Android 必检范围**：自 `T13` 起经临时分支 `ci/android-*` 触发 GitHub Actions Android CI 实跑 `./gradlew testDebugUnitTest lintDebug assembleDebug` 全绿 + Share Intent/HEIC 转码/ML Kit 降级/FileProvider 转发契约单测 + 纯 JVM Compose 截图测试（Robolectric + Roborazzi）产出 Share Sheet、主图库 2 列瀑布流与看图页 PNG Artifact 供 UI 打磨与 Reviewer 下载目检 + 条件签名 Release APK 自动构建验证。
- **本地预览服务纪律**：改代码与跑自动化期间关闭本地预览端口节省内存；交付人工验收前主动拉起 `4180/4181` 确认全路由 `HTTP 200`，验收完毕立即关停。

---

## 5. 里程碑收官交付清单

每个大里程碑交付时固定附带：
1. 对照 `AC-1..AC-N` 的逐条达成状态；
2. Advisor `(d)` 全局终审原文结论；
3. `[!]` 未解决/阻塞项清单（0 项亦明确写明）；
4. 实机验证报告与关键截图证据，以及本地预览访问地址。
