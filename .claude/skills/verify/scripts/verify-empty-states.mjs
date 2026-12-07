import { mkdir } from 'node:fs/promises';
import path from 'node:path';

import {
  DIAG_INIT_SCRIPT,
  capturePng,
  collectDiagnostics,
  hasZeroErrors,
  recordCheck,
  setViewport,
} from './verify-public-wall.mjs';

const VIEWPORTS = [
  { key: 'desktop-1440', width: 1440, height: 900, mobile: false },
  { key: 'desktop-2560', width: 2560, height: 1300, mobile: false },
  { key: 'mobile-390', width: 390, height: 844, mobile: true },
];
const NOWHERE = 'qwxz-nowhere';
const ACTION = '[data-testid="notice-action"]';

/** States that exist while the library is full. */
const FULL_LIBRARY_STATES = [
  { name: 'public-search', url: `/?q=${NOWHERE}`, title: NOWHERE, leadsTo: '[data-testid="public-masonry"]' },
  { name: 'library-search', url: `/library?q=${NOWHERE}`, title: NOWHERE, leadsTo: '[data-testid="library-masonry"]' },
  { name: 'trash', url: '/library?view=trash', title: '回收站是空的' },
];

/** States that need every picture gone. `{collection}` is a public collection of the seed. */
const EMPTY_LIBRARY_STATES = [
  { name: 'public-wall', url: '/', title: '墙上还没有图' },
  { name: 'public-wall-hall', url: '/', view: 'hall', title: '墙上还没有图' },
  { name: 'public-wall-index', url: '/', view: 'index', title: '墙上还没有图' },
  { name: 'public-collection', url: '/c/{collection}', title: '这个合集还没有图', leadsTo: '[data-testid="public-wall-page"]' },
  { name: 'library', url: '/library', title: '图库还是空的', picksFiles: true },
  { name: 'library-unorganized', url: '/library?view=unorganized', title: '没有未整理的图', picksFiles: true },
  { name: 'library-public', url: '/library', onlyPublic: true, title: '还没有公开的图', leadsTo: '[data-testid="notice-action"][data-tone="primary"]' },
  { name: 'library-collection', url: '/library/collections/{collection}', title: '这个合集还没有图', picksFiles: true },
];

