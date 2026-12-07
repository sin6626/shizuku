import path from 'node:path';

/** Where the picture on show, the ones peeking in, the wall label and the details are, and how each looks. */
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
    const sign = root.querySelector('[data-testid="lightbox-wall-label"]');
    return {
      // Without the room the page keeps for its scrollbar, which nothing can cover
      screen: [root.clientWidth, window.innerHeight],
      info: root.dataset.info,
      shown: plate(0),
      before: plate(-1),
      after: plate(1),
      sign: box(sign),
      signTitle: sign?.querySelector(':scope > span')?.textContent ?? null,
      titleBox: box(sign?.querySelector(':scope > span')),
      countBox: box(sign?.querySelector('[data-testid="lightbox-count"]')),
      signControls: ['lightbox-info-toggle', 'lightbox-copy-image-btn', 'lightbox-back-btn'].filter((id) =>
        sign?.querySelector(`[data-testid="${id}"]`),
      ).length,
      count: sign?.querySelector('[data-testid="lightbox-count"]')?.textContent ?? '',
      details: box(root.querySelector('[data-testid="lightbox-inspector"]')),
      focus: document.activeElement?.dataset.testid ?? null,
      ring: root.querySelector(':focus-visible') !== null,
    };
  });

/**
 * Everything wrong with a settled viewer, one line each: the picture on show must be centred (with the details closed)
 * and in colour. Its wall label takes a small bottom-left corner of it, or, when the picture is too low or too narrow
 * to give one up, hangs on the wall just under it, still on screen. The pictures before and after, where the wall has
 * them, show exactly `peek` at the screen's edges in blue and white, and nothing overlaps anything else.
 */
export function stripProblems(strip, { peek, before, after, title, labelled = false }) {
  const problems = [];
  const [width, height] = strip.screen;
  const { shown, sign, details } = strip;
  const near = (a, b) => Math.abs(a - b) <= 1;
  const overlap = (a, b) =>
    a && b && a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
  if (!labelled && !(near(shown.left + shown.right, width) && near(shown.top + shown.bottom, height))) {
    problems.push('picture on show is not centred');
  }
  if (shown.opacity !== 1 || shown.shade !== 0) {
    problems.push('picture on show is not in colour');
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
    if (overlap(plate, shown) || overlap(plate, sign) || (details?.shown && overlap(plate, details))) {
      problems.push(`${name}: overlaps the picture on show or its words`);
    }
  }
  const tall = (r) => r.bottom - r.top;
  const below = sign && near(sign.top, shown.bottom);
  if (
    !sign ||
    !near(sign.left, shown.left) ||
    (below
      ? sign.bottom > height || sign.right > width - peek
      : !near(sign.bottom, shown.bottom) || sign.right > shown.right || tall(sign) * 3 > tall(shown) + 1)
  ) {
    problems.push('wall label is neither a small bottom-left corner of the picture nor hung just under it');
  }
  const { titleBox, countBox } = strip;
  if (titleBox && (titleBox.right - titleBox.left < 40 || overlap(titleBox, countBox))) {
    problems.push('wall label title is squeezed');
  }
  if (strip.signControls !== 3 || (!labelled && title !== undefined && strip.signTitle !== title)) {
    problems.push(`wall label holds ${strip.signControls} controls and title ${strip.signTitle}`);
  }
  if (labelled ? !details?.shown || overlap(details, shown) || overlap(details, sign) : details?.shown) {
    problems.push(`details are ${labelled ? 'missing or in the way' : 'open'}`);
  }
  return problems;
}

/**
 * A 9:1 panorama and a 1:6 screenshot, with the details closed and open: the wall label fits each without covering
 * it, and a picture too narrow for its title leaves the title to the details.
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
    ['tall', seed.tallMediaId, null],
  ]) {
    // On the wall a 9:1 tile is hardly taller than its own label and its copy button, so open it without the mouse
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
    await page.press('body', 'i');
    await page.waitForTimeout(520);
    const labelled = await readStrip(page);
    screenshots.push(await capturePng(page, path.join(evidenceDir, `${screen}-lightbox-${shape}-info.png`)));
    await page.press('body', 'Escape');
    await page.waitForFunction(() => !document.querySelector('[data-testid="media-lightbox"]'), {}, { timeout: 5_000 });
    await page.waitForTimeout(300);
    shapes.push({
      shape,
      problems: [
        ...stripProblems(strip, expected),
        ...stripProblems(labelled, { ...expected, labelled: true }).map((p) => `details open: ${p}`),
      ],
      strip,
      labelled,
    });
  }
  await page.evaluate(() => window.scrollTo(0, 0));
  recordCheck(
    checks,
    `${screen}-lightbox-wall-label-fits-any-shape`,
    shapes.every(({ problems }) => problems.length === 0),
    { order, shapes },
  );
}
