// Cuts the Android app's three voices out of their original fonts, as TTF for res/font (Android cannot read WOFF2):
//   display_han.ttf      LXGW WenKai GB Screen: the 3,755 hanzi of GB 2312 level 1, ASCII, CJK and full-width marks
//   display_latin.ttf    Instrument Serif Italic: Latin-1
//   data_mono.ttf        Xanh Mono: Latin-1 (it has no №; the system face draws that one)
//   figures.ttf          EB Garamond: the digits and the marks around a count, weight pinned to 400, `onum` kept
// The WenKai cut keeps only its copyright and license records: LXGW is a Reserved Font Name, so a modified version must
// not call itself by it.
//
//   node scripts/subset-android-fonts.mjs <harfbuzz-subset.wasm> <fonts dir> <out dir>
//
// The fonts dir holds LXGWWenKaiGBScreen.ttf (github.com/lxgw/LxgwWenKai-Screen releases, v1.530),
// InstrumentSerif-Italic.ttf, XanhMono-Regular.ttf and EBGaramond[wght].ttf (github.com/google/fonts, ofl/). None of them
// is kept in the repo.
import fs from 'node:fs';
import path from 'node:path';
import { subset } from './hb-subset.mjs';

const [wasmPath, fontsDir, outDir] = process.argv.slice(2);
if (!outDir) {
  throw new Error('usage: node scripts/subset-android-fonts.mjs <harfbuzz-subset.wasm> <fonts dir> <out dir>');
}

const range = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => String.fromCodePoint(from + i)).join('');

// GB 2312 level 1: rows 0xB0–0xD7, 94 cells each, the last row ending at 0xF9
function gb2312Level1() {
  const gbk = new TextDecoder('gbk');
  let hanzi = '';
  for (let row = 0xb0; row <= 0xd7; row++) {
    for (let cell = 0xa1; cell <= (row === 0xd7 ? 0xf9 : 0xfe); cell++) hanzi += gbk.decode(Uint8Array.of(row, cell));
  }
  return hanzi;
}

const LATIN = range(0x20, 0x7e) + range(0xa0, 0xff);
const MARKS = range(0x2010, 0x2027) + range(0x3000, 0x303f) + range(0xff01, 0xff5e);

const FONTS = [
  { from: 'LXGWWenKaiGBScreen.ttf', to: 'display_han.ttf', codepoints: gb2312Level1() + LATIN + MARKS, nameIds: [0, 13, 14] },
  { from: 'InstrumentSerif-Italic.ttf', to: 'display_latin.ttf', codepoints: LATIN },
  { from: 'XanhMono-Regular.ttf', to: 'data_mono.ttf', codepoints: LATIN },
  { from: 'EBGaramond[wght].ttf', to: 'figures.ttf', codepoints: '0123456789  –—·/№', pinWeight: 400 },
];

for (const { from, to, ...options } of FONTS) {
  const out = subset(wasmPath, fs.readFileSync(path.join(fontsDir, from)), options);
  fs.writeFileSync(path.join(outDir, to), out);
  console.log(`${to}: ${out.length} bytes`);
}
