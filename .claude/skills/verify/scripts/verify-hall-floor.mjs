import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { capturePng, recordCheck, setViewport } from './verify-public-wall.mjs';
import { COUNT_FRAMES, DESK, PHONE, SYSTEM, VIEW, decodePng, framesNow, luminance, openWall, pixelAt } from './verify-water.mjs';

/** In the page: the hall's floor against the horizon, and the works standing over it. */
function lookAtTheFloor() {
  const horizon = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--horizon'));
  const canvas = document.querySelector('.sz-water[data-kind="floor"] canvas');
  const box = canvas?.getBoundingClientRect();
  const hall = document.querySelector('.sz-hall');
  return {
    renderer: canvas?.dataset.renderer ?? null,
    gpu: 'gpu' in navigator && navigator.gpu !== undefined,
    horizon,
    horizonY: innerHeight - horizon,
    floors: document.querySelectorAll('.sz-water[data-kind="floor"]').length,
    wallWaters: document.querySelectorAll('.sz-water[data-kind="wall"]').length,
    canvasTop: box?.top,
    canvasBottom: box?.bottom,
    canvasWidth: box?.width,
    layer: canvas ? getComputedStyle(canvas.parentElement).zIndex : null,
    // The reflections are drawn in the water now, never as boxes of their own
    mirrorBoxes: document.querySelectorAll('.sz-work-mirror').length,
    works: [...document.querySelectorAll('.sz-work')]
      .map((work) => work.getBoundingClientRect())
      .filter((r) => r.right > 0 && r.left < innerWidth)
      .map((r) => ({ left: r.left, right: r.right, top: r.top, bottom: r.bottom })),
    water: hall?.dataset.water ?? null,
    scroll: hall?.scrollLeft ?? null,
  };
}

const HALL = { light: [0xf7, 0xfa, 0xfd], dark: [0x11, 0x16, 0x1c] };
/** What the water does to a reflection's colour (FLOOR_LOOKS' `tint` in lib/water/looks.ts). */
const TINT = { light: [0.97, 0.98, 1], dark: [0.8, 0.86, 0.94] };
const apart = (a, b) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);

/** The stretches of one screenshot row (CSS px) that are not the hall's own colour: works on the wall, reflections in the floor. */
function runsOnRow(shot, scale, y, ground, by) {
  const width = Math.floor(shot.width / scale);
  const runs = [];
  let start = null;
  for (let x = 0; x <= width; x += 1) {
    const differs = x < width && apart(pixelAt(shot, x * scale, y * scale), ground) > by;
    if (differs && start === null) {
      start = x;
    } else if (!differs && start !== null) {
      runs.push([start, x]);
      start = null;
    }
  }
  return runs.filter(([a, b]) => b - a >= 12);
}

/**
 * In one screenshot, so in one frame: every work wholly on screen (its stretch of the row through the middle of the
 * wall) has its reflection right under it (the stretch of the floor's row 4px under the horizon) to within 3px on
 * either side. A floor drawn a frame behind a gliding wall would be off by the distance the wall went in that frame.
 */
function reflectionsUnderWorks(shot, scale, seen, theme) {
  const wallRow = (seen.works[0].top + seen.works[0].bottom) / 2;
  // Only works wholly on the page, left of the scrollbar's gutter
  const width = Math.floor(seen.canvasWidth);
  const works = runsOnRow(shot, scale, wallRow, HALL[theme], 18).filter(([a, b]) => a > 2 && b < width - 2);
  const reflections = runsOnRow(shot, scale, seen.horizonY + 4, HALL[theme], 8);
  const pairs = works.map(([left, right]) => {
    const under = reflections.find(([a, b]) => a < right && b > left);
    return { work: [left, right], reflection: under ?? null, off: under ? Math.max(Math.abs(under[0] - left), Math.abs(under[1] - right)) : null };
  });
  return { works: works.length, reflections, pairs, aligned: pairs.length >= 1 && pairs.every((pair) => pair.off !== null && pair.off <= 3) };
}

