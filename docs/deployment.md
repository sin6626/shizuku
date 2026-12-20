# Deploying Shizuku

This guide takes Shizuku from the quick start in the [README](../README.md) to a real deployment: Cloudflare R2 for the pictures, HTTPS behind a reverse proxy, GitHub or Google sign-in, and backups. It ends with local development, the isolated verification stack and Android builds.

## What you need

- A Linux host with Docker. The container is capped at 512 MB of memory; a 2 vCPU / 2 GB VPS is enough.
- A domain for the site, for example `gallery.example.com`, and one for public pictures, for example `media.example.com`.
- A Cloudflare account with R2, or any other S3-compatible storage.

## 1. Two buckets and their CORS rules

Shizuku keeps every original in a private bucket and copies only the 640px thumbnail and the 1920px display image of a published picture into a public bucket.

1. Create a private bucket, for example `shizuku-private`. Leave public access off.
2. Create a public bucket, for example `shizuku-public`, and connect your public picture domain to it (`https://media.example.com`).
3. Create an R2 API token that can read and write both buckets, and nothing else.
4. Point the site's DNS record at your host.

Browsers upload straight into the private bucket through presigned URLs, and the viewer fetches display images to copy them to the clipboard, so both buckets need CORS rules. Replace the origin with your site's.

Private bucket:

```json
[
  {
    "AllowedOrigins": ["https://gallery.example.com"],
    "AllowedMethods": ["PUT", "GET", "HEAD"],
    "AllowedHeaders": ["Content-Type", "Content-Length"],
    "ExposeHeaders": ["ETag", "Content-Length", "Content-Type"],
    "MaxAgeSeconds": 3600
  }
]
```

Public bucket:

```json
[
  {
    "AllowedOrigins": ["*"],
    "AllowedMethods": ["GET", "HEAD"],
    "AllowedHeaders": ["Content-Type"],
    "ExposeHeaders": ["ETag", "Content-Length", "Content-Type", "Cache-Control"],
    "MaxAgeSeconds": 86400
  }
]
```

These are the rules `buildR2CorsPolicies` in `apps/server/src/storage/cors.ts` produces. The public bucket may list your site's origin instead of `*`.

## 2. Build the image and write `.env`

Work in a deployment directory such as `/srv/shizuku`.

```bash
git clone https://github.com/sin6626/shizuku.git /srv/shizuku
cd /srv/shizuku

# The container runs as the node user (uid and gid 1000) and writes to ./data
mkdir -p data/backups
chown -R 1000:1000 data

docker build -t shizuku:latest .

# scrypt hash of the admin password, for ADMIN_PASSWORD_HASH
docker run --rm shizuku:latest node -e "import('./apps/server/dist/auth/password.js').then((m) => m.hashPassword(process.argv[1])).then(console.log)" 'your-strong-password'

# Random secrets for SESSION_SECRET and STORAGE_ENCRYPTION_KEY
openssl rand -hex 32
openssl rand -hex 32

cp .env.example .env
```

Then fill in `.env`:

