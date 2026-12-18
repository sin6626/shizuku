// Cuts the top bar's figures out of EB Garamond: the digits and a few marks, every OpenType layout feature kept (so
// `onum` still turns them into oldstyle figures), the weight axis pinned to 400, written as WOFF2 with null transforms.
// Prebuilt Fontsource files drop `onum`, so the face is cut from the google/fonts original instead.
//
//   node scripts/subset-figures.mjs <harfbuzz-subset.wasm> <EBGaramond[wght].ttf> <out.woff2>
//
// harfbuzz-subset.wasm is harfbuzzjs's dist/harfbuzz-subset.wasm (1.6.4); the font is ofl/ebgaramond/EBGaramond[wght].ttf
// from github.com/google/fonts. Neither is kept in the repo.
import fs from 'node:fs';
import zlib from 'node:zlib';

const [wasmPath, fontPath, outPath] = process.argv.slice(2);
if (!outPath) {
  throw new Error('usage: node scripts/subset-figures.mjs <harfbuzz-subset.wasm> <font.ttf> <out.woff2>');
}

const CODEPOINTS = '0123456789  –—·/№';
const SUBSET_SETS_LAYOUT_FEATURE_TAG = 6;
const MEMORY_MODE_WRITABLE = 2;

function subset(font) {
  const { exports: hb } = new WebAssembly.Instance(new WebAssembly.Module(fs.readFileSync(wasmPath)));
  const heap = () => new Uint8Array(hb.memory.buffer);
  const tag = (s) => [...s].reduce((n, c) => (n << 8) | c.charCodeAt(0), 0) >>> 0;
  const ptr = hb.malloc(font.byteLength);
  heap().set(font, ptr);
  const blob = hb.hb_blob_create(ptr, font.byteLength, MEMORY_MODE_WRITABLE, 0, 0);
  const face = hb.hb_face_create(blob, 0);
  hb.hb_blob_destroy(blob);
  const input = hb.hb_subset_input_create_or_fail();
  const unicodes = hb.hb_subset_input_unicode_set(input);
  for (const ch of CODEPOINTS) hb.hb_set_add(unicodes, ch.codePointAt(0));
  // Retain every layout feature: clear the default list, then invert it to "all"
  const features = hb.hb_subset_input_set(input, SUBSET_SETS_LAYOUT_FEATURE_TAG);
  hb.hb_set_clear(features);
  hb.hb_set_invert(features);
  if (!hb.hb_subset_input_pin_axis_location(input, face, tag('wght'), 400)) {
    throw new Error('the font has no wght axis to pin');
  }
  const cut = hb.hb_subset_or_fail(face, input);
  if (!cut) {
    throw new Error('subsetting failed');
  }
  const out = hb.hb_face_reference_blob(cut);
  const at = hb.hb_blob_get_data(out, 0);
  return Buffer.from(heap().slice(at, at + hb.hb_blob_get_length(out)));
}

// WOFF2 (https://www.w3.org/TR/WOFF2/): known table tags by index, every table stored as is (null transforms)
const KNOWN = ['cmap', 'head', 'hhea', 'hmtx', 'maxp', 'name', 'OS/2', 'post', 'cvt ', 'fpgm', 'glyf', 'loca', 'prep', 'CFF ', 'VORG', 'EBDT', 'EBLC', 'gasp', 'hdmx', 'kern', 'LTSH', 'PCLT', 'VDMX', 'vhea', 'vmtx', 'BASE', 'GDEF', 'GPOS', 'GSUB', 'EBSC', 'JSTF', 'MATH', 'CBDT', 'CBLC', 'COLR', 'CPAL', 'SVG ', 'sbix', 'acnt', 'avar', 'bdat', 'bloc', 'bsln', 'cvar', 'fdsc', 'feat', 'fmtx', 'fvar', 'gvar', 'hsty', 'just', 'lcar', 'mort', 'morx', 'opbd', 'prop', 'trak', 'Zapf', 'Silf', 'Glat', 'Gloc', 'Feat', 'Sill'];
const NULL_GLYF_TRANSFORM = 3;
const pad4 = (n) => (n + 3) & ~3;

function base128(n) {
  const bytes = [n & 0x7f];
  for (let rest = n >>> 7; rest > 0; rest >>>= 7) bytes.unshift((rest & 0x7f) | 0x80);
  return bytes;
}

function woff2(sfnt) {
  const count = sfnt.readUInt16BE(4);
  const tables = Array.from({ length: count }, (_, i) => {
    const at = 12 + 16 * i;
    const tag = sfnt.toString('latin1', at, at + 4);
    const offset = sfnt.readUInt32BE(at + 8);
    return { tag, data: sfnt.subarray(offset, offset + sfnt.readUInt32BE(at + 12)) };
  });
  // loca goes straight after glyf
  const loca = tables.findIndex((t) => t.tag === 'loca');
  if (loca >= 0) {
    const [entry] = tables.splice(loca, 1);
    tables.splice(tables.findIndex((t) => t.tag === 'glyf') + 1, 0, entry);
  }
  const directory = Buffer.from(
    tables.flatMap(({ tag, data }) => {
      const known = KNOWN.indexOf(tag);
      const transform = tag === 'glyf' || tag === 'loca' ? NULL_GLYF_TRANSFORM << 6 : 0;
      return [(known >= 0 ? known : 63) | transform, ...(known >= 0 ? [] : [...Buffer.from(tag, 'latin1')]), ...base128(data.length)];
    }),
  );
  const compressed = zlib.brotliCompressSync(Buffer.concat(tables.map((t) => t.data)), {
    params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11, [zlib.constants.BROTLI_PARAM_MODE]: zlib.constants.BROTLI_MODE_FONT },
  });
  const length = pad4(48 + directory.length + compressed.length);
  const header = Buffer.alloc(48);
  header.write('wOF2', 0, 'latin1');
  header.writeUInt32BE(sfnt.readUInt32BE(0), 4);
  header.writeUInt32BE(length, 8);
  header.writeUInt16BE(count, 12);
  header.writeUInt32BE(12 + 16 * count + tables.reduce((sum, t) => sum + pad4(t.data.length), 0), 16);
  header.writeUInt32BE(compressed.length, 20);
  header.writeUInt16BE(1, 24);
  const file = Buffer.alloc(length);
  Buffer.concat([header, directory, compressed]).copy(file);
  return file;
}

const out = woff2(subset(fs.readFileSync(fontPath)));
fs.writeFileSync(outPath, out);
console.log(`${outPath}: ${out.length} bytes`);
