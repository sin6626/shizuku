# syntax=docker/dockerfile:1

FROM node:22-bookworm-slim AS base

ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0 \
    PNPM_HOME="/pnpm" \
    PATH="/pnpm:$PATH" \
    pnpm_config_store_dir="/pnpm/store" \
    CI=true

WORKDIR /app

RUN corepack enable && corepack prepare pnpm@12.6.0 --activate

# ------------------------------------------------------------------------------
# Stage 1: Install workspace dependencies and build shared, server, and web
# ------------------------------------------------------------------------------
FROM base AS builder

# Minimal native build toolchain only in builder (fallback if prebuilt binaries are unavailable)
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates python3 make g++ \
    && apt-get clean \
    && find /var/lib/apt/lists -mindepth 1 -delete

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/shared/package.json ./packages/shared/package.json
COPY apps/server/package.json ./apps/server/package.json
COPY apps/web/package.json ./apps/web/package.json

RUN pnpm install --frozen-lockfile

COPY packages/shared ./packages/shared
COPY apps/server ./apps/server
COPY apps/web ./apps/web

RUN pnpm build

# ------------------------------------------------------------------------------
# Stage 2: Assemble production-only node_modules for @shizuku/server + @shizuku/shared
# Serialized after builder to reuse the warm pnpm store and avoid concurrent RAM spikes
# on 2 GB VPS hosts.
# ------------------------------------------------------------------------------
FROM builder AS prod-deps

WORKDIR /prod

COPY --from=builder /app/package.json /app/pnpm-lock.yaml /app/pnpm-workspace.yaml ./
COPY --from=builder /app/packages/shared/package.json ./packages/shared/package.json
COPY --from=builder /app/apps/server/package.json ./apps/server/package.json
COPY --from=builder /app/apps/web/package.json ./apps/web/package.json

RUN pnpm install --prod --frozen-lockfile --prefer-offline --filter @shizuku/server... \
    && node -e "const { createRequire } = require('node:module'); const req = createRequire('/prod/apps/server/package.json'); const Database = req('better-sqlite3'); const db = new Database(':memory:'); db.close(); req('sharp');"

# ------------------------------------------------------------------------------
# Stage 3: Minimal non-root runtime image
# ------------------------------------------------------------------------------
FROM node:22-bookworm-slim AS runner

WORKDIR /app

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=4180 \
    WEB_DIST_DIR=/app/apps/web/dist \
    DATABASE_PATH=/app/data/shizuku.db

RUN mkdir -p /app/data /app/data/backups \
    && chown -R node:node /app

COPY --from=prod-deps --chown=node:node /prod/package.json ./package.json
COPY --from=prod-deps --chown=node:node /prod/node_modules ./node_modules
COPY --from=prod-deps --chown=node:node /prod/packages/shared/package.json ./packages/shared/package.json
COPY --from=prod-deps --chown=node:node /prod/packages/shared/node_modules ./packages/shared/node_modules
COPY --from=prod-deps --chown=node:node /prod/apps/server/package.json ./apps/server/package.json
COPY --from=prod-deps --chown=node:node /prod/apps/server/node_modules ./apps/server/node_modules

COPY --from=builder --chown=node:node /app/packages/shared/dist ./packages/shared/dist
COPY --from=builder --chown=node:node /app/apps/server/dist ./apps/server/dist
COPY --from=builder --chown=node:node /app/apps/web/dist ./apps/web/dist
COPY --chown=node:node scripts/backup-sqlite.mjs ./scripts/backup-sqlite.mjs

USER node

EXPOSE 4180

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
    CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || '4180') + '/api/health', { signal: AbortSignal.timeout(4000) }).then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "apps/server/dist/server.js"]
