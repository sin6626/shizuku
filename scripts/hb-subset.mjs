// Cuts a font down to the given characters with harfbuzz's subsetter, keeping every OpenType layout feature (so `onum`
// and the like survive). `pinWeight` pins a variable font's weight axis; `nameIds` replaces the name records kept.
// Returns the cut font as a plain sfnt (TTF) Buffer.
//
// wasmPath is harfbuzzjs's dist/harfbuzz-subset.wasm (1.6.4); it is not kept in the repo.
import fs from 'node:fs';

const SUBSET_SETS_NAME_ID = 4;
const SUBSET_SETS_LAYOUT_FEATURE_TAG = 6;
const MEMORY_MODE_WRITABLE = 2;

export function subset(wasmPath, font, { codepoints, pinWeight, nameIds }) {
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
  for (const ch of codepoints) hb.hb_set_add(unicodes, ch.codePointAt(0));
  // Retain every layout feature: clear the default list, then invert it to "all"
  const features = hb.hb_subset_input_set(input, SUBSET_SETS_LAYOUT_FEATURE_TAG);
  hb.hb_set_clear(features);
  hb.hb_set_invert(features);
  if (nameIds) {
    const names = hb.hb_subset_input_set(input, SUBSET_SETS_NAME_ID);
    hb.hb_set_clear(names);
    for (const id of nameIds) hb.hb_set_add(names, id);
  }
  if (pinWeight !== undefined && !hb.hb_subset_input_pin_axis_location(input, face, tag('wght'), pinWeight)) {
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
