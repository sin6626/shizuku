---
name: verify
description: "Verify Shizuku (API server, Web public gallery & private library, and native Kotlin Android app) against real runtime environments: launch isolated verification servers on ports 4190/4191 with temporary SQLite + mock S3/R2, run read-only Doctor checks, drive real user journeys across desktop and mobile viewports, capture durable evidence outside git, and tear down cleanly."
---

# Verify Shizuku

This skill verifies **Shizuku（雫）** against real HTTP responses, real DOM/CSS/pointer/keyboard semantics, and real Android Gradle checks rather than brittle unit-test mocks alone.

Every verification run uses an isolated runtime directory `/tmp/shizuku-verify-$RUN_ID/` containing `server.pid`, `web.pid`, `server.log`, `web.log`, temporary SQLite DB, and `evidence/`. Cleanup stops **only** the PIDs started by that run and **never** removes `evidence/`.

---

## Launch

Start an isolated API server (`127.0.0.1:4190`) and Web app (`127.0.0.1:4191`) backed by a disposable SQLite file and local mock S3/R2 storage (`4180/4181` remain reserved for interactive human development).

```bash
export RUN_ID="${RUN_ID:-$(date +%Y%m%d-%H%M%S)-$$}"
export API_PORT="${API_PORT:-4190}"
export WEB_PORT="${WEB_PORT:-4191}"
export VERIFY_DIR="/tmp/shizuku-verify-${RUN_ID}"
export EVIDENCE_DIR="${VERIFY_DIR}/evidence"
mkdir -p "${EVIDENCE_DIR}"

# Refuse to double-drive already occupied ports.
for P in "${API_PORT}" "${WEB_PORT}"; do
  if lsof -nP -iTCP:"${P}" -sTCP:LISTEN >/dev/null 2>&1; then
    echo "Port ${P} is already in use; stop the conflicting process or pick free ports." >&2
    exit 1
  fi
done

# Launch API + Web with isolated SQLite & mock S3/R2 (wired in M1/M2).
# Record PIDs to ${VERIFY_DIR}/server.pid and ${VERIFY_DIR}/web.pid,
# then wait until /api/health and / both respond HTTP 200.
```

Always run **Doctor** before driving features, and always run **Cleanup** after both passing and failing runs.

---

### Preview with real pictures

Verification always uses the deterministic, offline artwork above. To show the site to a person, seed a separate stack from any local folder of jpg/png/webp/gif files (optional `manifest.json` format: see `scripts/preview-assets.mjs`). Nothing from the folder enters the repository, and the verification suites refuse to run against such a stack.

```bash
RUN_ID=preview API_PORT=4180 WEB_PORT=4181 PREVIEW_ASSET_DIR=/path/to/pictures \
  bash .claude/skills/verify/scripts/launch.sh   # prints WEB_URL and ADMIN_PASSWORD
VERIFY_DIR=/tmp/shizuku-verify-preview API_PORT=4180 WEB_PORT=4181 \
  bash .claude/skills/verify/scripts/cleanup.sh
```

---

## Doctor

Read-only health check before driving or whenever anything looks stuck:
1. Verify `server.pid` and `web.pid` are alive (`kill -0`) and own `API_PORT` / `WEB_PORT`.
2. Verify `GET http://127.0.0.1:${API_PORT}/api/health` returns `HTTP 200` and `GET http://127.0.0.1:${WEB_PORT}/` returns valid HTML.
3. Verify the browser automation runner (`ego-browser` or configured headless Chromium) opens `/` cleanly with zero `console.error` / `pageerror` and mounts the gallery root.

If Doctor fails, inspect `${VERIFY_DIR}/server.log` and `${VERIFY_DIR}/web.log` instead of launching a second stack.

---

## Drive

Read [features/README.md](./features/README.md) and the matching feature cards before running verification suites:

- [Public Gallery, Lightbox & Dynamic OG](./features/public-gallery-and-lightbox.md)
- [Privacy, Auth & R2 Isolation](./features/privacy-and-auth-isolation.md)
- [Private Library, Uploads, Search & Trash](./features/private-library-and-search.md)
- [Light-Only Solid Overlays, Continuity Motion & Responsive Sweep](./features/overlays-and-glass-chrome.md)
- [Android Native Verification](./features/android-native-verify.md)