/**
 * Whether each work wholly on the page that has something to give back has it in the water under it: the floor under
 * its columns strays from the bare water beside it (the same rows of a gap between works) far more than two bare
 * columns stray from each other. Pale works on the pale light floor leave edges too faint to place to the pixel, but
 * not this. What the first 50 rows of the floor reflect is the work's lowest 120 px; a work that is the floor's own
 * colour there once the water has tinted it (a white sheet by day) has nothing to show, and is not asked to.
 */
function reflectedUnderWorks(shot, scale, seen, gaps, theme) {
  const rows = [];
  for (let y = seen.horizonY + 2; y <= seen.horizonY + 50; y += 2) {
    rows.push(y);
  }
  const stray = (x, from) => rows.reduce((sum, y) => sum + apart(pixelAt(shot, x * scale, y * scale), pixelAt(shot, from * scale, y * scale)), 0) / rows.length;
  const bare = gaps.length >= 2 ? stray(gaps[1], gaps[0]) : 0;
  const works = seen.works
    .filter((work) => work.left > 2 && work.right < seen.canvasWidth - 2)
    .map((work) => {
      let sum = 0;
      let own = 0;
      let count = 0;
      for (let x = work.left + 4; x < work.right - 4; x += 4) {
        sum += stray(x, gaps[0]);
        for (let y = work.bottom - 118; y <= work.bottom - 6; y += 8) {
          const [r, g, bl] = pixelAt(shot, x * scale, y * scale);
          own += apart([r * TINT[theme][0], g * TINT[theme][1], bl * TINT[theme][2]], HALL[theme]) / 15;
        }
        count += 1;
      }
      return { left: work.left, right: work.right, stray: sum / count, own: own / count };
    });
  const telling = works.filter((work) => work.own >= 12);
  return {
    bare,
    works,
    telling: telling.length,
    reflected: telling.every((work) => work.stray >= Math.max(1.5, 2 * (bare + 0.25), work.own * 0.05)),
  };
}

/** How much the floor's band moves along its rows: the mean colour step from one pixel to the next, below the horizon. */
function floorTexture(shot, scale, seen, size) {
  let sum = 0;
  let count = 0;
  for (let y = seen.horizonY + 10; y < size.height - 2; y += 2) {
    for (let x = 0; x < size.width - 1; x += 1) {
      sum += apart(pixelAt(shot, x * scale, y * scale), pixelAt(shot, (x + 1) * scale, y * scale));
      count += 1;
    }
  }
  return sum / count;
}

/** The water between works and round them, right under the horizon: the hall's own colour while nobody walks. */
function stillAtTheHorizon(shot, scale, seen, theme) {
  const works = [{ right: 0 }, ...seen.works, { left: seen.canvasWidth }];
  const gaps = works
    .slice(0, -1)
    .map((work, i) => [work.right, works[i + 1].left])
    .filter(([a, b]) => b - a >= 40)
    .map(([a, b]) => (a + b) / 2);
  const off = gaps.map((x) => apart(pixelAt(shot, x * scale, (seen.horizonY + 6) * scale), HALL[theme]));
  return { gaps, off, still: gaps.length >= 1 && off.every((d) => d <= 12) };
}

/** Takes the hall with the mouse and flicks it towards the next works; the release lets it coast on the walk's spring. */
async function flickTheHall(page) {
  await page.mouse.move(1100, 420);
  await page.mouse.down();
  for (let i = 1; i <= 10; i += 1) {
    await page.mouse.move(1100 - i * 60, 420);
  }
  await page.mouse.up();
}

/**
 * The hall stands on its floor of water: a band behind everything from the horizon to the foot of the screen, which
 * the walk stirs (Sin's pick A on the artboard `shizuku-hall-water`, 2026-12-20). On a desktop, at rest the water right
 * under the horizon is the hall's own colour (no band's edge) and every work has its reflection right under it; taken
 * by the hand and flicked, the hall says it stirs the water, the band's texture rises, and in that very frame each
 * reflection still lies under its work; once the hall has coasted to rest the water settles again. A phone keeps the
 * band and has no reflections. With reduced motion the floor is drawn once, again once for a walk, and never stirred.
 * `webgl2` hides WebGPU, so the GLSL drawing is the one checked; otherwise a browser that has WebGPU must use it.
 */
