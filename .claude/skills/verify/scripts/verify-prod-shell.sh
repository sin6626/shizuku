#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../../../.." && pwd)"

RUN_ID="${RUN_ID:-prod-$(date +%Y%m%d-%H%M%S)-$$}"
API_PORT="${API_PORT:-4190}"
VERIFY_DIR="${VERIFY_DIR:-/tmp/shizuku-verify-${RUN_ID}}"
EVIDENCE_DIR="${VERIFY_DIR}/evidence"
export RUN_ID API_PORT VERIFY_DIR EVIDENCE_DIR

mkdir -p "${EVIDENCE_DIR}"

if lsof -nP -iTCP:"${API_PORT}" -sTCP:LISTEN >/dev/null 2>&1; then
  echo "[verify:prod-shell] Port ${API_PORT} is already in use; refusing to start." >&2
  exit 1
fi

if [ ! -f "${REPO_ROOT}/apps/server/dist/server.js" ] || [ ! -f "${REPO_ROOT}/apps/web/dist/index.html" ]; then
  echo "[verify:prod-shell] Missing dist artifacts. Run 'pnpm build' first." >&2
  exit 1
fi

stop_server() {
  if [ -f "${VERIFY_DIR}/server.pid" ]; then
    local pid
    pid="$(cat "${VERIFY_DIR}/server.pid")"
    if [[ "${pid}" =~ ^[0-9]+$ ]] && [ "${pid}" -gt 1 ] && kill -0 "${pid}" 2>/dev/null; then
      kill "${pid}" 2>/dev/null || true
      for _ in $(seq 1 25); do
        if ! kill -0 "${pid}" 2>/dev/null; then
          break
        fi
        sleep 0.2
      done
      kill -9 "${pid}" 2>/dev/null || true
    fi
    rm -- "${VERIFY_DIR}/server.pid"
  fi
  sleep 0.2
  if lsof -nP -iTCP:"${API_PORT}" -sTCP:LISTEN >/dev/null 2>&1; then
    echo "[verify:prod-shell] Assertion failed: port ${API_PORT} is still occupied after shutdown." >&2
    exit 1
  fi
}

trap stop_server EXIT

cd "${REPO_ROOT}"
node "${SCRIPT_DIR}/seed-verify-data.mjs"

read_seed() {
  node -e '
    const fs = require("node:fs");
    const d = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
    const key = process.argv[2];
    const val = key.split(".").reduce((acc, k) => (acc == null ? undefined : acc[k]), d);
    process.stdout.write(String(val ?? ""));
  ' "${VERIFY_DIR}/seed.json" "$1"
}

ADMIN_PASSWORD_HASH="$(read_seed adminPasswordHash)"
SESSION_SECRET="$(read_seed sessionSecret)"
PUBLIC_SLUG="$(read_seed publicCollectionSlugs.0)"
PRIVATE_SLUG="$(read_seed privateCollectionSlug)"
PUBLIC_MEDIA_ID="$(read_seed publicMediaIds.0)"
PRIVATE_MEDIA_ID="$(read_seed privateMediaId)"
PRIVATE_COLLECTION_NAME="$(read_seed privateCollectionName)"
PRIVATE_MEDIA_TITLE="$(read_seed privateMediaTitle)"
PRIVATE_SECRET_NOTE="$(read_seed privateSecretNote)"
PRIVATE_SECRET_OCR="$(read_seed privateSecretOcr)"

DIST_JS_ASSET="$(node -e '
  const fs = require("node:fs");
  const html = fs.readFileSync(process.argv[1], "utf8");
  const match = html.match(/\/assets\/index-[A-Za-z0-9_-]+\.js/);
  if (!match) process.exit(1);
  process.stdout.write(match[0]);
' "${REPO_ROOT}/apps/web/dist/index.html")"

