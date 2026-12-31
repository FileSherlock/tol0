// Copy the tested engine and glyph library to Recto. Edit them in tol0.
//   node tools/sync-recto.mjs                 Update ../Recto.
//   node tools/sync-recto.mjs --recto <path>  Choose another checkout.
//   node tools/sync-recto.mjs --check         Report differences only (exit 1).
//   node tools/sync-recto.mjs --allow-partial Accept missing sets.
//
// Check the inputs before writing. A fresh clone has only 24 of the
// 127 registered sets. The gate uses named pools, so passing it does
// not guarantee a complete dictionary. A partial sync can remove fonts
// that Recto could previously read.
//
// The lookup index must match glyphs.bin even with --allow-partial.
// Reopen the packed library and compare its contents before copying.
// Compare uncompressed data because gzip output varies by Node version.
//
// Every script of engine/ must be named here, copied or not, and Recto's
// plugin.json must load what is copied. Otherwise the tool says so and fails.
//
// recto-layout.mjs selects the static or Django plugin directory.
// Copy ENGINE_FILES, library.glz and the fallback glyphs.bin with its
// index.json listing. Static sites also receive WORD modules for installed
// plugins. Their build hashes assets. Only Django needs tool.py updated.

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync, gzipSync } from 'node:zlib';
import { SETS } from './glyph-registry.mjs';
import { readBundle } from './glyph-bundle.mjs';
import { INDEX_DIR, loadIndex, readManifest } from './lookup-index.mjs';
import { rectoLayout } from './recto-layout.mjs';

const Library = createRequire(import.meta.url)('../engine/library.js');
const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const o = { check: false, allowPartial: false, recto: resolve(REPO, '..', 'Recto') };
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i];
  if (a === '--check') o.check = true;
  else if (a === '--allow-partial') o.allowPartial = true;
  else if (a === '--recto') o.recto = resolve(process.cwd(), process.argv[++i]);
  else { console.error(`unknown arg: ${a}`); process.exit(2); }
}

const layout = rectoLayout(o.recto);
if (!layout) {
  console.error(`no ocr_tool plugin under ${o.recto} — pass --recto <path-to-Recto>`);
  process.exit(2);
}
console.log(`Recto (${layout.kind}) — ${layout.plugin}`);

const ENGINE_FILES = ['core.js', 'ocr.js', 'ocr-engine.js', 'blindocr.js', 'lookup.js', 'library.js', 'readlookup.js', 'cut-proof.js', 'cuts.js', 'render.js', 'set-fonts.js', 'hypothesis.js', 'ftraster.js', 'producer-rule.js'];
// The portable Word modules. Added text must also work in a static build with
// only baseline plugins, and an optional plugin must go with its folder, so
// each has the files it needs; word_source is skipped where it is not there.
const WORD = {
  text_tool: ['word-layout.mjs', 'word-line.mjs', 'distiller-line.mjs', 'word-tables.mjs', 'word-text.mjs'],
  word_source: ['word-layout.mjs', 'word-line.mjs', 'distiller-line.mjs', 'word-tables.mjs', 'word-rows.mjs', 'word-gap.mjs', 'word-source.mjs', 'word-docx.mjs'],
};
const STAYS = ['word-composite.mjs', 'word-kerning.mjs'];      // only this repository's tests use them
const { engineDir, glyphDir } = layout;

const hash8 = buf => createHash('sha256').update(buf).digest('hex').slice(0, 8);
let stale = 0, synced = 0;

function place(src, dst) {
  const want = readFileSync(src);
  const have = existsSync(dst) ? readFileSync(dst) : null;
  if (have && have.equals(want)) return false;
  stale++;
  if (!o.check) { writeFileSync(dst, want); synced++; }
  return true;
}

// the guards, before anything is written