async function checkHallFloor(ctx, size, theme, { reduced = false, webgl2 = false } = {}) {
  const { page, cfg, checks, screenshots, dir } = ctx;
  const hidden = webgl2
    ? await page.cdp('Page.addScriptToEvaluateOnNewDocument', { source: `Object.defineProperty(navigator, 'gpu', { get: () => undefined })` })
    : null;
  try {
    await setViewport(page, size);
    await openWall(page, cfg, 'hall', { theme, reduced });
    await page.waitForFunction(
      () => document.querySelector('.sz-water[data-kind="floor"] canvas')?.dataset.renderer !== undefined,
      undefined,
      { timeout: 10_000 },
    );
    await page.waitForTimeout(1_800);
    const seen = await page.evaluate(lookAtTheFloor);
    const frames = await framesNow(page);
    await page.waitForTimeout(1_000);
    const after = await framesNow(page);
    const tag = `${size.name}-${theme}${reduced ? '-reduced' : ''}${webgl2 ? '-webgl2' : ''}`;
    const restFile = await capturePng(page, path.join(dir, `${tag}-water-hall-rest.png`));
    screenshots.push(restFile);
    const rest = decodePng(await readFile(restFile));
    const scale = rest.width / size.width;
    const phone = size === PHONE;
    // The band's own water, left of the first work: pale in light, a deep slate at night
    const floor = pixelAt(rest, 6 * scale, (seen.horizonY + seen.horizon / 2) * scale);
    const tone = luminance(floor);
    const horizon = stillAtTheHorizon(rest, scale, seen, theme);
    // Edges are placed to the pixel at night, where every work stands out of the dark water; by day each one shows in it
    const under = phone || theme === 'light' ? null : reflectionsUnderWorks(rest, scale, seen, theme);
    const shown = phone ? null : reflectedUnderWorks(rest, scale, seen, horizon.gaps, theme);
    // A phone's floor has nothing but water: the row under the horizon is the hall's colour from edge to edge
    const bare = phone ? runsOnRow(rest, scale, seen.horizonY + 4, HALL[theme], 8) : null;
    const wanted = webgl2 ? ['webgl2'] : seen.gpu ? ['webgpu'] : ['webgl2'];
    recordCheck(
      checks,
      `water-${tag}-hall-floor-is-still-water-under-the-horizon${phone ? '-without-reflections' : '-with-each-work-reflected-under-it'}`,
      wanted.includes(seen.renderer) &&
        seen.floors === 1 &&
        seen.wallWaters === 0 &&
        seen.mirrorBoxes === 0 &&
        seen.water === 'still' &&
        Math.abs(seen.canvasTop - seen.horizonY) <= 1 &&
        Math.abs(seen.canvasBottom - size.height) <= 1 &&
        seen.canvasWidth >= size.width - 20 &&
        seen.horizon === (phone ? 40 : 96) &&
        // Behind everything, the horizon's hairline included
        seen.layer === '-2' &&
        (theme === 'light' ? tone > 0.8 : tone < 0.02) &&
        // A phone's works stand too close for a gap; its whole row under the horizon is checked below instead
        (phone || horizon.still) &&
        seen.works.length >= 2 &&
        (phone ? bare.length === 0 : shown.telling >= 1 && shown.reflected && (under === null || under.aligned)) &&
        // Still water draws for the hall's arrival and each picture that lands in it, then nothing while nothing moves
        (reduced ? frames >= 1 && frames <= 12 && after === frames : after - frames >= 8 && after - frames <= 34),
      { ...seen, frames, after, floor, tone, horizon, under, shown, bare, shot: path.basename(restFile) },
    );
    if (phone) {
      return;
    }

    const restTexture = floorTexture(rest, scale, seen, size);
    if (reduced) {
      // A walk draws the still floor again for where the hall now stands (and for the pictures it brings near), never
      // stirs it, and once it stands the floor draws nothing more
      const before = await framesNow(page);
      await page.mouse.move(700, 420);
      await page.mouse.wheel(0, 400);
      await page.waitForTimeout(1_000);
      const moved = await page.evaluate(lookAtTheFloor);
      const drawn = (await framesNow(page)) - before;
      await page.waitForTimeout(1_000);
      const later = (await framesNow(page)) - before - drawn;
      const file = await capturePng(page, path.join(dir, `${tag}-water-hall-walked.png`));
      screenshots.push(file);
      const shot = decodePng(await readFile(file));
      const lines = reflectedUnderWorks(shot, scale, moved, stillAtTheHorizon(shot, scale, moved, theme).gaps, theme);
      recordCheck(
        checks,
        `water-${tag}-hall-floor-is-drawn-again-for-a-walk-then-rests-and-is-never-stirred`,
        moved.scroll >= seen.scroll + 300 &&
          drawn >= 1 &&
          drawn <= 12 &&
          later === 0 &&
          moved.water === 'still' &&
          lines.telling >= 1 &&
          lines.reflected,
        { from: seen.scroll, to: moved.scroll, drawn, later, water: moved.water, lines, shot: path.basename(file) },
      );
      return;
    }

    await flickTheHall(page);
    const during = await page.evaluate(lookAtTheFloor);
    const movingFile = await capturePng(page, path.join(dir, `${tag}-water-hall-moving.png`));
    screenshots.push(movingFile);
    const stillStirred = await page.evaluate(() => document.querySelector('.sz-hall')?.dataset.water);
    const moving = decodePng(await readFile(movingFile));
    const movingTexture = floorTexture(moving, scale, seen, size);
    const lines = theme === 'dark' ? reflectionsUnderWorks(moving, scale, during, theme) : null;
    recordCheck(
      checks,
      `water-${tag}-hall-floor-stirs-as-the-hall-is-flicked${lines ? '-and-reflections-keep-to-their-works' : ''}`,
      during.water === 'stirred' &&
        stillStirred === 'stirred' &&
        movingTexture >= restTexture * 1.3 &&
        (lines === null || lines.aligned),
      { water: during.water, stillStirred, restTexture, movingTexture, lines, shot: path.basename(movingFile) },
    );

    // Coasted to rest, the water settles within a couple of seconds
    await page.waitForFunction(() => document.querySelector('.sz-hall')?.dataset.water === 'still', undefined, { timeout: 4_000 });
    await page.waitForTimeout(400);
    const settled = await page.evaluate(lookAtTheFloor);
    const settledFile = await capturePng(page, path.join(dir, `${tag}-water-hall-settled.png`));
    screenshots.push(settledFile);
    const calm = decodePng(await readFile(settledFile));
    const settledTexture = floorTexture(calm, scale, settled, size);
    const calmHorizon = stillAtTheHorizon(calm, scale, settled, theme);
    const calmLines = theme === 'dark' ? reflectionsUnderWorks(calm, scale, settled, theme) : null;
    const calmShown = reflectedUnderWorks(calm, scale, settled, calmHorizon.gaps, theme);
    recordCheck(
      checks,
      `water-${tag}-hall-floor-settles-once-the-hall-is-at-rest`,
      settled.scroll > seen.scroll + 200 &&
        settledTexture <= restTexture * 1.25 + 0.5 &&
        calmHorizon.still &&
        calmShown.reflected &&
        (calmLines === null || calmLines.aligned),
      {
        from: seen.scroll,
        to: settled.scroll,
        restTexture,
        settledTexture,
        horizon: calmHorizon,
        lines: calmLines,
        shown: calmShown,
        shot: path.basename(settledFile),
      },
    );
  } finally {
    if (hidden) {
      await page.cdp('Page.removeScriptToEvaluateOnNewDocument', { identifier: hidden.identifier });
    }
  }
}

