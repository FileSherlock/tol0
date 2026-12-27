// lookup-index.mjs — build and load the persistent index of engine/lookup.js.
//
//   node tools/lookup-index.mjs            build what is missing or stale
//   node tools/lookup-index.mjs --check    rebuild in memory, compare; exit 1 if it differs
//   node tools/lookup-index.mjs --force    rebuild everything
//
// The index is derived from assets/glyphs/glyphs.bin and lies beside it, in
// assets/glyphs/lookup/ — ignored by git like the bundle, because tiles of a
// licensed font are that font's pixels.
//
//   manifest.json      version and indexing parameters; the tiers; per chunk its
//                      files, their hashes and its sets; per set the hash of its
//                      rasters, size, compositing law, font file and renderer
//   <chunk>.glx        the glyph pictures, their owners and their 2×2 tiles
//
// Tier 1 holds the fonts that have read corpus documents: the registry
// (tools/glyph-registry.mjs SETS), in its order. Tier 2 is asked only about the
// rows tier 1 leaves open: stock faces at whole rows of sizes. It has a glyph
// bundle, a directory and a manifest of its own, all made by
// tools/lookup-sizes.mjs, so that glyphs.bin, which the app loads whole, stays
// what it is. A chunk is CHUNK sets in tier order and depends on them alone: a
// font added at the end of SETS rebuilds one chunk.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PROVENANCE, SETS } from './glyph-registry.mjs';
import { BUNDLE_PATH, buildSetFromNpz, parseNpy, readBundle, zipEntries } from './glyph-bundle.mjs';

const Lookup = createRequire(import.meta.url)('../engine/lookup.js');
const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const INDEX_DIR = join(dirname(BUNDLE_PATH), 'lookup');
const CHUNK = 32;

const sha = b => createHash('sha256').update(b).digest('hex').slice(0, 16);

/** the pictures of one set of a glyph bundle: [{ off, cp, ph, dx, dy, w, h }], off from the start of its payload */
export function glyphsOf(bundle, name) {
  const d = bundle.dir.get(name), { buf } = bundle, out = [];
  let o = d.off;
  const nChars = buf.readUInt32LE(o); o += 4;
  for (let i = 0; i < nChars; i++) {
    const cp = buf.readUInt32LE(o), n = buf[o + 12]; o += 13;
    for (let k = 0; k < n; k++) {
      const phx = buf[o], phy = buf[o + 1], dx = buf.readInt16LE(o + 2), dy = buf.readInt16LE(o + 4), w = buf.readUInt16LE(o + 6), h = buf.readUInt16LE(o + 8);
      o += 10;
      if (w && w < 256 && h < 256) out.push({ off: o - d.off, cp, ph: phx | phy << 2, dx, dy, w, h });
      o += 2 * w * h;
    }
  }
  return out;
}

const buildOne = (bundle, names) => Lookup.buildChunk(names.map(name => ({ name, glyphs: glyphsOf(bundle, name) })),
  (i, g) => { const at = bundle.dir.get(names[i]).off + g.off; return bundle.buf.subarray(at, at + g.w * g.h); });

function setCard(bundle, name) {
  const d = bundle.dir.get(name), npz = join(REPO, 'assets', 'fonts', d.font), p = PROVENANCE[name] ?? { font: d.font, em64: Math.trunc(d.sizePx * 64), src: 'system' };
  let meta = {};
  if (existsSync(npz)) meta = JSON.parse(Buffer.from(parseNpy(zipEntries(readFileSync(npz)).get('meta.npy')()).bytes).toString('utf8'));
  return { rasters: sha(bundle.buf.subarray(d.off, d.off + d.len)), sizePx: d.sizePx, law: d.linear ? 'linear' : 'plain',
    font: p.font ?? p.from ?? null, em64: p.em64 ?? null, licence: p.src ?? null, npz: d.font, renderer: meta.pipeline ?? null };
}

/** what a tier holds now: the registry's sets that the bundle has, or all of the sizes' own bundle */
const rosterOf = (bundle, tier) => (tier === 1 ? SETS.map(([n]) => n).filter(n => bundle.dir.has(n)) : [...bundle.dir.keys()]);

/** build(…) → { manifest, files: Map(name → bytes), reused } — chunks whose sets and parameters are unchanged are taken from `old` */
export function build({ bundle = readBundle(), old = null, dir = INDEX_DIR, tier = 1 } = {}) {
  const manifest = { version: Lookup.PARAMS.version, params: Lookup.PARAMS, tiers: [], sets: {} }, files = new Map();
  let reused = 0;
  const chunks = [], sets = rosterOf(bundle, tier);
  for (let k = 0; k * CHUNK < sets.length; k++) {
    const names = sets.slice(k * CHUNK, (k + 1) * CHUNK);
    for (const n of names) manifest.sets[n] = old?.sets?.[n]?.rasters === sha(bundle.buf.subarray(bundle.dir.get(n).off, bundle.dir.get(n).off + bundle.dir.get(n).len)) ? old.sets[n] : setCard(bundle, n);
    const key = sha(JSON.stringify([Lookup.PARAMS, names.map(n => [n, manifest.sets[n].rasters])]));
    const was = old?.tiers?.find(t => t.tier === tier)?.chunks.find(c => c.key === key);
    if (was && existsSync(join(dir, was.file)) && sha(readFileSync(join(dir, was.file))) === was.hash) { chunks.push(was); reused++; continue; }
    const c = buildOne(bundle, names), file = `t${tier}-${String(k).padStart(3, '0')}-${key.slice(0, 8)}.glx`, bytes = Lookup.pack(c);
    files.set(file, bytes);
    chunks.push({ key, sets: names, pictures: c.rSet.length, glyphs: c.oSet.length, tiles: c.tR.length, file, hash: sha(bytes), bytes: bytes.length });
  }
  manifest.tiers.push({ tier, chunks });
  return { manifest, files, reused };
}

