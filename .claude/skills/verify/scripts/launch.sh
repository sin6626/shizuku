#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../../../.." && pwd)"

export RUN_ID="${RUN_ID:-$(date +%Y%m%d-%H%M%S)-$$}"
export API_PORT="${API_PORT:-4190}"
export WEB_PORT="${WEB_PORT:-4191}"
export FAKE_S3_PORT="${FAKE_S3_PORT:-4192}"
export VERIFY_DIR="${VERIFY_DIR:-/tmp/shizuku-verify-${RUN_ID}}"
export EVIDENCE_DIR="${VERIFY_DIR}/evidence"

mkdir -p "${EVIDENCE_DIR}"

for P in "${API_PORT}" "${WEB_PORT}" "${FAKE_S3_PORT}"; do
  if lsof -nP -iTCP:"${P}" -sTCP:LISTEN >/dev/null 2>&1; then
    echo "[verify:launch] Port ${P} is already in use; refusing to double-drive." >&2
    exit 1
  fi
done

cd "${REPO_ROOT}"

if [ ! -f "apps/server/dist/server.js" ] || [ ! -f "packages/shared/dist/index.js" ]; then
  pnpm --filter @shizuku/shared build
  pnpm --filter @shizuku/server build
fi

node "${SCRIPT_DIR}/seed-verify-data.mjs"

ADMIN_PASSWORD_HASH="$(node -e "const d=JSON.parse(require('fs').readFileSync(process.argv[1],'utf8'));process.stdout.write(d.adminPasswordHash);" "${VERIFY_DIR}/seed.json")"
SESSION_SECRET="$(node -e "const d=JSON.parse(require('fs').readFileSync(process.argv[1],'utf8'));process.stdout.write(d.sessionSecret);" "${VERIFY_DIR}/seed.json")"

cleanup_on_failure() {
  echo "[verify:launch] Startup failed; cleaning up spawned processes." >&2
  VERIFY_DIR="${VERIFY_DIR}" API_PORT="${API_PORT}" WEB_PORT="${WEB_PORT}" FAKE_S3_PORT="${FAKE_S3_PORT}" bash "${SCRIPT_DIR}/cleanup.sh" >/dev/null 2>&1 || true
  if [ -f "${VERIFY_DIR}/server.log" ]; then
    echo "--- server.log ---" >&2
    tail -n 30 "${VERIFY_DIR}/server.log" >&2 || true
  fi
  if [ -f "${VERIFY_DIR}/web.log" ]; then
    echo "--- web.log ---" >&2
    tail -n 30 "${VERIFY_DIR}/web.log" >&2 || true
  fi
  if [ -f "${VERIFY_DIR}/fake-s3.log" ]; then
    echo "--- fake-s3.log ---" >&2
    tail -n 30 "${VERIFY_DIR}/fake-s3.log" >&2 || true
  fi
}

trap cleanup_on_failure ERR

FAKE_S3_HOST=127.0.0.1 \
FAKE_S3_PORT="${FAKE_S3_PORT}" \
FAKE_S3_DATA_DIR="${VERIFY_DIR}/fake-s3" \
node "${REPO_ROOT}/scripts/fake-s3.mjs" >"${VERIFY_DIR}/fake-s3.log" 2>&1 &
echo $! >"${VERIFY_DIR}/fake-s3.pid"

SHIZUKU_SKIP_DOTENV=1 \
NODE_ENV=development \
HOST=127.0.0.1 \
PORT="${API_PORT}" \
SITE_TITLE="Shizuku" \
SITE_DESCRIPTION="Curated personal image library and gallery" \
SITE_BASE_URL="http://127.0.0.1:${API_PORT}" \
WEB_DIST_DIR="${REPO_ROOT}/apps/web/dist" \
DATABASE_PATH="${VERIFY_DIR}/shizuku.db" \
STORAGE_MODE=local-mock \
STORAGE_ALLOW_PRIVATE_ENDPOINTS=true \
LOCAL_STORAGE_DIR="${VERIFY_DIR}/mock-s3" \
PUBLIC_MEDIA_BASE_URL="http://127.0.0.1:${API_PORT}/_mock-s3/public" \
ADMIN_PASSWORD_HASH="${ADMIN_PASSWORD_HASH}" \
SESSION_SECRET="${SESSION_SECRET}" \
node "${REPO_ROOT}/apps/server/dist/server.js" >"${VERIFY_DIR}/server.log" 2>&1 &
echo $! >"${VERIFY_DIR}/server.pid"

