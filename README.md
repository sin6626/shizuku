<p align="center">
  <img src="./assets/icon/icon-light.svg" alt="" width="96" height="96" />
</p>

<h1 align="center">Shizuku 雫</h1>

<p align="center">
  A self-hosted picture library. What you keep stays private; what you choose hangs on a public wall.
</p>

<p align="center">
  <a href="https://gallery.sin6626.me">Live demo</a> ·
  <a href="https://github.com/sin6626/shizuku/releases">Android releases</a> ·
  <a href="./LICENSE">MIT License</a>
</p>

<p align="center"><b>English</b> · <a href="./README.zh-CN.md">简体中文</a></p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/showcase/hero-dark.webp" />
  <img src="./assets/showcase/hero-light.webp" alt="The public wall: a single top bar with the owner's byline on the left, the collections in the middle and the tools on the right, over paintings hung edge to edge on moving blue water." />
</picture>

## Demo

https://github.com/user-attachments/assets/8df736d7-264a-498d-8e74-c58b8eada312

## Why

Good pictures turn up everywhere: an illustration on X, a frame from a video, a screenshot worth keeping. They usually get sent to a friend and then sink in the chat. Shizuku is a place to put them. Everything you add is private. The few you want to show go on a public wall, and a shared link to one carries its own preview card.

雫 (*shizuku*) means a drop of water. The site's one visual mark comes from it: a picture waits in blue and white, then develops into colour, the way paper takes up water.

## The public wall

There is one top bar, in three parts. On the left is the wordmark and the owner's byline: their face in its own colours, their name, and how many pictures hang, in oldstyle figures. The public collections sit in the middle. On the right are search, the three ways to hang the wall (墙 · 廊 · 目), the theme switch, and the lock to the private library.

The pictures start right under the bar. They hang edge to edge in rows of about the same height, and none is cropped. Behind them is moving water drawn on the GPU (WebGPU, then WebGL2, then a flat colour if neither is available). It stops drawing whenever nobody can see it.

The same pictures can hang three ways:

- **墙 Wall.** Justified rows, every picture whole.
- **廊 Hall.** One long wall you walk sideways with the wheel, a drag or the arrow keys. Each work has a two-line label (number and title, then date and size) above a hairline horizon, and a faint reflection in a thin sheet of water below it.
- **目 Index.** A contact sheet grouped by day. Every thumbnail is blue and white except the one you point at, which develops and appears on a light table inside four crop marks.

When the last page is in, the wall ends with a colophon: `Fin.`, the numbering `№ 001 — 009` and the date span. The index adds a film strip of the whole wall and a dated ruler under it.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/showcase/gallery-views-dark.webp" />
  <img src="./assets/showcase/gallery-views-light.webp" alt="Top: the Hall, two framed works with two-line labels above a hairline horizon and their reflections in a band of water. Bottom: the Index, a contact sheet by day with a film strip, a dated ruler and Fin., next to a light table showing one woodblock print inside crop marks." />
</picture>

Opening a picture grows it from its place on the wall onto still water, with its neighbours showing at the edges of the screen. Tap it for the caption and a button that copies the image. The site follows the system theme or stays light or dark; switching rises from the foot of the page like water.

Type is set in three voices and one set of figures:

- Names, titles and collection names: LXGW WenKai Screen for Chinese, Instrument Serif italic for Latin.
- Controls and text: the system font.
- Numbers, dates and sizes: Xanh Mono, as in `№ 025` and `2026.12.17`.
- The count in the top bar: EB Garamond oldstyle figures, from a 7 KB self-hosted subset that keeps the OpenType `onum` feature ([`scripts/subset-figures.mjs`](./scripts/subset-figures.mjs)).

## The darkroom

The private library is laid out like a darkroom work table. The sidebar reads like a table of contents: All, Unsorted, Trash, then the collections in the display face, with zero-padded counts. Pictures are grouped by day. When you select a few, they stay in colour and the rest step back into blue and white, and the batch bar lists the chosen ones by number. Uploads report in one small card in the corner. Deleted pictures wait in the trash for 30 days.

Settings is a specification sheet with one row per section: the public byline, storage, API tokens, appearance and session, separated by hairlines.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/showcase/darkroom-dark.webp" />
  <img src="./assets/showcase/darkroom-light.webp" alt="Top: the private library with a table-of-contents sidebar, pictures grouped by day, three selected pictures in colour and the rest in blue and white, and a batch bar listing № 010 · 007 · 005. Bottom: the settings page laid out as a specification sheet." />
</picture>

A picture opened in the library goes onto a light table, with a film strip of the current list underneath and a spec sheet on the right: title, note, tags, collections, source, recognised text and file details. Each field saves when you leave it.

## Sign-in

The sign-in page is a title page facing a light table. You can sign in with GitHub, Google or a password. OAuth uses PKCE, and only verified addresses listed in `ADMIN_EMAILS` get in. The picture is Shin, an original illustration. She starts in blue and white, a drop of water falls on her for each character you type, and she develops fully when you sign in.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/showcase/login-dark.webp" />
  <img src="./assets/showcase/login-light.webp" alt="The sign-in page: on the left the title, GitHub and Google buttons and a password link; on the right an illustration of a girl, mostly blue and white with a few patches developed into colour, inside crop marks." />
</picture>

## Storage and privacy