/**
 * Opens the hall while one thumbnail's host refuses the floor a CORS answer. Every public picture on the page asks for
 * CORS (lib/public-image.ts), so the wall's own <img> and the floor's off-screen copy are the same request; to refuse
 * only the copy, pictures made with `new Image()` (the floor's, lib/water/reflections.ts; the wall's <img> are made by
 * React) ask for that thumbnail with a marker in its query, and every response for the marked address is held (CDP
 * Fetch) and given back without its Access-Control-* headers. Returns once the page has loaded and the held
 * responses have been answered for a while.
 */
async function openHallWithoutCorsFor(page, cfg, thumb) {
  const key = new URL(thumb).pathname.split('/').pop();
  const { identifier } = await page.cdp('Page.addScriptToEvaluateOnNewDocument', {
    source: `(() => {
      const Native = window.Image;
      window.Image = class extends Native {
        get src() { return super.src; }
        set src(value) {
          const refused = this.crossOrigin === 'anonymous' && String(value).includes(${JSON.stringify(key)});
          super.src = refused ? value + (String(value).includes('?') ? '&' : '?') + 'sz-refuse=1' : value;
        }
      };
    })()`,
  });
  await page.cdp('Fetch.enable', { patterns: [{ urlPattern: '*sz-refuse=1*', requestStage: 'Response' }] });
  await page.events();
  let loaded = false;
  const held = [];
  const navigation = page.goto(`${cfg.webUrl}/`).finally(() => {
    loaded = true;
  });
  const since = Date.now();
  try {
    while (!loaded || Date.now() - since < 4_000) {
      for (const event of await page.events()) {
        if (event.method !== 'Fetch.requestPaused') {
          continue;
        }
        const { requestId, request, responseStatusCode, responseHeaders = [] } = event.params;
        const answer = await page.cdp('Fetch.getResponseBody', { requestId });
        await page.cdp('Fetch.fulfillRequest', {
          requestId,
          responseCode: responseStatusCode,
          responseHeaders: responseHeaders.filter((header) => !/^access-control-/i.test(header.name)),
          body: answer.base64Encoded ? answer.body : Buffer.from(answer.body).toString('base64'),
        });
        held.push({ cors: Object.keys(request.headers ?? {}).some((name) => name.toLowerCase() === 'origin') });
      }
      await page.waitForTimeout(30);
    }
    await navigation;
  } finally {
    await page.cdp('Fetch.disable');
    await page.cdp('Page.removeScriptToEvaluateOnNewDocument', { identifier });
  }
  return held;
}

