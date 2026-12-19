import path from 'node:path';

const MODES = [
  { key: 'hall', label: 'B porcelain hall' },
  { key: 'index', label: 'C contact sheet' },
  { key: 'wall', label: 'A blue-and-white rows' },
];

/** Starts a fresh log of the presses and clicks that reach the window, for whatHeldTheClick. */
function logPresses(page) {
  return page.evaluate(() => {
    window.__presses = [];
    if (window.__pressLog) {
      return;
    }
    window.__pressLog = true;
    for (const type of ['pointerdown', 'pointerup', 'click']) {
      window.addEventListener(type, (e) => {
        const at = `${Math.round(e.clientX)},${Math.round(e.clientY)}`;
        const on = e.target?.getAttribute?.('data-testid') ?? e.target?.tagName;
        window.__presses?.push(`${type}@${at} ${on}${e.defaultPrevented ? ' prevented' : ''}`);
      });
    }
  });
}

/** When a click does not land, say what was under it and what held the page. */
function whatHeldTheClick(page, selector) {
  return page.evaluate((sel) => {
    const el = document.querySelector(sel);
    const r = el?.getBoundingClientRect();
    const hit = r ? document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) : null;
    return {
      found: Boolean(el),
      box: r ? [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)] : null,
      hit: hit ? `${hit.tagName.toLowerCase()}.${String(hit.className).slice(0, 60)} ${hit.getAttribute('data-testid') ?? ''}` : null,
      inert: [...document.querySelectorAll('[inert]')].map((n) => n.getAttribute('data-testid') ?? n.className).slice(0, 4),
      turn: document.documentElement.dataset.turn ?? null,
      transitions: document.getAnimations().filter((a) => String(a.effect?.pseudoElement ?? '').includes('view-transition')).length,
      path: location.pathname,
      lightbox: Boolean(document.querySelector('[data-testid="media-lightbox"]')),
      popups: document.querySelectorAll('[role="menu"], [role="dialog"]').length,
      expanded: el?.getAttribute('aria-expanded') ?? null,
      active: document.activeElement?.getAttribute('data-testid') ?? document.activeElement?.tagName ?? null,
      bodyPointer: getComputedStyle(document.body).pointerEvents,
      scrollY: Math.round(scrollY),
      matches: document.querySelectorAll(sel).length,
      disabled: el ? [el.disabled ?? null, el.getAttribute('data-disabled'), el.getAttribute('aria-disabled')] : null,
      view: document.querySelector('.sz-page')?.dataset.view ?? null,
      width: innerWidth,
      // What reached the window since logPresses: none means the click never came; no click means it was swallowed
      presses: window.__presses?.slice(0, 8) ?? null,
    };
  }, selector);
}

async function waitOrExplain(page, selector, clicked, timeout) {
  try {
    await page.waitForSelector(selector, { state: 'visible', timeout });
  } catch (err) {
    const held = await whatHeldTheClick(page, clicked);
    throw new Error(`${selector} did not appear after clicking ${clicked}: ${JSON.stringify(held)}`, { cause: err });
  }
}

async function chooseMode(page, mode, mobile) {
  if (mobile) {
    // Phones: one icon opens a small menu of the three ways to hang the wall
    await logPresses(page);
    await page.click('[data-testid="view-mode-select"]', { label: 'open the hanging menu' });
    await waitOrExplain(page, `[data-testid="view-mode-option-${mode}"]`, '[data-testid="view-mode-select"]', 3_000);
    await page.click(`[data-testid="view-mode-option-${mode}"]`, { label: `hang the wall as ${mode}` });
  } else {
    await page.click(`[data-testid="view-mode-${mode}"]`, { label: `hang the wall as ${mode}` });
  }
}

/** Where the hall stands, and how far the work nearest the middle is from it. */
function hallStance(page) {
  return page.evaluate(() => {
    const hall = document.querySelector('section[data-view="hall"]');
    const middle = hall.scrollLeft + hall.clientWidth / 2;
    const off = Math.min(
      ...[...hall.querySelectorAll('.sz-work')].map((w) => Math.abs(w.offsetLeft + w.offsetWidth / 2 - middle)),
    );
    return { left: Math.round(hall.scrollLeft), off: Math.round(off), open: Boolean(document.querySelector('[data-testid="media-lightbox"]')) };
  });
}