- Originals stay in a private bucket. Publishing a picture copies only a 640px thumbnail and a 1920px display image (a GIF stays a GIF) to the public bucket. Unpublishing deletes those copies.
- Public pages and the public API never carry notes, recognised text or original file keys.
- Storage can be Cloudflare R2 or any S3-compatible service, MinIO included. You can add several in Settings and switch between them. Each picture remembers where it lives, so older pictures keep loading after a switch. Storage secrets are encrypted with AES-256-GCM.
- Search covers titles, tags, notes and recognised text. Chinese substring search runs on SQLite FTS5 with trigrams. Public search sees titles and tags only.
- Revocable API tokens with `read` or `write` scope let an AI agent search the library, read thumbnails, and add titles, tags, summaries and collections.

## Android

A native client in Kotlin and Jetpack Compose, for Android 9 and later. It holds the same private library, and it is the quickest way to collect pictures.

https://github.com/user-attachments/assets/9372e399-677f-471d-8212-78f8c1d4993a

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/showcase/android-dark.webp" />
  <img src="./assets/showcase/android-light.webp" alt="Three phone screens. Left: the wall, paintings hung edge to edge with a glass dock bending The Great Wave underneath it. Middle: the table of contents, with four collections and their counts. Right: The Great Wave on the light table inside crop marks, over a film strip and its title." />
</picture>

### The wall

There is only the wall: no tabs and no day headings. Pictures hang in rows of about the same height, every one whole, and two fingers make the rows taller or shorter. The bar at the top blurs what passes under it, and a thin line in it fills as you go down.

The dock at the bottom is liquid glass. It bends, blurs and brightens the pictures lying under it, live. Android 12 gets the blur without the bend; older versions get a nearly solid bar, so its words stay readable. Tap the place name on the dock and the table of contents grows out of the glass: every collection with its count, the trash, settings, and the way out to the public wall. Pull it down to close it.

### The light table

Tap a picture and it leaves the wall, passes under the dock, and stands on a light table inside eight crop marks. A film strip of the current list runs below it; every frame is blue and white except the one on the table. Pull up the words to write a title, tags or a note, or to choose collections, and the picture shrinks above them in the same motion.

- **Copy** puts the picture on screen on the clipboard.
- **Forward** hands the picture on screen to a chat or any other app.
- **Save to album** fetches the original and keeps it in the photo gallery. Only this one writes there.

### Taking pictures in

- Share a picture to Shizuku from any app. A half sheet takes it and closes, and the upload carries on in the background.
- Copy an image, open the app, and the dock offers to take it in. There is a paste button too.
- Pick several at once from the system photo picker.

Text in pictures is recognised on the phone, offline, with ML Kit (Chinese and Latin; the model comes once through Google Play services). The words go into search along with titles, tags and notes.

### Updates

The app looks for a newer release when you open it. One tap downloads the APK, checks it against the SHA-256 GitHub publishes, and hands it to Android's installer.

The signed, R8-minified APK is about 6 MB. Download the latest build from [Releases](https://github.com/sin6626/shizuku/releases/latest).

## Self-host with Docker

Shizuku runs as one container with a 512 MB memory limit, so a 2 vCPU / 2 GB VPS is enough.

```bash
git clone https://github.com/sin6626/shizuku.git
cd shizuku
mkdir -p data && chown -R 1000:1000 data   # the container runs as uid 1000
cp .env.example .env
docker build -t shizuku:latest .

# Hash for ADMIN_PASSWORD_HASH
docker run --rm shizuku:latest node -e "import('./apps/server/dist/auth/password.js').then((m) => m.hashPassword(process.argv[1])).then(console.log)" 'your-password'
# Value for SESSION_SECRET
openssl rand -hex 32
```

Put both values into `.env`, then start it:

```bash
docker compose -f docker-compose.prod.yml up -d
curl -fsS http://127.0.0.1:4180/api/health
```

Open `http://127.0.0.1:4180/login`. Out of the box, pictures are stored on disk under `./data` (`STORAGE_MODE=local-mock`), which is enough to try it. For a real deployment with R2, HTTPS, GitHub or Google sign-in and backups, follow [docs/deployment.md](./docs/deployment.md).

## How it fits together

```text
apps/web          React 19, Vite, Tailwind CSS v4, Base UI, Motion   public wall and private library
apps/server       Hono, Drizzle, SQLite (WAL, FTS5), sharp, AWS SDK  API, uploads, thumbnails, preview cards
apps/android      Kotlin, Jetpack Compose, Room, WorkManager, Coil 3, ML Kit
packages/shared   Zod schemas and the public and private DTOs shared by web and server
```

Uploads go from the browser or the phone straight into the private bucket through a presigned URL, up to 25 MB. The server then checks the file's SHA-256 and makes the thumbnail, the display image and a ThumbHash, one picture at a time so a small server never runs out of memory. Everything else lives in one SQLite file.

| Document | Contents |
| --- | --- |
| [docs/deployment.md](./docs/deployment.md) | R2 buckets and CORS, environment variables, reverse proxy, sign-in, backups, local development and verification |
| [DESIGN.md](./DESIGN.md) | Visual and motion rules (Chinese) |
| [PRD.md](./PRD.md) | Requirements and acceptance criteria (Chinese) |
| [TechStack.md](./TechStack.md) | Architecture, data model and API contract (Chinese) |
| [Agent.md](./Agent.md) | Engineering rules and the table of automated guards (Chinese) |

## Credits

The paintings in the screenshots and films are CC0 works from The Metropolitan Museum of Art Open Access collection, by Odilon Redon, J. M. W. Turner, Katsushika Hokusai, Anna Atkins, Vincent van Gogh, Utagawa Hiroshige, Paul Cézanne, Édouard Manet, Gustav Klimt, Henri Rousseau and Henri de Toulouse-Lautrec. LXGW WenKai Screen, Instrument Serif, Xanh Mono and EB Garamond are licensed under the SIL Open Font License.

## License

[MIT](./LICENSE)