Mandatory driving rules (applicable once `scripts/` are landed in M2):
1. **Single entry script & single browser session**: `scripts/verify-interactions.mjs` owns the browser task space and `report.json`, dispatching domain sub-suites (`verify-public-wall.mjs`, `verify-private-admin.mjs`) via `--suite smoke|all|<domain>`. Never open duplicate task spaces or short-circuit `--suite all` to `smoke`.
2. **Literal config injection**: when executing inside sandboxed `ego-browser nodejs` (which does not inherit shell `process.env` or `cwd`), inject `globalThis.__SHIZUKU_VERIFY_CONFIG = { ... }` as a literal preamble and pass absolute evidence paths.
3. **Diagnostic hygiene**: clear error buffers *before* navigation (never after `goto`), collect console errors/warnings, uncaught page errors, and 4xx/5xx network responses on every route and viewport.
4. **No false passes**: wait for CSS transitions / FLIP animations (`getAnimations()`) to settle before asserting styles or capturing screenshots; verify dynamic OpenGraph tags, private-route `404`s, production SPA shells, and unknown-path `404`s directly against `http://127.0.0.1:${API_PORT}` (`4190`) rather than letting the Vite dev fallback mask HTTP status codes; never silently skip a required feature check with `if (exists)`.
5. **Browser isolation**: never touch the developer's daily Chrome browser; always tear down the task space inside `finally` (`await task.finish({ keep: [] })`). When another session may be verifying on this machine at the same time, give this run its own ports (`API_PORT` / `WEB_PORT` / `FAKE_S3_PORT`, e.g. `4195–4197`) and its own task space name (`VERIFY_TASK_SPACE=<name>`; the default is `shizuku-verify-<suite>`), so neither run takes over the other's.
6. **Screenshots from a window nobody sees**: ego keeps a task's window off screen, and such a window draws no frames of its own, so a screenshot taken while a page loads waits for the load to end. `verify-interactions.mjs` opens a tiny `Page.startScreencast` first, which keeps the page drawing; do not take it out, and do not reach for the window with desktop automation. A clip only a few pixels tall still never comes back during a load on a 1x screen: capture a band at least `120px` tall and measure only the rows you mean (`verify-dark.mjs` `reloadWithoutWhite`).

---

## Evidence

Write all proof artifacts to `${EVIDENCE_DIR}` (`/tmp/shizuku-verify-${RUN_ID}/evidence/`), outside the repository so `git status` stays clean:
- `report.json`: structured pass/fail log recording action + observed before/after state per check, console/network error counts, and viewport dimensions.
- `empty-states/`: every state with nothing to show, on three screens. A blank page passes most assertions, so look at each one.
- PNG screenshots: desktop wide (`1440×900`) and mobile (`390×844`) captures (default + hover states) of the Light-only blue-and-white public gallery (one `64px` top bar in three parts, all three view modes), open FLIP lightbox, open `#FFFFFF` opaque menus/popups/bottom bars, and private library states.
- **Human/coordinator eye check**: inspect every saved screenshot directly rather than trusting `PASS` exit codes alone.

---

## Cleanup

Stop only the PIDs started by this run and verify ports are free. **Never** run `pkill` and **never** delete `${EVIDENCE_DIR}`:

```bash
VERIFY_DIR="${VERIFY_DIR:?Set VERIFY_DIR from Launch}"
API_PORT="${API_PORT:-4190}"
WEB_PORT="${WEB_PORT:-4191}"

for PIDFILE in "${VERIFY_DIR}/server.pid" "${VERIFY_DIR}/web.pid"; do
  if [ -f "${PIDFILE}" ]; then
    PID="$(cat "${PIDFILE}")"
    if kill -0 "${PID}" 2>/dev/null; then
      kill "${PID}" 2>/dev/null || true
      for _ in $(seq 1 20); do
        kill -0 "${PID}" 2>/dev/null || break
        sleep 0.25
      done
      kill -9 "${PID}" 2>/dev/null || true
    fi
    rm -- "${PIDFILE}"
  fi
done

for P in "${API_PORT}" "${WEB_PORT}"; do
  for LPID in $(lsof -tiTCP:"${P}" -sTCP:LISTEN 2>/dev/null || true); do
    kill "${LPID}" 2>/dev/null || true
  done
done
sleep 0.5

! lsof -nP -iTCP:"${API_PORT}" -sTCP:LISTEN >/dev/null 2>&1
! lsof -nP -iTCP:"${WEB_PORT}" -sTCP:LISTEN >/dev/null 2>&1
ls -la "${VERIFY_DIR}/evidence"
```
