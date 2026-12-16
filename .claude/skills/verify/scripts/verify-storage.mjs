import { mkdir, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { deflateSync } from 'node:zlib';

import {
  DIAG_INIT_SCRIPT,
  capturePng,
  collectDiagnostics,
  hasZeroErrors,
  recordCheck,
  setViewport,
} from './verify-public-wall.mjs';

/**
 * Storage settings, end to end: the card, the test, an address that must be refused, a real second
 * storage (the fake S3 on its own port), switching, uploading into it, old and new pictures side by
 * side, deletion guards, editing with the stored secret, and the overlays that carry all of it.
 */

const VIEWPORTS = [
  { key: 'desktop-1440', width: 1440, height: 900, mobile: false, run: 'desk', colour: [29, 109, 214] },
  { key: 'mobile-390', width: 390, height: 844, mobile: true, run: 'phone', colour: [119, 173, 237] },
];
const BLOCKED_ENDPOINT = 'http://169.254.169.254';

/** A small solid PNG; each run gets its own colour so the upload is never a duplicate of an earlier one. */
function solidPng(size, [r, g, b]) {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf) => {
    let c = 0xffffffff;
    for (const byte of buf) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    out.write(type, 4, 'ascii');
    data.copy(out, 8);
    out.writeUInt32BE(crc(out.subarray(4, 8 + data.length)), 8 + data.length);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: size }, () => [r, g, b]).flat())]);
  const pixels = Buffer.concat(Array.from({ length: size }, () => row));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(pixels)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
const DIALOG = '[data-testid="storage-dialog-panel"]';
const CONFIRM = '[data-testid="confirm-dialog-panel"]';

async function api(page, url, { method, body } = {}) {
  const res = await page.fetch(url, {
    method: method ?? (body ? 'POST' : 'GET'),
    headers: { 'content-type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (!res.ok) {
    throw new Error(`${url} answered HTTP ${res.status}`);
  }
  return res.body ? JSON.parse(res.body) : null;
}

async function settle(page, ms = 450) {
  await page.waitForTimeout(ms);
  await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.timeline === document.timeline).map((a) => a.finished.catch(() => null))));
}

async function openSettings(page, webUrl) {
  await page.goto(`${webUrl}/library/settings`);
  await page.waitForSelector('[data-testid="storage-active-card"]', { state: 'visible', timeout: 10_000 });
  await settle(page, 600);
}

const listFiles = async (dir) => {
  try {
    return (await readdir(dir, { recursive: true })).map(String);
  } catch (err) {
    if (err?.code === 'ENOENT') {
      return [];
    }
    throw err;
  }
};

const tops = (page) =>
  page.evaluate(() => {
    const top = (s) => Math.round(document.querySelector(s).getBoundingClientRect().top * 10) / 10;
    return { name: top('[data-testid="storage-active-name"]'), button: top('[data-testid="storage-active-test"]') };
  });

/** What a person sees of a floating panel: opaque white and inside the screen. */
const panelLook = (page, selector) =>
  page.evaluate((s) => {
    const el = document.querySelector(s);
    const r = el.getBoundingClientRect();
    return {
      background: getComputedStyle(el).backgroundColor,
      left: Math.round(r.left),
      right: Math.round(r.right),
      viewport: document.documentElement.clientWidth,
      scrollWidth: document.documentElement.scrollWidth,
    };
  }, selector);

const opaqueInside = (look) =>
  look.background === 'rgb(255, 255, 255)' && look.left >= 0 && look.right <= look.viewport && look.scrollWidth <= look.viewport;

const focusedTestId = (page) => page.evaluate(() => document.activeElement?.dataset?.testid ?? null);

async function rowMenu(page, id) {
  await page.click(`[data-testid="storage-row-menu-${id}"]`, { label: 'open the storage row menu' });
  await page.waitForSelector('.sz-storage-menu', { state: 'visible', timeout: 3_000 });
  await settle(page, 250);
}

async function fillDraft(page, draft) {
  await page.click('[data-testid="storage-provider-s3"]', { label: 'choose generic S3' });
  await page.waitForSelector('[data-testid="storage-field-endpoint"]', { state: 'visible' });
  const fields = {
    name: draft.name,
    endpoint: draft.endpoint,
    'access-key': 'verify-access-key',
    secret: 'verify-secret-key',
    'private-bucket': draft.privateBucket,
    'public-bucket': draft.publicBucket,
    'public-url': draft.publicBaseUrl,
  };
  for (const [field, value] of Object.entries(fields)) {
    await page.fill(`[data-testid="storage-field-${field}"]`, value);
  }
}