SHIZUKU_SKIP_DOTENV=1 \
NODE_ENV=production \
HOST=127.0.0.1 \
PORT="${API_PORT}" \
SITE_TITLE="Shizuku" \
SITE_DESCRIPTION="Curated personal image library and gallery" \
SITE_BASE_URL="http://127.0.0.1:${API_PORT}" \
WEB_DIST_DIR="${REPO_ROOT}/apps/web/dist" \
DATABASE_PATH="${VERIFY_DIR}/shizuku.db" \
STORAGE_MODE=local-mock \
LOCAL_STORAGE_DIR="${VERIFY_DIR}/mock-s3" \
PUBLIC_MEDIA_BASE_URL="http://127.0.0.1:${API_PORT}/_mock-s3/public" \
ADMIN_PASSWORD_HASH="${ADMIN_PASSWORD_HASH}" \
SESSION_SECRET="${SESSION_SECRET}" \
node "${REPO_ROOT}/apps/server/dist/server.js" >"${VERIFY_DIR}/server.log" 2>&1 &
echo $! >"${VERIFY_DIR}/server.pid"

READY=0
for _ in $(seq 1 40); do
  if curl -fsS "http://127.0.0.1:${API_PORT}/api/health" >/dev/null 2>&1; then
    READY=1
    break
  fi
  sleep 0.25
done
if [ "${READY}" -ne 1 ]; then
  echo "[verify:prod-shell] Production server failed to start on 127.0.0.1:${API_PORT}" >&2
  tail -n 30 "${VERIFY_DIR}/server.log" >&2 || true
  exit 1
fi

BASE_URL="http://127.0.0.1:${API_PORT}"
RESULTS_NDJSON="${EVIDENCE_DIR}/prod-shell-results.ndjson"
: > "${RESULTS_NDJSON}"

assert_route() {
  local route="$1"
  local expected_status="$2"
  local mode="$3"
  local hdr_file="${VERIFY_DIR}/resp.headers"
  local body_file="${VERIFY_DIR}/resp.body"
  local status
  status="$(curl -sS -D "${hdr_file}" -o "${body_file}" -w '%{http_code}' "${BASE_URL}${route}")"

  if [ "${status}" != "${expected_status}" ]; then
    echo "[verify:prod-shell] FAIL ${route}: expected HTTP ${expected_status}, got ${status}" >&2
    exit 1
  fi

  node -e '
    const fs = require("node:fs");
    const [route, expectedStatus, mode, hdrPath, bodyPath, distAsset, ...secrets] = process.argv.slice(1);
    const headers = fs.readFileSync(hdrPath, "utf8");
    const body = fs.readFileSync(bodyPath, "utf8");

    for (const secret of secrets) {
      if (secret && body.includes(secret)) {
        throw new Error(`Private leak detected on ${route}: matched "${secret}"`);
      }
    }

    if (mode === "public-home") {
      if (!body.includes(distAsset)) throw new Error(`Home shell missing dist asset ${distAsset}`);
      for (const prop of ["og:title", "og:description", "og:image", "og:url"]) {
        if (!body.includes(`property="${prop}"`)) throw new Error(`Home missing ${prop}`);
      }
    } else if (mode === "public-collection") {
      if (!body.includes(distAsset)) throw new Error(`Collection shell missing dist asset ${distAsset}`);
      if (!body.includes("property=\"og:title\"") || !body.includes(`/c/`)) {
        throw new Error(`Collection ${route} missing collection OG metadata`);
      }
      if (!body.includes("property=\"og:image\"")) throw new Error(`Collection ${route} missing og:image`);
    } else if (mode === "public-media") {
      if (!body.includes(distAsset)) throw new Error(`Media shell missing dist asset ${distAsset}`);
      if (!body.includes("property=\"og:title\"") || !body.includes("property=\"og:image\"") || !body.includes(`/m/`)) {
        throw new Error(`Media ${route} missing media OG metadata`);
      }
    } else if (mode === "private-shell") {
      if (!body.includes(distAsset)) throw new Error(`Private shell ${route} missing dist asset ${distAsset}`);
      if (!/x-robots-tag:\s*noindex/i.test(headers)) throw new Error(`Private shell ${route} missing noindex header`);
    } else if (mode === "not-found") {
      if (!/x-robots-tag:\s*noindex/i.test(headers)) throw new Error(`404 ${route} missing noindex header`);
    } else if (mode === "js-asset") {
      if (!/content-type:\s*application\/javascript/i.test(headers)) {
        throw new Error(`Asset ${route} missing JavaScript content-type`);
      }
    }
  ' "${route}" "${expected_status}" "${mode}" "${hdr_file}" "${body_file}" "${DIST_JS_ASSET}" \
    "${PRIVATE_COLLECTION_NAME}" "${PRIVATE_MEDIA_TITLE}" "${PRIVATE_SECRET_NOTE}" "${PRIVATE_SECRET_OCR}"

  rm -- "${hdr_file}"
  rm -- "${body_file}"
  printf '{"route":"%s","status":%s,"mode":"%s","passed":true}\n' "${route}" "${status}" "${mode}" >> "${RESULTS_NDJSON}"
  echo "[verify:prod-shell] PASS ${route} -> HTTP ${status} (${mode})"
}