/** In the page: which works hang a plain reflection, and whether every work's own picture is whole. */
function lookAtTheFallback() {
  const horizonY = innerHeight - parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--horizon'));
  return {
    renderer: document.querySelector('.sz-water[data-kind="floor"] canvas')?.dataset.renderer ?? null,
    mirrors: [...document.querySelectorAll('.sz-work-mirror')].map((mirror) => ({
      of: mirror.closest('.sz-work')?.dataset.reflect ?? null,
      top: mirror.getBoundingClientRect().top - horizonY,
      shown: getComputedStyle(mirror).display !== 'none',
      img: mirror.querySelector('img')?.crossOrigin ?? null,
    })),
    // A picture still waiting on lazy loading off screen is not broken; one that finished loading with no pixels is
    prints: [...document.querySelectorAll('.sz-work .sz-print img')].map((img) => {
      const box = img.getBoundingClientRect();
      return {
        onScreen: box.right > 0 && box.left < innerWidth && box.width > 0,
        whole: img.complete && img.naturalWidth > 0,
        broken: img.complete && img.naturalWidth === 0,
        cors: img.crossOrigin,
      };
    }),
  };
}

/**
 * A bucket whose CORS rule leaves out this site keeps a work's thumbnail from the GPU (2026-12-20, found on a local
 * site against the public R2 bucket): that one work hangs a plain CSS reflection instead, and every other work keeps
 * the floor's own. With CORS, no work hangs one (no work is reflected twice). Either way each work has exactly one
 * reflection right under it, and no work's own picture is broken.
 */