VITE_BIN="${REPO_ROOT}/apps/web/node_modules/vite/bin/vite.js"
if [ ! -f "${VITE_BIN}" ]; then
  echo "[verify:launch] Missing Vite entrypoint: ${VITE_BIN}. Run pnpm install first." >&2
  false
fi

WEB_PORT="${WEB_PORT}" \
API_TARGET="http://127.0.0.1:${API_PORT}" \
VITE_SILENT_API_LOG=1 \
node "${VITE_BIN}" "${REPO_ROOT}/apps/web" --config "${REPO_ROOT}/apps/web/vite.config.ts" --host 127.0.0.1 --port "${WEB_PORT}" >"${VERIFY_DIR}/web.log" 2>&1 &
echo $! >"${VERIFY_DIR}/web.pid"

READY_API=0
for _ in $(seq 1 40); do
  if curl -fsS "http://127.0.0.1:${API_PORT}/api/health" >/dev/null 2>&1; then
    READY_API=1
    break
  fi
  sleep 0.25
done
if [ "${READY_API}" -ne 1 ]; then
  echo "[verify:launch] API server failed to respond on 127.0.0.1:${API_PORT}" >&2
  false
fi

READY_WEB=0
for _ in $(seq 1 40); do
  if curl -fsS "http://127.0.0.1:${WEB_PORT}/" >/dev/null 2>&1; then
    READY_WEB=1
    break
  fi
  sleep 0.25
done
if [ "${READY_WEB}" -ne 1 ]; then
  echo "[verify:launch] Web server failed to respond on 127.0.0.1:${WEB_PORT}" >&2
  false
fi

READY_FAKE_S3=0
for _ in $(seq 1 40); do
  if curl -fsS "http://127.0.0.1:${FAKE_S3_PORT}/_health" >/dev/null 2>&1; then
    READY_FAKE_S3=1
    break
  fi
  sleep 0.25
done
if [ "${READY_FAKE_S3}" -ne 1 ]; then
  echo "[verify:launch] Fake S3 server failed to respond on 127.0.0.1:${FAKE_S3_PORT}" >&2
  false
fi

trap - ERR

cat >"${VERIFY_DIR}/env.json" <<EOF
{
  "runId": "${RUN_ID}",
  "verifyDir": "${VERIFY_DIR}",
  "evidenceDir": "${EVIDENCE_DIR}",
  "apiPort": ${API_PORT},
  "webPort": ${WEB_PORT},
  "fakeS3Port": ${FAKE_S3_PORT},
  "apiUrl": "http://127.0.0.1:${API_PORT}",
  "webUrl": "http://127.0.0.1:${WEB_PORT}",
  "fakeS3Url": "http://127.0.0.1:${FAKE_S3_PORT}",
  "fakeS3Dir": "${VERIFY_DIR}/fake-s3"
}
EOF

echo "RUN_ID=${RUN_ID}"
echo "VERIFY_DIR=${VERIFY_DIR}"
echo "EVIDENCE_DIR=${EVIDENCE_DIR}"
echo "API_URL=http://127.0.0.1:${API_PORT}"
echo "WEB_URL=http://127.0.0.1:${WEB_PORT}"
echo "FAKE_S3_URL=http://127.0.0.1:${FAKE_S3_PORT}"
if [ -n "${PREVIEW_ASSET_DIR:-}" ]; then
  echo "ADMIN_PASSWORD=$(node -e "process.stdout.write(JSON.parse(require('fs').readFileSync(process.argv[1],'utf8')).adminPassword);" "${VERIFY_DIR}/seed.json")"
fi
