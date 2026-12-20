import path from 'node:path';

/** Where the picture on show, the ones peeking in, the words and the name and close are, and how each looks. */
export const readStrip = (page) =>
  page.evaluate(() => {
    const root = document.querySelector('[data-lightbox-mode]');
    const box = (el) => {
      if (!el) {
        return null;
      }
      const r = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      return {
        left: r.left,
        top: r.top,
        right: r.right,
        bottom: r.bottom,
        shown: style.visibility === 'visible' && Number(style.opacity) > 0,
      };
    };
    const plate = (side) => {
      const el = root.querySelector(`[data-plate][data-side="${side}"]`);
      const shade = el?.querySelector('.sz-shade');
      return (
        el && {
          ...box(el),
          id: el.dataset.plate,
          opacity: Number(getComputedStyle(el).opacity),
          shade: shade ? Number(getComputedStyle(shade).opacity) : null,
        }
      );
    };
    const words = root.querySelector('[data-testid="lightbox-words"]');
    return {
      // Without the room the page keeps for its scrollbar, which nothing can cover
      screen: [root.clientWidth, window.innerHeight],
      water: root.dataset.water,
      open: root.dataset.words,
      shown: plate(0),
      before: plate(-1),
      after: plate(1),
      words: words && { ...box(words), beside: words.dataset.beside === 'true', state: words.dataset.shown },
      title: words?.querySelector('[data-testid="lightbox-title"]')?.textContent ?? null,
      count: words?.querySelector('[data-testid="lightbox-count"]')?.textContent ?? '',
      brand: box(root.querySelector('[data-testid="lightbox-brand"]')),
      close: box(root.querySelector('[data-testid="lightbox-back-btn"]')),
      focus: document.activeElement?.dataset.testid ?? null,
      ring: root.querySelector(':focus-visible') !== null,
    };
  });

/**
 * Everything wrong with a settled public viewer, one line each. The picture on show is whole on screen and in colour.
 * Its words keep their own room whether they show or not: beside the picture (the two centred together) or in a row
 * under it, never over the picture, the slices or the screen's edge, and only shown when asked for. The pictures
 * before and after, where the wall has them, show exactly `peek` at the screen's edges in blue and white. The name and
 * the close stand in the top corners, clear of the picture.
 */
export function stripProblems(strip, { peek, before, after, title, open = false }) {
  const problems = [];
  const [width, height] = strip.screen;
  const { shown, words } = strip;
  const near = (a, b) => Math.abs(a - b) <= 1;
  const overlap = (a, b) =>
    a && b && a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
  const onScreen = (r) => r.left >= -1 && r.top >= -1 && r.right <= width + 1 && r.bottom <= height + 1;
  if (!onScreen(shown)) {
    problems.push('picture on show runs off the screen');
  }
  if (shown.opacity !== 1 || shown.shade !== 0) {
    problems.push('picture on show is not in colour');
  }
  if (!words) {
    problems.push('words are missing');
  } else {
    if (overlap(words, shown) || !onScreen(words)) {
      problems.push('words are over the picture or off the screen');
    }
    const middle = words.beside ? shown.left + words.right : shown.left + shown.right;
    if (!near(middle, width)) {
      problems.push(`picture${words.beside ? ' and words' : ''} not centred (${Math.round(middle)} vs ${width})`);
    }
    if (words.beside ? words.right - words.left < 280 : words.top < shown.bottom - 1) {
      problems.push('words are squeezed or not under the picture');
    }
    if (words.shown !== open || strip.open !== String(open)) {
      problems.push(`words are ${words.shown ? 'showing' : 'hidden'} but should be ${open ? 'open' : 'closed'}`);
    }
    if (open && title !== undefined && (strip.title ?? null) !== title) {
      problems.push(`words say title ${strip.title}`);
    }
  }
  for (const [name, plate, expected] of [
    ['before', strip.before, before],
    ['after', strip.after, after],
  ]) {
    if (!expected) {
      if (plate) {
        problems.push(`${name}: a picture hangs past the end of the wall`);
      }
      continue;
    }
    if (!plate) {
      problems.push(`${name}: missing`);
      continue;
    }
    const slice = name === 'before' ? plate.right : width - plate.left;
    if (!near(slice, peek) || !(name === 'before' ? plate.left < 0 : plate.right > width)) {
      problems.push(`${name}: shows ${Math.round(slice)}px instead of a ${peek}px slice`);
    }
    if (!(plate.opacity > 0 && plate.opacity < 1 && plate.shade === 1)) {
      problems.push(`${name}: not blue and white (opacity ${plate.opacity}, shade ${plate.shade})`);
    }
    if (overlap(plate, shown) || overlap(plate, words)) {
      problems.push(`${name}: overlaps the picture on show or its words`);
    }
  }
  for (const [name, mark] of [
    ['name', strip.brand],
    ['close', strip.close],
  ]) {
    if (!mark?.shown || overlap(mark, shown) || !onScreen(mark)) {
      problems.push(`${name} is missing, off the screen or over the picture`);
    }
  }
  return problems;
}

/**
 * Presses I and follows the picture and the words frame by frame until they rest: the picture never moves, and the
 * words come in (or leave) over several frames, rising out of a blur line by line rather than all at once.
 */
