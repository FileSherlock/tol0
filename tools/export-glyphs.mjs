// Pack the local .npz files in assets/fonts/ into assets/glyphs/glyphs.bin.
// tools/glyph-registry.mjs lists the sets. tools/glyph-bundle.mjs defines
// the binary format and reads the ZIP and NPY data.
//
//   node tools/export-glyphs.mjs          # build the local bundle
//   node tools/export-glyphs.mjs --check  # rebuild in memory and compare bytes
//
// Export the integer and half-pixel baselines. Keep the gray bytes, alpha
// derived from the set's blending rule, offsets from the integer pen and
// baseline, and the exact FreeType advance.
//
// The committed `.npz` files contain no document pixels. The exporter
// packs every registered set it finds. If any of the six `corpus` sets
// are present, `glyphs.bin` includes pixels cut from document pages.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSetFromNpz, packBundle } from './glyph-bundle.mjs';
import { SETS } from './glyph-registry.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const FONTS = join(REPO, 'assets', 'fonts');
const BUNDLE = join(REPO, 'assets', 'glyphs', 'glyphs.bin');

// The name → npz manifest is SETS in tools/glyph-registry.mjs — ONE registry
// for sets, family pools, and rosters (a new font = one line there).


// zip/npy parsing, the alpha law, and payload building are SHARED with the
// readers' direct-.npz loading path — one implementation, glyph-bundle.mjs.
const buildSet = npzBase => buildSetFromNpz(join(FONTS, npzBase));

// Only the 'free' sets are committed (a .npz inherits its face's licence —
// tools/glyph-registry.mjs PROVENANCE). Everything else is regenerated locally
// from your own fonts, so the bundle is built from whatever you actually have
// rather than failing on the first absent set. That makes glyphs.bin a LOCAL
// artifact whose contents depend on your machine — which is why it is
// gitignored, and why --check compares it against your own npz, not a
// committed reference.
const AVAILABLE = SETS.filter(([, npz]) => existsSync(join(FONTS, npz)));
const MISSING = SETS.filter(([, npz]) => !existsSync(join(FONTS, npz)));

const buildBundle = () => packBundle(AVAILABLE.map(([name, npz]) => ({ name, npz, ...buildSet(npz) })));

if (MISSING.length)
  console.log(`note  ${MISSING.length} of ${SETS.length} sets are not present locally — ` +
    'see: node tools/glyph-sets.mjs');

const argv = process.argv.slice(2);
const want = buildBundle();
if (argv[0] === '--check') {
  let have = null;
  try { have = readFileSync(BUNDLE); } catch {}
  if (have && have.equals(want)) {
    console.log(`ok    glyphs.bin ⇔ ${AVAILABLE.length} npz sets (${Math.round(want.length / 1024)} KB)`);
  } else {
    console.log(have ? `FAIL  glyphs.bin differs from npz rebuild (${have.length} vs ${want.length} bytes)`
      : 'FAIL  glyphs.bin missing — run: node tools/export-glyphs.mjs');
    process.exit(1);
  }
} else if (argv.length === 0) {
  mkdirSync(dirname(BUNDLE), { recursive: true });
  writeFileSync(BUNDLE, want);
  console.log(`${BUNDLE}: ${AVAILABLE.length} sets, ${Math.round(want.length / 1024)} KB`);
} else {
  console.error('usage: node tools/export-glyphs.mjs [--check]');
  process.exit(1);
}