/**
 * With a mouse the hall walks three ways: → steps one work into the middle, a vertical wheel glides sideways,
 * and a press-and-drag carries the wall and lets it come to rest on a work without opening it. ← steps back.
 */
async function checkHallWalk(page, checks, recordCheck) {
  const settle = () => page.waitForTimeout(1_100);
  const start = await hallStance(page);
  await page.press('body', 'ArrowRight');
  await settle();
  const key = await hallStance(page);
  const box = await page.evaluate(() => {
    const r = document.querySelector('section[data-view="hall"]').getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  });
  await page.mouse.move(box.x, box.y);
  await page.mouse.wheel(0, 300, { label: 'wheel along the hall' });
  await settle();
  const wheel = await hallStance(page);
  await page.mouse.move(box.x + 200, box.y);
  await page.mouse.down();
  for (let i = 1; i <= 8; i += 1) {
    await page.mouse.move(box.x + 200 - i * 50, box.y);
  }
  await page.mouse.up();
  await settle();
  const drag = await hallStance(page);
  await page.press('body', 'ArrowLeft');
  await settle();
  const back = await hallStance(page);
  recordCheck(
    checks,
    'desktop-1440-view-hall-walks-by-key-wheel-and-drag',
    key.left > start.left && key.off <= 2 &&
      wheel.left > key.left &&
      drag.left > wheel.left && drag.off <= 2 && !drag.open &&
      back.left < drag.left && back.off <= 2,
    { start, key, wheel, drag, back },
  );
  await page.evaluate(() => {
    document.querySelector('section[data-view="hall"]').scrollLeft = 0;
  });
  await page.waitForTimeout(300);
}

/**
 * The index is a contact sheet: every print keeps its picture's shape, only the one on show is in colour, and
 * pointing at another print puts that one on the plate.
 */
async function checkIndexSheet(page, checks, recordCheck) {
  const look = () =>
    page.evaluate(async () => {
      const { items } = await (await fetch('/api/v1/public/wall')).json();
      const ratio = Object.fromEntries(items.map((m) => [m.id, m.width / m.height]));
      const prints = [...document.querySelectorAll('.sz-contact > a')].map((a) => {
        const r = a.getBoundingClientRect();
        return {
          id: a.dataset.indexId,
          off: Math.abs(r.width / r.height / ratio[a.dataset.indexId] - 1),
          colour: Number(getComputedStyle(a.querySelector('.sz-color')).opacity) > 0.5,
        };
      });
      return {
        prints: prints.length,
        worstShape: Math.max(...prints.map((p) => p.off)),
        inColour: prints.filter((p) => p.colour).map((p) => p.id),
        onPlate: document.querySelector('[data-testid="index-preview"]')?.dataset.flipId ?? null,
        caption: document.querySelector('[data-testid="index-caption"]')?.textContent ?? null,
        // The wall develops slowly (900ms); on the sheet a print must keep up with a sweeping pointer
        develop: getComputedStyle(document.querySelector('.sz-contact .sz-color')).transitionDuration,
        table: (() => {
          const plate = document.querySelector('.sz-plate');
          const print = document.querySelector('[data-testid="index-preview"]');
          const marks = getComputedStyle(print, '::after');
          return {
            paper: getComputedStyle(plate).backgroundColor === getComputedStyle(document.body).backgroundColor,
            marks: (marks.backgroundImage.match(/linear-gradient/g) ?? []).length,
            reach: parseFloat(marks.top),
            captionGap: Math.round(
              document.querySelector('[data-testid="index-caption"]').getBoundingClientRect().top - print.getBoundingClientRect().bottom,
            ),
          };
        })(),
      };
    });
  await page.mouse.move(1000, 500);
  await page.waitForTimeout(400);
  const rest = await look();
  const other = await page.evaluate(() => document.querySelectorAll('.sz-contact > a')[2]?.dataset.indexId);
  await page.hover(`[data-index-id="${other}"]`, { label: 'point at another print on the sheet' });
  await page.waitForTimeout(500);
  const pointed = await look();
  await page.mouse.move(1000, 500);
  recordCheck(
    checks,
    'desktop-1440-view-index-sheet-uncropped-and-only-the-one-on-show-in-colour',
    rest.prints > 3 &&
      rest.worstShape < 0.03 &&
      rest.inColour.length === 1 && rest.inColour[0] === rest.onPlate &&
      pointed.onPlate === other && pointed.inColour.length === 1 && pointed.inColour[0] === other &&
      /\d+ × \d+/.test(pointed.caption ?? '') &&
      rest.develop.split(',')[0].trim() === '0.22s' &&
      rest.table.paper && rest.table.marks === 8 && rest.table.reach < 0 && rest.table.captionGap > -rest.table.reach,
    { other, rest, pointed },
  );
}