async function followWords(page) {
  await page.evaluate(() => {
    const frames = [];
    const startedAt = performance.now();
    window.__SHIZUKU_WORDS_FRAMES__ = { frames, done: false };
    const tick = () => {
      const root = document.querySelector('[data-lightbox-mode]');
      const { left, top, width } = root.querySelector('[data-plate][data-side="0"]').getBoundingClientRect();
      const lines = [...root.querySelectorAll('[data-testid="lightbox-words"] > *')].map((line) => {
        const style = getComputedStyle(line);
        return { opacity: Number(style.opacity), filter: style.filter, transform: style.transform };
      });
      frames.push({ open: root.dataset.words, left, top, width, lines });
      if (performance.now() - startedAt < 1200) {
        requestAnimationFrame(tick);
      } else {
        window.__SHIZUKU_WORDS_FRAMES__.done = true;
      }
    };
    requestAnimationFrame(tick);
  });
  await page.waitForFunction(() => window.__SHIZUKU_WORDS_FRAMES__.frames.length >= 3, undefined, { timeout: 2_000 });
  await page.keyboard.press('i');
  await page.waitForFunction(() => window.__SHIZUKU_WORDS_FRAMES__.done, undefined, { timeout: 5_000 });
  return page.evaluate(() => {
    const { frames } = window.__SHIZUKU_WORDS_FRAMES__;
    const first = frames[0];
    const end = frames.at(-1);
    const blurred = (f) => /blur\((?!0px)/.test(f);
    const between = frames.filter((f) => f.lines.some((l) => l.opacity > 0.05 && l.opacity < 0.95));
    return {
      open: end.open,
      frameCount: frames.length,
      // The picture, in every frame, against where it was before I was pressed
      pictureMoved: Math.max(
        ...frames.map((f) => Math.max(Math.abs(f.left - first.left), Math.abs(f.top - first.top), Math.abs(f.width - first.width))),
      ),
      inBetweenFrames: between.length,
      blurredFrames: frames.filter((f) => f.lines.some((l) => blurred(l.filter))).length,
      // Coming in, the last line is still on its way after the first has arrived
      staggered: frames.some((f) => f.lines.length > 1 && f.lines[0].opacity > 0.9 && f.lines.at(-1).opacity < 0.5),
      endsRested: end.lines.every((l) => l.filter === 'none' && (l.transform === 'none' || l.transform === 'matrix(1, 0, 0, 1, 0, 0)')),
      endOpacity: end.lines.map((l) => l.opacity),
    };
  });
}

const wordsJumps = (moves) =>
  moves.flatMap((move) => {
    const entering = move.open === 'true';
    const ok =
      move.pictureMoved <= 0.5 &&
      move.inBetweenFrames >= 3 &&
      move.endsRested &&
      (entering ? move.blurredFrames >= 3 && move.staggered && move.endOpacity.every((o) => o === 1) : true);
    return ok ? [] : [`words ${entering ? 'coming in' : 'leaving'}: ${JSON.stringify(move)}`];
  });

/**
 * A 9:1 panorama, a 1:6 screenshot and a phone screenshot, with the words closed, open and closed again: each picture
 * stands whole with its words in a room of their own, and showing or hiding them moves nothing.
 */
export async function checkExtremeShapes({ page, cfg, checks, screenshots, helpers }, screen, peek) {
  const { capturePng, recordCheck, waitForPageSettled } = helpers;
  const { seed, evidenceDir } = cfg;
  const order = await page.evaluate(() =>
    [...document.querySelectorAll('[data-testid="public-masonry"] [data-masonry-item]')].map(
      (el) => el.dataset.masonryItem,
    ),
  );
  const shapes = [];
  for (const [shape, id, title] of [
    ['panorama', seed.panoramaMediaId, 'Harbour Panorama'],
    ['tall', seed.tallMediaId, 'Long Chat Screenshot'],
    ['phone-shot', seed.phoneShotMediaId, 'Phone Screenshot'],
  ]) {
    // On the wall a 9:1 tile is hardly taller than its copy button, so open it without the mouse
    await page.evaluate((selector) => {
      const tile = document.querySelector(selector);
      tile.scrollIntoView({ block: 'center', behavior: 'instant' });
      tile.click();
    }, `[data-testid="media-tile-${id}"]`);
    await page.waitForSelector('[data-testid="media-lightbox"]', { state: 'visible', timeout: 5_000 });
    await waitForPageSettled(page, { requireImages: true, selector: '[data-testid="lightbox-display-image"]' });
    const expected = { peek, title, before: order.indexOf(id) > 0, after: order.indexOf(id) < order.length - 1 };
    const strip = await readStrip(page);
    screenshots.push(await capturePng(page, path.join(evidenceDir, `${screen}-lightbox-${shape}.png`)));
    const opening = await followWords(page);
    const labelled = await readStrip(page);
    screenshots.push(await capturePng(page, path.join(evidenceDir, `${screen}-lightbox-${shape}-words.png`)));
    const closing = await followWords(page);
    const restored = await readStrip(page);
    await page.press('body', 'Escape');
    await page.waitForFunction(() => !document.querySelector('[data-testid="media-lightbox"]'), {}, { timeout: 5_000 });
    await page.waitForTimeout(300);
    shapes.push({
      shape,
      problems: [
        ...stripProblems(strip, expected),
        ...stripProblems(labelled, { ...expected, open: true }).map((p) => `words open: ${p}`),
        ...stripProblems(restored, expected).map((p) => `words closed again: ${p}`),
      ],
      jumps: wordsJumps([opening, closing]),
      opening,
      closing,
      strip,
      labelled,
    });
  }
  await page.evaluate(() => window.scrollTo(0, 0));
  recordCheck(
    checks,
    `${screen}-lightbox-words-keep-their-room-for-any-shape`,
    shapes.every(({ problems }) => problems.length === 0),
    { order, shapes: shapes.map(({ shape, problems, strip, labelled }) => ({ shape, problems, strip, labelled })) },
  );
  recordCheck(
    checks,
    `${screen}-lightbox-words-come-in-without-moving-the-picture`,
    shapes.every(({ jumps }) => jumps.length === 0),
    { shapes: shapes.map(({ shape, jumps, opening, closing }) => ({ shape, jumps, opening, closing })) },
  );
}
