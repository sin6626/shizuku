import { runColophonDropChecks, runHallBackToTopCheck, runManyFramesChecks } from './verify-colophon-drop.mjs';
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
  await // In the public viewer the number is one of the words, which wait for a tap; it is there all the same
  await page.waitForSelector('[data-testid="lightbox-count"]', { state: 'attached', timeout: 5_000 });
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
 * A public list ends on its last page only once every picture is in, and each view says it its own way. All of them:
 * Fin., the run of drops with how many, no old copy, in view, nothing past the page's edge, and the water under the bar
 * full. The wall: no strip and no ruler, the days written out (`2026.12.04 — 12.19`). The index: a strip of film holding
 * the list (every picture while it fits, never past the page's edge) and the days on a ruler. The hall: one more label
 * hung after the last work, the days written out, and nothing of the strip.
 */
async function checkLastPage(page, checks, feed, items, endedEarly) {
  const count = items.length;
  const view = feed.view ?? 'wall';
  await page.waitForSelector('[data-testid="wall-colophon"]', { state: 'visible', timeout: 5_000 });
  // The last page's faces arrive after it mounts and can grow it by a line's leading; walk to the end once they are in
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(200);
  await page.evaluate(() => {
    window.scrollTo(0, document.documentElement.scrollHeight);
    const hall = document.querySelector('.sz-hall');
    hall?.scrollTo(hall.scrollWidth, 0);
  });
  await page.waitForTimeout(400);
  // The water is drawn on the next frame after a scroll; a window off screen may not have drawn one yet
  await page.evaluate(() => new Promise((done) => {
    requestAnimationFrame(() => requestAnimationFrame(done));
    setTimeout(done, 1_000);
  }));
  // The water line follows the page on the frame after a scroll or a resize; a window the machine is slow to draw for
  // is given a moment to catch up before its level is read (a level still short at the end then fails the check below)
  await page
    .waitForFunction(() => document.querySelector('[data-testid="water-line"]').dataset.level === '1.000', undefined, { timeout: 3_000 })
    .catch(() => {});
  const end = await page.evaluate((times) => {
    const colophon = document.querySelector('[data-testid="wall-colophon"]');
    const label = colophon.querySelector('.sz-colophon-label') ?? colophon;
    const r = label.getBoundingClientRect();
    const stripEl = document.querySelector('[data-testid="colophon-strip"]');
    const strip = stripEl?.getBoundingClientRect();
    const frames = [...document.querySelectorAll('[data-testid="colophon-strip"] > span')].map((el) => el.getBoundingClientRect());
    const day = (time) => {
      const d = new Date(time);
      return `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`;
    };
    const [first, last] = [day(Math.min(...times)), day(Math.max(...times))];
    const span = first === last ? first : first.slice(0, 5) === last.slice(0, 5) ? `${first} — ${last.slice(5)}` : `${first} — ${last}`;
    return {
      view: colophon.dataset.view,
      title: colophon.querySelector('.sz-colophon-title').textContent,
      run: colophon.querySelector('[data-testid="colophon-run"] [aria-hidden]').textContent,
      note: colophon.textContent,
      ruler: [...colophon.querySelectorAll('[data-testid="colophon-ruler"] > .sz-no')].map((el) => el.textContent),
      want: first === last ? [first] : [first, last],
      days: colophon.querySelector('[data-testid="colophon-days"]')?.textContent ?? null,
      span,
      frames: frames.length,
      framesInside: Boolean(strip) && frames.every((f) => f.left >= strip.left - 0.5 && f.right <= strip.right + 0.5 && f.width >= 13.5),
      stripInside: Boolean(strip) && strip.left >= colophon.getBoundingClientRect().left - 0.5 && strip.right <= colophon.getBoundingClientRect().right + 0.5,
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      inView: r.top < window.innerHeight && r.bottom > 0 && r.left >= 0 && r.right <= window.innerWidth,
      level: Number(document.querySelector('[data-testid="water-line"]').dataset.level),
      reach: Math.round(window.scrollY + window.innerHeight - document.documentElement.scrollHeight),
    };
  }, items.map((item) => item.createdAt));
  const said =
    view === 'index'
      ? JSON.stringify(end.ruler) === JSON.stringify(end.want) && end.frames === count && end.framesInside && end.stripInside && end.days === null
      : end.frames === 0 && end.ruler.length === 0 && end.days === end.span;
  recordCheck(
    checks,
    `feed-${feed.name}-ends-on-its-last-page`,
    !endedEarly &&
      end.view === view &&
      end.title === 'Fin.' &&
      end.run === `№ 001 — ${String(count).padStart(3, '0')}` &&
      end.note.includes(`共 ${count} 张`) &&
      !/汇成一墙|守墙人|攒/.test(end.note) &&
      said &&
      end.overflow <= 0 &&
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
        await checkLastPage(page, checks, feed, items, endedEarly);
      }
    }

    // Opens the wall in the given view, starts the given trace, and walks it to its end until the last page is in sight
    const loadWall = async (trace, view = 'wall') => {
      await open({ url: '/', view });
      // Asked through the page, so a wall the page is told is longer is counted as the page sees it
      const count = await page.evaluate(async () => (await (await fetch('/api/v1/public/wall')).json()).items.length);
      await page.evaluate(trace);
      for (let i = 0; i < 60; i += 1) {
        const done = await page.evaluate((n) => {
          window.scrollTo(0, document.documentElement.scrollHeight);
          const hall = document.querySelector('.sz-hall');
          hall?.scrollTo(hall.scrollWidth, 0);
          return (
            document.querySelectorAll('[data-testid^="media-tile-"]').length === n &&
            Boolean(document.querySelector('[data-testid="colophon-line"]'))
          );
        }, count);
        if (done) {
          break;
        }
        await page.waitForTimeout(120);
      }
      await page.evaluate(() => {
        window.scrollTo(0, document.documentElement.scrollHeight);
        const hall = document.querySelector('.sz-hall');
        hall?.scrollTo(hall.scrollWidth, 0);
      });
      return count;
    };
    await runColophonDropChecks({ page, cfg, checks, screenshots, loadWall });
    await runManyFramesChecks({ page, cfg, checks, screenshots, loadWall });
    await runHallBackToTopCheck({ page, cfg, checks, screenshots, loadWall });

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