| Variable | Value |
| --- | --- |
| `SITE_BASE_URL` | `https://gallery.example.com` |
| `SITE_TITLE`, `SITE_DESCRIPTION` | Used in page titles and in the preview cards of shared links |
| `ADMIN_PASSWORD_HASH` | The `scrypt:…` hash from above |
| `SESSION_SECRET` | At least 32 random characters; 64 hex characters from `openssl rand -hex 32` |
| `SESSION_TTL_DAYS` | How long a sign-in lasts, 1 to 365 days (default 30) |
| `SECURE_COOKIE` | `true` behind HTTPS (the default in production) |
| `TRUST_PROXY` | `true` behind a reverse proxy that overwrites the client address headers (see step 3) |
| `STORAGE_MODE` | `r2` |
| `R2_ENDPOINT` | `https://<account-id>.r2.cloudflarestorage.com` |
| `R2_REGION` | `auto` |
| `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` | The R2 API token from step 1 |
| `R2_PRIVATE_BUCKET`, `R2_PUBLIC_BUCKET` | `shizuku-private`, `shizuku-public` |
| `PUBLIC_MEDIA_BASE_URL` | `https://media.example.com` |
| `STORAGE_ENCRYPTION_KEY` | Optional but recommended before you add a storage profile in Settings: at least 32 characters. It encrypts those profiles' secrets in SQLite, so rotating `SESSION_SECRET` later leaves them readable. Without it they are encrypted with a key derived from `SESSION_SECRET`, and re-encrypted automatically once you add it. |
| `STORAGE_ALLOW_PRIVATE_ENDPOINTS` | `true` only for a self-hosted MinIO on a private address or plain `http://`. Link-local and cloud metadata addresses (`169.254.0.0/16`, `fe80::/10`) stay blocked either way. |

`docker-compose.prod.yml` already sets `NODE_ENV=production`, `HOST=0.0.0.0`, `PORT=4180`, `WEB_DIST_DIR` and `DATABASE_PATH=/app/data/shizuku.db` inside the container, so a `.env` copied from a development machine cannot change where the server listens.

## 3. Start the container behind a reverse proxy

```bash
docker compose -f docker-compose.prod.yml up -d
curl -fsS http://127.0.0.1:4180/api/health
```

The container listens only on the host's loopback, `127.0.0.1:4180`, and has a built-in health check on `/api/health`. Put OpenResty, Nginx or Caddy in front of it for TLS and proxy `https://gallery.example.com` to `http://127.0.0.1:4180`. Uploads go from the browser straight to R2, so the proxy never buffers large request bodies.

With `TRUST_PROXY=true`, the sign-in rate limit reads the client address from `CF-Connecting-IP`, then from the first value of `X-Forwarded-For`. If Cloudflare does not proxy your traffic (DNS only), the proxy must overwrite these headers rather than pass them through, or a visitor can forge them to get around the limit:

```nginx
proxy_set_header Host $host;
proxy_set_header X-Real-IP $remote_addr;
proxy_set_header X-Forwarded-For $remote_addr;
proxy_set_header X-Forwarded-Proto $scheme;
proxy_set_header CF-Connecting-IP "";
```

With `TRUST_PROXY=false` behind Docker's bridge network, every visitor appears to come from the same gateway address and shares one sign-in limit.

To upgrade, pull and rebuild:

```bash
git pull
docker compose -f docker-compose.prod.yml up -d --build
```

## 4. GitHub and Google sign-in (optional)

The password always works. To add GitHub or Google:

1. Create a GitHub OAuth app with the callback `https://gallery.example.com/api/v1/auth/oauth/github/callback`, and/or a Google OAuth web client with the callback `https://gallery.example.com/api/v1/auth/oauth/google/callback`.
2. Set `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET`, and/or `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.
3. Set `ADMIN_EMAILS` to a comma-separated list of the addresses allowed in. It is required once a provider is set, and an account gets in only if the provider marks one of these addresses as verified.
4. `OAUTH_CALLBACK_BASE_URL` defaults to `SITE_BASE_URL`. In local development set it to `http://127.0.0.1:4181` so the Vite proxy forwards the callback.

Sign-in uses PKCE (`S256`) and a random `state` kept for 10 minutes in a signed cookie. The name and avatar of the last account to sign in become the byline on the public wall; the name can be changed in Settings.

## 5. Back up the database

SQLite runs in WAL mode, so never copy a live `shizuku.db` with `cp`. `scripts/backup-sqlite.mjs` uses SQLite's online backup, writes to a temporary file and renames it into place. Backups go to `/app/data/backups` (`./data/backups` on the host) and are kept for `BACKUP_RETENTION_DAYS` days, 14 by default.