// A file of engine/ that no list names would be missing in Recto, and --check would call it in sync.
const known = new Set([...ENGINE_FILES, ...Object.values(WORD).flat(), ...STAYS]);
const unknown = readdirSync(join(REPO, 'engine')).filter(f => /\.m?js$/.test(f) && !known.has(f));
if (unknown.length) {
  console.error(`engine/ has files this tool does not know: ${unknown.join(', ')}`);
  console.error('Name each in ENGINE_FILES or WORD if Recto needs it, in STAYS if not.');
  process.exit(2);
}

const bundlePath = join(REPO, 'assets', 'glyphs', 'glyphs.bin');
if (!existsSync(bundlePath)) {
  console.error('no assets/glyphs/glyphs.bin — run: node tools/export-glyphs.mjs'); process.exit(2);
}

// The guard: the bundle must carry every set the registry names, or Recto ends
// up with a quietly weaker dictionary than the one this repo certified.
const inBundle = readBundle(bundlePath).dir;
const absent = SETS.map(([n]) => n).filter(n => !inBundle.has(n));
if (absent.length) {
  console.error(`\n${absent.length} of ${SETS.length} glyph sets are missing from glyphs.bin:`);
  console.error(`  ${absent.slice(0, 8).join(', ')}${absent.length > 8 ? `, +${absent.length - 8} more` : ''}`);
  console.error('Recto loads every set in the bundle, so syncing this would shrink the');
  console.error('app\'s dictionary without any error. Build the missing sets first:');
  console.error('  node tools/glyph-sets.mjs --plan    (then: node tools/export-glyphs.mjs)');
  if (!o.allowPartial) {
    console.error('Refusing to sync. Override with --allow-partial if that is really what you want.');
    process.exit(2);
  }
  console.error('--allow-partial given: syncing the partial bundle anyway.\n');
}

// The index must be of this very bundle; then the two are packed as one file.
let index;
try { index = loadIndex({ bundle: readBundle(bundlePath) }); } catch (e) { console.error(e.message); }
if (!index) {
  console.error('There is no lookup index that fits glyphs.bin and engine/lookup.js — run: node tools/lookup-index.mjs');
  console.error('Refusing to sync: the app would read every page with the slow reader alone.');
  process.exit(2);
}
const library = Buffer.from(await Library.pack(new Uint8Array(readFileSync(bundlePath)),
  readManifest().tiers.find(t => t.tier === 1).chunks.map(c => ({ sets: c.sets, bytes: new Uint8Array(readFileSync(join(INDEX_DIR, c.file))) }))));

// What the app will open is glyphs.bin byte for byte, and the index loadIndex gave.
{
  const got = await Library.open(new Uint8Array(library)), bytes = a => Buffer.from(a.buffer, a.byteOffset, a.byteLength);
  const fits = bytes(got.bundle.buf).equals(readFileSync(bundlePath)) && got.index.sets.join() === index.sets.join() &&
    Object.keys(index).filter(k => ArrayBuffer.isView(index[k])).every(k => bytes(got.index[k]).equals(bytes(index[k])));
  if (!fits) { console.error('The packed library does not give back glyphs.bin and its index. Refusing to sync: see engine/library.js'); process.exit(2); }
}

if (layout.kind === 'static') for (const [plugin, files] of Object.entries(WORD)) {
  const home = join(o.recto, 'web', 'plugins', plugin), dir = join(home, 'engine');
  if (!existsSync(home)) { console.log(`absent  ${plugin}`); continue; }
  if (!o.check) mkdirSync(dir, { recursive: true });
  for (const f of files) {
    const changed = place(join(REPO, 'engine', f), join(dir, f));
    console.log((changed ? (o.check ? 'STALE ' : 'sync  ') : 'same  ') + ` ${plugin}/engine/` + f);
  }
}

// 1. engine files (verbatim)
if (!o.check) mkdirSync(engineDir, { recursive: true });
const versions = {};
for (const f of ENGINE_FILES) {
  const src = join(REPO, 'engine', f);
  const changed = place(src, join(engineDir, f));
  versions[f] = hash8(readFileSync(src));
  console.log(`${changed ? (o.check ? 'STALE ' : 'sync  ') : 'same  '} engine/${f}  v=${versions[f]}`);
}