async function api(page, url, body) {
  const res = await page.fetch(url, {
    method: body ? 'POST' : 'GET',
    headers: { 'content-type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (!res.ok) {
    throw new Error(`${url} answered HTTP ${res.status}`);
  }
  return typeof res.body === 'string' ? JSON.parse(res.body) : res.body;
}

function measureNotice(page) {
  return page.evaluate((actionSelector) => {
    const notice = document.querySelector('.sz-notice');
    const body = notice.querySelector('.sz-notice-body').getBoundingClientRect();
    // The room is measured from the page, not from the notice, so a notice that does not fill it shows up
    const main = document.querySelector('.sz-library-main, .sz-page').getBoundingClientRect();
    const room = {
      left: main.left,
      right: main.right,
      top: notice.getBoundingClientRect().top,
    };
    const action = document.querySelector(actionSelector);
    const upload = document.querySelector('[data-testid="library-upload-btn"]');
    const rect = action?.getBoundingClientRect();
    return {
      title: notice.querySelector('h2').textContent,
      offCentre: Math.abs((body.left + body.right) / 2 - (room.left + room.right) / 2),
      heightShare: ((body.top + body.bottom) / 2 - room.top) / (window.innerHeight - room.top),
      bodyHeight: body.height,
      insideScreen: body.top >= room.top && body.bottom <= window.innerHeight,
      uploadWidth: upload?.getBoundingClientRect().width ?? null,
      // With no picture there is nothing to search or to hang another way
      controls: document.querySelectorAll('[data-testid="public-search-trigger"], .sz-views').length,
      scrolls: document.documentElement.scrollHeight > window.innerHeight + 1,
      action: rect
        ? {
            width: rect.width,
            height: rect.height,
            reachable: action.contains(
              document.elementFromPoint((rect.left + rect.right) / 2, (rect.top + rect.bottom) / 2),
            ),
          }
        : null,
    };
  }, ACTION);
}

/** Notes that the button reached its file input, and stops there: nothing may be added to the empty library. */
async function opensFilePicker(page, label) {
  await page.evaluate(() => {
    window.__PICKED__ = null;
    document.addEventListener(
      'click',
      (event) => {
        if (event.target.matches('input[type="file"]')) {
          event.preventDefault();
          window.__PICKED__ = event.target.accept;
        }
      },
      { capture: true },
    );
  });
  await page.click(ACTION, { label });
  return page.evaluate(() => window.__PICKED__?.includes('image/png') ?? false);
}

async function checkState({ page, cfg, checks, screenshots, dir }, viewport, state) {
  const open = async () => {
    await page.goto(`${cfg.webUrl}${state.url.replace('{collection}', cfg.seed.publicCollectionSlugs[0])}`);
    await page.waitForSelector('.sz-notice', { state: 'visible', timeout: 10_000 });
    if (state.onlyPublic) {
      if (viewport.mobile) {
        await page.click('[data-testid="library-filter-trigger"]', { label: 'open the filter menu' });
        await page.click('[data-testid="filter-visibility-public"]', { label: 'only public pictures' });
        // The sheet stays up while choosing; put it away to look at the wall
        await page.click('[data-testid="filter-sheet-done"]', { label: 'done filtering' });
        await page.waitForFunction(() => !document.querySelector('[data-testid="library-filter-menu"]'), {}, { timeout: 3_000 });
      } else {
        await page.click('[data-testid="library-visibility-pill-public"]', { label: 'only public pictures' });
      }
      await page.waitForFunction(
        (title) => document.querySelector('.sz-notice h2')?.textContent === title,
        state.title,
        { timeout: 5_000 },
      );
    }
  };
  await page.evaluate((view) => {
    window.localStorage.setItem('shizuku:view', view);
  }, state.view ?? 'wall');
  await page.events();
  await open();
  await page.waitForTimeout(350);

  const found = await measureNotice(page);
  const diag = await collectDiagnostics(page);
  screenshots.push(await capturePng(page, path.join(dir, `${viewport.key}-${state.name}.png`)));

  const expectsAction = Boolean(state.leadsTo || state.picksFiles);
  recordCheck(
    checks,
    `empty-${viewport.key}-${state.name}`,
    found.title.includes(state.title) &&
      found.offCentre <= 2 &&
      found.heightShare >= 0.36 &&
      found.heightShare <= 0.5 &&
      found.bodyHeight >= 180 &&
      found.insideScreen &&
      !found.scrolls &&
      (!/^public-(wall|collection)/.test(state.name) || found.controls === 0) &&
      (found.uploadWidth === null || found.uploadWidth >= 44) &&
      (expectsAction
        ? found.action?.reachable && found.action.height >= 44 && found.action.width >= 44
        : found.action === null) &&
      diag.scrollWidth <= diag.innerWidth &&
      hasZeroErrors(diag),
    { found, ...diag },
  );

  if (state.leadsTo) {
    await page.click(ACTION, { label: `follow the way out of ${state.name}` });
    await page.waitForSelector(state.leadsTo, { state: 'visible', timeout: 5_000 });
  } else if (state.picksFiles) {
    const opened = await opensFilePicker(page, `pick pictures from ${state.name}`);
    recordCheck(checks, `empty-${viewport.key}-${state.name}-picks-files`, opened, {});
  }
}

/** On a slow line, a wall that has pictures must never claim to be empty: not on arrival, not after a search. */
async function checkNoFalseEmpty({ page, cfg, checks }) {
  await setViewport(page, VIEWPORTS[0]);
  await page.evaluate(() => window.localStorage.setItem('shizuku:view', 'wall'));
  const { identifier } = await page.cdp('Page.addScriptToEvaluateOnNewDocument', {
    source: `
      window.__NOTICES__ = new Set();
      new MutationObserver(() => {
        const title = document.querySelector('.sz-notice h2')?.textContent;
        if (title) window.__NOTICES__.add(title);
      }).observe(document, { childList: true, subtree: true, characterData: true });
    `,
  });
  const slow = (latency) =>
    page.cdp('Network.emulateNetworkConditions', {
      offline: false,
      latency,
      downloadThroughput: -1,
      uploadThroughput: -1,
    });
  const notices = () => page.evaluate(() => [...window.__NOTICES__]);
  try {
    await slow(250);
    await page.goto(`${cfg.webUrl}/`);
    await page.waitForSelector('[data-masonry-item]', { state: 'visible', timeout: 15_000 });
    const onArrival = await notices();

    await page.goto(`${cfg.webUrl}/?q=${NOWHERE}`);
    await page.waitForSelector(ACTION, { state: 'visible', timeout: 15_000 });
    await page.click(ACTION, { label: 'clear a search on a slow line' });
    await page.waitForSelector('[data-masonry-item]', { state: 'visible', timeout: 15_000 });
    const afterSearch = await notices();
    recordCheck(
      checks,
      'empty-never-claimed-before-the-answer',
      onArrival.length === 0 && afterSearch.length === 1 && afterSearch[0].includes(NOWHERE),
      { onArrival, afterSearch },
    );
  } finally {
    await slow(0);
    await page.cdp('Page.removeScriptToEvaluateOnNewDocument', { identifier });
  }
}

/**
 * Every state with nothing to show, on three screens. The library is emptied for real: all pictures go to the
 * trash of the disposable database, and come back at the end.
 */
export async function runEmptyStatesSuite({ page, cfg, checks, screenshots }) {
  const dir = path.join(cfg.evidenceDir, 'empty-states');
  await mkdir(dir, { recursive: true });
  const context = { page, cfg, checks, screenshots, dir };

  await page.cdp('egoAutomated.disable');
  await page.cdp('Page.enable');
  await page.cdp('Runtime.enable');
  await page.cdp('Network.enable');
  await page.cdp('Page.addScriptToEvaluateOnNewDocument', { source: DIAG_INIT_SCRIPT });
  await page.goto(`${cfg.webUrl}/`);
  await api(page, '/api/v1/auth/login', { password: cfg.seed.adminPassword });

  const { items } = await api(page, '/api/v1/media?limit=100');
  const ids = items.map((item) => item.id);
  let emptied = false;
  try {
    await checkNoFalseEmpty(context);
    for (const viewport of VIEWPORTS) {
      await setViewport(page, viewport);
      for (const state of FULL_LIBRARY_STATES) {
        await checkState(context, viewport, state);
      }
    }
    emptied = true;
    await api(page, '/api/v1/media/batch', { ids, action: 'trash' });
    for (const viewport of VIEWPORTS) {
      await setViewport(page, viewport);
      for (const state of EMPTY_LIBRARY_STATES) {
        await checkState(context, viewport, state);
      }
    }
  } finally {
    if (emptied) {
      await api(page, '/api/v1/media/batch', { ids, action: 'restore' });
    }
    await page.evaluate(() => window.localStorage.removeItem('shizuku:view'));
    await page.fetch('/api/v1/auth/logout', { method: 'POST' });
  }
}
