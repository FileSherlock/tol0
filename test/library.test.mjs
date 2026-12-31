// Test packing glyphs.bin and its index, loading the result with
// BlindOCR.loadSets and syncing it to Recto. The bundled free sets suffice. Also
// pack the full local bundle when available.
import test from 'node:test';
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync, gzipSync } from 'node:zlib';
import { PROVENANCE, SETS } from '../tools/glyph-registry.mjs';
import { BUNDLE_PATH, buildSetFromNpz, packBundle, readBundle } from '../tools/glyph-bundle.mjs';
import { INDEX_DIR, build, ensureIndex, loadIndex, readManifest } from '../tools/lookup-index.mjs';

const require = createRequire(import.meta.url);
const Library = require('../engine/library.js'), Blind = require('../engine/blindocr.js'), Lookup = require('../engine/lookup.js');
const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const FREE = SETS.filter(([n]) => PROVENANCE[n].src === 'free').slice(0, 5);
const bytes = a => Buffer.from(a.buffer, a.byteOffset, a.byteLength);

// a glyphs.bin of these sets, as tools/export-glyphs.mjs writes it
const binOf = sets => new Uint8Array(packBundle(sets.map(([name, font]) => {
  const s = buildSetFromNpz(join(REPO, 'assets', 'fonts', font));
  return { name, npz: font, linear: s.linear, sizePx: s.sizePx, payload: s.payload };
})));
function chunksOf(bin) {
  const dir = mkdtempSync(join(tmpdir(), 'library-'));
  try {
    writeFileSync(join(dir, 'glyphs.bin'), bin);
    const { manifest, files } = build({ bundle: readBundle(join(dir, 'glyphs.bin')), dir });
    return manifest.tiers[0].chunks.map(c => ({ sets: c.sets, bytes: files.get(c.file) }));
  } finally { rmSync(dir, { recursive: true }); }
}
const bin = binOf(FREE), chunks = chunksOf(bin), raw = await Library.pack(bin, chunks);

test('library: what is packed is what is opened, byte for byte, pixels and index', async () => {
  assert.ok(raw.length < bin.length + chunks.reduce((n, c) => n + c.bytes.length, 0), 'smaller than the two');
  const lib = await Library.open(raw);
  assert.ok(bytes(lib.bundle.buf).equals(bytes(bin)));
  assert.deepStrictEqual(lib.index.sets, FREE.map(([n]) => n));
  const { dir } = lib.bundle, want = Lookup.joinChunks(chunks.map(c => Lookup.unpack(c.bytes)), chunks.map(c => c.sets), bin, n => dir.get(n).off, n => dir.get(n));
  for (const k of Object.keys(want).filter(k => ArrayBuffer.isView(want[k]))) assert.ok(bytes(lib.index[k]).equals(bytes(want[k])), k);
});

test('library: this machine\'s whole bundle', { skip: !existsSync(BUNDLE_PATH) && 'no assets/glyphs/glyphs.bin' }, async t => {
  let index = null; try { index = loadIndex(); } catch { /* stale: test/lookup.test.mjs says so */ }
  if (!index) return t.skip('no lookup index of this bundle');
  const all = new Uint8Array(readFileSync(BUNDLE_PATH));
  const lib = await Library.open(await Library.pack(all, readManifest().tiers[0].chunks.map(c => ({ sets: c.sets, bytes: new Uint8Array(readFileSync(join(INDEX_DIR, c.file))) }))));
  assert.ok(bytes(lib.bundle.buf).equals(bytes(all)));
  for (const k of Object.keys(index).filter(k => ArrayBuffer.isView(index[k]))) assert.ok(bytes(lib.index[k]).equals(bytes(index[k])), k);
});

test('library: a set is unpacked once, when it is asked for, and it is the set loadSets gives', async () => {
  const lib = await Library.open(raw), [first] = FREE[0], one = lib.setOf(first);
  assert.strictEqual(lib.setOf(first), one);
  assert.strictEqual(lib.setOf('no such set'), null);
  const all = lib.all();
  assert.deepStrictEqual(all.map(s => s.name), [...lib.bundle.dir.keys()]);
  assert.strictEqual(all[0], one, 'the same object, not a second copy');
  assert.deepStrictEqual(await Blind.loadSets(null, { bundle: lib.bundle }), all);
  assert.deepStrictEqual((await Blind.loadSets([FREE[2][0]], { bundle: lib.bundle })).map(s => s.name), [FREE[2][0]]);
  assert.ok(lib.unions instanceof Map);
});

test('library: make() of what a Node tool has open reads the same sets', () => {
  const dir = mkdtempSync(join(tmpdir(), 'library-'));
  try {
    writeFileSync(join(dir, 'glyphs.bin'), bin);
    const bundle = readBundle(join(dir, 'glyphs.bin')), index = { sets: [] }, lib = Library.make(bundle, index);
    assert.strictEqual(lib.index, index);
    assert.strictEqual(bundle.dv, undefined, 'the tool\'s bundle is left as it is');
    const parsed = Blind.parseBundleDir(bin), plain = s => JSON.stringify([s.name, s.sizePx, s.linear, s.maxAsc, s.maxDesc, [...s.byPhy].map(([p, gs]) => [p, gs.map(g => [g.ch, g.adv, g.phx, g.dx, g.dy, g.w, g.h, [...g.bytes], [...g.alpha]])])]);
    for (const [n] of FREE.slice(0, 2)) assert.strictEqual(plain(lib.setOf(n)), plain(Blind.materializeSet(parsed, n)));
  } finally { rmSync(dir, { recursive: true }); }
});