/**
 * The public wall hangs three ways. For each: it shows every public picture, survives a reload,
 * opens a picture and gives focus back, and never scrolls the page sideways.
 */
/**
 * In the hall a collection's name is the first thing hung: it stands whole in its own room, in the display voice, and
 * the first work hangs after it, never over its last character (1440×900 once cut 「究」 of 「蓝白研究」 in half).
 */
async function checkHallLeadClear(page, cfg, checks, screenshots, helpers, prefix) {
  const { webUrl, evidenceDir, seed } = cfg;
  const was = await page.evaluate(() => localStorage.getItem('shizuku:view'));
  await page.evaluate(() => localStorage.setItem('shizuku:view', 'hall'));
  const leads = [];
  const labels = [];
  for (const slug of seed.publicCollectionSlugs) {
    await page.goto(`${webUrl}/c/${slug}`);
    await page.waitForSelector('.sz-hall .sz-lead h1', { state: 'visible', timeout: 10_000 });
    await page.waitForSelector('.sz-hall .sz-work', { state: 'visible', timeout: 10_000 });
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(600);
    leads.push(
      await page.evaluate(() => {
        const h1 = document.querySelector('.sz-hall .sz-lead h1');
        const range = document.createRange();
        range.selectNodeContents(h1);
        const text = range.getBoundingClientRect();
        const lead = h1.parentElement.getBoundingClientRect();
        const work = document.querySelector('.sz-hall .sz-work').getBoundingClientRect();
        const style = getComputedStyle(h1);
        const bar = document.querySelector('.sz-top').getBoundingClientRect().bottom;
        const horizon = window.innerHeight - parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--horizon'));
        return {
          inRoom: lead.top >= bar + 16 && lead.bottom <= horizon - 16,
          name: h1.textContent,
          size: parseFloat(style.fontSize),
          lines: Math.round(text.height / parseFloat(style.lineHeight)),
          textRight: Math.round(text.right),
          leadRight: Math.round(lead.right),
          workLeft: Math.round(work.left),
          spills: h1.scrollWidth > h1.clientWidth + 1,
          voice: style.fontFamily.includes('LXGW WenKai Screen') && document.fonts.check(`${style.fontSize} "LXGW WenKai Screen"`, h1.textContent),
        };
      }),
    );
    // Each work in full view wears its label under it, inside its own width and above the hairline horizon (a phone
    // first walks to the first work, which starts past the right edge behind the name)
    await page.evaluate(() => document.querySelector('.sz-hall .sz-work').scrollIntoView({ inline: 'center', block: 'nearest' }));
    await page.waitForTimeout(500);
    labels.push(
      ...(await page.evaluate(() => {
        const horizon = window.innerHeight - parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--horizon'));
        return [...document.querySelectorAll('.sz-hall .sz-work')]
          .filter((work) => {
            const r = work.getBoundingClientRect();
            return r.left >= 0 && r.right <= window.innerWidth;
          })
          .map((work) => {
            const r = work.getBoundingClientRect();
            const label = work.querySelector('figcaption').getBoundingClientRect();
            return {
              number: work.querySelector('figcaption .sz-no [aria-hidden]')?.textContent ?? '',
              gap: Math.round(label.top - r.bottom),
              inside: label.left >= r.left - 0.5 && label.right <= r.right + 0.5,
              aboveHorizon: label.bottom < horizon,
              shadows: getComputedStyle(work.querySelector('.sz-print')).boxShadow.split('px,').length,
            };
          });
      })),
    );
    await page.evaluate(() => document.querySelector('.sz-hall').scrollTo(0, 0));
    await page.waitForTimeout(400);
  }
  screenshots.push(await helpers.capturePng(page, path.join(evidenceDir, `${prefix}-hall-lead-clear-of-the-first-work.png`)));
  await page.evaluate((view) => (view ? localStorage.setItem('shizuku:view', view) : localStorage.removeItem('shizuku:view')), was);
  await page.goto(`${webUrl}/`);
  await page.waitForSelector('[data-testid="public-masonry"]', { state: 'visible', timeout: 10_000 });
  helpers.recordCheck(
    checks,
    `${prefix}-view-hall-lead-stands-clear-of-the-first-work`,
    leads.length > 0 &&
      leads.every((l) => l.voice && !l.spills && l.inRoom && l.textRight <= l.leadRight + 1 && l.textRight < l.workLeft),
    { leads },
  );
  helpers.recordCheck(
    checks,
    `${prefix}-view-hall-labels-hang-under-each-work-above-the-horizon`,
    labels.length > 0 &&
      labels.every((l) => /^№ \d{3}$/.test(l.number) && l.gap >= 8 && l.inside && l.aboveHorizon && l.shadows === 1),
    { labels },
  );
}