async function checkReflectionWithoutCors(ctx) {
  const { page, cfg, checks, screenshots, dir } = ctx;
  await setViewport(page, DESK);
  await openWall(page, cfg, 'hall', { theme: 'dark' });
  await page.waitForFunction(() => document.querySelector('.sz-water[data-kind="floor"] canvas')?.dataset.renderer !== undefined, undefined, { timeout: 10_000 });
  await page.waitForTimeout(1_800);
  const withCors = await page.evaluate(lookAtTheFallback);
  const seen = await page.evaluate(lookAtTheFloor);
  const corsFile = await capturePng(page, path.join(dir, 'desktop-1440-dark-water-hall-with-cors.png'));
  screenshots.push(corsFile);
  const corsShot = decodePng(await readFile(corsFile));
  const corsLines = reflectionsUnderWorks(corsShot, corsShot.width / DESK.width, seen, 'dark');

  const thumb = await page.evaluate(() => document.querySelector('.sz-work')?.dataset.reflect);
  const held = await openHallWithoutCorsFor(page, cfg, thumb);
  await page.waitForFunction(() => document.querySelectorAll('.sz-work-mirror').length > 0, undefined, { timeout: 5_000 });
  await page.waitForTimeout(1_200);
  const without = await page.evaluate(lookAtTheFallback);
  const after = await page.evaluate(lookAtTheFloor);
  const file = await capturePng(page, path.join(dir, 'desktop-1440-dark-water-hall-one-host-without-cors.png'));
  screenshots.push(file);
  const shot = decodePng(await readFile(file));
  const lines = reflectionsUnderWorks(shot, shot.width / DESK.width, after, 'dark');
  recordCheck(
    checks,
    'water-desktop-1440-dark-hall-hangs-a-plain-reflection-only-for-a-work-its-host-refuses-cors',
    ['webgpu', 'webgl2'].includes(withCors.renderer) &&
      withCors.mirrors.length === 0 &&
      corsLines.aligned &&
      held.some((one) => one.cors) &&
      without.renderer === withCors.renderer &&
      without.mirrors.length === 1 &&
      without.mirrors[0].of === thumb &&
      without.mirrors[0].shown &&
      without.mirrors[0].img === null &&
      Math.abs(without.mirrors[0].top) <= 2 &&
      without.prints.filter((print) => print.onScreen).length >= 2 &&
      // The wall's own pictures still ask for CORS (lib/public-image.ts) and are whole; only the fallback's does not
      without.prints.every((print) => !print.broken && print.cors === 'anonymous' && (print.whole || !print.onScreen)) &&
      lines.aligned &&
      lines.pairs.length >= 2,
    {
      thumb,
      held,
      withCors: { renderer: withCors.renderer, mirrors: withCors.mirrors },
      corsLines,
      without: { ...without, prints: without.prints.filter((print) => print.onScreen || print.broken) },
      lines,
      shots: [path.basename(corsFile), path.basename(file)],
    },
  );
}

/** The hall's floor in both themes and both GPU languages, on a phone, and with reduced motion. */
export async function checkHallFloors(ctx) {
  const { page } = ctx;
  const { identifier } = await page.cdp('Page.addScriptToEvaluateOnNewDocument', { source: COUNT_FRAMES });
  try {
    await checkHallFloor(ctx, DESK, 'dark');
    await checkHallFloor(ctx, DESK, 'light');
    await checkHallFloor(ctx, DESK, 'dark', { webgl2: true });
    await checkHallFloor(ctx, PHONE, 'light');
    await checkHallFloor(ctx, DESK, 'light', { reduced: true });
    await checkReflectionWithoutCors(ctx);
  } finally {
    await page.cdp('Emulation.setEmulatedMedia', { features: [SYSTEM('light')] });
    await page.evaluate(({ key }) => localStorage.setItem(key, 'wall'), { key: VIEW });
    await page.cdp('Page.removeScriptToEvaluateOnNewDocument', { identifier });
    await setViewport(page, DESK);
  }
}