test('library: a file that is damaged, cut short, of another version or of other sets is refused', async () => {
  const n = new DataView(raw.buffer, raw.byteOffset).getUint32(4, true), body = 8 + n, head = JSON.parse(Buffer.from(raw.subarray(8, body)).toString());
  const changed = f => { const c = raw.slice(); return f(c) ?? c; };
  // a file whose own sums are right, with another header: what only the content can tell
  const again = async f => {
    const h = structuredClone(head); f(h);
    const j = Buffer.from(JSON.stringify(h)), len = (j.length + 3) & ~3, out = new Uint8Array(8 + len + raw.length - body).fill(32, 8, 8 + len);
    out.set(raw.subarray(0, 4)); new DataView(out.buffer).setUint32(4, len, true); out.set(j, 8); out.set(raw.subarray(body), 8 + len);
    return out;
  };
  const table = body + Blind.parseBundleDir(bin).dir.get(FREE[0][0]).off;             // the first set's coverage table
  for (const [what, file, why] of [
    ['no library at all', bin, /not a glyph library/],
    ['nothing', new Uint8Array(0), /not a glyph library/],
    ['a gray', changed(c => { c[table + 20000] ^= 1; }), /damaged/],
    ['a coverage', changed(c => { c[table + 128] ^= 1; }), /damaged/],
    ['a count of letters', changed(c => { c[table + 256 + 3] = 255; }), /damaged/],
    ['the index', changed(c => { c[body + head.chunks[0].at + head.chunks[0].length - 1] ^= 1; }), /damaged/],
    ['the end is missing', raw.slice(0, raw.length - 1000), /damaged/],
    ['another version', await again(h => { h.version++; }), /version/],
    ['another glyphs.bin', await again(h => { h.sha256 = '0'.repeat(64); }), /does not give back/],
    ['another set', await again(h => { h.chunks[0].sets[1] = 'times99'; }), /other sets/],
    ['sets in another order', await again(h => { h.chunks[0].sets.reverse(); }), /other sets/],
    ['a chunk that is none', await again(h => { h.chunks[0].at += 4; }), /not a lookup chunk/],
  ]) await assert.rejects(Library.open(file), why, what);
  await assert.doesNotReject(again(() => {}).then(Library.open), 'the header rewritten as it was');
});

test('library: a bundle that could not be given back is refused when it is packed', async () => {
  const { dir } = Blind.parseBundleDir(bin), d = dir.get(FREE[0][0]);
  const other = bin.slice(), dv = new DataView(other.buffer);
  // the first picture that has pixels: two of one gray get different coverages
  let o = d.off + 4;
  for (let k = 0; ; ) { if (!k) { k = other[o + 12]; o += 13; } const m = dv.getUint16(o + 6, true) * dv.getUint16(o + 8, true); o += 10; k--; if (m) { const g = other.subarray(o, o + m), i = g.findIndex((v, x) => g.indexOf(v, x + 1) > 0); if (i >= 0) { other[o + m + i] ^= 1; break; } } o += 2 * m; }
  await assert.rejects(Library.pack(other, chunks), /two coverages/);
  await assert.rejects(Library.pack(Buffer.concat([bin, Buffer.from([0])]), chunks), /after its last set/);
});

test('loadSets: a url with a content hash may come from the browser\'s cache, any other is asked for anew', async () => {
  const asked = [], real = globalThis.fetch, file = require.resolve('../engine/blindocr.js');
  globalThis.fetch = async (url, o) => { asked.push([url, o.cache]); return { ok: true, arrayBuffer: async () => bin.slice().buffer }; };
  try {
    for (const url of ['https://x/glyphs/glyphs.bin?v=0123abcd', 'https://x/glyphs/glyphs.bin?a=1&v=0123abcd', 'https://x/glyphs/glyphs.bin', '/assets/glyphs/glyphs.bin']) {
      delete require.cache[file];                                // (it keeps the sets it loaded once)
      assert.strictEqual((await require(file).loadSets([url])).length, FREE.length);
    }
  } finally { globalThis.fetch = real; }
  assert.deepStrictEqual(asked.map(a => a[1]), ['default', 'default', 'no-store', 'no-store']);
});

