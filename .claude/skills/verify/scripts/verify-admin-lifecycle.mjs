import http from 'node:http';
import path from 'node:path';

import { readWordLines, wordLinesSitUnderTheirWords } from './verify-library-darkroom.mjs';
import { capturePng, setViewport } from './verify-public-wall.mjs';

function httpRequestRaw(urlString, options = {}) {
  const { method = 'GET', headers = {}, body } = options;
  return new Promise((resolve, reject) => {
    const url = new URL(urlString);
    const payload = body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body);
    const finalHeaders = { ...headers };
    if (payload !== undefined && !finalHeaders['content-type']) {
      finalHeaders['content-type'] = 'application/json';
      finalHeaders['content-length'] = String(Buffer.byteLength(payload));
    }

    const req = http.request(
      {
        hostname: url.hostname,
        port: url.port,
        path: `${url.pathname}${url.search}`,
        method,
        headers: finalHeaders,
      },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            text: Buffer.concat(chunks).toString('utf8'),
          });
        });
      },
    );
    req.on('error', reject);
    if (payload !== undefined) {
      req.write(payload);
    }
    req.end();
  });
}

async function waitForPageSettled(page, options = {}) {
  const { requireImages = false, selector } = options;
  if (selector) {
    await page.waitForSelector(selector, { state: 'visible', timeout: 10_000 });
  }
  await page.waitForFunction(
    ({ mustHaveImages }) => {
      const root = document.getElementById('root');
      if (!root || root.childElementCount === 0) {
        return false;
      }
      // Lazy pictures outside the screen are meant to wait.
      const imgs = Array.from(document.querySelectorAll('img')).filter((img) => {
        const r = img.getBoundingClientRect();
        return (
          img.loading !== 'lazy' ||
          (r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight)
        );
      });
      if (mustHaveImages && imgs.length === 0) {
        return false;
      }
      return imgs.every((img) => img.complete && img.naturalWidth > 0);
    },
    { mustHaveImages: requireImages },
    { timeout: 10_000 },
  );
  await page.evaluate(async () => {
    if (document.fonts?.ready) {
      await document.fonts.ready;
    }
    // Scroll-linked animations (the top bar's glass) never finish; only time-based ones settle.
    const animations = (document.getAnimations?.() ?? []).filter((a) => a.timeline === document.timeline);
    await Promise.race([
      Promise.allSettled(animations.map((a) => a.finished)),
      new Promise((resolve) => setTimeout(resolve, 600)),
    ]);
  });
}

function recordCheck(checks, name, passed, details) {
  checks.push({ name, passed, details });
  if (!passed) {
    throw new Error(`Verification check failed [${name}]: ${JSON.stringify(details)}`);
  }
}

function hasZeroErrors(diag) {
  return (
    diag.consoleErrors.length === 0 &&
    diag.pageErrors.length === 0 &&
    diag.serverErrors.length === 0 &&
    diag.failedRequests.length === 0
  );
}

/**
 * T12 End-to-End Admin Lifecycle Verification:
 * 1. Cold-entry private `/m/:id` admin fallback (no 404, hides public link when private, downloads original)
 * 2. Owner rewrites title and note in the viewer; visibility change -> real R2 public sync (200) & revoke (404)
 * 3. Multi-select + solid #FFFFFF batch bar -> batch tag + batch visibility -> reload persistence
 * 4. Private collection management (`/library/collections/:slug`) -> public toggle + link + edit + delete
 * 5. Trash lifecycle: soft delete -> trash view -> restore -> re-trash -> confirmed permanent purge
 * 6. Settings & API Token (`/library/settings`): create read token -> 200 read / 403 write -> reload hides plaintext -> revoke -> 401
 */
