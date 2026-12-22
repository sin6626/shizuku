<p align="center">
  <img src="./assets/icon/icon-light.svg" alt="" width="96" height="96" />
</p>

<h1 align="center">Shizuku 雫</h1>

<p align="center">
  自托管的个人图库。收下的图只有你看得见，挑出来的那几张挂上公开的墙。
</p>

<p align="center">
  <a href="https://gallery.sin6626.me">在线演示</a> ·
  <a href="https://github.com/sin6626/shizuku/releases">Android 下载</a> ·
  <a href="./LICENSE">MIT 许可证</a>
</p>

<p align="center"><a href="./README.md">English</a> · <b>简体中文</b></p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/showcase/hero-dark.webp" />
  <img src="./assets/showcase/hero-light.webp" alt="公开图墙：一根顶栏，左边是主人的署名，中间是合集，右边是工具；下面是一整面挂在流动蓝色水面上的名画。" />
</picture>

## 演示

https://github.com/user-attachments/assets/8df736d7-264a-498d-8e74-c58b8eada312

## 为什么做它

好看的图到处都是：X 上的插画、视频里的一帧、值得留下的截图。平时顺手发给朋友，过阵子再想找，已经沉在聊天记录里了。Shizuku 是放它们的地方。收进来的图默认私密；想给人看的那几张挂到公开的墙上，分享出去的链接自带预览卡片。

雫（しずく）是一滴水。整站只有一个视觉记号，也从这里来：图先是蓝白的，到了才显色，像纸吸了水。

## 公开图墙

顶栏只有一根，分三段。左边是字标和主人的署名：彩色头像、名字、墙上一共几张（旧式数字）。中间是公开合集。右边是搜索、三种挂法 `墙 · 廊 · 目`、深浅切换，以及通往私库的锁。

顶栏下面直接是图。图一行一行挂满，每行差不多一样高，一张也不裁。图背后是 GPU 画的流动水面（先用 WebGPU，不行换 WebGL2，再不行就是一整块颜色），没人看得见的时候它就停下不画。

同一批图有三种挂法：

- **墙**：两端对齐的一行行，每张图都完整。
- **廊**：一面横着走的长墙，滚轮、拖动、方向键都能走。每件作品下面挂两行展签（滴号和标题，日期和尺寸），再往下是一根发丝地平线，地平线下的薄水里有淡淡的倒影。
- **目**：按天排的接触印样。小图都是蓝白的，指到哪张哪张显色，同时放到右边的看片台上，四角有裁切标记。

最后一页到齐时，墙底是封底：`Fin.`、编号 `№ 001 — 009` 和起讫日期。「目」的封底还留着整面墙的一条胶片和一把带日期的标尺。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/showcase/gallery-views-dark.webp" />
  <img src="./assets/showcase/gallery-views-light.webp" alt="上：「廊」，两件作品挂着两行展签，下面是发丝地平线和水里的倒影。下：「目」，按天排的接触印样、胶片、日期标尺和 Fin.，右边看片台上是一张浮世绘，四角有裁切标记。" />
</picture>

点开一张图，它从墙上那一格放大到一片静水上，前后两张在屏幕边缘各露出一条。点一下图，说明和「复制图片」才浮出来。外观可以跟随系统，也可以固定浅色或深色；切换时，新的颜色像水位一样从页脚升上来。

字分三个声部，外加一套数字：

- 名字、标题、合集名：中文用霞鹜文楷屏幕版，西文用 Instrument Serif 斜体。
- 控件和正文：系统字体。
- 编号、日期、尺寸：Xanh Mono，比如 `№ 025`、`2026.12.17`。
- 顶栏里的张数：EB Garamond 的旧式数字。自托管的数字子集约 7 KB，保留了 OpenType `onum`，切法见 [`scripts/subset-figures.mjs`](./scripts/subset-figures.mjs)。

## 暗房：私库

