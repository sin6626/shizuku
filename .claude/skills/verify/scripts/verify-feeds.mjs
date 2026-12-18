import { runColophonDropChecks } from './verify-colophon-drop.mjs';
import { collectDiagnostics, hasZeroErrors, recordCheck, setViewport } from './verify-public-wall.mjs';

/** The seed has fewer pictures than one page holds, so pages are made this small. */
const PAGE = 3;

/** Every place that shows a feed, and where the server lists all of it. `{slug}` is a public collection. */
const FEEDS = [
  { name: 'wall', url: '/', all: '/api/v1/public/wall', numbered: true, ends: true },
  { name: 'hall', url: '/', view: 'hall', all: '/api/v1/public/wall', ends: true },
  { name: 'index', url: '/', view: 'index', all: '/api/v1/public/wall', ends: true },
  { name: 'public-collection', url: '/c/{slug}', all: '/api/v1/public/collections/{slug}', ends: true },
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

/**
 * A public wall ends on its last page only once every picture is in: 汇成一墙, then the run of drops and the days they
 * span; and there, at the very bottom of the wall, the water under the bar is full.
 */
async function checkLastPage(page, checks, feed, count, endedEarly) {
  await page.waitForSelector('[data-testid="wall-colophon"]', { state: 'visible', timeout: 5_000 });
  await page.evaluate(() => {
    window.scrollTo(0, document.documentElement.scrollHeight);
    const hall = document.querySelector('.sz-hall');
    hall?.scrollTo(hall.scrollWidth, 0);
  });
  await page.waitForTimeout(400);
  const end = await page.evaluate(() => {
    const colophon = document.querySelector('[data-testid="wall-colophon"]');
    const r = colophon.getBoundingClientRect();
    return {
      title: colophon.querySelector('.sz-colophon-title').textContent,
      run: colophon.querySelector('.sz-no [aria-hidden]').textContent,
      days: colophon.querySelector('.sz-colophon-note > span.sz-no').textContent,
      inView: r.top < window.innerHeight && r.bottom > 0 && r.left < window.innerWidth && r.right > 0,
      level: Number(document.querySelector('[data-testid="water-line"]').dataset.level),
    };
  });
  recordCheck(
    checks,
    `feed-${feed.name}-ends-on-its-last-page`,
    !endedEarly &&
      end.title === '汇成一墙' &&
      end.run === `№ 001 — ${String(count).padStart(3, '0')}` &&
      /^\d{4}\.\d{2}\.\d{2}( — \d{4}\.\d{2}\.\d{2})?$/.test(end.days) &&
      end.inView &&
      end.level === 1,
    { count, endedEarly, ...end },
  );
}

/** Feeds load to their end by scrolling alone, and the index goes on from the picture last looked at. */
export async function runFeedsSuite({ page, cfg, checks, screenshots }) {
  // Pages after the first wait until the page is let go, so a viewer opened on the first screen sees only part of the
  // list however fast the wall fills the screen (it used to have 15 of 17 in before anyone looked)
  const script = await page.cdp('Page.addScriptToEvaluateOnNewDocument', {
    source: `
      window.__holdPages = true;
      const realFetch = window.fetch;
      window.fetch = async (url, init) => {
        if (typeof url === 'string') {
          url = url.replace('limit=40', 'limit=${PAGE}');
          while (window.__holdPages && /[?&]cursor=/.test(url)) {
            await new Promise((resolve) => setTimeout(resolve, 50));
          }
        }
        return realFetch(url, init);
      };
    `,
  });
  await setViewport(page, { width: 1440, height: 900, mobile: false });
  await page.goto(`${cfg.webUrl}/`);
  await api(page, '/api/v1/auth/login', { password: cfg.seed.adminPassword });
  const { items: collections } = await api(page, '/api/v1/public/collections');
  const { slug } = collections.find((col) => col.publicMediaCount > PAGE);

  const open = async ({ url, view = 'wall' }, { hold = false } = {}) => {
    await page.evaluate((mode) => localStorage.setItem('shizuku:view', mode), view);
    await page.goto(cfg.webUrl + url.replace('{slug}', slug));
    await page.waitForSelector('[data-testid^="media-tile-"]', { state: 'visible', timeout: 10_000 });
    if (!hold) {
      await page.evaluate(() => (window.__holdPages = false));
    }
  };

  try {
    for (const feed of FEEDS) {
      const { items, total } = await api(page, feed.all.replace('{slug}', slug));
      await page.events();
      await open(feed, { hold: Boolean(feed.numbered) });
      // The last page may show at once only if the first screen already took every picture in
      const endedEarly = await page.evaluate(
        (count) =>
          Boolean(document.querySelector('[data-testid="wall-colophon"]')) &&
          document.querySelectorAll('[data-testid^="media-tile-"]').length < count,
        items.length,
      );
      if (feed.numbered) {
        await checkFirstDropNumber(page, checks, feed, total ?? items.length);
        await page.evaluate(() => (window.__holdPages = false));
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
      if (feed.ends) {
        await checkLastPage(page, checks, feed, items.length, endedEarly);
      }
    }

    await runColophonDropChecks({
      page,
      cfg,
      checks,
      screenshots,
      // Opens the wall, starts the given trace, and walks the wall down page by page until 汇成一墙 is in sight
      loadWall: async (trace) => {
        const { items } = await api(page, '/api/v1/public/wall');
        await open({ url: '/' });
        await page.evaluate(trace);
        for (let i = 0; i < 60; i += 1) {
          const done = await page.evaluate((count) => {
            window.scrollTo(0, document.documentElement.scrollHeight);
            return (
              document.querySelectorAll('[data-testid^="media-tile-"]').length === count &&
              Boolean(document.querySelector('[data-testid="colophon-line"]'))
            );
          }, items.length);
          if (done) {
            break;
          }
          await page.waitForTimeout(120);
        }
        await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
        return items.length;
      },
    });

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
    await page.evaluate(() => (window.__holdPages = false));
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
