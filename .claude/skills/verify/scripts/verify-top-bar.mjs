import path from 'node:path';

import { capturePng, recordCheck, setViewport } from './verify-public-wall.mjs';

const LIGHT = { name: 'prefers-color-scheme', value: 'light' };

/** Pretend the wall has no public collections, as the live wall has none. */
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

/** Every bar the wall can show: three desk widths and a phone, with and without collections, light and dark. */
const RUNS = [1440, 1280, 1024, 390].flatMap((width) =>
  [false, true].flatMap((collections) =>
    ['light', 'dark'].map((theme) => ({ width, height: width === 390 ? 844 : 900, mobile: width === 390, collections, theme })),
  ),
);

/** What the bar and the first screen under it look like. */
function readBar() {
  const visible = (el) => Boolean(el) && getComputedStyle(el).display !== 'none' && el.getBoundingClientRect().width > 0;
  const box = (el) => {
    const r = el.getBoundingClientRect();
    return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
  };
  const bar = document.querySelector('.sz-top');
  const b = bar.getBoundingClientRect();
  const names = document.querySelector('.sz-top-mid .sz-names');
  const me = document.querySelector('[data-testid="public-me"]');
  const face = me?.querySelector('img') ?? null;
  const total = me?.querySelector('[data-testid="public-me-total"]') ?? null;
  const figure = total?.querySelector('.sz-figures') ?? null;
  const tile = document.querySelector('[data-testid^="media-tile-"]').getBoundingClientRect();
  const look = (el) => getComputedStyle(el);
  return {
    height: Math.round(b.height),
    bar: box(bar),
    left: box(document.querySelector('.sz-top-left')),
    mid: names ? box(names) : null,
    right: box(document.querySelector('.sz-top-right')),
    midScrolls: names ? names.scrollWidth > names.clientWidth + 1 : false,
    // Everything in the bar stays on its one row
    oneRow: [...bar.querySelectorAll('.sz-top-left *, .sz-names a, .sz-acts > *')]
      .filter(visible)
      .every((el) => {
        const r = el.getBoundingClientRect();
        return r.top >= b.top - 0.5 && r.bottom <= b.bottom + 0.5;
      }),
    face: face
      ? {
          pictures: me.querySelectorAll('img').length,
          loaded: face.complete && face.naturalWidth > 0,
          natural: face.naturalWidth,
          filter: look(face).filter,
          blend: look(face).mixBlendMode,
          opacity: Number(look(face).opacity),
          cyan: me.querySelector('.sz-cyan, .sz-mono') !== null,
          round: look(face.parentElement).borderRadius === '50%',
        }
      : null,
    name: visible(me?.querySelector('.sz-top-name')) ? me.querySelector('.sz-top-name').textContent : null,
    total: visible(total) ? total.textContent : null,
    figure: figure
      ? { family: look(figure).fontFamily, numeric: look(figure).fontVariantNumeric, settings: look(figure).fontFeatureSettings }
      : null,
    tabFigures: [...document.querySelectorAll('.sz-names small')].map((s) => look(s).fontVariantNumeric),
    latin: visible(document.querySelector('.sz-brand .sz-wordmark i')),
    touch: [...document.querySelectorAll('.sz-top-right a, .sz-top-right button')]
      .filter(visible)
      .map((el) => Math.round(Math.min(el.getBoundingClientRect().width, el.getBoundingClientRect().height))),
    tileTop: tile.top,
    viewport: innerHeight,
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    masthead: document.querySelector('.sz-masthead, [data-testid="public-saying"]') !== null,
    retired: /汇成一墙|守墙人|攒/.test(document.body.innerText),
  };
}

/**
 * The figures are really oldstyle: drawn large in the page's own figure face, a 3 hangs below the baseline that a 0
 * sits on, and with lining figures asked for instead it does not. Read from the pixels of a screenshot.
 */
async function figuresRiseAndFall(page) {
  await page.evaluate(() => {
    const test = document.createElement('div');
    test.id = 'figure-test';
    test.style.cssText = 'position:fixed;left:0;top:0;z-index:2147483647;display:flex;gap:40px;padding:20px 40px;background:#fff;color:#000;font-size:96px;line-height:1';
    test.innerHTML = '<span class="sz-figures">0</span><span class="sz-figures">3</span><span class="sz-figures" style="font-variant-numeric:lining-nums;font-feature-settings:normal">0</span><span class="sz-figures" style="font-variant-numeric:lining-nums;font-feature-settings:normal">3</span>';
    document.body.append(test);
  });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(300);
  const boxes = await page.evaluate(() =>
    [...document.querySelectorAll('#figure-test span')].map((s) => {
      const r = s.getBoundingClientRect();
      return { x: r.left, w: r.width, top: r.top, bottom: r.bottom };
    }),
  );
  const shot = await page.cdp('Page.captureScreenshot', { format: 'png', fromSurface: true, clip: { x: 0, y: 0, width: 700, height: 200, scale: 1 } });
  const inks = await page.evaluate(
    async ({ data, boxes }) => {
      const img = new Image();
      img.src = `data:image/png;base64,${data}`;
      await img.decode();
      const canvas = document.createElement('canvas');
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0);
      const px = ctx.getImageData(0, 0, img.width, img.height).data;
      return boxes.map((b) => {
        let top = Infinity;
        let bottom = -Infinity;
        for (let x = Math.ceil(b.x); x < Math.floor(b.x + b.w); x += 1) {
          for (let y = Math.max(0, Math.floor(b.top)); y < Math.min(img.height, Math.ceil(b.bottom)); y += 1) {
            const i = (y * img.width + x) * 4;
            if (px[i] + px[i + 1] + px[i + 2] < 300) {
              top = Math.min(top, y);
              bottom = Math.max(bottom, y);
            }
          }
        }
        return { top, bottom };
      });
    },
    { data: shot.data, boxes },
  );
  const face = await page.evaluate(() => [...document.fonts].filter((f) => f.family.replaceAll('"', '') === 'Shizuku Figures').map((f) => f.status));
  await page.evaluate(() => document.getElementById('figure-test').remove());
  const [zero, three, liningZero, liningThree] = inks;
  return {
    face,
    oldstyleDrop: three.bottom - zero.bottom,
    oldstyleZero: zero.bottom - zero.top,
    liningDrop: liningThree.bottom - liningZero.bottom,
    liningZero: liningZero.bottom - liningZero.top,
  };
}