export async function runAdminLifecycleChecks({
  page,
  cfg,
  checks,
  screenshots,
  collectDiagnostics,
  uploadedMediaId,
}) {
  const { webUrl, apiUrl, evidenceDir, seed } = cfg;

  await setViewport(page, { width: 1440, height: 900, mobile: false });

  const mediaPath = `/api/v1/media/${encodeURIComponent(seed.privateMediaId)}`;
  const publicPath = `/api/v1/public/media/${encodeURIComponent(seed.privateMediaId)}`;
  const absolute = (url) => (url.startsWith('http') ? url : `${apiUrl}${url}`);
  const readWords = () =>
    page.evaluate(() => ({
      heading:
        document.querySelector('[data-testid="lightbox-title"]')?.textContent?.trim() ?? '',
      title: document.querySelector('[data-testid="admin-title-input"]')?.value ?? '',
      note: document.querySelector('[data-testid="admin-note-input"]')?.value ?? '',
    }));
  const openDetails = async () => {
    // The owner's viewer keeps its sheet open beside the light table: nothing to open first
    await page.goto(`${webUrl}/m/${encodeURIComponent(seed.privateMediaId)}`);
    await waitForPageSettled(page, {
      requireImages: true,
      selector: '[data-testid="admin-title-input"]',
    });
  };

  // 1. Cold-entry private `/m/:id` as the owner: no 404, the private note is there, the original can be fetched
  await page.events();
  await openDetails();
  const coldWords = await readWords();
  const coldPrivDiag = await collectDiagnostics(page);
  const { originalUrl } = JSON.parse((await page.fetch(mediaPath)).body).media;
  const original = await httpRequestRaw(absolute(originalUrl));
  recordCheck(
    checks,
    't12-cold-entry-private-media-owner',
    coldWords.title === seed.privateMediaTitle &&
      coldWords.note.length > 0 &&
      original.status === 200 &&
      hasZeroErrors(coldPrivDiag),
    { ...coldWords, originalStatus: original.status, ...coldPrivDiag },
  );

  // 2. Title and note are rewritten in place and saved on leaving, also when a click on the picture ends the writing
  await page.events();
  const editedTitle = `${seed.privateMediaTitle}-已编辑`;
  // One word longer than the column, like an address pasted into a note
  const editedNote = `${coldWords.note} 改过 https://example.com/${'a-long-path/'.repeat(5)}`;
  // The ticks only last a moment; hold them so they can be measured and photographed
  await page.evaluate(() => {
    const hold = document.createElement('style');
    hold.textContent = '.sz-saved { animation-play-state: paused !important; }';
    document.head.append(hold);
  });
  /** Every tick at the head of the section it belongs to: whole, inside the part of the sheet that is not cut off. */
  const readTicks = () =>
    page.evaluate(() => {
      const box = document.querySelector('.sz-spec-body').getBoundingClientRect();
      return [...document.querySelectorAll('.sz-saved')].map((el) => {
        const tick = el.getBoundingClientRect();
        const field = el.parentElement.querySelector('textarea');
        return {
          width: tick.width,
          roomRight: box.right - tick.right,
          whole:
            tick.left >= box.left &&
            tick.top >= box.top &&
            tick.right <= box.right &&
            tick.bottom <= box.bottom,
          // On the section's heading line, above the field, never over what is written
          clearOfWords: tick.bottom <= field.getBoundingClientRect().top,
        };
      });
    });
  await page.fill('[data-testid="admin-title-input"]', editedTitle);
  await page.press('[data-testid="admin-title-input"]', 'Enter');
  await page.fill('[data-testid="admin-note-input"]', editedNote);
  await page.click('[data-testid="lightbox-stage-frame"]', { label: 'click away while writing' });
  await page.waitForFunction(
    ({ title }) =>
      document.querySelector('[data-testid="lightbox-title"]')?.textContent?.trim() === title,
    { title: editedTitle },
    { timeout: 5_000 },
  );
  await page.waitForSelector('[data-testid="admin-note-input-saved"]', {
    state: 'visible',
    timeout: 5_000,
  });
  await page.waitForTimeout(250);
  const ticks = await readTicks();
  const zoomAfterClick = await page.evaluate(
    () => document.querySelector('[data-testid="lightbox-stage-frame"]').dataset.zoom,
  );
  const ownerDiag = await collectDiagnostics(page);
  // The title and the note are one column, each as wide as the sheet: a stray rule for another .sz-owner (the
  // settings byline) once laid them side by side as two narrow strips
  const stack = await page.evaluate(() => {
    const box = (id) => document.querySelector(`[data-testid="${id}"]`).getBoundingClientRect();
    const body = document.querySelector('.sz-spec-body');
    const words = { width: body.clientWidth - 40 };
    const title = box('admin-title-input');
    const note = box('admin-note-input');
    return { words: Math.round(words.width), title: Math.round(title.width), note: Math.round(note.width), titleBottom: Math.round(title.bottom), noteTop: Math.round(note.top) };
  });
  recordCheck(
    checks,
    't12-lightbox-owner-words-stack-in-one-column',
    stack.noteTop >= stack.titleBottom && stack.title >= stack.words * 0.9 && stack.note >= stack.words * 0.9,
    stack,
  );
  screenshots.push(
    await capturePng(page, path.join(evidenceDir, 'desktop-1440-lightbox-owner.png')),
  );
  await setViewport(page, { width: 390, height: 844, mobile: true });
  await page.waitForTimeout(200);
  ticks.push(...(await readTicks()));
  const ownerMobileDiag = await collectDiagnostics(page);
  screenshots.push(
    await capturePng(page, path.join(evidenceDir, 'mobile-390-lightbox-owner.png')),
  );
  recordCheck(
    checks,
    't12-lightbox-saved-ticks-are-whole',
    ticks.length === 4 &&
      ticks.every((tick) => tick.width === 24 && tick.whole && tick.clearOfWords),
    { ticks },
  );
  await setViewport(page, { width: 1440, height: 900, mobile: false });
  await openDetails();
  const savedWords = await readWords();
  recordCheck(
    checks,
    't12-lightbox-owner-words-persist',
    savedWords.title === editedTitle &&
      savedWords.note === editedNote &&
      zoomAfterClick === '1.00' &&
      ownerMobileDiag.scrollWidth <= ownerMobileDiag.innerWidth &&
      hasZeroErrors(ownerDiag) &&
      hasZeroErrors(ownerMobileDiag),
    { ...savedWords, zoomAfterClick, ...ownerDiag },
  );
  await page.fill('[data-testid="admin-title-input"]', seed.privateMediaTitle);
  await page.fill('[data-testid="admin-note-input"]', coldWords.note);
  await page.press('[data-testid="admin-note-input"]', 'Escape');
  await page.waitForTimeout(400);

  // 2a. Opened from the library the picture stands on a light table: clear of the sheet beside it and the strip of the
  //     column at its foot. Writing on the sheet never moves it, a frame of the strip turns to that picture, and a tag
  //     added on the sheet is kept.
  await page.goto(`${webUrl}/library`);
  await waitForPageSettled(page, { requireImages: true, selector: '[data-testid^="media-tile-"]' });
  await page.evaluate(() => document.querySelector('[data-testid^="media-tile-"]').click());
  await page.waitForSelector('[data-testid="library-sheet"] [data-testid="admin-title-input"]', { state: 'visible', timeout: 5_000 });
  await page.waitForTimeout(700);
  const readTable = () =>
    page.evaluate(() => {
      const rect = (el) => {
        const r = el.getBoundingClientRect();
        return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
      };
      const root = document.querySelector('[data-testid="media-lightbox"]');
      const strip = document.querySelector('[data-testid="library-viewer-strip"]');
      return {
        id: root.dataset.activeMediaId,
        picture: rect(document.querySelector('[data-testid="lightbox-stage-frame"]')),
        sheet: rect(document.querySelector('[data-testid="library-sheet"]')),
        strip: strip ? rect(strip.parentElement) : null,
        frames: strip ? strip.children.length : 0,
        current: strip?.querySelector('[aria-current="true"]')?.dataset.testid ?? null,
        screen: [root.clientWidth, window.innerHeight],
      };
    });
  const table = await readTable();
  await page.fill('[data-testid="admin-note-input"]', 'a line written while the picture stays');
  const whileWriting = await readTable();
  await page.fill('[data-testid="admin-note-input"]', '');
  await page.press('[data-testid="admin-note-input"]', 'Escape');
  await page.waitForTimeout(400);
  const nextFrame = await page.evaluate(() => {
    const frames = [...document.querySelectorAll('[data-testid="library-viewer-strip"] > button')];
    const at = frames.findIndex((f) => f.getAttribute('aria-current') === 'true');
    return frames[at + 1]?.dataset.testid ?? null;
  });
  await page.click(`[data-testid="${nextFrame}"]`, { label: 'turn by the strip' });
  await page.waitForTimeout(800);
  const turned = await readTable();
  const tag = `t12-sheet-${Date.now() % 100000}`;
  await page.fill('[data-testid="admin-tags-input"]', tag);
  await page.press('[data-testid="admin-tags-input"]', 'Enter');
  await page.waitForSelector('.sz-spec-sec > .sz-spec-saved', { state: 'attached', timeout: 5_000 });
  const keptTags = JSON.parse(
    (await page.fetch(`/api/v1/media/${encodeURIComponent(turned.id)}`)).body,
  ).media.tags;
  screenshots.push(await capturePng(page, path.join(evidenceDir, 'desktop-1440-library-viewer.png')));
  const same = (a, b) => ['left', 'top', 'right', 'bottom'].every((k) => Math.abs(a[k] - b[k]) <= 0.5);
  const onTable = (t) =>
    t.picture.right <= t.sheet.left + 0.5 &&
    t.picture.top >= 56 &&
    t.strip !== null &&
    t.picture.bottom <= t.strip.top + 0.5 &&
    Math.abs(t.sheet.right - t.screen[0]) <= 1 &&
    Math.abs(t.sheet.right - t.sheet.left - 384) <= 1;
  recordCheck(
    checks,
    't12-library-viewer-table-strip-and-sheet',
    onTable(table) &&
      onTable(turned) &&
      same(table.picture, whileWriting.picture) &&
      table.frames >= 2 &&
      table.current === `library-viewer-frame-${table.id}` &&
      turned.current === nextFrame &&
      nextFrame === `library-viewer-frame-${turned.id}` &&
      turned.id !== table.id &&
      keptTags.includes(tag),
    { table, whileWriting, turned, nextFrame, tag, keptTags },
  );
  // Leave the picture as it was
  await page.fetch(`/api/v1/media/${encodeURIComponent(turned.id)}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ tags: keptTags.filter((t) => t !== tag) }),
  });
  await page.press('body', 'Escape');
  await page.waitForTimeout(600);

  // 2b. Going public copies the picture to the public bucket; going private removes it again
  const setVisibility = (visibility) =>
    page.fetch(mediaPath, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ visibility }),
    });
  await setVisibility('public');
  const publicMedia = await httpRequestRaw(`${apiUrl}${publicPath}`);
  const publicDisplayUrl =
    publicMedia.status === 200 ? absolute(JSON.parse(publicMedia.text).media.displayUrl) : '';
  const publicDisplay = publicDisplayUrl ? await httpRequestRaw(publicDisplayUrl) : { status: 0 };
  const leaked = [coldWords.note, seed.privateSecretNote, seed.privateSecretOcr].some((secret) =>
    publicMedia.text.includes(secret),
  );
  recordCheck(
    checks,
    't12-media-visibility-public-r2-sync',
    publicMedia.status === 200 && publicDisplay.status === 200 && !leaked,
    { status: publicMedia.status, displayStatus: publicDisplay.status, leaked },
  );
  await setVisibility('private');
  const revokedMedia = await httpRequestRaw(`${apiUrl}${publicPath}`);
  const revokedDisplay = publicDisplayUrl ? await httpRequestRaw(publicDisplayUrl) : { status: 0 };
  recordCheck(
    checks,
    't12-media-visibility-revoke-r2-404',
    revokedMedia.status === 404 && revokedDisplay.status === 404,
    { status: revokedMedia.status, displayStatus: revokedDisplay.status },
  );

  // 3. Multi-select 2 images in `/library` -> solid #FFFFFF batch bar -> batch tag + visibility -> reload persistence
  await page.events();
  await page.goto(`${webUrl}/library`);
  await waitForPageSettled(page, { requireImages: true, selector: '[data-testid="library-masonry"]' });

  const targetIds = [uploadedMediaId, seed.privateMediaId].filter(Boolean);
  for (const id of targetIds) {
    await page.hover(`[data-testid="library-card-${id}"]`, { label: `hover card ${id}` });
    await page.waitForTimeout(160);
    await page.click(`[data-testid="library-select-btn-${id}"]`, { label: `select card ${id}` });
  }
  await page.waitForSelector('[data-testid="batch-selection-bar"]', {
    state: 'visible',
    timeout: 5_000,
  });
  await page.waitForTimeout(260);

  const batchBarInspect = await page.evaluate(() => {
    const bar = document.querySelector('[data-testid="batch-selection-bar"]');
    const countText =
      document.querySelector('[data-testid="batch-selected-count"]')?.textContent?.trim() ?? '';
    return {
      bg: bar ? getComputedStyle(bar).backgroundColor : '',
      countText,
      said: bar?.querySelector('.sz-batch-count .sr-only')?.textContent ?? '',
    };
  });
  // The chosen two are named by their drop numbers, like frames on a strip of film; a screen reader hears how many
  recordCheck(
    checks,
    't12-batch-bar-solid-white-and-count',
    batchBarInspect.bg === 'rgb(255, 255, 255)' &&
      /^№ \d{3} · \d{3}$/.test(batchBarInspect.countText) &&
      batchBarInspect.said === '已选 2 张',
    batchBarInspect,
  );
  screenshots.push(
    await capturePng(page, path.join(evidenceDir, 'desktop-1440-library-batch-bar.png')),
  );

  // Batch add tag `t12-batch`
  await page.click('[data-testid="batch-tag-btn"]', { label: 'open batch tag popover' });
  await page.waitForSelector('[data-testid="batch-tag-popover"]', {
    state: 'visible',
    timeout: 3_000,
  });
  await page.fill('[data-testid="batch-tag-input"]', 't12-batch');
  await page.click('[data-testid="batch-tag-submit"]', { label: 'submit batch tags' });
  await page.waitForFunction(
    () => !document.querySelector('[data-testid="batch-selection-bar"]'),
    {},
    { timeout: 5_000 },
  );
  await page.waitForTimeout(250);

  // Re-select both and batch set public -> reload -> assert persistence
  for (const id of targetIds) {
    await page.hover(`[data-testid="library-card-${id}"]`, { label: `hover card ${id} for batch public` });
    await page.waitForTimeout(160);
    await page.click(`[data-testid="library-select-btn-${id}"]`, { label: `re-select card ${id}` });
  }
  await page.waitForSelector('[data-testid="batch-selection-bar"]', {
    state: 'visible',
    timeout: 5_000,
  });
  await page.click('[data-testid="batch-set-public-btn"]', { label: 'batch set public' });
  await page.waitForFunction(
    () => !document.querySelector('[data-testid="batch-selection-bar"]'),
    {},
    { timeout: 5_000 },
  );
  await page.waitForTimeout(250);

  // Reload page and confirm both items persist as public and retain `t12-batch`
  await page.goto(`${webUrl}/library`);
  await waitForPageSettled(page, { requireImages: true, selector: '[data-testid="library-masonry"]' });

  const batchPersistState = await page.evaluate(
    async ({ ids }) => {
      const visById = {};
      for (const id of ids) {
        const card = document.querySelector(`[data-testid="library-card-${id}"]`);
        visById[id] = card?.getAttribute('data-media-visibility') ?? null;
      }
      const res = await fetch('/api/v1/media?tag=t12-batch');
      const data = await res.json();
      return {
        visById,
        taggedIds: (data.items ?? []).map((item) => item.id),
      };
    },
    { ids: targetIds },
  );
  const batchDiag = await collectDiagnostics(page);
  recordCheck(
    checks,
    't12-batch-tags-and-visibility-reload-persisted',
    targetIds.every(
      (id) =>
        batchPersistState.visById[id] === 'public' && batchPersistState.taggedIds.includes(id),
    ) && hasZeroErrors(batchDiag),
    { ...batchPersistState, ...batchDiag },
  );

  // Revert seed private item back to private via batch action
  await page.hover(`[data-testid="library-card-${seed.privateMediaId}"]`, {
    label: 'hover seed private card to select',
  });
  await page.waitForTimeout(160);
  await page.click(`[data-testid="library-select-btn-${seed.privateMediaId}"]`, {
    label: 'select seed private item to revert visibility',
  });
  await page.waitForSelector('[data-testid="batch-selection-bar"]', {
    state: 'visible',
    timeout: 5_000,
  });
  await page.click('[data-testid="batch-set-private-btn"]', { label: 'revert seed private item' });
  await page.waitForFunction(
    () => !document.querySelector('[data-testid="batch-selection-bar"]'),
    {},
    { timeout: 5_000 },
  );
  await page.waitForTimeout(200);

  // 4. Create temporary collection -> manage at `/library/collections/:slug` -> toggle public -> verify link -> delete
  await page.events();
  await page.click('[data-testid="create-collection-trigger"]', {
    label: 'open create collection modal',
  });
  await page.waitForSelector('[data-testid="create-collection-panel"]', {
    state: 'visible',
    timeout: 3_000,
  });
  await page.fill('[data-testid="new-collection-name-input"]', 'T12 测试合集');
  await page.click('[data-testid="create-collection-submit"]', { label: 'submit new collection' });
  await page.waitForFunction(
    () => !document.querySelector('[data-testid="create-collection-modal"]'),
    {},
    { timeout: 5_000 },
  );
  await page.waitForTimeout(300);

  const tempColSlug = await page.evaluate(async () => {
    const res = await fetch('/api/v1/collections');
    const data = await res.json();
    const found = (data.items ?? []).find((c) => c.name === 'T12 测试合集');
    return found?.slug ?? '';
  });
  recordCheck(checks, 't12-create-temp-collection', tempColSlug.length > 0, { tempColSlug });

  await page.goto(`${webUrl}/library/collections/${encodeURIComponent(tempColSlug)}`);
  await waitForPageSettled(page, {
    requireImages: false,
    selector: '[data-testid="collection-manage-bar"]',
  });

  // Toggle collection public -> verify public API returns 200 & copy-link button appears
  await page.click('[data-testid="collection-visibility-toggle"]', {
    label: 'toggle collection visibility to public',
  });
  await page.waitForSelector('[data-testid="collection-copy-public-link"]', {
    state: 'visible',
    timeout: 5_000,
  });
  await page.waitForTimeout(240);
  const pubColApi200 = await httpRequestRaw(
    `${apiUrl}/api/v1/public/collections/${encodeURIComponent(tempColSlug)}`,
  );
  const colPageDiag = await collectDiagnostics(page);
  recordCheck(
    checks,
    't12-collection-detail-public-toggle-and-link',
    pubColApi200.status === 200 && hasZeroErrors(colPageDiag),
    { tempColSlug, pubColApiStatus: pubColApi200.status, ...colPageDiag },
  );
  screenshots.push(
    await capturePng(page, path.join(evidenceDir, 'desktop-1440-library-collection.png')),
  );

  // Toggle back to private -> verify public API returns 404
  await page.click('[data-testid="collection-visibility-toggle"]', {
    label: 'toggle collection visibility back to private',
  });
  await page.waitForFunction(
    () => !document.querySelector('[data-testid="collection-copy-public-link"]'),
    {},
    { timeout: 5_000 },
  );
  const pubColApi404 = await httpRequestRaw(
    `${apiUrl}/api/v1/public/collections/${encodeURIComponent(tempColSlug)}`,
  );
  recordCheck(checks, 't12-collection-detail-private-revoke-404', pubColApi404.status === 404, {
    status: pubColApi404.status,
  });

  // Delete temp collection with confirmation -> navigates back to `/library`. Rarely needed, so it
  // lives in the head's 「…」 menu rather than as a lone icon that wraps onto its own line on phones.
  await page.click('[data-testid="collection-more-btn"]', { label: 'open collection actions' });
  await page.waitForSelector('[data-testid="collection-delete-btn"]', { state: 'visible', timeout: 3_000 });
  await page.click('[data-testid="collection-delete-btn"]', { label: 'request delete collection' });
  await page.waitForSelector('[data-testid="confirm-dialog-panel"]', {
    state: 'visible',
    timeout: 3_000,
  });
  await page.click('[data-testid="confirm-dialog-confirm"]', { label: 'confirm delete collection' });
  await page.waitForSelector('[data-testid="library-page"]', {
    state: 'visible',
    timeout: 5_000,
  });
  await waitForPageSettled(page, { requireImages: true, selector: '[data-testid="library-masonry"]' });

  // 5. Trash lifecycle on the uploaded test image: soft delete -> trash view -> restore -> re-trash -> purge
  if (uploadedMediaId) {
    await page.events();
    await page.hover(`[data-testid="library-card-${uploadedMediaId}"]`, {
      label: 'hover uploaded test card for soft delete',
    });
    await page.waitForTimeout(160);
    await page.click(`[data-testid="library-select-btn-${uploadedMediaId}"]`, {
      label: 'select uploaded test image for soft delete',
    });
    await page.waitForSelector('[data-testid="batch-selection-bar"]', {
      state: 'visible',
      timeout: 5_000,
    });
    await page.click('[data-testid="batch-trash-btn"]', { label: 'move uploaded image to trash' });
    await page.waitForFunction(
      ({ id }) => !document.querySelector(`[data-testid="library-card-${id}"]`),
      { id: uploadedMediaId },
      { timeout: 5_000 },
    );

    // Trash tiles carry no tiny restore/purge buttons side by side: restoring and purging go
    // through choosing, then the batch bar, so a slip of the finger can never destroy a picture.
    const chooseInTrash = async (label) => {
      await page.goto(`${webUrl}/library?view=trash`);
      await waitForPageSettled(page, {
        requireImages: true,
        selector: `[data-testid="library-card-${uploadedMediaId}"]`,
      });
      await page.hover(`[data-testid="library-card-${uploadedMediaId}"]`, { label: `hover ${label}` });
      await page.waitForTimeout(160);
      await page.click(`[data-testid="library-select-btn-${uploadedMediaId}"]`, { label });
      await page.waitForSelector('[data-testid="batch-selection-bar"]', { state: 'visible', timeout: 5_000 });
    };
    await chooseInTrash('choose trashed test image');
    const trashView = await page.evaluate(() => ({
      tileButtons: document.querySelectorAll('[data-testid^="trash-restore-btn-"], [data-testid^="trash-purge-btn-"]').length,
      days: document.querySelector('[data-testid^="trash-days-"]')?.textContent?.trim() ?? '',
      restore: Boolean(document.querySelector('[data-testid="batch-restore-btn"]')),
      purge: Boolean(document.querySelector('[data-testid="batch-purge-btn"]')),
    }));
    const trashViewDiag = await collectDiagnostics(page);
    recordCheck(
      checks,
      't12-trash-view-displays-soft-deleted-item',
      trashView.tileButtons === 0 &&
        /剩\s*\d+\s*天/.test(trashView.days) &&
        trashView.restore &&
        trashView.purge &&
        hasZeroErrors(trashViewDiag),
      { uploadedMediaId, ...trashView, ...trashViewDiag },
    );
    screenshots.push(
      await capturePng(page, path.join(evidenceDir, 'desktop-1440-library-trash.png')),
    );

    // Restore item
    await page.click('[data-testid="batch-restore-btn"]', {
      label: 'restore uploaded image from trash',
    });
    await page.waitForFunction(
      ({ id }) => !document.querySelector(`[data-testid="library-card-${id}"]`),
      { id: uploadedMediaId },
      { timeout: 5_000 },
    );

    // Confirm restored back in main library, then re-trash & permanently purge
    await page.goto(`${webUrl}/library`);
    await waitForPageSettled(page, {
      requireImages: true,
      selector: `[data-testid="library-card-${uploadedMediaId}"]`,
    });
    await page.hover(`[data-testid="library-card-${uploadedMediaId}"]`, {
      label: 'hover restored test card for re-trash',
    });
    await page.waitForTimeout(160);
    await page.click(`[data-testid="library-select-btn-${uploadedMediaId}"]`, {
      label: 're-select restored image to trash before purge',
    });
    await page.waitForSelector('[data-testid="batch-selection-bar"]', {
      state: 'visible',
      timeout: 5_000,
    });
    await page.click('[data-testid="batch-trash-btn"]', { label: 're-trash uploaded image' });
    await page.waitForFunction(
      ({ id }) => !document.querySelector(`[data-testid="library-card-${id}"]`),
      { id: uploadedMediaId },
      { timeout: 5_000 },
    );

    await chooseInTrash('choose re-trashed test image');
    await page.click('[data-testid="batch-purge-btn"]', {
      label: 'open purge confirm dialog',
    });
    await page.waitForSelector('[data-testid="confirm-dialog-panel"]', {
      state: 'visible',
      timeout: 3_000,
    });
    await page.click('[data-testid="confirm-dialog-confirm"]', {
      label: 'confirm permanent purge',
    });
    await page.waitForFunction(
      ({ id }) => !document.querySelector(`[data-testid="library-card-${id}"]`),
      { id: uploadedMediaId },
      { timeout: 5_000 },
    );
    const purgeDiag = await collectDiagnostics(page);
    recordCheck(
      checks,
      't12-trash-restore-and-permanent-purge-lifecycle',
      hasZeroErrors(purgeDiag),
      { uploadedMediaId, ...purgeDiag },
    );
  }

  // 6. Settings & API Token lifecycle (`/library/settings`)
  await page.events();
  await page.goto(`${webUrl}/library/settings`);
  await waitForPageSettled(page, {
    requireImages: false,
    selector: '[data-testid="create-token-form"]',
  });

  // A desk has nothing to put in the top bar here, so the bar steps aside and the three sections
  // (storage, tokens, session) share the first screen; every row action is in sight, not hover-only.
  const settingsLayout = await page.evaluate(() => {
    const bar = document.querySelector('[data-testid="library-topbar"]');
    const sections = [...document.querySelectorAll('[data-testid="library-settings-page"] .sz-panel')];
    const opacityOf = (sel) => [...document.querySelectorAll(sel)].map((el) => Number(getComputedStyle(el).opacity));
    return {
      barShown: bar ? getComputedStyle(bar).display !== 'none' : true,
      titleTop: Math.round(document.querySelector('.sz-settings > h1')?.getBoundingClientRect().top ?? 999),
      lastBottom: Math.round(sections.at(-1)?.getBoundingClientRect().bottom ?? 9999),
      viewport: window.innerHeight,
      rowMenus: opacityOf('[data-testid^="storage-row-menu-"]'),
      panelIcons: document.querySelectorAll('.sz-panel-icon').length,
    };
  });
  recordCheck(
    checks,
    't12-settings-first-screen-and-visible-row-actions',
    !settingsLayout.barShown &&
      settingsLayout.titleTop <= 48 &&
      settingsLayout.lastBottom <= settingsLayout.viewport &&
      settingsLayout.rowMenus.length > 0 &&
      settingsLayout.rowMenus.every((o) => o === 1) &&
      settingsLayout.panelIcons === 0,
    settingsLayout,
  );

  await page.fill('[data-testid="token-name-input"]', 'T12 只读验证 Token');
  await page.click('[data-testid="create-token-submit"]', { label: 'create read-only API token' });
  await page.waitForSelector('[data-testid="created-token-banner"]', {
    state: 'visible',
    timeout: 5_000,
  });

  // The banner pushes the token's scope and the appearance down: their lines under the chosen words go with them at once
  const linesAtOnce = await page.evaluate(readWordLines);
  const createdTokenState = await page.evaluate(() => {
    const plain =
      document.querySelector('[data-testid="created-token-plain"]')?.textContent?.trim() ?? '';
    const row = document.querySelector('[data-testid^="token-row-"]');
    const rowTestId = row?.getAttribute('data-testid') ?? '';
    const tokenId = rowTestId.replace('token-row-', '');
    const banner = document.querySelector('[data-testid="created-token-banner"]');
    const revoke = document.querySelector('[data-testid^="revoke-token-btn-"]');
    // Nothing floats over the token shown once: every toast stays clear of it
    const b = banner?.getBoundingClientRect();
    const covered = [...document.querySelectorAll('[data-testid="toast"]')].some((t) => {
      const r = t.getBoundingClientRect();
      return b && r.left < b.right && b.left < r.right && r.top < b.bottom && b.top < r.bottom;
    });
    return {
      plain,
      tokenId,
      bannerBg: banner ? getComputedStyle(banner).backgroundColor : '',
      revokeOpacity: revoke ? Number(getComputedStyle(revoke).opacity) : 0,
      covered,
    };
  });
  const settingsDesktopDiag = await collectDiagnostics(page);
  recordCheck(
    checks,
    't12-settings-create-read-token-and-once-plaintext',
    createdTokenState.plain.length >= 16 &&
      createdTokenState.tokenId.length > 0 &&
      // Opaque surface (pale cobalt #F6F8FD = 4% accent over white), never translucent
      /^rgb\(\d+, \d+, \d+\)$/.test(createdTokenState.bannerBg) &&
      createdTokenState.revokeOpacity === 1 &&
      !createdTokenState.covered &&
      settingsDesktopDiag.scrollWidth <= settingsDesktopDiag.innerWidth &&
      hasZeroErrors(settingsDesktopDiag),
    {
      tokenId: createdTokenState.tokenId,
      plainLength: createdTokenState.plain.length,
      bannerBg: createdTokenState.bannerBg,
      revokeOpacity: createdTokenState.revokeOpacity,
      covered: createdTokenState.covered,
      ...settingsDesktopDiag,
    },
  );
  await page.waitForTimeout(700);
  const linesSettled = await page.evaluate(readWordLines);
  recordCheck(
    checks,
    't12-settings-word-lines-stay-under-their-words-when-the-token-banner-opens',
    linesAtOnce.length === 2 &&
      linesSettled.length === 2 &&
      wordLinesSitUnderTheirWords(linesAtOnce) &&
      wordLinesSitUnderTheirWords(linesSettled),
    { linesAtOnce, linesSettled },
  );
  screenshots.push(
    await capturePng(page, path.join(evidenceDir, 'desktop-1440-library-settings.png')),
  );

  // Mobile 390x844 settings view
  await setViewport(page, { width: 390, height: 844, mobile: true });
  await page.waitForTimeout(200);
  const settingsMobileDiag = await collectDiagnostics(page);
  recordCheck(
    checks,
    't12-mobile-390-library-settings',
    settingsMobileDiag.scrollWidth <= settingsMobileDiag.innerWidth &&
      hasZeroErrors(settingsMobileDiag),
    settingsMobileDiag,
  );
  screenshots.push(
    await capturePng(page, path.join(evidenceDir, 'mobile-390-library-settings.png')),
  );
  await setViewport(page, { width: 1440, height: 900, mobile: false });

  // Verify real Bearer Token scope enforcement against 4190: read=200, write=403
  const bearerHeaders = { authorization: `Bearer ${createdTokenState.plain}` };
  const tokenRead200 = await httpRequestRaw(`${apiUrl}/api/v1/media`, {
    method: 'GET',
    headers: bearerHeaders,
  });
  const tokenWrite403 = await httpRequestRaw(`${apiUrl}/api/v1/collections`, {
    method: 'POST',
    headers: bearerHeaders,
    body: { name: 'Should Be Forbidden' },
  });
  recordCheck(
    checks,
    't12-api-token-read-200-and-write-403',
    tokenRead200.status === 200 && tokenWrite403.status === 403,
    { readStatus: tokenRead200.status, writeStatus: tokenWrite403.status },
  );

  // Reload `/library/settings` -> plaintext banner must NOT persist
  await page.goto(`${webUrl}/library/settings`);
  await waitForPageSettled(page, {
    requireImages: false,
    selector: `[data-testid="token-row-${createdTokenState.tokenId}"]`,
  });
  const afterReloadHasPlaintext = await page.evaluate(() =>
    Boolean(document.querySelector('[data-testid="created-token-banner"]')),
  );
  recordCheck(
    checks,
    't12-api-token-plaintext-not-replayed-after-reload',
    !afterReloadHasPlaintext,
    { afterReloadHasPlaintext },
  );

  // Revoke token via UI confirmation -> immediate 401 on subsequent API call
  await page.click(`[data-testid="revoke-token-btn-${createdTokenState.tokenId}"]`, {
    label: 'open revoke token confirm dialog',
  });
  await page.waitForSelector('[data-testid="confirm-dialog-panel"]', {
    state: 'visible',
    timeout: 3_000,
  });
  await page.click('[data-testid="confirm-dialog-confirm"]', { label: 'confirm revoke token' });
  await page.waitForFunction(
    ({ id }) =>
      document
        .querySelector(`[data-testid="token-row-${id}"]`)
        ?.getAttribute('data-token-status') === 'revoked',
    { id: createdTokenState.tokenId },
    { timeout: 5_000 },
  );

  const tokenAfterRevoke401 = await httpRequestRaw(`${apiUrl}/api/v1/media`, {
    method: 'GET',
    headers: bearerHeaders,
  });
  const revokeDiag = await collectDiagnostics(page);
  recordCheck(
    checks,
    't12-api-token-revoke-immediate-401',
    tokenAfterRevoke401.status === 401 && hasZeroErrors(revokeDiag),
    { statusAfterRevoke: tokenAfterRevoke401.status, ...revokeDiag },
  );
}