/** Fakes a wall with no public collections, so it opens with its masthead. */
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

/** Where a block stands in the hall's room: at least 16px under the bar and 16px over the hairline horizon. */
function standing(page, selector) {
  return page.evaluate((sel) => {
    const r = document.querySelector(sel).getBoundingClientRect();
    const bar = document.querySelector('.sz-top').getBoundingClientRect().bottom;
    const horizon = window.innerHeight - parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--horizon'));
    return {
      top: Math.round(r.top - bar),
      bottom: Math.round(horizon - r.bottom),
      inView: r.left >= 0 && r.right <= window.innerWidth,
      scrollLeft: Math.round(document.querySelector('.sz-hall').scrollLeft),
    };
  }, selector);
}

/**
 * Without collections the hall opens straight onto its first work, hung where the wall begins (12vw in on a desk, the
 * wall's own 16px on a phone) with its two-line label under it, and ends on the last page; nothing is flush against the
 * bar and every label stays above the horizon (a phone once put the opening and the end flush under the bar).
 */
async function checkHallOpensAndEnds(page, cfg, checks, screenshots, helpers, prefix) {
  const { webUrl, evidenceDir } = cfg;
  const { identifier } = await page.cdp('Page.addScriptToEvaluateOnNewDocument', { source: NO_COLLECTIONS });
  try {
    await page.evaluate(() => localStorage.setItem('shizuku:view', 'hall'));
    await page.goto(`${webUrl}/`);
    await page.waitForSelector('.sz-hall .sz-work', { state: 'visible', timeout: 10_000 });
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(600);
    const opening = await page.evaluate(() => {
      const hall = document.querySelector('.sz-hall');
      const first = hall.firstElementChild;
      const print = first.querySelector('.sz-print').getBoundingClientRect();
      const label = first.querySelector('figcaption');
      const bar = document.querySelector('.sz-top').getBoundingClientRect().bottom;
      const horizon = window.innerHeight - parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--horizon'));
      return {
        firstIsAWork: first.classList.contains('sz-work'),
        left: Math.round(print.left),
        wantLeft: window.innerWidth < 700 ? 16 : Math.round(window.innerWidth * 0.12),
        top: Math.round(print.top - bar),
        labelLines: label ? [...label.children].filter((line) => line.getBoundingClientRect().height > 0).length : 0,
        labelNo: label?.querySelector('.sz-no [aria-hidden]')?.textContent ?? '',
        bottom: Math.round(horizon - label.getBoundingClientRect().bottom),
        inView: print.left >= 0 && print.right <= window.innerWidth,
        scrollLeft: Math.round(hall.scrollLeft),
        masthead: document.querySelector('.sz-masthead') !== null,
      };
    });
    screenshots.push(await helpers.capturePng(page, path.join(evidenceDir, `${prefix}-hall-opening-without-collections.png`)));
    for (let i = 0; i < 30 && !(await page.evaluate(() => Boolean(document.querySelector('.sz-hall .sz-colophon-label')))); i += 1) {
      await page.evaluate(() => document.querySelector('.sz-hall').scrollTo(document.querySelector('.sz-hall').scrollWidth, 0));
      await page.waitForTimeout(300);
    }
    await page.evaluate(() => document.querySelector('.sz-hall').scrollTo(document.querySelector('.sz-hall').scrollWidth, 0));
    await page.waitForTimeout(700);
    const ending = await standing(page, '.sz-hall .sz-colophon-label');
    screenshots.push(await helpers.capturePng(page, path.join(evidenceDir, `${prefix}-hall-last-page.png`)));
    helpers.recordCheck(
      checks,
      `${prefix}-view-hall-opens-on-its-first-work-and-ends-between-the-bar-and-the-horizon`,
      opening.scrollLeft === 0 && opening.firstIsAWork && !opening.masthead && Math.abs(opening.left - opening.wantLeft) <= 2 &&
        opening.inView && opening.top >= 16 && opening.bottom >= 16 && opening.labelLines === 2 && /^№ \d{3}$/.test(opening.labelNo) &&
        ending.inView && ending.top >= 16 && ending.bottom >= 16,
      { opening, ending },
    );
  } finally {
    await page.cdp('Page.removeScriptToEvaluateOnNewDocument', { identifier });
    await page.evaluate(() => localStorage.setItem('shizuku:view', 'wall'));
    await page.goto(`${webUrl}/`);
    await page.waitForSelector('[data-testid="public-masonry"]', { state: 'visible', timeout: 10_000 });
  }
}

