#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const VALID_SUITES = new Set(['smoke', 'all', 'public', 'private', 'overlays', 'feeds', 'empty', 'guards', 'storage', 'dark']);

function parseArgs(argv) {
  const opts = {
    suite: 'smoke',
    verifyDir: process.env.VERIFY_DIR ?? '',
    profileName: process.env.EGO_PROFILE_NAME ?? '',
    // Another session may be verifying on this machine at the same time; its task space must not be taken over
    taskSpace: process.env.VERIFY_TASK_SPACE ?? '',
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--suite' && argv[i + 1]) {
      opts.suite = argv[i + 1];
      i += 1;
    } else if (arg === '--verify-dir' && argv[i + 1]) {
      opts.verifyDir = argv[i + 1];
      i += 1;
    } else if (arg === '--profile' && argv[i + 1]) {
      opts.profileName = argv[i + 1];
      i += 1;
    }
  }

  if (!VALID_SUITES.has(opts.suite)) {
    throw new Error(`Invalid --suite "${opts.suite}". Expected one of: ${[...VALID_SUITES].join(', ')}`);
  }
  if (!opts.verifyDir) {
    throw new Error('Missing --verify-dir <path> or VERIFY_DIR environment variable');
  }
  return opts;
}

function buildEgoDriverScript(config) {
  return `
globalThis.__SHIZUKU_VERIFY_CONFIG = ${JSON.stringify(config)};

const { writeFile } = await import('node:fs/promises');
const pathMod = await import('node:path');
const cfg = globalThis.__SHIZUKU_VERIFY_CONFIG;
const { runPublicWallSuite } = await import(cfg.publicWallModuleUrl);
const { runPrivateAdminSuite } = await import(cfg.privateAdminModuleUrl);
const { runOverlaysSuite } = await import(cfg.overlaysModuleUrl);
const { runFeedsSuite } = await import(cfg.feedsModuleUrl);
const { runEmptyStatesSuite } = await import(cfg.emptyStatesModuleUrl);
const { runGuardsSuite } = await import(cfg.guardsModuleUrl);
const { runStorageSuite } = await import(cfg.storageModuleUrl);
const { runDarkSuite } = await import(cfg.darkModuleUrl);

const checks = [];
const screenshots = [];
const startedAt = new Date().toISOString();
let task = null;
let failure = null;

try {
  const availableProfiles = await profiles();
  const preferredProfile =
    (cfg.profileName
      ? availableProfiles.find((p) => p.name === cfg.profileName)
      : undefined) ??
    availableProfiles.find((p) => /chrome/i.test(p.name)) ??
    availableProfiles[0];

  task = await taskSpace(
    cfg.taskSpace || 'shizuku-verify-' + cfg.suite,
    preferredProfile ? { profileId: preferredProfile.id } : undefined,
  );
  const page = task.page('p1');
  // Hover, focus and the clipboard must not depend on whether a person is using this computer meanwhile.
  await page.cdp('Emulation.setFocusEmulationEnabled', { enabled: true });
  // ego keeps a task's window off screen, and a window off screen draws no frames of its own: a screenshot taken while
  // a page is still loading then waits for the load to end (8s on the dark suite's slow cold reload), and others time
  // out. An open screencast counts as someone watching, so the page keeps drawing as it would on screen.
  await page.cdp('Page.startScreencast', { format: 'jpeg', quality: 1, maxWidth: 16, maxHeight: 16 });
  // Nor may the suite overwrite what that person has just copied.
  await page.cdp('Page.enable');
  await page.cdp('Page.addScriptToEvaluateOnNewDocument', {
    source: \`
      window.__COPIED__ = [];
      Clipboard.prototype.writeText = async (text) => { window.__COPIED__.push({ text }); };
      Clipboard.prototype.write = async ([item]) => {
        const blob = await item.getType('image/png');
        const { width, height } = await createImageBitmap(blob);
        window.__COPIED__.push({ type: blob.type, width, height });
      };
    \`,
  });

  // The app follows the system theme by default. Every suite sees a light system and starts with no
  // saved choice, so this computer's own appearance (or a choice left by an earlier run) never leaks in;
  // the dark suite sets the theme itself and clears it again.
  await page.cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
  await page.goto(cfg.webUrl + '/');
  await page.evaluate(() => {
    localStorage.removeItem('shizuku-theme');
    return true;
  });

  if (cfg.suite === 'smoke' || cfg.suite === 'public') {
    await runPublicWallSuite({ page, cfg, checks, screenshots });
  } else if (cfg.suite === 'private') {
    await runPrivateAdminSuite({ page, cfg, checks, screenshots });
  } else if (cfg.suite === 'overlays') {
    await runOverlaysSuite({ page, cfg, checks, screenshots });
  } else if (cfg.suite === 'feeds') {
    await runFeedsSuite({ page, cfg, checks, screenshots });
  } else if (cfg.suite === 'empty') {
    await runEmptyStatesSuite({ page, cfg, checks, screenshots });
  } else if (cfg.suite === 'guards') {
    await runGuardsSuite({ page, cfg, checks, screenshots });
  } else if (cfg.suite === 'storage') {
    await runStorageSuite({ page, cfg, checks, screenshots });
  } else if (cfg.suite === 'dark') {
    await runDarkSuite({ page, cfg, checks, screenshots });
  } else if (cfg.suite === 'all') {
    await runPublicWallSuite({ page, cfg, checks, screenshots });
    await runPrivateAdminSuite({ page, cfg, checks, screenshots });
    await runOverlaysSuite({ page, cfg, checks, screenshots });
    await runFeedsSuite({ page, cfg, checks, screenshots });
    await runGuardsSuite({ page, cfg, checks, screenshots });
    await runStorageSuite({ page, cfg, checks, screenshots });
    await runEmptyStatesSuite({ page, cfg, checks, screenshots });
    await runDarkSuite({ page, cfg, checks, screenshots });
  } else {
    throw new Error('Unknown suite: ' + cfg.suite);
  }
  if (checks.length === 0) {
    throw new Error('No verification checks executed');
  }
} catch (err) {
  const cause = err && typeof err === 'object' && 'cause' in err && err.cause ? ' | cause=' + String(err.cause) : '';
  failure = (err instanceof Error ? err.message : String(err)) + cause;
} finally {
  if (task) {
    try {
      await task.finish({ keep: [] });
    } catch (finishErr) {
      console.error('[verify] Failed to finish ego-browser taskSpace:', finishErr);
    }
  }
}

const report = {
  suite: cfg.suite,
  runId: cfg.runId,
  startedAt,
  finishedAt: new Date().toISOString(),
  passed: failure === null && checks.every((c) => c.passed),
  failure,
  checkCount: checks.length,
  checks,
  screenshots,
};

const reportPath = pathMod.join(cfg.evidenceDir, 'report.json');
await writeFile(reportPath, JSON.stringify(report, null, 2), 'utf8');
console.log(JSON.stringify({ reportPath, passed: report.passed, checkCount: report.checkCount, screenshots, failure }, null, 2));

if (!report.passed) {
  process.exitCode = 1;
}
`;
}