export const readManifest = (dir = INDEX_DIR) => { try { return JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')); } catch { return null; } };

/** build what is stale and write it; returns { manifest, built, reused } */
export function ensureIndex({ dir = INDEX_DIR, force = false, bundle = readBundle(), tier = 1 } = {}) {
  const old = force ? null : readManifest(dir), r = build({ bundle, old: old?.version === Lookup.PARAMS.version ? old : null, dir, tier });
  mkdirSync(dir, { recursive: true });
  for (const [f, b] of r.files) writeFileSync(join(dir, f), b);
  const text = JSON.stringify(r.manifest, null, 1) + '\n';
  if (!existsSync(join(dir, 'manifest.json')) || readFileSync(join(dir, 'manifest.json'), 'utf8') !== text) writeFileSync(join(dir, 'manifest.json'), text);
  const keep = new Set(r.manifest.tiers.flatMap(t => t.chunks.map(c => c.file)));
  for (const f of readdirSync(dir)) if (/\.glx$/.test(f) && !keep.has(f)) rmSync(join(dir, f));      // chunks of an older roster
  return { manifest: r.manifest, built: r.files.size, reused: r.reused };
}

/**
 * loadIndex({ tier }) → an index ready for Lookup.scan, or null when none is
 * built. One that is not the library as it is now stops the load: another
 * roster (a font added since would silently never be searched), other rasters
 * of a set, or a chunk file that is not the one the manifest names.
 */
export function loadIndex({ dir = INDEX_DIR, tier = 1, bundle = readBundle() } = {}) {
  const m = readManifest(dir);
  if (!m || m.version !== Lookup.PARAMS.version) return null;
  const stale = why => { throw new Error(`the lookup index ${why} — run: node tools/lookup-${tier === 1 ? 'index' : 'sizes'}.mjs`); };
  const { chunks } = m.tiers.find(t => t.tier === tier), has = chunks.flatMap(c => c.sets), want = rosterOf(bundle, tier);
  const added = want.filter(n => !has.includes(n)), gone = has.filter(n => !want.includes(n));
  if (added.length || gone.length) stale('is of another library:' + (added.length ? ` lacks ${added.join(', ')}` : '') + (gone.length ? ` still holds ${gone.join(', ')}` : ''));
  if (has.some((n, i) => n !== want[i])) stale('has the sets in another order');
  for (const n of has) { const d = bundle.dir.get(n); if (sha(bundle.buf.subarray(d.off, d.off + d.len)) !== m.sets[n].rasters) stale(`was built from other rasters of ${n}`); }
  const files = chunks.map(c => { const f = join(dir, c.file); if (!existsSync(f)) stale(`lacks its file ${c.file}`); const b = readFileSync(f); if (sha(b) !== c.hash) stale(`has a damaged file ${c.file}`); return b; });
  return Lookup.joinChunks(files.map(Lookup.unpack), chunks.map(c => c.sets), bundle.buf, n => bundle.dir.get(n).off, n => bundle.dir.get(n));
}

/** a bundle put together from .npz files, for a clone without glyphs.bin: { buf, dir } as readBundle gives it */
export function bundleFrom(names) {
  const dir = new Map(), parts = []; let off = 0;
  for (const name of names) {
    const font = SETS.find(([n]) => n === name)[1], s = buildSetFromNpz(join(REPO, 'assets', 'fonts', font));
    dir.set(name, { name, font, linear: s.linear, sizePx: s.sizePx, off, len: s.payload.length }); parts.push(s.payload); off += s.payload.length;
  }
  return { buf: Buffer.concat(parts), dir };
}

/** an index of these sets that lives in memory only */
export function memoryIndex(bundle, names = [...bundle.dir.keys()]) {
  const chunks = []; for (let k = 0; k < names.length; k += CHUNK) chunks.push(names.slice(k, k + CHUNK));
  return Lookup.joinChunks(chunks.map(c => buildOne(bundle, c)), chunks, bundle.buf, n => bundle.dir.get(n).off, n => bundle.dir.get(n));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const arg = process.argv[2];
  if (arg && !['--check', '--force'].includes(arg)) { console.error('usage: node tools/lookup-index.mjs [--check | --force]'); process.exit(2); }
  if (arg === '--check') {
    const have = readManifest(), want = build({}), same = have && JSON.stringify(have) === JSON.stringify(want.manifest) &&
      [...want.files].every(([f, b]) => existsSync(join(INDEX_DIR, f)) && Buffer.compare(readFileSync(join(INDEX_DIR, f)), Buffer.from(b)) === 0);
    console.log(same ? `ok    the lookup index ⇔ glyphs.bin (${Object.keys(have.sets).length} sets)` : 'FAIL  the lookup index is missing or stale — run: node tools/lookup-index.mjs');
    process.exit(same ? 0 : 1);
  }
  const t = performance.now(), r = ensureIndex({ force: arg === '--force' }), all = r.manifest.tiers.flatMap(x => x.chunks), sum = f => all.reduce((a, c) => a + f(c), 0);
  console.log(`${INDEX_DIR}: ${Object.keys(r.manifest.sets).length} sets, ${sum(c => c.glyphs)} glyphs as ${sum(c => c.pictures)} pictures, ` +
    `${sum(c => c.tiles)} tiles, ${(sum(c => c.bytes) / 1e6).toFixed(1)} MB; ` +
    `${r.built} chunks built, ${r.reused} kept, ${((performance.now() - t) / 1000).toFixed(1)} s`);
}