/**
 * The light table's crop marks keep clear of the bar above and of the caption below (6px at least), on a desk and on a
 * phone, where the plate is short and the caption runs along its foot.
 */
async function checkLightTableClear(page, checks, recordCheck, prefix) {
  const table = await page.evaluate(() => {
    const print = document.querySelector('[data-testid="index-preview"]');
    const r = print.getBoundingClientRect();
    const reach = -parseFloat(getComputedStyle(print, '::after').top);
    const caption = document.querySelector('[data-testid="index-caption"]').getBoundingClientRect();
    const bar = document.querySelector('.sz-top').getBoundingClientRect().bottom;
    return { reach, overBar: Math.round(r.top - reach - bar), overCaption: Math.round(caption.top - (r.bottom + reach)) };
  });
  recordCheck(
    checks,
    `${prefix}-view-index-crop-marks-clear-the-bar-and-the-caption`,
    table.reach > 0 && table.overBar >= 6 && table.overCaption >= 6,
    table,
  );
}

/** On a phone the three ways of hanging open in a menu whose rows are a thumb's reach tall. */
async function checkViewMenu(page, cfg, checks, screenshots, helpers) {
  await page.click('[data-testid="view-mode-select"]', { label: 'open the hanging menu' });
  await page.waitForSelector('[data-testid="view-mode-option-hall"]', { state: 'visible', timeout: 3_000 });
  await page.waitForTimeout(400);
  const rows = await page.evaluate(() =>
    [...document.querySelectorAll('[data-testid^="view-mode-option-"]')].map((row) => ({
      text: row.textContent.trim(),
      height: Math.round(row.getBoundingClientRect().height),
    })),
  );
  screenshots.push(await helpers.capturePng(page, path.join(cfg.evidenceDir, 'mobile-390-view-menu-open.png')));
  await page.press('body', 'Escape');
  await page.waitForTimeout(400);
  helpers.recordCheck(
    checks,
    'mobile-390-view-menu-rows-are-a-thumb-tall',
    rows.length === 3 && rows.every((row) => row.height >= 44),
    { rows },
  );
}

