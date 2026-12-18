import { writeFile } from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';

import {
  DIAG_INIT_SCRIPT,
  capturePng,
  collectDiagnostics,
  hasZeroErrors,
  recordCheck,
  setViewport,
} from './verify-public-wall.mjs';
import { checkPageTurns } from './verify-turns.mjs';

/** Things people ran into once. Each check does what they did and looks at what they saw. */

const DESKTOP = { width: 1440, height: 900, mobile: false };
const WIDE = { width: 2560, height: 1300, mobile: false };
const PHONE = { width: 390, height: 844, mobile: true };

function allowedOriginFor(url, origin) {
  return new Promise((resolve, reject) => {
    http
      .get(url, { headers: { origin } }, (res) => {
        res.resume();
        resolve(res.headers['access-control-allow-origin'] ?? null);
      })
      .on('error', reject);
  });
}

async function api(page, url, body) {
  const res = await page.fetch(url, {
    method: body ? 'POST' : 'GET',
    headers: { 'content-type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (!res.ok) {
    throw new Error(`${url} answered HTTP ${res.status}`);
  }
  return res.body ? JSON.parse(res.body) : null;
}

async function open(page, url, selector) {
  await page.goto(url);
  await page.waitForSelector(selector, { state: 'visible', timeout: 10_000 });
  await page.waitForTimeout(700);
}

const has = (page, selector) => page.evaluate((s) => document.querySelector(s) !== null, selector);

/** A development site on any port of this machine can fetch pictures (to copy them) and upload; nobody else can. */
async function checkDevelopmentOrigins({ page, checks }) {
  const { items } = await api(page, '/api/v1/public/wall');
  const url = items[0].displayUrl;
  const answers = {};
  for (const origin of ['http://127.0.0.1:5999', 'http://localhost:4193', 'https://example.com']) {
    answers[origin] = (await allowedOriginFor(url, origin)) === origin;
  }
  recordCheck(
    checks,
    'guard-development-storage-answers-every-local-port',
    answers['http://127.0.0.1:5999'] && answers['http://localhost:4193'] && !answers['https://example.com'],
    { url, answers },
  );
}

async function checkPublicPages({ page, cfg, checks, screenshots, dir }) {
  const { webUrl, seed } = cfg;
  const slug = seed.publicCollectionSlugs[0];
  await setViewport(page, DESKTOP);
  await open(page, `${webUrl}/`, '[data-testid="public-masonry"]');

  const wall = await page.evaluate(() => {
    const tiles = [...document.querySelectorAll('[data-masonry-item]')].map((el) =>
      el.getBoundingClientRect(),
    );
    return {
      logoLeft: document.querySelector('[data-testid="brand-mark"]').getBoundingClientRect().left,
      wallLeft: Math.min(...tiles.map((r) => r.left)),
      tallestShare: Math.max(...tiles.map((r) => r.height)) / window.innerHeight,
    };
  });
  recordCheck(
    checks,
    'guard-wall-starts-under-the-logo-and-no-picture-fills-the-screen',
    Math.abs(wall.logoLeft - wall.wallLeft) < 1 && wall.tallestShare <= 0.62,
    wall,
  );

  // Searching keeps the collections in place, says how much it found, and never writes a tag into the field
  await page.click('[data-testid="public-search-trigger"]', { label: 'open the search' });
  await page.waitForTimeout(320);
  await page.click('.sz-tags button:nth-child(1)', { label: 'pick a tag' });
  await page.waitForFunction(() => location.search.includes('tag='), {}, { timeout: 5_000 });
  await page.waitForTimeout(700);
  const search = await page.evaluate(() => ({
    namesWidth: document.querySelector('.sz-names')?.getBoundingClientRect().width ?? 0,
    names: document.querySelectorAll('.sz-names a').length,
    fieldWidth: document.querySelector('[data-testid="public-search-form"]').offsetWidth,
    text: document.querySelector('[data-testid="public-search-input"]').value,
    pressed: document.querySelectorAll('.sz-tags [aria-pressed="true"]').length,
    count: document.querySelector('[data-testid="public-search-count"]')?.textContent,
    tiles: document.querySelectorAll('[data-testid^="media-tile-"]').length,
    // When this fails, say what folded the panel
    panel: Boolean(document.querySelector('[data-testid="public-search-panel"]')),
    focused: document.activeElement?.getAttribute('data-testid') ?? document.activeElement?.tagName ?? null,
  }));
  screenshots.push(await capturePng(page, path.join(dir, 'desktop-1440-search.png')));
  recordCheck(
    checks,
    'guard-search-keeps-collections-and-counts',
    search.names >= 3 &&
      search.namesWidth > 200 &&
      search.fieldWidth === 340 &&
      search.text === '' &&
      search.pressed === 1 &&
      search.tiles > 0 &&
      search.count === `${search.tiles} 张`,
    search,
  );
  // With the tag panel open, the first click on a picture folds the panel, lets go of the field and opens that
  // picture: nothing is swallowed. A click on bare top bar only folds the panel.
  const outside = await page.evaluate(() => {
    // The last picture with a part on screen, clear of the panel and the bar: click the middle of what shows
    const panel = document.querySelector('[data-testid="public-search-panel"]').getBoundingClientRect();
    const barBottom = document.querySelector('.sz-top').getBoundingClientRect().bottom;
    const seen = [...document.querySelectorAll('[data-testid^="media-tile-"]')]
      .map((el) => {
        const r = el.getBoundingClientRect();
        const top = Math.max(r.top, barBottom);
        const bottom = Math.min(r.bottom, window.innerHeight);
        const clear = r.right < panel.left || r.left > panel.right || top > panel.bottom;
        return { el, clear, at: [r.left + r.width / 2, (top + bottom) / 2], shows: bottom - top };
      })
      .filter((tile) => tile.clear && tile.shows > 40);
    const pick = seen.at(-1);
    return { id: pick.el.dataset.testid.replace('media-tile-', ''), at: pick.at };
  });
  await page.mouse.click(outside.at[0], outside.at[1], { label: 'click a picture beside the search' });
  await page.waitForTimeout(500);
  const folded = await page.evaluate(() => ({
    panel: Boolean(document.querySelector('[data-testid="public-search-panel"]')),
    field: Boolean(document.querySelector('[data-testid="public-search-form"]')),
    focused: document.activeElement?.getAttribute('data-testid') ?? '',
    opened: document.querySelector('[data-testid="media-lightbox"]')?.dataset.activeMediaId ?? null,
  }));
  await page.press('body', 'Escape');
  await page.waitForFunction(() => !document.querySelector('[data-testid="media-lightbox"]'), {}, { timeout: 5_000 });
  await page.waitForTimeout(300);
  await page.click('[data-testid="public-search-input"]', { label: 'click the field again' });
  await page.waitForTimeout(500);
  const reopened = await has(page, '[data-testid="public-search-panel"]');
  const blank = await page.evaluate(() => {
    const bar = document.querySelector('.sz-top').getBoundingClientRect();
    const names = document.querySelector('.sz-names').getBoundingClientRect();
    const field = document.querySelector('[data-testid="public-search-form"]').getBoundingClientRect();
    return [(names.right + field.left) / 2, bar.top + bar.height / 2];
  });
  await page.mouse.click(blank[0], blank[1], { label: 'click bare top bar' });
  await page.waitForTimeout(500);
  const blankFold = await page.evaluate(() => ({
    panel: Boolean(document.querySelector('[data-testid="public-search-panel"]')),
    focused: document.activeElement?.getAttribute('data-testid') ?? '',
    lightbox: Boolean(document.querySelector('[data-testid="media-lightbox"]')),
  }));
  recordCheck(
    checks,
    'guard-search-first-click-on-a-picture-opens-it',
    !folded.panel &&
      folded.field &&
      folded.focused !== 'public-search-input' &&
      folded.opened === outside.id &&
      reopened &&
      !blankFold.panel &&
      blankFold.focused !== 'public-search-input' &&
      !blankFold.lightbox,
    { folded, picture: outside.id, reopened, blankFold },
  );
  // Plain words search pictures, even when they are a tag's own name, and the tags stay out of the results' way;
  // an empty field or a `#` brings them back
  await page.fill('[data-testid="public-search-input"]', seed.publicTag);
  await page.waitForTimeout(700);
  const plainWordsPanel = await has(page, '[data-testid="public-search-panel"]');
  await page.fill('[data-testid="public-search-input"]', `#${seed.publicTag.slice(0, 2)}`);
  await page.waitForTimeout(500);
  const hashPanel = await page.evaluate(() =>
    [...document.querySelectorAll('[data-testid="public-search-panel"] .sz-tags button')].map((el) => el.textContent),
  );
  recordCheck(
    checks,
    'guard-search-plain-words-keep-tags-out-of-the-way',
    !plainWordsPanel && hashPanel.some((tag) => tag.includes(seed.publicTag.slice(0, 2))),
    { plainWordsPanel, hashPanel },
  );
  await page.click('[data-testid="public-search-clear"]', { label: 'close the search' });

  // The index keeps the whole top bar, and air around its picture
  await page.click('[data-testid="view-mode-index"]', { label: 'hang the wall as an index' });
  await page.waitForSelector('[data-testid="index-preview"]', { state: 'visible', timeout: 5_000 });
  await page.waitForTimeout(500);
  const index = await page.evaluate(() => {
    const bar = document.querySelector('.sz-top').getBoundingClientRect();
    const plate = document.querySelector('.sz-plate').getBoundingClientRect();
    const picture = document.querySelector('[data-testid="index-preview"]').getBoundingClientRect();
    return {
      barWidth: bar.width,
      // The page without the room kept for a scrollbar, whether or not the sheet is long enough to scroll
      screen: document.body.clientWidth,
      plateTop: plate.top - bar.bottom,
      air: Math.min(
        picture.left - plate.left,
        picture.top - plate.top,
        plate.right - picture.right,
        plate.bottom - picture.bottom,
      ),
    };
  });
  await page.click('[data-testid="view-mode-wall"]', { label: 'back to the wall rows' });
  recordCheck(
    checks,
    'guard-index-keeps-the-whole-top-bar',
    index.barWidth === index.screen && Math.abs(index.plateTop) < 1 && index.air >= 31.5,
    index,
  );

  // On a wide screen the name of a collection and its pictures stay together
  await setViewport(page, WIDE);
  await open(page, `${webUrl}/c/${slug}`, '[data-testid="collection-heading"] h1');
  await page.waitForTimeout(900);
  const opening = await page.evaluate(() => {
    const range = document.createRange();
    range.selectNodeContents(document.querySelector('[data-testid="collection-heading"] h1'));
    const name = range.getBoundingClientRect();
    const prints = document.querySelector('.sz-opening-prints').getBoundingClientRect();
    const logo = document.querySelector('[data-testid="brand-mark"]').getBoundingClientRect();
    const text = document.querySelector('.sz-opening-text').getBoundingClientRect();
    return { gap: prints.left - name.right, nameAndLogo: Math.abs(text.left - logo.left) };
  });
  screenshots.push(await capturePng(page, path.join(dir, 'desktop-2560-collection.png')));
  recordCheck(
    checks,
    'guard-wide-collection-has-no-hole',
    opening.gap < 640 && opening.gap > 0 && opening.nameAndLogo < 1,
    opening,
  );

  // The viewer turns the pictures in the order they hang, starting with the cover: nothing peeks in before it
  await page.click('.sz-opening-prints > :first-child [data-testid^="media-tile-"]', { label: 'open the cover' });
  await page.waitForSelector('[data-testid="lightbox-count"]', { state: 'visible', timeout: 5_000 });
  await page.waitForTimeout(500);
  const cover = await page.evaluate(() => ({
    // The cover hangs first, so it carries the collection's last drop number: № N of N
    count: document.querySelector('[data-testid="lightbox-count"] .sr-only').textContent,
    seen: document.querySelector('[data-testid="lightbox-count"] [aria-hidden]').textContent,
    sides: [...document.querySelectorAll('[data-plate]')].map((el) => Number(el.dataset.side)),
    prevButton: document.querySelector('[data-testid="lightbox-prev-btn"]') !== null,
  }));
  await page.press('body', 'Escape');
  await page.waitForTimeout(600);
  recordCheck(
    checks,
    'guard-viewer-follows-the-order-of-the-wall',
    /^第 (\d+) 滴，共 \1 滴$/.test(cover.count) &&
      /^№ \d{3}$/.test(cover.seen) &&
      cover.sides.every((side) => side >= 0) &&
      cover.sides.includes(1) &&
      !cover.prevButton,
    cover,
  );

  // Names that do not fit fade out instead of being cut, and the current one is always in view
  await setViewport(page, PHONE);
  const fades = [];
  for (const target of [`${webUrl}/`, `${webUrl}/c/${seed.publicCollectionSlugs.at(-1)}`]) {
    await open(page, target, '.sz-names [aria-current]');
    fades.push(
      await page.evaluate(() => {
        const nav = document.querySelector('.sz-names');
        const box = nav.getBoundingClientRect();
        const current = nav.querySelector('[aria-current]').getBoundingClientRect();
        const left = nav.scrollWidth - nav.clientWidth - nav.scrollLeft;
        const fade = (name) => getComputedStyle(nav).getPropertyValue(name) === '32px';
        return {
          hidden: [nav.scrollLeft > 1, left > 1],
          faded: [fade('--fade-start'), fade('--fade-end')],
          currentInView: current.left >= box.left - 1 && current.right <= box.right + 1,
        };
      }),
    );
  }
  recordCheck(
    checks,
    'guard-phone-names-fade-where-more-is-hidden',
    fades.every((f) => String(f.hidden) === String(f.faded) && f.currentInView),
    { fades },
  );
}

async function pick(page, ids) {
  for (const id of ids) {
    await page.hover(`[data-testid="library-card-${id}"]`, { label: 'point at a picture' });
    await page.waitForTimeout(180);
    await page.click(`[data-testid="library-select-btn-${id}"]`, { label: 'choose it' });
  }
  await page.waitForSelector('[data-testid="batch-selection-bar"]', { state: 'visible', timeout: 3_000 });
}

/**
 * Choosing: the chosen ones develop in colour and the rest step back into the site's one mark, the blue and white
 * print (a grey screen over the cyanotype blue), never a grey, half-faded "disabled" look.
 */
async function checkChoosingDevelops({ page, checks, screenshots, dir, chosen }) {
  await page.mouse.move(4, 400);
  await page.waitForTimeout(1_200);
  const tones = await page.evaluate((chosenIds) => {
    const probe = document.body.appendChild(Object.assign(document.createElement('i'), { className: 'sz-cyan' }));
    const cyan = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return [...document.querySelectorAll('[data-testid^="library-card-"][data-trashed="false"]')].map((card) => {
      const print = card.querySelector('.sz-print');
      const colour = getComputedStyle(print.querySelector(':scope > .sz-color'));
      const mono = print.querySelector(':scope > .sz-mono');
      return {
        chosen: chosenIds.includes(card.dataset.testid.replace('library-card-', '')),
        colour: Number(colour.opacity),
        grey: colour.filter !== 'none',
        blue: getComputedStyle(print).backgroundColor === cyan && cyan !== 'rgba(0, 0, 0, 0)',
        mono: mono
          ? getComputedStyle(mono).mixBlendMode === 'screen' && getComputedStyle(mono).filter.includes('grayscale(1)') && mono.naturalWidth > 0
          : false,
      };
    });
  }, chosen);
  screenshots.push(await capturePng(page, path.join(dir, 'desktop-1440-library-choosing-blue-and-white.png')));
  const picked = tones.filter((t) => t.chosen);
  const rest = tones.filter((t) => !t.chosen);
  recordCheck(
    checks,
    'guard-choosing-leaves-the-rest-blue-and-white',
    picked.length === chosen.length &&
      picked.every((t) => t.colour === 1 && !t.grey) &&
      rest.length > 0 &&
      rest.every((t) => t.colour === 0 && !t.grey && t.blue && t.mono),
    { picked, rest },
  );
}

async function checkLibrary({ page, cfg, checks, screenshots, dir }) {
  const { webUrl, verifyDir } = cfg;
  await setViewport(page, DESKTOP);
  await page.evaluate(() => localStorage.setItem('shizuku:row-height', '188'));
  await open(page, `${webUrl}/library`, '[data-testid="library-masonry"]');
  const cards = () =>
    page.evaluate(() =>
      [...document.querySelectorAll('[data-testid^="library-card-"]')].map((el) =>
        el.dataset.testid.replace('library-card-', ''),
      ),
    );
  // A filter lives in the address: it survives a reload and Back takes it off again
  const shown = () =>
    page.evaluate(() => ({
      search: window.location.search,
      seen: [...new Set([...document.querySelectorAll('[data-media-visibility]')].map((el) => el.dataset.mediaVisibility))],
    }));
  await page.click('[data-testid="library-visibility-pill-public"]', { label: 'show only public pictures' });
  await page.waitForTimeout(800);
  const filtered = await shown();
  await page.reload();
  await page.waitForSelector('[data-testid="library-masonry"]', { state: 'visible', timeout: 10_000 });
  await page.waitForTimeout(800);
  const reloaded = await shown();
  await page.evaluate(() => window.history.back());
  await page.waitForTimeout(1_000);
  const unfiltered = await shown();
  recordCheck(
    checks,
    'guard-library-filter-in-the-address',
    filtered.search.includes('visibility=public') &&
      filtered.seen.join() === 'public' &&
      reloaded.search === filtered.search &&
      reloaded.seen.join() === 'public' &&
      !unfiltered.search.includes('visibility') &&
      unfiltered.seen.includes('private'),
    { filtered, reloaded, unfiltered },
  );

  const ids = await cards();
  /**
   * The middle of the third picture: top row, not one of the two that get chosen, and clear of every popup (the
   * filter menu drops from the top-right corner, the batch popovers rise from the bottom bar, where the seed's last
   * picture, a 9:1 panorama, would sit under them).
   */
  const onPicture = () =>
    page.evaluate((id) => {
      const r = document.querySelector(`[data-testid="library-card-${id}"]`).getBoundingClientRect();
      return [r.left + r.width / 2, r.top + r.height / 2];
    }, ids[2]);

  // A click beside an open menu closes the menu, and that is all it does
  await page.click('[data-testid="library-filter-trigger"]', { label: 'open the filter menu' });
  await page.waitForSelector('[data-testid="library-filter-menu"]', { state: 'visible', timeout: 3_000 });
  await page.waitForTimeout(260);
  await page.mouse.click(...(await onPicture()), { label: 'click a picture beside the menu' });
  await page.waitForTimeout(500);
  const afterFilter = {
    menu: await has(page, '[data-testid="library-filter-menu"]'),
    lightbox: await has(page, '[data-testid="media-lightbox"]'),
  };
  await pick(page, ids.slice(0, 2));
  await checkChoosingDevelops({ page, checks, screenshots, dir, chosen: ids.slice(0, 2) });
  const afterPopovers = [];
  for (const name of ['add-collection', 'tag']) {
    await page.click(`[data-testid="batch-${name}-btn"]`, { label: `open ${name}` });
    await page.waitForTimeout(260);
    await page.mouse.click(...(await onPicture()), { label: 'click a picture beside it' });
    await page.waitForTimeout(360);
    afterPopovers.push({
      name,
      popover: await has(page, '[data-testid^="batch-"][data-testid$="-popover"]'),
      chosen: await page.evaluate(() => document.querySelectorAll('[data-selected="true"]').length),
    });
  }
  recordCheck(
    checks,
    'guard-click-beside-a-menu-only-closes-it',
    !afterFilter.menu &&
      !afterFilter.lightbox &&
      afterPopovers.every((p) => !p.popover && p.chosen === 2),
    { afterFilter, afterPopovers },
  );

  // Deleting says so and can be taken back; the rows around it keep their size. A panorama wider than a row at that
  // size fills its row alone and is lower; it is the only one left out.
  const heights = () =>
    page.evaluate(() => {
      const items = [...document.querySelectorAll('[data-masonry-item]')];
      return {
        count: items.length,
        heights: items
          .filter((el) => el.offsetWidth < el.parentElement.clientWidth - 1)
          .map((el) => el.offsetHeight),
      };
    });
  const sized = ({ count, heights: list }) =>
    list.length >= count - 1 && list.length > 0 && list.every((h) => Math.abs(h / 188 - 1) <= 0.16);
  const before = await heights();
  await page.click('[data-testid="batch-trash-btn"]', { label: 'delete two pictures' });
  await page.waitForSelector('[data-testid="toast-action"]', { state: 'visible', timeout: 5_000 });
  await page.waitForTimeout(700);
  const toast = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="toast"]');
    const r = el.getBoundingClientRect();
    const page = document.body.getBoundingClientRect();
    return {
      role: el.getAttribute('role'),
      text: el.textContent,
      // Top right, just under the top bar: clear of the batch bar, dialogs and a token shown once
      // (the scrollbar gutter is not part of the page)
      rightGap: Math.round(page.right - r.right),
      top: Math.round(r.top),
    };
  });
  const after = await heights();
  // A hand on the toast holds its 6 seconds, as for someone reading it: a slow screenshot must not run the undo out
  await page.hover('[data-testid="toast"]', { label: 'hold the undo toast' });
  screenshots.push(await capturePng(page, path.join(dir, 'desktop-1440-undo.png')));
  const left = await cards();
  await page.click('[data-testid="toast-action"]', { label: 'take it back' });
  await page.waitForFunction(
    (n) => document.querySelectorAll('[data-testid^="library-card-"]').length === n,
    ids.length,
    { timeout: 5_000 },
  );
  await page.waitForTimeout(400);
  const back = await cards();
  recordCheck(
    checks,
    'guard-delete-says-so-and-can-be-undone',
    toast.role === 'status' &&
      toast.text === '2 张已移入回收站撤销' &&
      toast.rightGap >= 16 &&
      toast.rightGap <= 32 &&
      toast.top >= 56 &&
      toast.top <= 96 &&
      left.length === ids.length - 2 &&
      String(back) === String(ids) &&
      !(await has(page, '[data-testid="toast-action"]')),
    { toast, left: left.length, back: back.length },
  );
  recordCheck(checks, 'guard-rows-keep-the-size-of-the-slider', sized(before) && sized(after), {
    before,
    after,
  });

  // The offer is there for six seconds
  await pick(page, ids.slice(0, 1));
  await page.click('[data-testid="batch-trash-btn"]', { label: 'delete one picture' });
  await page.waitForSelector('[data-testid="toast-action"]', { state: 'visible', timeout: 5_000 });
  await page.waitForTimeout(4_800);
  const stillThere = await has(page, '[data-testid="toast-action"]');
  await page.waitForTimeout(2_000);
  const gone = !(await has(page, '[data-testid="toast-action"]'));
  await api(page, '/api/v1/media/batch', { ids: ids.slice(0, 1), action: 'restore' });
  recordCheck(checks, 'guard-undo-stays-for-six-seconds', stillThere && gone, { stillThere, gone });

  // An upload that did not get through says so in plain words and can be sent again
  const file = path.join(verifyDir, 'guard-retry.gif');
  await writeFile(file, Buffer.from('R0lGODlhAgACAIAAAAqOxP///yH5BAAAAAAALAAAAAACAAIAAAIDhI8FADs=', 'base64'));
  await open(page, `${webUrl}/library`, '[data-testid="library-masonry"]');
  await page.cdp('Network.setBlockedURLs', { urls: ['*/_mock-s3/private/staging/*'] });
  let message = '';
  try {
    await page.setInputFiles('[data-testid="upload-file-input"]', [file]);
    await page.waitForSelector('[data-testid="upload-retry"]', { state: 'visible', timeout: 8_000 });
    message = await page.evaluate(
      () => document.querySelector('[data-testid="upload-queue-item"] [role="alert"]').textContent,
    );
  } finally {
    await page.cdp('Network.setBlockedURLs', { urls: [] });
  }
  await page.click('[data-testid="upload-retry"]', { label: 'send it again' });
  await page.waitForFunction(
    () =>
      document.querySelector('[data-testid="upload-queue-item"]')?.dataset.uploadStatus === 'uploaded',
    {},
    { timeout: 10_000 },
  );
  await page.waitForTimeout(500);
  const added = (await cards()).filter((id) => !ids.includes(id));
  recordCheck(
    checks,
    'guard-failed-upload-can-be-sent-again',
    message === '没传上去，点这里重试' && added.length === 1,
    { message, added },
  );
  await api(page, '/api/v1/media/batch', { ids: added, action: 'trash' });
  await api(page, '/api/v1/media/batch', { ids: added, action: 'purge' });

  // A token nobody has copied yet is not thrown away by one wrong click
  await open(page, `${webUrl}/library/settings`, '[data-testid="token-name-input"]');
  // The blocked upload above was meant to fail
  await page.events();
  await page.fill('[data-testid="token-name-input"]', 'guard');
  await page.click('[data-testid="create-token-submit"]', { label: 'create a token' });
  await page.waitForSelector('[data-testid="created-token-banner"]', { state: 'visible', timeout: 5_000 });
  await page.click('[data-testid="created-token-dismiss"]', { label: 'close it without copying' });
  await page.waitForSelector('[data-testid="confirm-dialog-panel"]', { state: 'visible', timeout: 3_000 });
  await page.click('[data-testid="confirm-dialog-cancel"]', { label: 'go back and copy' });
  await page.waitForTimeout(360);
  const keptBanner = await has(page, '[data-testid="created-token-banner"]');
  await page.click('[data-testid="created-token-copy"]', { label: 'copy the token' });
  await page.waitForTimeout(2_000);
  const copyLabel = await page.evaluate(
    () => document.querySelector('[data-testid="created-token-copy"]').textContent,
  );
  await page.click('[data-testid="created-token-dismiss"]', { label: 'close it' });
  await page.waitForTimeout(360);
  const closed = !(await has(page, '[data-testid="created-token-banner"]'));
  const asked = await has(page, '[data-testid="confirm-dialog"]');
  const diag = await collectDiagnostics(page);
  recordCheck(
    checks,
    'guard-uncopied-token-asks-before-it-goes',
    keptBanner && copyLabel === '已复制' && closed && !asked && hasZeroErrors(diag),
    { keptBanner, copyLabel, closed, asked, ...diag },
  );
}

