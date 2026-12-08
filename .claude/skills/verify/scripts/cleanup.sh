#!/usr/bin/env bash
set -euo pipefail

VERIFY_DIR="${VERIFY_DIR:?Set VERIFY_DIR from launch.sh}"
API_PORT="${API_PORT:-4190}"
WEB_PORT="${WEB_PORT:-4191}"
FAKE_S3_PORT="${FAKE_S3_PORT:-4192}"

stop_pid() {
  local PID="$1"
  if ! [[ "${PID}" =~ ^[0-9]+$ ]] || [ "${PID}" -le 1 ]; then
    return 0
  fi
  if kill -0 "${PID}" 2>/dev/null; then
    kill "${PID}" 2>/dev/null || true
    for _ in $(seq 1 25); do
      if ! kill -0 "${PID}" 2>/dev/null; then
        return 0
      fi
      sleep 0.2
    done
    kill -9 "${PID}" 2>/dev/null || true
  fi
}

# Terminate strictly the exact PIDs spawned by this verification run.
for PIDFILE in "${VERIFY_DIR}/web.pid" "${VERIFY_DIR}/server.pid" "${VERIFY_DIR}/fake-s3.pid"; do
  if [ -f "${PIDFILE}" ]; then
    PID="$(cat "${PIDFILE}")"
    stop_pid "${PID}"
    rm -- "${PIDFILE}"
  fi
done

sleep 0.3

# Post-cleanup verification assertion only (never kills unrelated PIDs).
for P in "${API_PORT}" "${WEB_PORT}" "${FAKE_S3_PORT}"; do
  if lsof -nP -iTCP:"${P}" -sTCP:LISTEN >/dev/null 2>&1; then
    echo "[verify:cleanup] Assertion failed: port ${P} is still occupied after stopping recorded PIDs." >&2
    exit 1
  fi
done

echo "[verify:cleanup] OK - Recorded PIDs stopped and ports ${API_PORT}/${WEB_PORT}/${FAKE_S3_PORT} verified free. Evidence preserved at ${VERIFY_DIR}/evidence"
ls -la "${VERIFY_DIR}/evidence" || true