export async function runViewModeChecks({ page, cfg, checks, screenshots, mobile, helpers }) {
  const { webUrl, evidenceDir, seed } = cfg;
  const { capturePng, collectDiagnostics, hasZeroErrors, recordCheck } = helpers;
  const prefix = mobile ? 'mobile-390' : 'desktop-1440';
  // Where the top bar's controls stand in each view: switching views must not shift them sideways
  const barLefts = {};

  for (const { key, label } of MODES) {
    await page.events();
    await chooseMode(page, key, mobile);
    await page.waitForFunction(
      ({ mode }) =>
        document.querySelector('[data-testid="public-wall-page"]')?.dataset.view === mode,
      { mode: key },
      { timeout: 5_000 },
    );
    // Remembered: a fresh load starts in the mode that was chosen
    await page.goto(`${webUrl}/`);
    await page.waitForSelector('[data-testid="public-masonry"]', {
      state: 'visible',
      timeout: 10_000,
    });
    await page.waitForFunction(
      ({ expected }) =>
        document.querySelectorAll('[data-testid^="media-tile-"]').length === expected,
      { expected: seed.publicMediaIds.length },
      { timeout: 5_000 },
    );
    await page.waitForTimeout(1_100);

    const state = await page.evaluate(() => ({
      view: document.querySelector('[data-testid="public-wall-page"]')?.dataset.view,
      stored: window.localStorage.getItem('shizuku:view'),
      privateLeak: /CONFIDENTIAL|SECRET|PRIVATE_NOTE/.test(document.body.innerText),
      previewLoaded:
        document.querySelector('[data-testid="index-preview"] img.sz-color')?.naturalWidth ?? null,
      hallScrollable: (() => {
        const hall = document.querySelector('section[data-view="hall"]');
        return hall ? hall.scrollWidth > hall.clientWidth : null;
      })(),
    }));
    barLefts[key] = await page.evaluate(() => ({
      lock: document.querySelector('[data-testid="enter-library-link"]')?.getBoundingClientRect().left ?? null,
      gutter: window.innerWidth - document.documentElement.clientWidth,
    }));
    const diag = await collectDiagnostics(page);
    recordCheck(
      checks,
      `${prefix}-view-${key}`,
      state.view === key &&
        state.stored === key &&
        !state.privateLeak &&
        (key !== 'index' || state.previewLoaded > 0) &&
        (key !== 'hall' || state.hallScrollable === true) &&
        diag.scrollWidth <= diag.innerWidth &&
        hasZeroErrors(diag),
      { label, ...state, ...diag },
    );
    screenshots.push(await capturePng(page, path.join(evidenceDir, `${prefix}-view-${key}.png`)));
    if (key === 'hall' && !mobile) {
      await checkHallWalk(page, checks, recordCheck);
    }
    if (key === 'index' && !mobile) {
      await checkIndexSheet(page, checks, recordCheck);
    }
    if (key === 'index') {
      await checkLightTableClear(page, checks, recordCheck, prefix);
    }

    // Open the first picture and come back to the same place
    const firstId = await page.evaluate(() =>
      document
        .querySelector('[data-testid^="media-tile-"]')
        .getAttribute('data-testid')
        .replace('media-tile-', ''),
    );
    await logPresses(page);
    await page.click(`[data-testid="media-tile-${firstId}"]`, { label: `open a picture in ${key}` });
    await waitOrExplain(page, '[data-testid="media-lightbox"]', `[data-testid="media-tile-${firstId}"]`, 5_000);
    // Works far along the hall load lazily, so only the picture being opened has to be there
    await page.waitForFunction(
      () => document.querySelector('[data-testid="lightbox-display-image"]')?.naturalWidth > 0,
      {},
      { timeout: 5_000 },
    );
    await page.waitForTimeout(420);
    if (key === 'index') {
      await page.press('body', 'ArrowRight');
      await page.waitForTimeout(500);
    }
    const lastId = await page.evaluate(
      () => document.querySelector('[data-testid="media-lightbox"]').dataset.activeMediaId,
    );
    const previewBehind = await page.evaluate(
      () => document.querySelector('[data-testid="index-preview"]')?.dataset.flipId ?? null,
    );
    await page.press('body', 'Escape');
    await page.waitForFunction(
      () => !document.querySelector('[data-testid="media-lightbox"]'),
      {},
      { timeout: 5_000 },
    );
    await page.waitForTimeout(80);
    const back = await page.evaluate(() => ({
      pathname: window.location.pathname,
      focus: document.activeElement?.getAttribute('data-testid') ?? '',
    }));
    recordCheck(
      checks,
      `${prefix}-view-${key}-lightbox-roundtrip`,
      back.pathname === '/' &&
        back.focus === `media-tile-${lastId}` &&
        (key !== 'index' || (lastId !== firstId && previewBehind === lastId)),
      { firstId, lastId, previewBehind, ...back },
    );
  }
  const lefts = Object.values(barLefts).map((b) => b.lock);
  recordCheck(
    checks,
    `${prefix}-view-switch-keeps-the-top-bar-still`,
    lefts.every((left) => left !== null && Math.abs(left - lefts[0]) < 0.5),
    barLefts,
  );
  if (!mobile) {
    await checkSwitchWords(page, checks, recordCheck);
  }
  await checkHallLeadClear(page, cfg, checks, screenshots, helpers, prefix);
  await checkHallOpensAndEnds(page, cfg, checks, screenshots, helpers, prefix);
  if (mobile) {
    await checkViewMenu(page, cfg, checks, screenshots, helpers);
  }
}

