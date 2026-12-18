import { collectDiagnostics, hasZeroErrors, recordCheck, setViewport } from './verify-public-wall.mjs';

/** The seed has fewer pictures than one page holds, so pages are made this small. */
const PAGE = 3;

/** Every place that shows a feed, and where the server lists all of it. `{slug}` is a public collection. */
const FEEDS = [
  { name: 'wall', url: '/', all: '/api/v1/public/wall', numbered: true },
  { name: 'hall', url: '/', view: 'hall', all: '/api/v1/public/wall' },
  { name: 'index', url: '/', view: 'index', all: '/api/v1/public/wall' },
  { name: 'public-collection', url: '/c/{slug}', all: '/api/v1/public/collections/{slug}' },
  { name: 'library', url: '/library', all: '/api/v1/media', numbered: true },
  { name: 'library-collection', url: '/library/collections/{slug}', all: '/api/v1/media?collection={slug}' },
];

/**
 * With only the first pages loaded, the first picture's drop number in the viewer is the whole list's count from the
 * server, not the number loaded so far (the library once handed the viewer no total and showed № 003 of 19). Only the
 * lists too long for their first screen are asked: a collection's first screen already loads all of it.
 */
async function checkFirstDropNumber(page, checks, feed, total) {
  // Counted before opening: the viewer itself asks for more pages as it nears the end of what has loaded
  const loaded = await page.evaluate(() => document.querySelectorAll('[data-testid^="media-tile-"]').length);
  await page.evaluate(() => document.querySelector('[data-testid^="media-tile-"]').click());
  await page.waitForSelector('[data-testid="lightbox-count"]', { state: 'visible', timeout: 5_000 });
  const said = await page.evaluate(() => ({
    count: document.querySelector('[data-testid="lightbox-count"] .sr-only').textContent,
    seen: document.querySelector('[data-testid="lightbox-count"] [aria-hidden]').textContent,
  }));
  await page.press('body', 'Escape');
  await page.waitForSelector('[data-testid="media-lightbox"]', { state: 'hidden', timeout: 5_000 });
  recordCheck(
    checks,
    `feed-${feed.name}-viewer-numbers-from-the-server-total`,
    loaded < total &&
      said.count === `第 ${total} 滴，共 ${total} 滴` &&
      said.seen === `№ ${String(total).padStart(3, '0')}`,
    { total, loaded, ...said },
  );
}

async function api(page, url, body) {
  const res = await page.fetch(url, {
    method: body ? 'POST' : 'GET',
    headers: { 'content-type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return JSON.parse(res.body);
}

/** Feeds load to their end by scrolling alone, and the index goes on from the picture last looked at. */
export async function runFeedsSuite({ page, cfg, checks }) {
  const script = await page.cdp('Page.addScriptToEvaluateOnNewDocument', {
    source: `
      const realFetch = window.fetch;
      window.fetch = (url, init) =>
        realFetch(typeof url === 'string' ? url.replace('limit=40', 'limit=${PAGE}') : url, init);
    `,
  });
  await setViewport(page, { width: 1440, height: 900, mobile: false });
  await page.goto(`${cfg.webUrl}/`);
  await api(page, '/api/v1/auth/login', { password: cfg.seed.adminPassword });
  const { items: collections } = await api(page, '/api/v1/public/collections');
  const { slug } = collections.find((col) => col.publicMediaCount > PAGE);

  const open = async ({ url, view = 'wall' }) => {
    await page.evaluate((mode) => localStorage.setItem('shizuku:view', mode), view);
    await page.goto(cfg.webUrl + url.replace('{slug}', slug));
    await page.waitForSelector('[data-testid^="media-tile-"]', { state: 'visible', timeout: 10_000 });
  };

  try {
    for (const feed of FEEDS) {
      const { items, total } = await api(page, feed.all.replace('{slug}', slug));
      await page.events();
      await open(feed);
      if (feed.numbered) {
        await checkFirstDropNumber(page, checks, feed, total ?? items.length);
      }
      let shown = 0;
      for (let i = 0; i < 40 && shown < items.length; i += 1) {
        shown = await page.evaluate(() => {
          window.scrollTo(0, document.documentElement.scrollHeight);
          const hall = document.querySelector('.sz-hall');
          hall?.scrollTo(hall.scrollWidth, 0);
          return document.querySelectorAll('[data-testid^="media-tile-"]').length;
        });
        await page.waitForTimeout(120);
      }
      const diag = await collectDiagnostics(page);
      recordCheck(
        checks,
        `feed-${feed.name}-loads-to-its-end`,
        items.length > PAGE && shown === items.length && hasZeroErrors(diag),
        { expected: items.length, shown, ...diag },
      );
    }

    await setViewport(page, { width: 390, height: 844, mobile: true });
    await open({ url: '/', view: 'index' });
    const { items } = await api(page, '/api/v1/public/wall');
    const { id } = items.at(-1);
    const rowLoaded = () =>
      page.evaluate((rowId) => {
        window.scrollTo(0, document.documentElement.scrollHeight);
        return document.querySelector(`[data-index-id="${rowId}"]`) !== null;
      }, id);
    while (!(await rowLoaded())) {
      await page.waitForTimeout(150);
    }
    await page.evaluate((rowId) => document.querySelector(`[data-index-id="${rowId}"]`).click(), id);
    await page.waitForSelector('[data-testid="media-lightbox"]', { state: 'visible', timeout: 5_000 });
    await page.reload();
    await page.waitForFunction(
      (rowId) => document.querySelector(`[data-index-id="${rowId}"]`) !== null,
      id,
      { timeout: 10_000 },
    );
    await page.waitForTimeout(500);
    const scrollWhileCovered = await page.evaluate(() => Math.round(window.scrollY));
    await page.press('body', 'Escape');
    await page.waitForTimeout(900);
    const landed = await page.evaluate((rowId) => {
      const print = document.querySelector(`[data-index-id="${rowId}"]`).getBoundingClientRect();
      const plate = document.querySelector('.sz-plate').getBoundingClientRect();
      return {
        preview: document.querySelector('[data-testid="index-preview"]').dataset.flipId,
        // The print is in full view under the picture that lies over the top of the list
        inView: print.top >= plate.bottom - 1 && print.bottom <= window.innerHeight + 1,
        scrollY: Math.round(window.scrollY),
      };
    }, id);
    recordCheck(
      checks,
      'feed-index-goes-on-from-the-picture-last-looked-at',
      landed.preview === id &&
        landed.inView &&
        landed.scrollY === scrollWhileCovered,
      { id, scrollWhileCovered, ...landed },
    );
  } finally {
    await page.evaluate(() => localStorage.setItem('shizuku:view', 'wall'));
    await page.cdp('Page.removeScriptToEvaluateOnNewDocument', { identifier: script.identifier });
    await page.fetch('/api/v1/auth/logout', { method: 'POST' });
  }
}
