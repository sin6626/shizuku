# DESIGN.md — Shizuku（雫）视觉与交互动效宪法

> **一静一动**：本文件合并雷电芽衣《AI 前端设计规范（5 模块静态视觉底线）》与《桌面端、网页与 iOS 应用动画优化教程（6 模块连续动效规范）》，作为 Shizuku（雫）Web 端与原生 Android 端所有 UI/UX 实现、`Claude Opus 5.5 (high)` 专项打磨及 `Claude Opus 5.5 (xhigh)` 严格审查的唯一规范基准。

---

## 第一部分 · 静态视觉与信息层级（5 模块）

### 1. 布局与信息
- **严禁框里套框**：禁止嵌套卡片（card inside card），禁止多余分割线。
- **严禁解释性废话**：禁止口号、副标题、冗余次级标签和解释界面用法的说明文字。
- **靠对齐与留白分层**：仅用对齐、字重与空间留白拉开信息层级，不靠外框和文案解释界面。

### 2. 视觉、配色与留白（蓝白纯浅色体系）
- **整体对标**：苹果官网级极简、干净、克制。
- **色彩比例（暂不做深色模式）**：**90% 纯白与中性灰（`#FFFFFF` / `#F5F5F7`）+ 10% 单一清透蓝强调色**（仅标核心动作或关键状态）。
- **视觉禁区**：**零渐变背景、零高饱和杂色、零霓虹、零复杂重投影卡片**。
- **轻重明暗对比**：标题更粗更深，正文更轻更淡。
- **1.5× 宽裕留白**：所有组件内边距与外边距放宽至普通页面的 **1.5 倍**；宁可留白，绝不硬塞。

### 3. 字体、网格与图标
- **字体**：全站统一 **`Geist`**，中文界面衔接干净系统黑体回退（`"Geist", -apple-system, BlinkMacSystemFont, "PingFang SC", "Noto Sans SC", sans-serif`）；数字计数启用等宽数字（`tabular-nums`）。
- **字号与字重**：
  - 标题：**`18px`**，粗体（`600` 或 `700`）；
  - 正文：**`16px` 或 `14px`**，常规/中等（`400` 或 `500`）。
- **文字色**：
  - 主文字：**`#181818`**；
  - 次级文字：**`#6A6A6A`**。
- **间距网格**：全站所有间距值必须为 **`4px` 的整数倍**（`4 / 8 / 12 / 16 / 24 / 32 / 48px`），无一例外。
- **圆角阶梯**：按组件尺寸与层级落在 **`8px` – `40px`** 之间（小按钮/输入 `8px` → 画片/常规卡片 `12px` → 浮层/菜单 `16px` → 大弹窗 `24px–32px` → 胶囊 `999px`），嵌套形状保持同心圆角。
- **图标规范**：全站统一 **`1.5px` 线性描边**图标库（Web 统一线性集、Android 匹配等粗线性矢量），每个图标严格为 **透明 `24px × 24px` 框内居中 `18px` 图形**。

### 4. 交互与桌面菜单
- **按意图显露控件**：图片卡片与列表项上的次要操作按钮（编辑、复制、移合集、删除等）**默认隐藏**；仅在用户悬停（hover）、键盘聚焦（focus）、滚动靠近或进入操作态时浮现，把画面 100% 还给图片本身。
- **桌面多级菜单**：必须同时实现 **打开延迟（open delay）+ 关闭延迟（close delay）+ 安全三角形（Safe Triangle）**——当指针从父项 A 移向子菜单 B 时，以当前指针与子菜单 B 上下两角构成安全三角形，指针在三角形内保持子菜单 B 打开且不误切经过的其他父项。

### 5. 渲染验收铁律
- **浏览器真实渲染结果是唯一标准**，而非代码里的理论计算值。
- 每次 UI 改动交付前，必须通过真实浏览器截取**默认态 + hover 态**（桌面 `1440×900` 与移动 `390×844`）并人工/协调者目检对齐、换行、1.5× 留白、实底不透字与零遮挡。

---

## 第二部分 · 连续过渡动效（6 模块）

完整平台实现、边缘清单与验收矩阵见 [docs/animation-spec.md](./docs/animation-spec.md)，核心铁律：
- **状态连续不闪断**：被操作的元素直接变形并移动到下一状态（a 页面导航、b 卡片展开灯箱、c 迷你上传/批量底栏展开、d 搜索筛选重排、e 摘要展开、f 控件角展开实底菜单、g 流动选择胶囊、h 布局重排），绝不消失再重现。
- **渲染与曲线**：只动 `transform` 与 `opacity`（不动画布局属性）；展开面板严格**纯白实底不透字**；主曲线统一 **`cubic-bezier(.32, .72, 0, 1)`**（手机全屏 `450–700ms` / 菜单 `350–500ms` / 胶囊 `400–450ms`，桌面取 **2/3 时长**，菜单子项错峰 `25ms`）。
- **手势与打断**：拖拽跟手 `1:1`（下拉卡片缩至 `0.82`），中途新操作立刻从当前帧接管、绝不锁输入；窗口缩放与断点切换不做过渡动画。
- **无障碍**：开启 Reduce Motion 时去掉位移与缩放，仅留 **`150ms` 纯淡入淡出**；打开/关闭浮层与灯箱准确迁移并归还焦点，首尾帧零像素跳动。

---

## 第三部分 · 已锁定设计系统定稿（Step 1–4 基准）

### 1. 视觉方向（Light-only · 纯白克莱因蓝画册）
- 暂不做深色主题，Web 端与 Android 端统一走 **纯白克莱因蓝画册（Gallery White & Cobalt）**。
- 品牌图标采用 **方案 M（叠影相片一雫）**（`assets/icon/icon-light.svg` / `android-foreground.svg` / `android-background.svg`）。