/**
 * 墙 · 廊 · 目: each way of hanging is a pressable word with its full name for a screen reader, and a short line of
 * water lies under the one on show. The keyboard walks the words and presses one, and the line follows.
 */
async function checkSwitchWords(page, checks, recordCheck) {
  const look = () =>
    page.evaluate(() => {
      const items = [...document.querySelectorAll('.sz-views [data-testid^="view-mode-"]')];
      const thumb = document.querySelector('.sz-views .sz-seg-thumb')?.getBoundingClientRect();
      const under = items.find((item) => {
        const r = item.getBoundingClientRect();
        return thumb && thumb.left >= r.left && thumb.right <= r.right && thumb.top > r.top + r.height / 2;
      });
      return {
        words: items.map((item) => item.textContent.trim()).join(''),
        names: items.map((item) => item.getAttribute('aria-label')),
        pressed: items.find((item) => item.getAttribute('aria-pressed') === 'true')?.dataset.testid ?? null,
        under: under?.dataset.testid ?? null,
        line: thumb ? Math.round(thumb.height) : 0,
        view: document.querySelector('[data-testid="public-wall-page"]').dataset.view,
      };
    });
  await page.mouse.move(700, 600);
  const rest = await look();
  await page.focus('[data-testid="view-mode-wall"]');
  await page.press('[data-testid="view-mode-wall"]', 'ArrowRight');
  await page.press('[data-testid="view-mode-hall"]', 'Enter');
  await page.waitForTimeout(700);
  const walked = await look();
  await page.click('[data-testid="view-mode-wall"]', { label: 'hang it as a wall again' });
  await page.waitForTimeout(700);
  const back = await look();
  recordCheck(
    checks,
    'desktop-1440-view-switch-says-each-way-in-a-word-and-the-line-follows',
    rest.words === '墙廊目' &&
      rest.names.join() === '蓝白显色,瓷白展厅,图名索引' &&
      rest.pressed === 'view-mode-wall' && rest.under === 'view-mode-wall' && rest.line === 2 &&
      walked.pressed === 'view-mode-hall' && walked.under === 'view-mode-hall' && walked.view === 'hall' &&
      back.pressed === 'view-mode-wall' && back.under === 'view-mode-wall' && back.view === 'wall',
    { rest, walked, back },
  );
}