async function runEgoBrowserScript(scriptSource) {
  return new Promise((resolve, reject) => {
    const child = spawn('ego-browser', ['nodejs'], {
      stdio: ['pipe', 'inherit', 'inherit'],
    });

    child.once('error', reject);
    child.once('exit', (code, signal) => {
      resolve({ code, signal });
    });

    child.stdin.write(scriptSource, 'utf8');
    child.stdin.end();
  });
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const verifyDir = path.resolve(opts.verifyDir);
  const envData = JSON.parse(await readFile(path.join(verifyDir, 'env.json'), 'utf8'));
  const seedData = JSON.parse(await readFile(path.join(verifyDir, 'seed.json'), 'utf8'));

  if (seedData.preview) {
    throw new Error('This stack holds preview pictures; relaunch without PREVIEW_ASSET_DIR to verify');
  }

  const driverConfig = {
    suite: opts.suite,
    runId: envData.runId,
    verifyDir,
    evidenceDir: envData.evidenceDir,
    apiUrl: envData.apiUrl,
    webUrl: envData.webUrl,
    profileName: opts.profileName,
    taskSpace: opts.taskSpace,
    publicWallModuleUrl: pathToFileURL(path.join(SCRIPT_DIR, 'verify-public-wall.mjs')).href,
    privateAdminModuleUrl: pathToFileURL(path.join(SCRIPT_DIR, 'verify-private-admin.mjs')).href,
    overlaysModuleUrl: pathToFileURL(path.join(SCRIPT_DIR, 'verify-overlays.mjs')).href,
    feedsModuleUrl: pathToFileURL(path.join(SCRIPT_DIR, 'verify-feeds.mjs')).href,
    guardsModuleUrl: pathToFileURL(path.join(SCRIPT_DIR, 'verify-guards.mjs')).href,
    emptyStatesModuleUrl: pathToFileURL(path.join(SCRIPT_DIR, 'verify-empty-states.mjs')).href,
    storageModuleUrl: pathToFileURL(path.join(SCRIPT_DIR, 'verify-storage.mjs')).href,
    darkModuleUrl: pathToFileURL(path.join(SCRIPT_DIR, 'verify-dark.mjs')).href,
    fakeS3Url: envData.fakeS3Url,
    fakeS3Dir: envData.fakeS3Dir,
    seed: {
      adminPassword: seedData.adminPassword,
      publicMediaIds: seedData.publicMediaIds,
      gifMediaId: seedData.gifMediaId,
      panoramaMediaId: seedData.panoramaMediaId,
      tallMediaId: seedData.tallMediaId,
      phoneShotMediaId: seedData.phoneShotMediaId,
      privateMediaId: seedData.privateMediaId,
      publicCollectionSlugs: seedData.publicCollectionSlugs,
      privateCollectionSlug: seedData.privateCollectionSlug,
      privateCollectionName: seedData.privateCollectionName,
      privateMediaTitle: seedData.privateMediaTitle,
      privateSecretNote: seedData.privateSecretNote,
      privateSecretOcr: seedData.privateSecretOcr,
      publicSearchKeyword: seedData.publicSearchKeyword,
      publicSearchExpectedId: seedData.publicSearchExpectedId,
      publicTag: seedData.publicTag,
      ownerName: seedData.ownerName,
    },
  };

  const script = buildEgoDriverScript(driverConfig);
  const result = await runEgoBrowserScript(script);
  if (result.code !== 0) {
    process.exit(result.code ?? 1);
  }
}

main().catch((err) => {
  console.error('[verify-interactions] Fatal error:', err);
  process.exit(1);
});