/** On a phone pictures are just pictures, until one is held. */
async function checkPhoneLibrary({ page, cfg, checks, screenshots, dir }) {
  await setViewport(page, PHONE);
  await page.cdp('Emulation.setTouchEmulationEnabled', { enabled: true });
  await page.cdp('Emulation.setEmulatedMedia', {
    features: [
      { name: 'hover', value: 'none' },
      { name: 'pointer', value: 'coarse' },
      // Every suite but the dark one sees a light system, whatever this computer is set to
      { name: 'prefers-color-scheme', value: 'light' },
    ],
  });
  try {
    await open(page, `${cfg.webUrl}/library`, '[data-testid="library-masonry"]');
    const read = () =>
      page.evaluate(() => ({
        circles: [...document.querySelectorAll('.sz-pick')].filter(
          (el) => getComputedStyle(el).display !== 'none' && Number(getComputedStyle(el).opacity) > 0,
        ).length,
        chosen: document.querySelectorAll('[data-selected="true"]').length,
        lightbox: document.querySelector('[data-testid="media-lightbox"]') !== null,
      }));
    const touch = (type, x, y) =>
      page.cdp('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
    const spots = await page.evaluate(() =>
      [...document.querySelectorAll('[data-testid^="library-card-"]')].slice(0, 2).map((el) => {
        const r = el.getBoundingClientRect();
        return [r.left + r.width / 2, r.top + r.height / 2];
      }),
    );
    const atRest = await read();
    screenshots.push(await capturePng(page, path.join(dir, 'mobile-390-library.png')));
    await touch('touchStart', ...spots[0]);
    await page.waitForTimeout(600);
    await touch('touchEnd');
    await page.waitForTimeout(400);
    const held = await read();
    await touch('touchStart', ...spots[1]);
    await touch('touchEnd');
    await page.waitForTimeout(400);
    const tapped = await read();
    screenshots.push(await capturePng(page, path.join(dir, 'mobile-390-library-choosing.png')));
    recordCheck(
      checks,
      'guard-phone-library-shows-circles-only-after-a-hold',
      atRest.circles === 0 &&
        held.chosen === 1 &&
        held.circles > 1 &&
        !held.lightbox &&
        tapped.chosen === 2 &&
        !tapped.lightbox,
      { atRest, held, tapped },
    );
    // While choosing, a phone's top bar is about the choice and the bottom bar holds four thumb-sized
    // actions; nothing spills past the edge and every target is at least 44px.
    const choosing = await page.evaluate(() => {
      const bar = document.querySelector('[data-testid="batch-selection-bar"]');
      const rect = bar?.getBoundingClientRect();
      const targets = [...(bar?.querySelectorAll('button') ?? [])].filter(
        (el) => getComputedStyle(el).display !== 'none',
      );
      return {
        count: document.querySelector('[data-testid="library-select-count"]')?.textContent?.trim() ?? '',
        drawer: Boolean(document.querySelector('[data-testid="library-drawer-trigger"]')?.offsetParent),
        overflow: bar ? bar.scrollWidth - bar.clientWidth : -1,
        inside: rect ? rect.left >= 0 && rect.right <= window.innerWidth : false,
        actions: targets.length,
        smallest: Math.min(...targets.map((el) => Math.min(el.offsetWidth, el.offsetHeight))),
      };
    });
    recordCheck(
      checks,
      'guard-phone-choosing-bars-fit-a-thumb',
      choosing.count === '已选 2 张' &&
        !choosing.drawer &&
        choosing.overflow <= 0 &&
        choosing.inside &&
        choosing.actions === 4 &&
        choosing.smallest >= 44,
      choosing,
    );
    await page.click('[data-testid="library-select-mode-btn"]', { label: 'stop choosing' });

    // Phones filter in a bottom sheet: everything one thumb away, nothing cascading off the screen
    await page.click('[data-testid="library-filter-trigger"]', { label: 'open the filter sheet' });
    await page.waitForTimeout(600);
    const sheet = await page.evaluate(() => {
      const el = document.querySelector('[data-testid="library-filter-menu"]');
      if (!el) {
        return null;
      }
      const r = el.getBoundingClientRect();
      return {
        bottomGap: Math.round(window.innerHeight - r.bottom),
        width: Math.round(r.width),
        chips: el.querySelectorAll('.sz-choice').length,
        cascading: el.querySelectorAll('[data-testid^="filter-parent-"]').length,
      };
    });
    recordCheck(
      checks,
      'guard-phone-filter-is-a-bottom-sheet',
      sheet !== null &&
        Math.abs(sheet.bottomGap) <= 1 &&
        sheet.width === (await page.evaluate(() => window.innerWidth)) &&
        sheet.chips >= 2 &&
        sheet.cascading === 0,
      { sheet },
    );
    await page.press('body', 'Escape');
    await page.waitForTimeout(500);
  } finally {
    await page.cdp('Emulation.setTouchEmulationEnabled', { enabled: false });
    await page.cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
  }
}

/** Watches for the "who keeps the wall" line from the first frame on. */
const WATCH_ME = `(() => {
  window.__meSeen = false;
  new MutationObserver(() => {
    if (document.querySelector('[data-testid="public-me"]')) window.__meSeen = true;
  }).observe(document, { childList: true, subtree: true });
})()`;

/** A wall with collections never names its keeper, not even for a frame before the collections arrive. */
async function checkNobodyNamedBeforeCollections({ page, cfg, checks }) {
  const { identifier } = await page.cdp('Page.addScriptToEvaluateOnNewDocument', { source: WATCH_ME });
  try {
    await setViewport(page, DESKTOP);
    const seen = {};
    for (const [name, url] of [['wall', '/'], ['collection', `/c/${cfg.seed.publicCollectionSlugs[0]}`]]) {
      await open(page, `${cfg.webUrl}${url}`, '.sz-names [aria-current]');
      seen[name] = await page.evaluate(() => window.__meSeen);
    }
    recordCheck(checks, 'guard-collections-wall-never-flashes-the-keeper-line', !seen.wall && !seen.collection, seen);
  } finally {
    await page.cdp('Page.removeScriptToEvaluateOnNewDocument', { identifier });
  }
}

/** The water under the bar is short at the top, full only at the very end with everything in, and the hall counts sideways. */
async function checkWaterRisesAsTheWallIsSeen({ page, cfg, checks }) {
  const level = () => page.evaluate(() => Number(document.querySelector('[data-testid="water-line"]').dataset.level));
  const FULL = 1;
  await setViewport(page, DESKTOP);
  await open(page, `${cfg.webUrl}/`, '[data-masonry-item]');
  const top = await level();
  let tiles = -1;
  for (let round = 0; round < 30; round += 1) {
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await page.waitForTimeout(600);
    const now = await page.evaluate(() => document.querySelectorAll('[data-masonry-item]').length);
    if (now === tiles) break;
    tiles = now;
  }
  const bottom = await level();
  // At the start of the hall only a few works are in view: the drop is well under half, switched to or opened cold
  const HALF = FULL / 2;
  try {
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.click('[data-testid="view-mode-hall"]', { label: 'switch to the hall' });
    await page.waitForSelector('.sz-hall', { state: 'visible', timeout: 10_000 });
    await page.waitForTimeout(900);
    const switched = await level();
    await open(page, `${cfg.webUrl}/`, '.sz-hall');
    const cold = await level();
    const along = await page.evaluate(() => {
      const hall = document.querySelector('.sz-hall');
      return (hall.scrollLeft + hall.clientWidth) / hall.scrollWidth;
    });
    recordCheck(
      checks,
      'guard-water-line-fills-as-the-wall-is-seen',
      top < FULL - 0.02 && Math.abs(bottom - FULL) < 0.001 && along < 0.5 && switched < HALF && cold < HALF,
      { top, bottom, switched, cold, along, tiles },
    );
  } finally {
    await page.evaluate(() => localStorage.removeItem('shizuku:view'));
  }
}

/** Pretend the wall has no collections: the top bar then says who keeps it. */
const NO_COLLECTIONS = `(() => {
  const real = window.fetch;
  window.fetch = async (input, init) => {
    const res = await real(input, init);
    const url = typeof input === 'string' ? input : input.url;
    if (!url.includes('/public/collections')) return res;
    const body = await res.clone().json();
    return new Response(JSON.stringify({ ...body, items: [] }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
})()`;

/**
 * Scrolled, the masthead slides under the bar and is gone; the bar keeps its height and its hairline, and not one of its
 * controls moves (the lock, the far right of it, is measured before and after).
 */
async function foldMasthead(page, prefix, screenshots, dir) {
  const read = () =>
    page.evaluate(() => {
      const bar = document.querySelector('.sz-top').getBoundingClientRect();
      const lock = document.querySelector('[data-testid="enter-library-link"]').getBoundingClientRect();
      const line = document.querySelector('[data-testid="water-line"]').getBoundingClientRect();
      return {
        bar: Math.round(bar.height),
        barBottom: bar.bottom,
        lock: [lock.left, lock.top],
        masthead: document.querySelector('[data-testid="public-me"]').getBoundingClientRect().toJSON(),
        line: Math.abs(line.bottom - bar.bottom) < 1 && line.height <= 1,
      };
    });
  const top = await read();
  await page.evaluate(() => window.scrollTo(0, 480));
  await page.waitForTimeout(600);
  const folded = await read();
  screenshots.push(await capturePng(page, path.join(dir, `${prefix}-masthead-folded.png`)));
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(300);
  return {
    prefix,
    below: top.masthead.top >= top.barBottom - 0.5,
    under: folded.masthead.bottom <= folded.barBottom + 0.5,
    still: Math.abs(top.lock[0] - folded.lock[0]) < 0.5 && Math.abs(top.lock[1] - folded.lock[1]) < 0.5,
    bar: top.bar,
    barAfter: folded.bar,
    line: top.line && folded.line,
  };
}

/**
 * Without collections the wall opens with its masthead: the keeper, the saying as its title, the run of drops. The face
 * is blue and white until a pointer meets it, then stays in colour for this tab's session only.
 */
async function checkWhoKeepsTheWall({ page, cfg, checks, screenshots, dir }) {
  const { identifier } = await page.cdp('Page.addScriptToEvaluateOnNewDocument', { source: NO_COLLECTIONS });
  const read = () =>
    page.evaluate(() => {
      const me = document.querySelector('[data-testid="public-me"]');
      const tagline = me.querySelector('.sz-saying');
      const shown = (i) => {
        const chars = [...tagline.querySelectorAll(`[data-line="${i}"] > span`)];
        return chars.reduce((sum, c) => sum + Number(getComputedStyle(c).opacity), 0) / chars.length;
      };
      return {
        met: me.dataset.met,
        colour: Number(getComputedStyle(me.querySelector('.sz-color')).opacity),
        // What a screen reader hears: the name, the whole saying, the count
        text: [me.querySelector('.sz-me-by > b')?.textContent, tagline.querySelector('.sr-only').textContent, me.querySelector('.sz-me-data > .sz-no > .sr-only').textContent].join(' '),
        seen: me.querySelector('.sz-me-data > .sz-no > [aria-hidden]').textContent,
        lines: [shown(0), shown(1)],
        countLeft: me.querySelector('.sz-me-data > .sz-no').getBoundingClientRect().left,
        count: me.querySelector('.sz-me-data > .sz-no > .sr-only').textContent.match(/\d+/)?.[0],
        // The seed's face, served from the built-in public bucket and actually drawn
        face: me.querySelector('.sz-me-face > .sz-color').src,
        faceLoaded: [...me.querySelectorAll('.sz-me-face > img')].every((img) => img.complete && img.naturalWidth === 128),
        // At rest the face is a cyanotype like the wall: its grey screens onto the cyanotype blue, nothing paler under it
        blue: (() => {
          const probe = document.body.appendChild(Object.assign(document.createElement('i'), { className: 'sz-cyan' }));
          const cyan = getComputedStyle(probe).backgroundColor;
          probe.remove();
          return getComputedStyle(me.querySelector('.sz-me-face')).backgroundColor === cyan;
        })(),
        // The saying is the title on a phone too, whole within the screen
        tagline: tagline.getBoundingClientRect().width > 0 && tagline.getBoundingClientRect().right <= window.innerWidth,
        overflow: document.documentElement.scrollWidth > window.innerWidth,
      };
    });
  try {
    await setViewport(page, DESKTOP);
    await page.goto(`${cfg.webUrl}/`);
    await page.evaluate(() => sessionStorage.clear());
    await open(page, `${cfg.webUrl}/`, '[data-testid="public-me"]');
    const rest = await read();
    screenshots.push(await capturePng(page, path.join(dir, 'desktop-1440-who-keeps-the-wall-at-rest.png')));
    // One hold later the other line has risen in the same place and the count has not moved
    await page.waitForTimeout(5_200);
    const turned = await read();
    const face = await page.evaluate(() => {
      const r = document.querySelector('.sz-me-face').getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    });
    await page.mouse.move(face.x, face.y);
    await page.waitForTimeout(1_400);
    await page.mouse.move(700, 600);
    await page.waitForTimeout(400);
    const left = await read();
    screenshots.push(await capturePng(page, path.join(dir, 'desktop-1440-who-keeps-the-wall.png')));
    await open(page, `${cfg.webUrl}/`, '[data-testid="public-me"]');
    const reloaded = await read();
    await page.evaluate(() => sessionStorage.clear());
    await open(page, `${cfg.webUrl}/`, '[data-testid="public-me"]');
    const fresh = await read();
    await setViewport(page, PHONE);
    await open(page, `${cfg.webUrl}/`, '[data-testid="public-me"]');
    const phone = await read();
    screenshots.push(await capturePng(page, path.join(dir, 'mobile-390-who-keeps-the-wall.png')));
    const folds = [await foldMasthead(page, 'mobile-390', screenshots, dir)];
    await setViewport(page, DESKTOP);
    await open(page, `${cfg.webUrl}/`, '[data-testid="public-me"]');
    folds.push(await foldMasthead(page, 'desktop-1440', screenshots, dir));
    recordCheck(
      checks,
      'guard-masthead-folds-under-a-bar-that-does-not-move',
      folds.every((f) => f.below && f.under && f.still && f.bar === f.barAfter && f.line),
      { folds },
    );
    recordCheck(
      checks,
      'guard-face-develops-once-a-pointer-meets-it-and-keeps-for-the-session-while-the-saying-turns',
      rest.met === 'false' && rest.colour === 0 && rest.text === `${cfg.seed.ownerName} 一滴一点攒下来的图，最后汇成一墙 已攒 ${rest.count} 滴` &&
        rest.seen === `№ 001 — ${rest.count.padStart(3, '0')}` &&
        rest.lines[0] === 1 && rest.lines[1] === 0 && turned.lines[0] === 0 && turned.lines[1] === 1 &&
        Math.abs(turned.countLeft - rest.countLeft) < 0.5 &&
        rest.face.startsWith(`${cfg.apiUrl}/_mock-s3/public/site/owner-`) && rest.faceLoaded && rest.blue && phone.blue &&
        left.met === 'true' && left.colour === 1 &&
        reloaded.met === 'true' && reloaded.colour === 1 &&
        fresh.met === 'false' && fresh.colour === 0 &&
        phone.tagline && !phone.overflow && !rest.overflow,
      { rest, turned, left, reloaded, fresh, phone },
    );
  } finally {
    await page.cdp('Page.removeScriptToEvaluateOnNewDocument', { identifier });
    await page.evaluate(() => sessionStorage.clear());
  }
}

export async function runGuardsSuite({ page, cfg, checks, screenshots }) {
  const context = { page, cfg, checks, screenshots, dir: cfg.evidenceDir };
  await page.cdp('egoAutomated.disable');
  await page.cdp('Page.enable');
  await page.cdp('Runtime.enable');
  await page.cdp('Network.enable');
  await page.cdp('Page.addScriptToEvaluateOnNewDocument', { source: DIAG_INIT_SCRIPT });
  await page.goto(`${cfg.webUrl}/`);
  await page.evaluate(() => localStorage.clear());
  await checkDevelopmentOrigins(context);
  await checkPublicPages(context);
  await checkWhoKeepsTheWall(context);
  await checkNobodyNamedBeforeCollections(context);
  await checkWaterRisesAsTheWallIsSeen(context);
  await api(page, '/api/v1/auth/login', { password: cfg.seed.adminPassword });
  try {
    await checkPageTurns(context);
    await checkLibrary(context);
    await checkPhoneLibrary(context);
  } finally {
    await page.evaluate(() => localStorage.clear());
    await page.fetch('/api/v1/auth/logout', { method: 'POST' });
  }
}