私库照暗房里的工作台来排。侧栏像一本书的目录：全部、未整理、回收站，然后是合集（用展示字体），张数补零到三位。图按天分组。多选时，选中的留在彩色里，其余退回蓝白，底部批量栏用滴号列出选了哪几张。上传只在右下角一张小卡里说话。删掉的图在回收站留 30 天。

设置页是一张规格单：公开页署名、图床、API Token、外观、会话，一节一行，行与行之间只有发丝线。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/showcase/darkroom-dark.webp" />
  <img src="./assets/showcase/darkroom-light.webp" alt="上：私库，左边是目录式侧栏，图按天分组，选中的三张保持彩色，其余是蓝白，底部批量栏写着 № 010 · 007 · 005。下：排成规格单的设置页。" />
</picture>

在私库里打开一张图，它放在看片台上，下面是这一列的胶片，右边是规格单：标题、备注、标签、合集、来源、认出的字、档案，每一节离开就保存。

## 扉页：登录

登录页左边是扉页，右边是看片台。可以用 GitHub、Google 或口令登录；第三方登录走 PKCE，只有列在 `ADMIN_EMAILS` 里、且服务商确认过的邮箱能进。右边是原创插画 Shin：一开始是蓝白的，每输一个字落一滴水，开始登录时整张显色。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/showcase/login-dark.webp" />
  <img src="./assets/showcase/login-light.webp" alt="登录页：左边是标题、GitHub 和 Google 登录按钮与口令登录链接；右边裁切标记里是一张少女插画，大部分是蓝白，几处已经显色。" />
</picture>

## 存储与隐私

- 原图只放在私有桶。公开一张图时，只把 640px 缩略图和 1920px 展示图（GIF 保持原样）复制到公开桶；取消公开就删掉这两份。
- 公开页面和公开接口里不会出现备注、图内文字和原图的存储路径。
- 图床可以是 Cloudflare R2，也可以是任何 S3 兼容服务，包括 MinIO。设置页里能加好几个、随时切换；每张图记得自己在哪个图床，切换后旧图照常显示。图床密钥用 AES-256-GCM 加密后才存进数据库。
- 搜索覆盖标题、标签、备注和图内文字，中文子串搜索用 SQLite FTS5 trigram。公开搜索只看标题和标签。
- 可以签发随时能吊销的 API Token（`read` / `write`），让 AI Agent 帮你找图、看缩略图、补标题、打标签、写摘要、归合集。

## Android 客户端

Kotlin + Jetpack Compose 写的原生客户端，支持 Android 9 及以上。它打开的是同一座私库，收图也主要靠它。

https://github.com/user-attachments/assets/9372e399-677f-471d-8212-78f8c1d4993a

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/showcase/android-dark.webp" />
  <img src="./assets/showcase/android-light.webp" alt="三张手机画面。左：图墙，名画挂满整面墙，底部的玻璃底栏折射着下面的《神奈川冲浪里》。中：目录，四个合集和各自的张数。右：《神奈川冲浪里》立在看片台上，四角有裁切标记，下面是胶片条和标题。" />
</picture>

### 墙

首页只有一面墙，没有标签栏，也没有日期标题。图一行一行挂满，每行差不多一样高，一张也不裁；两根手指捏一捏，可以把行调高或调矮。顶栏虚化着从它下面经过的图，里面有一根细线，看到哪里就满到哪里。

底部的底栏是液态玻璃，实时折射、虚化、提亮压在它下面的画。Android 12 只有虚化，没有折射；更早的系统换成接近实底的底栏，保证字看得清。点底栏上的地名，目录就从玻璃里长出来：每个合集和张数、回收站、设置，以及通往公开图墙的出口。往下一拉就收回去。

### 看片台

点一张图，它离开墙面，从底栏下面穿过去，立在看片台上，四角是裁切标记。下面一条胶片是当前这一列，只有台上这张是彩色的，其余都是蓝白。把文字往上拉，可以写标题、标签、备注，选合集；画幅跟着一起缩小，是同一个动作。

