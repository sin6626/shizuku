import path from 'node:path';

import { setViewport } from './verify-public-wall.mjs';

const RUNS = [
  { width: 1440, height: 900, mobile: false, theme: 'light' },
  { width: 1440, height: 900, mobile: false, theme: 'dark' },
  { width: 390, height: 844, mobile: true, theme: 'light' },
  { width: 390, height: 844, mobile: true, theme: 'dark' },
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

/** What the page reads in: the display voice is the LXGW face, the data voice is Xanh Mono. */
const VOICES_IN_PAGE = `
  window.__voice = (el) => {
    const family = el ? getComputedStyle(el).fontFamily : '';
    return family.includes('LXGW') ? 'display' : family.includes('Xanh Mono') ? 'data' : 'text';
  };
  window.__colour = (token) => {
    const probe = document.createElement('span');
    probe.style.color = 'var(' + token + ')';
    document.body.append(probe);
    const value = getComputedStyle(probe).color;
    probe.remove();
    return value;
  };
`;

/**
 * Every word switch on the page (全部 · 私密 · 已公开, the token's scope, the appearance): where the 2px line under the
 * chosen word is, against the word itself. It must lie under the text and inside the segment, never across the word or
 * over it, wherever the page around the switch has moved.
 */
export function readWordLines() {
  return [...document.querySelectorAll('.sz-seg-words')]
    .filter((group) => group.getBoundingClientRect().width > 0)
    .map((group) => {
      const on = group.querySelector('.sz-seg-item[aria-pressed="true"]');
      const word = on?.querySelector('.sz-seg-label')?.getBoundingClientRect();
      const item = on?.getBoundingClientRect();
      const line = group.querySelector('.sz-seg-thumb')?.getBoundingClientRect();
      return {
        word: on?.textContent.trim() ?? '',
        below: line && word ? Math.round((line.top - word.bottom) * 10) / 10 : null,
        within: Boolean(
          line && item && line.left >= item.left - 0.5 && line.right <= item.right + 0.5 && line.bottom <= item.bottom + 0.5,
        ),
        height: line ? Math.round(line.height) : 0,
      };
    });
}

export const wordLinesSitUnderTheirWords = (lines) =>
  lines.length > 0 && lines.every((l) => l.below !== null && l.below >= 0 && l.below <= 10 && l.within && l.height === 2);

function readSidebar() {
  const side = document.querySelector('[data-testid="library-sidebar"]:not([hidden])');
  const scope = document.querySelector('.sz-drawer') ?? side;
  const views = [...scope.querySelectorAll('nav[aria-label="图库视图"] a')];
  const cols = [...scope.querySelectorAll('nav[aria-label="私库合集"] a')];
  const here = scope.querySelector('nav[aria-label="图库视图"] a[aria-current] .sz-side-here');
  const hereBox = here?.getBoundingClientRect();
  const scopeBox = scope.getBoundingClientRect();
  return {
    wordmark: Boolean(scope.querySelector('.sz-side-head .sz-wordmark')) && !scope.querySelector('.sz-side-head img'),
    viewIcons: views.reduce((n, a) => n + a.querySelectorAll('svg').length, 0),
    colIcons: cols.reduce((n, a) => n + a.querySelectorAll('svg:not(.sz-drop)').length, 0),
    currentFill: views.find((a) => a.hasAttribute('aria-current')) ? getComputedStyle(views.find((a) => a.hasAttribute('aria-current'))).backgroundColor : '',
    here: hereBox
      ? {
          width: Math.round(hereBox.width),
          fromEdge: Math.round(hereBox.left - scopeBox.left),
          colour: getComputedStyle(here).backgroundColor,
        }
      : null,
    accentInk: window.__colour('--color-accent-ink'),
    counts: views.map((a) => a.querySelector('.sz-count')?.textContent ?? ''),
    countVoice: window.__voice(views[0]?.querySelector('.sz-count')),
    viewVoices: views.map((a) => window.__voice(a.querySelector('span'))),
    colVoices: cols.map((a) => window.__voice(a.querySelector('.sz-side-name'))),
    covers: cols.map((a) => ({
      cyan: a.querySelector('.sz-side-cover')?.classList.contains('sz-cyan') ?? false,
      colour: Number(getComputedStyle(a.querySelector('.sz-side-cover > .sz-color') ?? a).opacity),
      here: a.hasAttribute('aria-current'),
    })),
    rows: [...views, ...cols].map((a) => Math.round(a.getBoundingClientRect().height)),
    paper: side ? getComputedStyle(side).backgroundColor : '',
    wall: getComputedStyle(document.querySelector('.sz-library')).backgroundColor,
  };
}

function readTopBar() {
  const bar = document.querySelector('[data-testid="library-topbar"]');
  const search = bar.querySelector('.sz-search');
  const words = bar.querySelector('.sz-visibility');
  const thumb = words?.querySelector('.sz-seg-thumb');
  const accent = window.__colour('--color-accent');
  const solid = [...bar.querySelectorAll('button, a, label, form, [role="group"]')].filter(
    (el) => getComputedStyle(el).backgroundColor === accent,
  );
  return {
    searchFill: search ? getComputedStyle(search).backgroundColor : '',
    searchLine: search ? getComputedStyle(search).boxShadow : '',
    wordsTrack: words ? getComputedStyle(words).backgroundColor : '',
    thumbHeight: thumb ? Math.round(thumb.getBoundingClientRect().height) : 0,
    solidBlue: solid.map((el) => el.dataset.testid ?? el.className),
  };
}

function readCollectionHead() {
  const head = document.querySelector('[data-testid="collection-manage-bar"]');
  const name = head.querySelector('h1');
  return {
    voice: window.__voice(name),
    size: parseFloat(getComputedStyle(name).fontSize),
    run: head.querySelector('.sz-collection-meta .sz-no [aria-hidden]')?.textContent ?? '',
    toggleFrame: getComputedStyle(head.querySelector('.sz-public-toggle')).boxShadow,
  };
}

function readSettings() {
  const page = document.querySelector('[data-testid="library-settings-page"]');
  const panels = [...page.querySelectorAll(':scope > .sz-panel')];
  const look = (el) => (el ? getComputedStyle(el) : null);
  return {
    order: panels.map((p) => p.querySelector('h2')?.textContent ?? ''),
    labelVoice: window.__voice(panels[0]?.querySelector('h2')),
    boxes: panels
      .map((p) => look(p.querySelector('.sz-panel-body')))
      .filter((cs) => cs && (cs.boxShadow !== 'none' || cs.backgroundColor !== 'rgba(0, 0, 0, 0)' || cs.borderTopLeftRadius !== '0px'))
      .length,
    hairlines: panels.filter((p) => look(p).borderTopWidth === '1px').length,
    columns: panels.map((p) => {
      const head = p.querySelector('.sz-panel-head').getBoundingClientRect();
      const body = p.querySelector('.sz-panel-body').getBoundingClientRect();
      return head.right <= body.left ? 'beside' : head.bottom <= body.top ? 'above' : 'overlap';
    }),
    tags: [...page.querySelectorAll('.sz-storage-badge, .sz-scope')].filter((el) => {
      const cs = look(el);
      return cs.boxShadow !== 'none' || cs.backgroundColor !== 'rgba(0, 0, 0, 0)';
    }).length,
    inUse: (() => {
      const cs = look(page.querySelector('.sz-storage-current'));
      return cs ? { frame: cs.boxShadow, fill: cs.backgroundColor } : null;
    })(),
    // The owner's face is shown here in its own colours, always: one picture, loaded, no grey, no screen, fully opaque
    face: (() => {
      const face = page.querySelector('[data-testid="owner-face"]');
      const pictures = face ? [...face.querySelectorAll('img')] : [];
      if (pictures.length === 0) {
        return face?.textContent.trim() === '雫' ? 'seal' : 'empty';
      }
      const colour =
        pictures.length === 1 &&
        !face.classList.contains('sz-cyan') &&
        pictures.every((img) => {
          const cs = look(img);
          return img.naturalWidth > 0 && cs.filter === 'none' && cs.mixBlendMode === 'normal' && Number(cs.opacity) === 1;
        });
      return colour ? 'colour' : 'cyanotype';
    })(),
    preview: page.querySelector('[data-testid="owner-preview"] b')?.textContent ?? '',
    previewVoice: window.__voice(page.querySelector('[data-testid="owner-preview"] b')),
  };
}

function readTrash() {
  const head = document.querySelector('[data-testid="library-trash-head"]');
  const days = document.querySelector('[data-testid^="trash-days-"]');
  const purge = document.querySelector('[data-testid="batch-purge-btn"]');
  const restore = document.querySelector('[data-testid="batch-restore-btn"]');
  const pick = days?.parentElement?.querySelector('.sz-pick') ?? null;
  const a = days?.getBoundingClientRect();
  const b = pick?.getBoundingClientRect();
  return {
    // The chip and the pick circle share a tile however short it is
    chipClear: Boolean(a && b) && (a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top),
    title: head?.querySelector('h1')?.textContent ?? '',
    titleVoice: window.__voice(head?.querySelector('h1')),
    rule: head?.querySelector('p')?.textContent ?? '',
    daysText: days?.textContent.trim() ?? '',
    daysVoice: window.__voice(days),
    purge: purge
      ? {
          fill: getComputedStyle(purge).backgroundColor,
          text: purge.textContent.trim(),
          gap: Math.round(purge.getBoundingClientRect().left - restore.getBoundingClientRect().right),
        }
      : null,
    danger: window.__colour('--color-danger-fill'),
  };
}

function readEmptyPlate() {
  const notice = document.querySelector('.sz-notice');
  const plate = notice?.querySelector('.sz-blank-print i:last-child');
  const marks = plate ? getComputedStyle(plate, '::after').backgroundImage : '';
  return {
    title: notice?.querySelector('h2')?.textContent ?? '',
    voice: window.__voice(notice?.querySelector('h2')),
    sheets: notice ? [...notice.querySelectorAll('.sz-blank-print i')].filter((i) => getComputedStyle(i).display !== 'none').length : 0,
    marks: (marks.match(/linear-gradient/g) ?? []).length,
    glyphs: plate ? [...plate.querySelectorAll('svg')].filter((svg) => svg.getBoundingClientRect().width > 0).length : -1,
  };
}

/**
 * The library in its darkroom hand, at both widths in both themes: the sidebar is a table of contents (wordmark,
 * no icons, a short blue line at the edge for the place you are in, padded counts in the data voice, collection names
 * in the display voice and covers in blue and white); one solid blue in the top bar; a collection opens at the wall's
 * scale; settings is a specification sheet with the byline first; the trash says its rule and sets the one solid red
 * apart; an empty place is a blank plate on the light table.
 */
export async function runDarkroomChecks({ page, cfg, checks, screenshots, helpers }) {
  const { capturePng, collectDiagnostics, hasZeroErrors, recordCheck, waitForPageSettled } = helpers;
  const { webUrl, evidenceDir, seed } = cfg;
  const slug = seed.publicCollectionSlugs[0];
  const open = async (url, selector) => {
    await page.goto(`${webUrl}${url}`);
    await waitForPageSettled(page, { requireImages: false, selector });
    await page.evaluate(VOICES_IN_PAGE);
    await page.evaluate(() => document.fonts.ready);
    await page.mouse.move(2, 600, { label: 'park pointer off the pictures' });
  };
  try {
    for (const run of RUNS) {
      const tag = `${run.mobile ? 'mobile-390' : 'desktop-1440'}-${run.theme}`;
      await setViewport(page, run);
      await page.evaluate((theme) => localStorage.setItem('shizuku-theme', theme), run.theme);

      await open('/library', '[data-testid="library-masonry"]');
      const top = { ...(await page.evaluate(readTopBar)), lines: await page.evaluate(readWordLines) };
      let side;
      if (run.mobile) {
        const place = await page.evaluate(() => {
          const r = document.querySelector('[data-testid="library-drawer-trigger"]').getBoundingClientRect();
          return { word: document.querySelector('[data-testid="library-drawer-trigger"]').textContent.trim(), h: Math.round(r.height), left: Math.round(r.left) };
        });
        await page.click('[data-testid="library-drawer-trigger"]', { label: 'open the drawer by its place word' });
        await page.waitForSelector('[data-testid="library-mobile-drawer"]', { state: 'visible', timeout: 3_000 });
        await page.waitForTimeout(450);
        side = { place, ...(await page.evaluate(readSidebar)) };
        screenshots.push(await capturePng(page, path.join(evidenceDir, `${tag}-darkroom-drawer.png`)));
        await page.press('body', 'Escape');
        await page.waitForFunction(() => !document.querySelector('[data-testid="library-mobile-drawer"]'), undefined, { timeout: 3_000 });
      } else {
        side = await page.evaluate(readSidebar);
      }
      const diag = await collectDiagnostics(page);
      screenshots.push(await capturePng(page, path.join(evidenceDir, `${tag}-darkroom-library.png`)));
      recordCheck(
        checks,
        `${tag}-library-sidebar-reads-as-a-table-of-contents`,
        side.wordmark &&
          side.viewIcons === 0 &&
          side.colIcons === 0 &&
          side.currentFill === 'rgba(0, 0, 0, 0)' &&
          side.here?.width === 2 &&
          Math.abs(side.here.fromEdge) <= 1 &&
          side.here.colour === side.accentInk &&
          side.counts.length === 3 &&
          side.counts.every((n) => /^\d{3}$/.test(n)) &&
          side.countVoice === 'data' &&
          side.viewVoices.every((v) => v === 'text') &&
          side.colVoices.length > 0 &&
          side.colVoices.every((v) => v === 'display') &&
          side.covers.every((c) => c.cyan && c.colour === 0) &&
          (run.mobile
            ? side.place.word === '全部' && side.place.h >= 44 && side.place.left <= 8 && side.rows.every((h) => h >= 44)
            : side.paper === side.wall) &&
          diag.scrollWidth <= diag.innerWidth &&
          hasZeroErrors(diag),
        side,
      );
      recordCheck(
        checks,
        `${tag}-library-top-bar-keeps-one-solid-blue`,
        top.searchFill === 'rgba(0, 0, 0, 0)' &&
          top.searchLine !== 'none' &&
          (run.mobile || (top.wordsTrack === 'rgba(0, 0, 0, 0)' && top.thumbHeight === 2 && wordLinesSitUnderTheirWords(top.lines))) &&
          top.solidBlue.length === 1 &&
          top.solidBlue[0] === 'library-upload-btn',
        top,
      );

      await open(`/library/collections/${encodeURIComponent(slug)}`, '[data-testid="library-collection-masonry"]');
      const head = await page.evaluate(readCollectionHead);
      const here = run.mobile ? null : await page.evaluate(readSidebar);
      const { items } = await api(page, `/api/v1/media?collection=${encodeURIComponent(slug)}`);
      const place = run.mobile ? await page.evaluate(() => document.querySelector('[data-testid="library-drawer-trigger"]').textContent.trim()) : null;
      screenshots.push(await capturePng(page, path.join(evidenceDir, `${tag}-darkroom-collection.png`)));
      recordCheck(
        checks,
        `${tag}-library-collection-opens-at-the-wall-scale`,
        head.voice === 'display' &&
          head.size >= (run.mobile ? 30 : 36) &&
          head.run === `№ 001 — ${String(items.length).padStart(3, '0')}` &&
          head.toggleFrame === 'none' &&
          (run.mobile
            ? place === '合集'
            : here.covers.some((c) => c.here && c.colour === 1) && here.covers.filter((c) => !c.here).every((c) => c.colour === 0)),
        { ...head, items: items.length, place, covers: here?.covers },
      );

      await open('/library/settings', '[data-testid="storage-active-card"]');
      const sheet = { ...(await page.evaluate(readSettings)), lines: await page.evaluate(readWordLines) };
      const settingsPlace = run.mobile ? await page.evaluate(() => document.querySelector('[data-testid="library-drawer-trigger"]').textContent.trim()) : null;
      screenshots.push(await capturePng(page, path.join(evidenceDir, `${tag}-darkroom-settings.png`)));
      recordCheck(
        checks,
        `${tag}-library-settings-is-a-specification-sheet`,
        sheet.order.length === 5 &&
          sheet.order[0] === '公开页署名' &&
          sheet.labelVoice === 'data' &&
          sheet.boxes === 0 &&
          sheet.hairlines >= 4 &&
          sheet.columns.every((c) => c === (run.mobile ? 'above' : 'beside')) &&
          sheet.tags === 0 &&
          sheet.inUse?.frame === 'none' &&
          sheet.inUse?.fill === 'rgba(0, 0, 0, 0)' &&
          // The seed signs in with a face, so the colour face is the only answer
          sheet.face === 'colour' &&
          sheet.lines.length === 2 &&
          wordLinesSitUnderTheirWords(sheet.lines) &&
          sheet.preview.length > 0 &&
          sheet.previewVoice === 'display' &&
          (!run.mobile || settingsPlace === '设置'),
        { ...sheet, settingsPlace },
      );

      // The trash with one picture in it, chosen: its rule on top, its days in the data voice, the red set apart
      await open('/library?view=trash', '.sz-notice');
      const plate = await page.evaluate(readEmptyPlate);
      screenshots.push(await capturePng(page, path.join(evidenceDir, `${tag}-darkroom-trash-empty.png`)));
      recordCheck(
        checks,
        `${tag}-library-empty-place-is-a-blank-plate`,
        plate.title === '回收站是空的' && plate.voice === 'display' && plate.sheets === 1 && plate.marks === 8 && plate.glyphs === 0,
        plate,
      );
      const { items: all } = await api(page, '/api/v1/media?limit=60');
      const id = all.at(-1).id;
      await api(page, '/api/v1/media/batch', { ids: [id], action: 'trash' });
      try {
        await open('/library?view=trash', '[data-testid="library-masonry"]');
        await page.click('[data-testid="library-select-mode-btn"]', { label: 'start choosing in the trash' });
        await page.click(`[data-testid="media-tile-${id}"]`, { label: 'choose the trashed picture' });
        await page.waitForSelector('[data-testid="batch-selection-bar"]', { state: 'visible', timeout: 3_000 });
        await page.waitForTimeout(450);
        const trash = await page.evaluate(readTrash);
        screenshots.push(await capturePng(page, path.join(evidenceDir, `${tag}-darkroom-trash.png`)));
        recordCheck(
          checks,
          `${tag}-library-trash-says-its-rule-and-sets-the-red-apart`,
          trash.title === '回收站' &&
            trash.titleVoice === 'display' &&
            trash.rule.includes('30 天') &&
            /^剩 \d+ 天$/.test(trash.daysText) &&
            trash.chipClear &&
            trash.daysVoice === 'data' &&
            trash.purge?.fill === trash.danger &&
            trash.purge.text === '彻底删除 1 张' &&
            trash.purge.gap >= 16,
          trash,
        );
      } finally {
        await api(page, '/api/v1/media/batch', { ids: [id], action: 'restore' });
      }
    }
  } finally {
    await page.evaluate(() => localStorage.removeItem('shizuku-theme'));
    await setViewport(page, { width: 1440, height: 900, mobile: false });
  }
}