### 2. 精确设计令牌（CSS Custom Properties / Compose Theme 唯一真源）
```css
:root {
  /* Surfaces (90% neutral white & light gray, zero gradients) */
  --color-bg: #ffffff;
  --color-surface: #ffffff;
  --color-surface-subtle: #f5f5f7;
  --color-surface-panel: #ffffff;
  --color-fill: rgba(24, 24, 24, 0.05);
  --color-fill-hover: rgba(24, 24, 24, 0.09);
  --color-separator: rgba(24, 24, 24, 0.08);

  /* Text */
  --color-text: #181818;
  --color-text-secondary: #6a6a6a;

  /* Accent (10% Cobalt Blue, 6.7:1 contrast on #FFFFFF) */
  --color-accent: #1d4ed8;
  --color-accent-hover: #1e40af;
  --color-accent-soft: rgba(29, 78, 216, 0.08);
  --color-accent-border: rgba(29, 78, 216, 0.24);
  --color-on-accent: #ffffff;

  /* Semantic */
  --color-danger: #dc2626;
  --color-success: #15803d;

  /* Typography */
  --font-body: "Geist", -apple-system, BlinkMacSystemFont, "PingFang SC", "Noto Sans SC", sans-serif;
  --font-mono: "Geist Mono", ui-monospace, SFMono-Regular, Menlo, monospace;

  /* Spacing (4px grid) & Radii (8px–40px ladder) */
  --gallery-gap: 16px;
  --gallery-gap-mobile: 12px;
  --radius-control: 8px;
  --radius-tile: 12px;
  --radius-panel: 16px;
  --radius-dialog: 24px;
  --radius-pill: 999px;

  /* Elevation & Continuity Motion */
  --shadow-floating: 0 4px 16px rgba(24, 24, 24, 0.06);
  --motion-curve: cubic-bezier(0.32, 0.72, 0, 1);
}
```

### 3. 页面骨架（已锁定推荐布局）
- **公开图墙（`/` 与 `/c/:slug`，桌面端）**：`64px` 净白极简顶栏（左图标 + `Shizuku`、中流动合集胶囊切换、右搜索图标 +「进入私库」入口）+ **全幅 4 列纯图片瀑布流**（超宽屏上限 5 列，平板 3 列，移动 2 列）。
  - **绝对禁止在瀑布流内插入文字介绍卡**；每张图按真实原图宽高比排布、严禁强行裁切头部；纯白底图加极轻 `inset 0 0 0 1px rgba(24,24,24,0.08)` 发丝线区分画布。
- **私人收图库（`/library`，桌面端）**：左侧 `232px` `#F5F5F7` 浅灰无框侧栏（品牌标、`+ 上传图片` 深钴蓝主按钮、图库视图「全部收藏 / 未整理 / 已公开 / 回收站」、合集清单、底部「设置与 API Token」与「查看公开图墙」）+ 右侧 `#FFFFFF` 主画布（`64px` 顶栏：`⌘K` 全文/OCR 搜索框 +「全部 / 仅私密 / 已公开」流动胶囊 + 筛选菜单；下方 4 列原比例瀑布流；已公开图片左上角纯白蓝点药丸「已公开」，右上角次要操作按钮默认隐藏、Hover/Focus 浮出；支持拖拽/粘贴上传与底部 `#FFFFFF` 纯白实底浮动多选操作条）。
- **灯箱与详情抽屉（`/m/:id`）**：列表项点击后走 Continuity FLIP 展开；左侧 `#F5F5F7` 呼吸舞台完整呈现原图（左上角纯白药丸返回、右上角计数与 `Esc` 提示）；右侧 `340px` `#FFFFFF` 实底信息栏（标题、分辨率/格式/大小、复制图片/公开链接、私库模式下展示「公开展出」开关 + 合集标签 + 私人备注 + 端侧 OCR 索引 + 原图签名下载/删除；公开访客模式下严禁出现备注、OCR 与原图下载）。
- **私库登录（`/login`）**：极简纯白居中登录表单（图标 + `Shizuku` + 管理口令输入 + 深钴蓝「进入私人图库」按钮 +「返回公开图墙」文字链），零广告与废话。
- **Android 端（Jetpack Compose + Material 3 浅色蓝白主题）**：
  - 主图库：顶部极简 `Shizuku` + 搜索图标，中间 2 列无裁切原比例瀑布流（`12dp` 缝隙、`12dp` 圆角），底部单手悬浮纯白实底胶囊导航（`图库` / `合集` / 深钴蓝圆形 `+` 收图按钮）。
  - 系统分享收图（`ACTION_SEND` / `ACTION_SEND_MULTIPLE`）：圆角 `28dp` 纯白实底半屏 BottomSheet，呈现缩略图、尺寸与「端侧 OCR 已识别 N 字」微标、默认私密提示、合集胶囊点选、标签/备注输入、底部深钴蓝「存入 Shizuku」主按钮。

### 4. 响应断点（静态跳变，无 resize 过渡）
- `≥ 1280px`：4 列（超宽屏上限 5 列），`32px` 外边距 / `16px` 缝隙，私库常驻 `232px` 浅灰侧栏。
- `768px – 1279px`：3 列，`24px` 外边距 / `16px` 缝隙，私库可收起纯白实底抽屉。
- `< 768px / Android`：2 列，`16px` 外边距 / `12px` 缝隙，底部单手悬浮胶囊，长按多选 / 点按进灯箱。