// 2. the glyph bundle + index.json (stale per-set JSONs in Recto are removed)
const sets = ['glyphs.bin'], libraryFile = 'library.glz';
if (!o.check) mkdirSync(glyphDir, { recursive: true });
for (const f of sets)
  if (place(bundlePath, join(glyphDir, f)))
    console.log(`${o.check ? 'STALE ' : 'sync  '} glyphs/${f}  (${inBundle.size} sets)`);
const libraryPath = join(glyphDir, libraryFile);
let packed = null;
try { packed = gunzipSync(readFileSync(libraryPath)); } catch { /* not there, or damaged: made anew */ }
if (!packed?.equals(library)) {
  stale++;
  if (!o.check) {
    const gz = gzipSync(library, { level: 9 });
    writeFileSync(libraryPath, gz); synced++;
    console.log(`sync   glyphs/${libraryFile}  (${(gz.length / 1e6).toFixed(2)} MB, ${index.sets.length} sets with their index)`);
  } else console.log(`STALE  glyphs/${libraryFile}`);
}
const listing = JSON.stringify(sets, null, 2) + '\n';
const indexPath = join(glyphDir, 'index.json');
if (!existsSync(indexPath) || readFileSync(indexPath, 'utf8') !== listing) {
  stale++;
  if (!o.check) { writeFileSync(indexPath, listing); synced++; console.log('sync   glyphs/index.json'); }
  else console.log('STALE  glyphs/index.json');
}
if (existsSync(glyphDir))
  for (const f of readdirSync(glyphDir))
    if (f !== 'index.json' && f !== libraryFile && !sets.includes(f)) {
      stale++;
      if (!o.check) { rmSync(join(glyphDir, f)); console.log(`remove glyphs/${f} (stale)`); }
      else console.log(`STALE  glyphs/${f} (should be removed)`);
    }

// 3. Django layout only: cache-buster versions in tool.py (content-hash of each
//    engine file). The static site's build hashes every file itself.
if (layout.toolPy) {
  let py = readFileSync(layout.toolPy, 'utf8');
  const before = py;
  for (const f of ENGINE_FILES)
    py = py.replace(
      new RegExp(`('ocr_tool/engine/${f.replace('.', '\\.')}', 'version': ')v=[^']*(')`),
      `$1v=${versions[f]}$2`);
  if (py !== before) {
    stale++;
    if (!o.check) { writeFileSync(layout.toolPy, py); synced++; console.log('sync   tool.py cache-busters'); }
    else console.log('STALE  tool.py cache-busters');
  }
}

// A copied script does nothing until Recto's page loads it.
const idle = layout.kind === 'static' ? (scripts => ENGINE_FILES.filter(f => !scripts.includes(`engine/${f}`)))(JSON.parse(readFileSync(join(layout.plugin, 'plugin.json'), 'utf8')).scripts_after_app) : [];
if (idle.length) {
  console.error(`\nRecto does not load ${idle.map(f => `engine/${f}`).join(', ')}: add to scripts_after_app in ${join(layout.plugin, 'plugin.json')}`);
  process.exitCode = 1;
}

// Nor may Recto keep one that was renamed or dropped here: loaded after the new ones it takes their place.
const strangers = existsSync(engineDir) ? readdirSync(engineDir).filter(f => /\.m?js$/.test(f) && !ENGINE_FILES.includes(f)) : [];
if (strangers.length) {
  console.error(`\nRecto has ${strangers.map(f => `engine/${f}`).join(', ')}, which this tool does not copy. Remove it there, and from plugin.json, or name it in ENGINE_FILES`);
  process.exitCode = 1;
}

if (o.check) {
  const odd = idle.length || strangers.length;
  console.log(stale ? `\n${stale} file(s) stale — run: npm run sync:recto` : odd ? '\nThe files are in sync' : '\nRecto is in sync');
  process.exit(stale || odd ? 1 : 0);
}
console.log(synced ? `\nsynced ${synced} file(s) -> ${o.recto}` : '\nnothing to do — Recto already in sync');