```bash
# Back up now
docker exec shizuku node scripts/backup-sqlite.mjs

# Every day at 03:00
0 3 * * * docker exec shizuku node scripts/backup-sqlite.mjs >> /var/log/shizuku-backup.log 2>&1
```

Storage profiles added in Settings live in the same database, with their secrets encrypted. When you restore a backup on another machine, bring the same `STORAGE_ENCRYPTION_KEY` (or `SESSION_SECRET` if you never set one). Otherwise those profiles open locked: the public wall still shows their pictures, and entering the secret again in Settings unlocks them. Before rolling back to a release older than multiple storage profiles, switch back to the built-in storage and make sure no picture lives in a custom profile.

## 6. Tokens and the Android app

- In Settings, issue a `read` token for an agent that only looks things up, and a `write` token for the Android app or an agent that files pictures. Revoking a token takes effect at once.
- The Android app asks for the site address and a token. Signed APKs are on [Releases](https://github.com/sin6626/shizuku/releases).
- To publish your own signed builds, add `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` and `ANDROID_KEY_PASSWORD` to the repository's Actions secrets and push a `v*` tag. `.github/workflows/android-release.yml` decodes the keystore into `$RUNNER_TEMP`, removes it when the job ends, and attaches the signed APK and `SHA256SUMS.txt` to the release. Without the secrets it uploads an unsigned APK as a workflow artifact and skips the release.

## Local development

Node.js 22 or later (24 recommended) and pnpm 10 or later (12 recommended). This repository uses pnpm only.

```bash
pnpm install
cp .env.example .env    # local storage on disk and SQLite; no R2 needed
pnpm dev                # API on http://127.0.0.1:4180, web on http://127.0.0.1:4181
```

```bash
pnpm typecheck    # strict TypeScript across the workspace
pnpm test         # Vitest for shared, server and web
pnpm build        # shared, server and the web bundle in apps/web/dist
pnpm check:loc    # no source file over 1000 lines, no npm or npx, no private paths
pnpm backup:db    # the same SQLite backup as above
```

## Isolated verification

Browser verification runs on its own ports, `4190` (API), `4191` (web) and `4192` (a fake S3), with a temporary SQLite database and local storage, so it never touches the development stack on `4180` and `4181`. Screenshots and `report.json` go to `/tmp/shizuku-verify-<run>/evidence/`, outside the repository. The full procedure is in [`.claude/skills/verify/SKILL.md`](../.claude/skills/verify/SKILL.md).

```bash
export RUN_ID="local-$(date +%Y%m%d-%H%M%S)"
export VERIFY_DIR="/tmp/shizuku-verify-${RUN_ID}" API_PORT=4190 WEB_PORT=4191 FAKE_S3_PORT=4192
bash .claude/skills/verify/scripts/launch.sh
bash .claude/skills/verify/scripts/doctor.sh
node .claude/skills/verify/scripts/verify-interactions.mjs --suite all --verify-dir "${VERIFY_DIR}"
bash .claude/skills/verify/scripts/cleanup.sh

# Production routing, preview cards and 404s, straight against 127.0.0.1:4190 (run pnpm build first)
bash .claude/skills/verify/scripts/verify-prod-shell.sh
```

To show the site with your own pictures instead of the test set, add `PREVIEW_ASSET_DIR=/path/to/pictures` to `launch.sh`. An optional `manifest.json` in that folder sets titles, collections and dates; see `.claude/skills/verify/scripts/preview-assets.mjs`. The verification suites refuse to run against such a stack.

## Android builds

The Android project is in `apps/android` (`minSdk 28`, `targetSdk 35`). With JDK 17 and the Android SDK installed:

```bash
cd apps/android
./gradlew testDebugUnitTest lintDebug assembleDebug assembleRelease
```

CI (`.github/workflows/ci.yml`) runs the same tasks plus screenshot tests on every push to `main` and on pull requests, and uploads the debug APK and an unsigned R8 release APK as artifacts.