/**
 * The public wall opens on one bar, with no second header under it: who keeps the wall on the left (the face in its
 * own colours, the name, how many pictures in oldstyle figures), the collections centred in the middle, the tools on
 * the right, and the pictures straight under it. At 1440, 1280 and 1024 the three parts never meet; on a 390 phone the
 * count is left to the last page and, with collections, so is the name.
 */
export async function runTopBarChecks({ page, cfg, checks, screenshots, dir }) {
  const { wallCount } = JSON.parse((await page.fetch('/api/v1/public/collections')).body);
  try {
    for (const run of RUNS) {
      const tag = `${run.mobile ? 'mobile' : 'desktop'}-${run.width}-${run.theme}-${run.collections ? 'collections' : 'no-collections'}`;
      await setViewport(page, run);
      await page.cdp('Emulation.setEmulatedMedia', { features: [LIGHT] });
      const script = run.collections ? null : await page.cdp('Page.addScriptToEvaluateOnNewDocument', { source: NO_COLLECTIONS });
      try {
        await page.goto(`${cfg.webUrl}/`);
        await page.evaluate((theme) => {
          localStorage.setItem('shizuku-theme', theme);
          localStorage.setItem('shizuku:view', 'wall');
        }, run.theme);
        await page.goto(`${cfg.webUrl}/`);
        await page.waitForSelector('[data-testid="public-me"]', { state: 'visible', timeout: 10_000 });
        await page.evaluate(() => document.fonts.ready);
        await page.waitForTimeout(900);
        const seen = await page.evaluate(readBar);
        screenshots.push(await capturePng(page, path.join(dir, `${tag}-top-bar.png`)));
        const gap = run.mobile ? 4 : 12;
        const apart = seen.mid
          ? seen.left.right + gap <= seen.mid.left && seen.mid.right + gap <= seen.right.left
          : seen.left.right + gap <= seen.right.left;
        const centred = seen.mid ? (seen.mid.left + seen.mid.right) / 2 - (seen.bar.left + seen.bar.right) / 2 : null;
        const phoneNamed = !run.collections;
        recordCheck(
          checks,
          `${tag}-top-bar-is-one-row-in-three-parts`,
          seen.height === (run.mobile ? 60 : 64) &&
            seen.oneRow &&
            apart &&
            seen.left.left >= seen.bar.left - 0.5 &&
            seen.right.right <= seen.bar.right + 0.5 &&
            (seen.mid === null) === !run.collections &&
            (run.width !== 1440 || !run.collections || Math.abs(centred) <= 4) &&
            seen.overflow <= 0 &&
            !seen.masthead &&
            !seen.retired &&
            // The pictures start right under the bar: no second header, at least 88% of the first screen is the wall
            seen.tileTop - seen.bar.bottom >= -0.5 &&
            seen.tileTop - seen.bar.bottom <= 12 &&
            (seen.viewport - seen.tileTop) / seen.viewport >= 0.88 &&
            // The face in its own colours, as on the settings sheet
            seen.face?.pictures === 1 &&
            seen.face.loaded &&
            seen.face.natural === 128 &&
            seen.face.filter === 'none' &&
            seen.face.blend === 'normal' &&
            seen.face.opacity === 1 &&
            !seen.face.cyan &&
            seen.face.round &&
            seen.name === (run.mobile && !phoneNamed ? null : cfg.seed.ownerName) &&
            seen.latin === !(run.mobile && run.collections) &&
            (run.mobile
              ? seen.total === null && seen.touch.length >= 3 && seen.touch.every((size) => size >= 44)
              : seen.total === `${wallCount}张` &&
                seen.figure.family.startsWith('"Shizuku Figures"') &&
                seen.figure.numeric.includes('oldstyle-nums') &&
                seen.figure.settings.includes('"onum"')) &&
            seen.tabFigures.every((numeric) => numeric.includes('oldstyle-nums')),
          { wallCount, centred, ...seen },
        );
      } finally {
        if (script) {
          await page.cdp('Page.removeScriptToEvaluateOnNewDocument', { identifier: script.identifier });
        }
      }
    }

    await setViewport(page, RUNS[0]);
    await page.evaluate(() => localStorage.setItem('shizuku-theme', 'light'));
    await page.goto(`${cfg.webUrl}/`);
    await page.waitForSelector('[data-testid="public-me"]', { state: 'visible', timeout: 10_000 });
    const figures = await figuresRiseAndFall(page);
    recordCheck(
      checks,
      'desktop-1440-top-bar-figures-are-oldstyle-in-the-browser',
      figures.face.includes('loaded') &&
        // A 3 hangs well below the baseline a 0 sits on only with onum; the lining 0 is taller than the oldstyle one
        figures.oldstyleDrop >= 12 &&
        Math.abs(figures.liningDrop) <= 2 &&
        figures.liningZero - figures.oldstyleZero >= 12,
      figures,
    );
  } finally {
    await page.evaluate(() => localStorage.removeItem('shizuku-theme'));
    await setViewport(page, RUNS[0]);
  }
}