- **复制图片**：把屏幕上这张放进剪贴板。
- **转发图片**：把屏幕上这张交给聊天或别的 App。
- **存到相册**：取回原图，存进系统相册。只有这一项会写相册。

### 收图

- 在任何 App 里分享到 Shizuku，半屏面板接住图就收起，上传在后台继续。
- 刚复制了图片，打开 App，底栏会问要不要收进来；旁边也有粘贴按钮。
- 从系统照片选择器里一次选多张。

图里的中英文用 ML Kit 在手机上离线识别（模型第一次由 Google Play 服务下载），认出的字和标题、标签、备注一起进搜索。

### 更新

打开 App 时会查一次有没有新版本。点一下就下载 APK，用 GitHub 公布的 SHA-256 核对，再交给系统安装。

签名并经 R8 压缩的 APK 约 6 MB，前往 [Releases](https://github.com/sin6626/shizuku/releases/latest) 下载最新版本。

## 用 Docker 自托管

整站是一个容器，内存上限 512 MB，2 核 2 GB 的 VPS 就够。

```bash
git clone https://github.com/sin6626/shizuku.git
cd shizuku
mkdir -p data && chown -R 1000:1000 data   # 容器以 uid 1000 运行
cp .env.example .env
docker build -t shizuku:latest .

# 生成 ADMIN_PASSWORD_HASH
docker run --rm shizuku:latest node -e "import('./apps/server/dist/auth/password.js').then((m) => m.hashPassword(process.argv[1])).then(console.log)" '你的口令'
# 生成 SESSION_SECRET
openssl rand -hex 32
```

把两个值填进 `.env`，然后启动：

```bash
docker compose -f docker-compose.prod.yml up -d
curl -fsS http://127.0.0.1:4180/api/health
```

打开 `http://127.0.0.1:4180/login`。默认图存在 `./data` 下的本地目录（`STORAGE_MODE=local-mock`），试用足够。正式部署（R2、HTTPS、GitHub / Google 登录、备份）请看 [docs/deployment.md](./docs/deployment.md)（英文）。

## 架构速览

```text
apps/web          React 19、Vite、Tailwind CSS v4、Base UI、Motion   公开图墙与私库
apps/server       Hono、Drizzle、SQLite（WAL、FTS5）、sharp、AWS SDK  接口、上传、缩略图、预览卡片
apps/android      Kotlin、Jetpack Compose、Room、WorkManager、Coil 3、ML Kit
packages/shared   Web 与服务端共用的 Zod Schema、公开与私密 DTO
```

上传时，浏览器或手机拿预签名地址把图直接传进私有桶，单张最大 25 MB。服务端随后核对 SHA-256，生成缩略图、展示图和 ThumbHash，一次只处理一张，小机器也不会把内存用光。其余数据都在一个 SQLite 文件里。

| 文档 | 内容 |
| --- | --- |
| [docs/deployment.md](./docs/deployment.md) | R2 双桶与 CORS、环境变量、反向代理、第三方登录、备份、本地开发与验证（英文） |
| [DESIGN.md](./DESIGN.md) | 视觉与动效规范 |
| [PRD.md](./PRD.md) | 产品需求与验收标准 |
| [TechStack.md](./TechStack.md) | 架构、数据模型与接口契约 |
| [Agent.md](./Agent.md) | 工程规则与自动化防线表 |

## 致谢

截图和演示片里的画作来自大都会艺术博物馆开放获取（CC0）：奥迪隆·雷东、透纳、葛饰北斋、安娜·阿特金斯、梵高、歌川广重、塞尚、马奈、克里姆特、亨利·卢梭、图卢兹-罗特列克。霞鹜文楷屏幕版、Instrument Serif、Xanh Mono 和 EB Garamond 均以 SIL Open Font License 授权。

## 许可证

[MIT](./LICENSE)
