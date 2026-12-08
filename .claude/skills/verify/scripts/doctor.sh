#!/usr/bin/env bash
set -euo pipefail

VERIFY_DIR="${VERIFY_DIR:?Set VERIFY_DIR from launch.sh}"
API_PORT="${API_PORT:-4190}"
WEB_PORT="${WEB_PORT:-4191}"
FAKE_S3_PORT="${FAKE_S3_PORT:-4192}"

for NAME in server web fake-s3; do
  PIDFILE="${VERIFY_DIR}/${NAME}.pid"
  if [ ! -f "${PIDFILE}" ]; then
    echo "[verify:doctor] Missing ${PIDFILE}" >&2
    exit 1
  fi
  PID="$(cat "${PIDFILE}")"
  if ! kill -0 "${PID}" 2>/dev/null; then
    echo "[verify:doctor] Process ${NAME} (pid=${PID}) is not running" >&2
    exit 1
  fi
done

for P in "${API_PORT}" "${WEB_PORT}" "${FAKE_S3_PORT}"; do
  if ! lsof -nP -iTCP:"${P}" -sTCP:LISTEN >/dev/null 2>&1; then
    echo "[verify:doctor] Nothing listening on port ${P}" >&2
    exit 1
  fi
done

HEALTH_JSON="$(curl -fsS "http://127.0.0.1:${API_PORT}/api/health")"
node -e "
const body = JSON.parse(process.argv[1]);
if (!body.ok || body.db !== 'ok' || body.storage !== 'ok') {
  console.error('[verify:doctor] Unhealthy API response:', body);
  process.exit(1);
}
" "${HEALTH_JSON}"

WEB_HTML="$(curl -fsS "http://127.0.0.1:${WEB_PORT}/")"
if ! printf '%s' "${WEB_HTML}" | grep -q 'id="root"'; then
  echo "[verify:doctor] Web root HTML missing #root container" >&2
  exit 1
fi

FAKE_S3_HEALTH="$(curl -fsS "http://127.0.0.1:${FAKE_S3_PORT}/_health")"
node -e "
const body = JSON.parse(process.argv[1]);
if (!body.ok) {
  console.error('[verify:doctor] Unhealthy Fake S3 response:', body);
  process.exit(1);
}
" "${FAKE_S3_HEALTH}"

if ! command -v ego-browser >/dev/null 2>&1; then
  echo "[verify:doctor] ego-browser CLI not found in PATH" >&2
  exit 1
fi

echo "[verify:doctor] OK - API (127.0.0.1:${API_PORT}), Web (127.0.0.1:${WEB_PORT}), and Fake S3 (127.0.0.1:${FAKE_S3_PORT}) healthy; ego-browser available."