assert_route "/" 200 "public-home"
assert_route "${DIST_JS_ASSET}" 200 "js-asset"
assert_route "/c/${PUBLIC_SLUG}" 200 "public-collection"
assert_route "/c/${PRIVATE_SLUG}" 404 "not-found"
assert_route "/m/${PUBLIC_MEDIA_ID}" 200 "public-media"
assert_route "/m/${PRIVATE_MEDIA_ID}" 404 "not-found"
assert_route "/login" 200 "private-shell"
assert_route "/library" 200 "private-shell"
assert_route "/library/collections/demo" 200 "private-shell"
assert_route "/library/settings" 200 "private-shell"
assert_route "/no-such-route-xyz" 404 "not-found"
assert_route "/api/v1/media" 401 "unauth-api"
assert_route "/api/v1/storage/profiles" 401 "unauth-storage-api"

BEARER_TOKEN="$(node --input-type=module -e '
  import { pathToFileURL } from "node:url";
  const mod = await import(pathToFileURL(process.argv[1]).href);
  const db = mod.createDatabase(process.argv[2]);
  try {
    const created = mod.createApiToken(db.sqlite, { name: "prod-shell-check", scopes: ["read", "write"] }, Date.now());
    process.stdout.write(created.plainToken);
  } finally {
    db.close();
  }
' "${REPO_ROOT}/apps/server/dist/index.js" "${VERIFY_DIR}/shizuku.db")"

STORAGE_BEARER_BODY="${VERIFY_DIR}/storage-bearer.body"
STORAGE_BEARER_STATUS="$(curl -sS -H "Authorization: Bearer ${BEARER_TOKEN}" -o "${STORAGE_BEARER_BODY}" -w '%{http_code}' "${BASE_URL}/api/v1/storage/profiles")"
if [ "${STORAGE_BEARER_STATUS}" != "403" ]; then
  echo "[verify:prod-shell] FAIL /api/v1/storage/profiles (valid Bearer): expected HTTP 403, got ${STORAGE_BEARER_STATUS}" >&2
  rm -- "${STORAGE_BEARER_BODY}"
  exit 1
fi
node -e '
  const fs = require("node:fs");
  const body = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
  if (body?.error?.code !== "FORBIDDEN") {
    throw new Error(`Expected FORBIDDEN error code for Bearer on /api/v1/storage/profiles, got ${JSON.stringify(body)}`);
  }
' "${STORAGE_BEARER_BODY}"
rm -- "${STORAGE_BEARER_BODY}"
printf '{"route":"/api/v1/storage/profiles","status":403,"mode":"bearer-forbidden-storage-api","passed":true}\n' >> "${RESULTS_NDJSON}"
echo "[verify:prod-shell] PASS /api/v1/storage/profiles -> HTTP 403 (bearer-forbidden-storage-api)"

node -e '
  const fs = require("node:fs");
  const lines = fs.readFileSync(process.argv[1], "utf8").trim().split("\n").filter(Boolean);
  const checks = lines.map((l) => JSON.parse(l));
  const report = {
    runId: process.env.RUN_ID,
    baseUrl: process.argv[2],
    distAsset: process.argv[3],
    passed: checks.every((c) => c.passed),
    checkCount: checks.length,
    checks,
  };
  fs.writeFileSync(process.argv[4], JSON.stringify(report, null, 2), "utf8");
' "${RESULTS_NDJSON}" "${BASE_URL}" "${DIST_JS_ASSET}" "${EVIDENCE_DIR}/prod-shell-report.json"

rm -- "${RESULTS_NDJSON}"
echo "[verify:prod-shell] OK - All production curl assertions passed. Report: ${EVIDENCE_DIR}/prod-shell-report.json"