// ---- the sync ----
// The tool runs from a copy of tools/ beside a small bundle of its own, into a folder that looks like Recto.
test('sync-recto: writes the library, is clean after it, and red on a stale one or an index that does not fit', () => {
  const home = mkdtempSync(join(tmpdir(), 'sync-')), repo = join(home, 'tol0'), recto = join(home, 'Recto'), plugin = join(recto, 'web', 'plugins', 'ocr_tool');
  try {
    mkdirSync(join(repo, 'assets', 'glyphs'), { recursive: true }); mkdirSync(join(repo, 'tools')); mkdirSync(plugin, { recursive: true }); mkdirSync(join(recto, 'tools'));
    for (const f of readdirSync(join(REPO, 'tools')).filter(f => f.endsWith('.mjs'))) cpSync(join(REPO, 'tools', f), join(repo, 'tools', f));
    cpSync(join(REPO, 'engine'), join(repo, 'engine'), { recursive: true }); symlinkSync(join(REPO, 'assets', 'fonts'), join(repo, 'assets', 'fonts'));
    const loads = files => writeFileSync(join(plugin, 'plugin.json'), JSON.stringify({ scripts_after_app: files.map(f => `engine/${f}`) })), scripts = readdirSync(join(repo, 'engine')).filter(f => f.endsWith('.js'));
    loads(scripts); writeFileSync(join(recto, 'tools', 'serve.mjs'), '');
    const bundleFile = join(repo, 'assets', 'glyphs', 'glyphs.bin'), indexDir = join(repo, 'assets', 'glyphs', 'lookup'), glyphs = join(plugin, 'glyphs'), file = join(glyphs, 'library.glz');
    const sync = (...args) => { const r = spawnSync(process.execPath, [join(repo, 'tools', 'sync-recto.mjs'), '--allow-partial', '--recto', recto, ...args], { encoding: 'utf8' }); return { code: r.status, out: r.stdout + r.stderr }; };
    writeFileSync(bundleFile, bin);

    // no index: refused, and nothing written
    let r = sync(); assert.strictEqual(r.code, 2, r.out); assert.match(r.out, /no lookup index[^]*Refusing to sync/); assert.deepStrictEqual(readdirSync(plugin), ['plugin.json']);
    ensureIndex({ dir: indexDir, bundle: readBundle(bundleFile) });

    r = sync(); assert.strictEqual(r.code, 0, r.out);
    assert.deepStrictEqual(readdirSync(glyphs).sort(), ['glyphs.bin', 'index.json', 'library.glz']);
    assert.deepStrictEqual(JSON.parse(readFileSync(join(glyphs, 'index.json'), 'utf8')), ['glyphs.bin'], 'loadSets takes every other entry for the name of a set');
    assert.ok(gunzipSync(readFileSync(file)).equals(bytes(raw)));
    for (const f of ['lookup.js', 'library.js', 'readlookup.js']) assert.ok(existsSync(join(plugin, 'engine', f)), f);
    r = sync('--check'); assert.strictEqual(r.code, 0, r.out); assert.match(r.out, /in sync/);
    r = sync(); assert.match(r.out, /nothing to do/);

    // a script Recto has and does not load, and one of engine/ that the tool was never told of
    loads(scripts.filter(f => f !== 'cuts.js')); r = sync('--check'); assert.strictEqual(r.code, 1, r.out); assert.match(r.out, /does not load engine\/cuts\.js/); assert.doesNotMatch(r.out, /Recto is in sync/); loads(scripts);
    writeFileSync(join(plugin, 'engine', 'old-reader.js'), ''); for (const args of [['--check'], []]) { r = sync(...args); assert.strictEqual(r.code, 1, r.out); assert.match(r.out, /Recto has engine\/old-reader\.js/); assert.doesNotMatch(r.out, /Recto is in sync/); }
    rmSync(join(plugin, 'engine', 'old-reader.js'));
    writeFileSync(join(repo, 'engine', 'new-reader.js'), ''); for (const args of [[], ['--check']]) { r = sync(...args); assert.strictEqual(r.code, 2, r.out); assert.match(r.out, /does not know: new-reader\.js/); }
    rmSync(join(repo, 'engine', 'new-reader.js'));

    // the same content compressed another way is no difference; other content, a cut file or none is
    writeFileSync(file, gzipSync(raw, { level: 1 })); r = sync('--check'); assert.strictEqual(r.code, 0, r.out);
    const other = raw.slice(); other[other.length - 1] ^= 1;
    for (const bad of [gzipSync(other), gzipSync(raw).subarray(0, 5000), null]) {
      if (bad) writeFileSync(file, bad); else rmSync(file);
      r = sync('--check'); assert.strictEqual(r.code, 1, r.out); assert.match(r.out, /STALE {2}glyphs\/library\.glz/); assert.match(r.out, /1 file\(s\) stale/);
      r = sync(); assert.strictEqual(r.code, 0, r.out); assert.ok(gunzipSync(readFileSync(file)).equals(bytes(raw)));
    }

    // glyphs.bin of other sets than the index: refused in both ways, and Recto keeps what it has
    writeFileSync(bundleFile, binOf(FREE.slice(0, 4)));
    for (const args of [[], ['--check']]) { r = sync(...args); assert.strictEqual(r.code, 2, r.out); assert.match(r.out, /another library[^]*Refusing to sync/); }
    assert.ok(readFileSync(join(glyphs, 'glyphs.bin')).equals(bytes(bin)));
  } finally { rmSync(home, { recursive: true }); }
});