async function runOnce({ page, cfg, checks, screenshots, dir, vp }) {
  const { webUrl } = cfg;
  const shot = async (name) => screenshots.push(await capturePng(page, path.join(dir, `${vp.key}-${name}.png`)));
  const draft = {
    name: `备用 S3 ${vp.run}`,
    endpoint: cfg.fakeS3Url,
    privateBucket: `${vp.run}-private`,
    publicBucket: `${vp.run}-public`,
    publicBaseUrl: `${cfg.fakeS3Url}/${vp.run}-public`,
  };

  await setViewport(page, vp);
  await page.events();
  await openSettings(page, webUrl);

  // 1. The card says where new pictures go
  const card = await page.evaluate(() => ({
    name: document.querySelector('[data-testid="storage-active-name"]').firstChild.textContent,
    source: document.querySelector('[data-testid="storage-active-source"]').textContent,
    rows: document.querySelectorAll('[data-testid="storage-list"] > li').length,
  }));
  await shot('storage-default');
  if (!vp.mobile) {
    await page.hover('[data-testid="storage-row-env"]', { label: 'point at the built-in storage' });
    await settle(page, 300);
    await shot('storage-hover');
  }
  recordCheck(checks, `${vp.key}-storage-card-shows-built-in-local-mock`, card.name === '本地模拟存储' && card.source === '环境变量', card);

  // 2. Testing unfolds the checks under the card; the title and the button stay put
  const before = await tops(page);
  await page.click('[data-testid="storage-active-test"]', { label: 'test the current storage' });
  await page.waitForSelector('[data-testid="storage-active-report"][data-state="ok"]', { timeout: 15_000 });
  await settle(page, 600);
  const after = await tops(page);
  const passed = await page.evaluate(
    () => document.querySelectorAll('[data-testid="storage-active-report"] [data-status="pass"].sz-probe-check').length,
  );
  await shot('storage-tested');
  recordCheck(
    checks,
    `${vp.key}-storage-test-unfolds-without-moving-title-or-button`,
    before.name === after.name && before.button === after.button && passed === 7,
    { before, after, passed },
  );

  // 3. An address inside the cloud metadata range is refused inside the dialog, and nothing typed is lost
  await page.click('[data-testid="storage-add-btn"]', { label: 'add a storage' });
  await page.waitForSelector(DIALOG, { state: 'visible', timeout: 3_000 });
  await settle(page);
  await shot('storage-dialog');
  await fillDraft(page, { ...draft, endpoint: BLOCKED_ENDPOINT });
  // Measured inside the panel: on a phone the dialog scrolls, which is not the layout moving
  const saveOffset = () =>
    page.evaluate(
      () =>
        document.querySelector('[data-testid="storage-dialog-save"]').getBoundingClientRect().top -
        document.querySelector('[data-testid="storage-dialog-panel"]').getBoundingClientRect().top,
    );
  const saveTop = await saveOffset();
  await page.click('[data-testid="storage-dialog-save"]', { label: 'save the blocked address' });
  await page.waitForSelector('[data-testid="storage-dialog-report"][data-state="failed"]', { timeout: 15_000 });
  await settle(page);
  const refused = await page.evaluate(() => ({
    open: document.querySelector('[data-testid="storage-dialog-panel"]') !== null,
    note: document.querySelector('[data-testid="storage-dialog-report"] [data-reason="ENDPOINT_BLOCKED"]')?.textContent ?? '',
    name: document.querySelector('[data-testid="storage-field-name"]').value,
    endpoint: document.querySelector('[data-testid="storage-field-endpoint"]').value,
  }));
  refused.saveTop = await saveOffset();
  const dialogLook = await panelLook(page, DIALOG);
  await shot('storage-ssrf');
  recordCheck(
    checks,
    `${vp.key}-storage-blocked-address-stays-in-dialog`,
    refused.open &&
      refused.note.includes('这个地址指向本机或内网，不能用作图床') &&
      refused.name === draft.name &&
      refused.endpoint === BLOCKED_ENDPOINT &&
      Math.abs(refused.saveTop - saveTop) < 1 &&
      opaqueInside(dialogLook),
    { refused, saveTop, dialogLook },
  );

  // 4. The fake S3 is a real second storage
  await page.fill('[data-testid="storage-field-endpoint"]', draft.endpoint);
  await page.click('[data-testid="storage-dialog-save"]', { label: 'save the second storage' });
  await page.waitForSelector('[data-testid="storage-dialog"]', { state: 'detached', timeout: 15_000 });
  await settle(page, 600);
  const { items } = await api(page, '/api/v1/storage/profiles');
  const created = items.find((item) => item.name === draft.name);
  recordCheck(
    checks,
    `${vp.key}-storage-second-profile-saved`,
    created !== undefined && (await page.evaluate((id) => document.querySelector(`[data-testid="storage-row-${id}"]`) !== null, created?.id)),
    { names: items.map((item) => item.name) },
  );

  // 5. Switching asks first, then says so
  await rowMenu(page, created.id);
  const menuLook = await panelLook(page, '.sz-storage-menu');
  await page.click('[data-testid="storage-action-activate"]', { label: 'make it current' });
  await page.waitForSelector(CONFIRM, { state: 'visible', timeout: 3_000 });
  await settle(page);
  const question = await page.evaluate(() => document.querySelector('[data-testid="confirm-dialog-panel"]').textContent);
  const confirmLook = await panelLook(page, CONFIRM);
  await shot('storage-switch-confirm');
  await page.click('[data-testid="confirm-dialog-confirm"]', { label: 'switch' });
  await page.waitForSelector('[data-testid="confirm-dialog"]', { state: 'detached', timeout: 15_000 });
  await page.waitForFunction((name) => document.querySelector('[data-testid="storage-active-name"]')?.firstChild?.textContent === name, draft.name, { timeout: 5_000 });
  const toast = await page.evaluate(() => [...document.querySelectorAll('[data-testid="toast"]')].map((t) => t.textContent));
  recordCheck(
    checks,
    `${vp.key}-storage-switch-confirms-and-toasts`,
    question.includes('已有的图留在原来的图床') && toast.some((t) => t.includes(`已切换到「${draft.name}」`)) && opaqueInside(menuLook) && opaqueInside(confirmLook),
    { question, toast, menuLook, confirmLook },
  );

  // 6. A new upload lands in the fake S3, not in the built-in storage
  const idsBefore = (await api(page, '/api/v1/media?limit=100')).items.map((item) => item.id);
  const file = path.join(cfg.verifyDir, `storage-${vp.run}-${Date.now()}.png`);
  await writeFile(file, solidPng(48, vp.colour));
  await page.goto(`${webUrl}/library`);
  await page.waitForSelector('[data-testid="library-masonry"]', { state: 'visible', timeout: 10_000 });
  await page.setInputFiles('[data-testid="upload-file-input"]', [file]);
  await page.waitForFunction(
    () => [...document.querySelectorAll('[data-testid="upload-queue-item"]')].at(-1)?.dataset.uploadStatus === 'uploaded',
    undefined,
    { timeout: 15_000 },
  );
  const fresh = (await api(page, '/api/v1/media?limit=100')).items.map((item) => item.id).filter((id) => !idsBefore.includes(id));
  const newId = fresh[0];
  const inFake = (await listFiles(path.join(cfg.fakeS3Dir, draft.privateBucket))).filter((f) => f.includes(newId));
  const inMock = (await listFiles(path.join(cfg.verifyDir, 'mock-s3'))).filter((f) => f.includes(newId));
  recordCheck(
    checks,
    `${vp.key}-storage-upload-lands-in-the-new-storage`,
    fresh.length === 1 && inFake.some((f) => f.startsWith('originals/')) && inMock.length === 0,
    { fresh, inFake, inMock },
  );

  // 7. Old and new pictures load side by side, in the library and on the public wall
  await api(page, `/api/v1/media/${newId}`, { method: 'PATCH', body: { visibility: 'public' } });
  const oldId = cfg.seed.publicMediaIds[0];
  const loaded = (scope) =>
    page.evaluate(
      async ({ ids, scope }) => {
        const out = {};
        for (const id of ids) {
          // The picture itself, not the blue-and-white placeholder under it (which waits its turn on the wall)
          const img = document.querySelector(`[data-testid="${scope}-${id}"] img.sz-color`);
          img?.scrollIntoView({ block: 'center' });
          img?.setAttribute('loading', 'eager');
          if (img && !img.complete) {
            await new Promise((resolve) => {
              img.addEventListener('load', resolve, { once: true });
              img.addEventListener('error', resolve, { once: true });
            });
          }
          out[id] = img ? { host: new URL(img.currentSrc || img.src).host, width: img.naturalWidth } : null;
        }
        return out;
      },
      { ids: [newId, oldId], scope },
    );
  await page.goto(`${webUrl}/library`);
  await page.waitForSelector(`[data-testid="library-card-${newId}"]`, { state: 'visible', timeout: 10_000 });
  const library = await loaded('library-card');
  await page.goto(`${webUrl}/`);
  await page.waitForSelector(`[data-testid="media-card-${newId}"]`, { state: 'attached', timeout: 10_000 });
  const wall = await loaded('media-card');
  const both = (seen) => seen[newId]?.width > 0 && seen[oldId]?.width > 0;
  recordCheck(
    checks,
    `${vp.key}-storage-old-and-new-pictures-load-together`,
    both(library) && both(wall) && wall[newId].host !== wall[oldId].host && wall[newId].host === new URL(cfg.fakeS3Url).host,
    { library, wall },
  );

  // 8. A storage in use, or holding pictures, cannot be deleted, and says why
  await openSettings(page, webUrl);
  const blockOf = async (id) => {
    await rowMenu(page, id);
    const item = await page.evaluate(() => {
      const el = document.querySelector('[data-testid="storage-action-delete"]');
      return { disabled: el.hasAttribute('data-disabled'), block: el.dataset.block ?? null };
    });
    return item;
  };
  const whileCurrent = await blockOf(created.id);
  await page.keyboard.press('Escape');
  await settle(page, 300);
  await rowMenu(page, 'env');
  await page.click('[data-testid="storage-action-activate"]', { label: 'switch back to the built-in storage' });
  await page.waitForSelector(CONFIRM, { state: 'visible', timeout: 3_000 });
  await page.click('[data-testid="confirm-dialog-confirm"]', { label: 'switch back' });
  await page.waitForSelector('[data-testid="confirm-dialog"]', { state: 'detached', timeout: 15_000 });
  await page.waitForFunction(() => document.querySelector('[data-testid="storage-active-name"]')?.firstChild?.textContent === '本地模拟存储', undefined, { timeout: 5_000 });
  await settle(page, 500);
  const holding = await blockOf(created.id);
  if (!vp.mobile) {
    await page.hover('[data-testid="storage-action-delete"]', { label: 'ask why it cannot be deleted' });
    await page.waitForSelector('.sz-tip', { state: 'visible', timeout: 3_000 });
    await settle(page, 200);
  }
  await shot('storage-delete-blocked');
  const tip = vp.mobile ? null : await page.evaluate(() => document.querySelector('.sz-tip')?.textContent ?? null);
  await page.keyboard.press('Escape');
  await settle(page, 300);
  recordCheck(
    checks,
    `${vp.key}-storage-delete-guarded-with-reason`,
    whileCurrent.disabled &&
      whileCurrent.block === '正在使用，先切到别的图床' &&
      holding.disabled &&
      holding.block === '里面还有 1 张图，不能删' &&
      (vp.mobile || tip === holding.block),
    { whileCurrent, holding, tip },
  );

  // 9. Editing keeps the stored secret when the field is left blank; old pictures still load after a rename
  await rowMenu(page, created.id);
  await page.click('[data-testid="storage-action-edit"]', { label: 'edit the storage' });
  await page.waitForSelector(DIALOG, { state: 'visible', timeout: 3_000 });
  await settle(page);
  const editing = await page.evaluate(() => ({
    secret: document.querySelector('[data-testid="storage-field-secret"]').value,
    placeholder: document.querySelector('[data-testid="storage-field-secret"]').placeholder,
    keep: document.querySelector('[data-testid="storage-secret-keep"]')?.textContent ?? '',
    locked: document.querySelector('[data-testid="storage-dialog-locked"]') !== null,
    bucketDisabled: document.querySelector('[data-testid="storage-field-private-bucket"]').disabled,
  }));
  await shot('storage-edit');
  const renamed = `${draft.name} 改`;
  await page.fill('[data-testid="storage-field-name"]', renamed);
  await page.click('[data-testid="storage-dialog-save"]', { label: 'save the new name' });
  await page.waitForSelector('[data-testid="storage-dialog"]', { state: 'detached', timeout: 15_000 });
  await settle(page, 500);
  const rowName = await page.evaluate((id) => document.querySelector(`[data-testid="storage-row-${id}"] b`)?.textContent, created.id);
  await page.goto(`${webUrl}/library`);
  await page.waitForSelector(`[data-testid="library-card-${newId}"]`, { state: 'visible', timeout: 10_000 });
  const afterRename = await loaded('library-card');
  recordCheck(
    checks,
    `${vp.key}-storage-edit-keeps-secret-and-pictures`,
    editing.secret === '' &&
      editing.placeholder === '留空则保持原密钥' &&
      editing.keep.startsWith('留空保持原密钥不变') &&
      editing.locked &&
      editing.bucketDisabled &&
      rowName === renamed &&
      afterRename[newId]?.width > 0,
    { editing, rowName, afterRename },
  );

  // 10. Overlays: Esc and a click on the haze close them, focus goes home, unsaved input asks first
  await openSettings(page, webUrl);
  await page.click('[data-testid="storage-add-btn"]', { label: 'open the add dialog' });
  await page.waitForSelector(DIALOG, { state: 'visible', timeout: 3_000 });
  await settle(page);
  await page.keyboard.press('Escape');
  await page.waitForSelector('[data-testid="storage-dialog"]', { state: 'detached', timeout: 3_000 });
  await settle(page, 200);
  const focusAfterDialog = await focusedTestId(page);

  await page.click('[data-testid="storage-add-btn"]', { label: 'open the add dialog again' });
  await page.waitForSelector(DIALOG, { state: 'visible', timeout: 3_000 });
  await page.fill('[data-testid="storage-field-name"]', '没写完');
  await page.keyboard.press('Escape');
  await page.waitForSelector(CONFIRM, { state: 'visible', timeout: 3_000 });
  await settle(page);
  await page.click('[data-testid="confirm-dialog-cancel"]', { label: 'keep typing' });
  await settle(page, 400);
  const kept = await page.evaluate(() => document.querySelector('[data-testid="storage-field-name"]')?.value ?? null);
  await page.keyboard.press('Escape');
  await page.waitForSelector(CONFIRM, { state: 'visible', timeout: 3_000 });
  await page.click('[data-testid="confirm-dialog-confirm"]', { label: 'throw it away' });
  await page.waitForSelector('[data-testid="storage-dialog"]', { state: 'detached', timeout: 3_000 });
  await settle(page, 200);

  await rowMenu(page, created.id);
  await page.keyboard.press('Escape');
  await settle(page, 300);
  const focusAfterMenu = await focusedTestId(page);

  // A storage that is not current is tested from its row, and answers under that row
  await rowMenu(page, created.id);
  await page.click('[data-testid="storage-action-test"]', { label: 'test it from its row' });
  await page.waitForSelector(`[data-testid="storage-row-report-${created.id}"][data-state="ok"]`, { timeout: 15_000 });
  await settle(page, 500);
  await shot('storage-row-tested');
  await rowMenu(page, created.id);
  await page.click('[data-testid="storage-action-activate"]', { label: 'ask to switch' });
  await page.waitForSelector(CONFIRM, { state: 'visible', timeout: 3_000 });
  await settle(page);
  await page.mouse.click(8, 8, { label: 'click the haze' });
  await page.waitForSelector('[data-testid="confirm-dialog"]', { state: 'detached', timeout: 3_000 });
  await settle(page, 300);
  const stillEnv = (await api(page, '/api/v1/storage/profiles')).activeId === 'env';
  const diag = await collectDiagnostics(page);
  recordCheck(
    checks,
    `${vp.key}-storage-overlays-close-cleanly`,
    focusAfterDialog === 'storage-add-btn' &&
      kept === '没写完' &&
      focusAfterMenu === `storage-row-menu-${created.id}` &&
      stillEnv &&
      diag.scrollWidth <= diag.innerWidth &&
      hasZeroErrors(diag),
    { focusAfterDialog, kept, focusAfterMenu, stillEnv, ...diag },
  );
}

export async function runStorageSuite({ page, cfg, checks, screenshots }) {
  const dir = path.join(cfg.evidenceDir, 'storage');
  await mkdir(dir, { recursive: true });
  await page.cdp('egoAutomated.disable');
  await page.cdp('Page.enable');
  await page.cdp('Runtime.enable');
  await page.cdp('Network.enable');
  await page.cdp('Page.addScriptToEvaluateOnNewDocument', { source: DIAG_INIT_SCRIPT });
  await page.goto(`${cfg.webUrl}/`);
  await api(page, '/api/v1/auth/login', { body: { password: cfg.seed.adminPassword } });
  try {
    for (const vp of VIEWPORTS) {
      await runOnce({ page, cfg, checks, screenshots, dir, vp });
    }
  } finally {
    // Later suites expect the built-in storage, whatever happened here
    const { activeId } = await api(page, '/api/v1/storage/profiles');
    if (activeId !== 'env') {
      await api(page, '/api/v1/storage/profiles/env/activate', { body: {} });
    }
    await page.fetch('/api/v1/auth/logout', { method: 'POST' });
  }
}
