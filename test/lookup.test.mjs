// lookup.test.mjs — engine/lookup.js finds the fonts of a page by itself.
//
// The hard cases (tools/lookup/cases.mjs, shown to be readable by
// test/lookup-cases.test.mjs) are read here without a word about their fonts.
// The drawn ones search every free set of the repo, so a fresh clone runs
// them; the real pages search this machine's whole library and are skipped by
// name where a document or a set is missing.
import test from 'node:test';
import assert from 'node:assert';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Engine from '../engine/ocr-engine.js';
import { PROVENANCE, SETS } from '../tools/glyph-registry.mjs';
import { BUNDLE_PATH, readBundle } from '../tools/glyph-bundle.mjs';
import { loadSet } from '../tools/read-core.mjs';
import { build, bundleFrom, ensureIndex, loadIndex, memoryIndex } from '../tools/lookup-index.mjs';
import { CERTIFIED, DASHES, DRAWN, FEW_GRAYS, HYPHENS, WITHHELD, closeRows, evenGrays, freeSet, twoInks, underBar } from '../tools/lookup/cases.mjs';
import { PAGES, missing, openPage } from '../tools/lookup/pages.mjs';
import { readCertified } from '../tools/lookup/readers.mjs';
import { readLookup } from '../tools/lookup/read.mjs';
import { diff, records, rowOf, score } from '../tools/lookup/compare.mjs';

const Lookup = createRequire(import.meta.url)('../engine/lookup.js');
const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const FREE = SETS.map(([n]) => n).filter(n => PROVENANCE[n].src === 'free');
const have = existsSync(BUNDLE_PATH) ? readBundle().dir : new Map();
const page = id => PAGES.find(p => p.id === id);
const lacks = (id, ...sets) => missing(page(id)) ?? (sets.some(s => !have.has(s)) ? `set ${sets.find(s => !have.has(s))} not in the bundle` : false);
let freeIx = null; const freeIndex = () => (freeIx ??= memoryIndex(bundleFrom(FREE)));
const readFree = (c, opts = {}) => Lookup.readPage(freeIndex(), c.page, { quant: c.quant, sets: freeSet, ...opts });
const rows = recs => recs.map(r => [r.unread ? `unread ${r.top}` : rowOf(r), r.text, r.fails]);

// ---- the index ----

test('index: identical pictures are stored once, every owner kept', () => {
  const ix = memoryIndex(bundleFrom([DASHES.set])), glyphs = freeSet(DASHES.set).byPhy.get(0);
  assert.strictEqual(ix.oSet.length, glyphs.length);
  assert.ok(ix.rAt.length < glyphs.length);
  for (let r = 0; r < ix.rAt.length; r++) for (let o = ix.oFrom[r]; o < ix.oFrom[r + 1]; o++) {
    const g = glyphs.find(q => q.ch === String.fromCodePoint(ix.oCp[o]) && q.phx * 4 === (ix.oPh[o] & 3));
    assert.deepStrictEqual([ix.rW[r], ix.rH[r], ix.oDx[o], ix.oDy[o]], [g.w, g.h, g.dx, g.dy]);
    assert.strictEqual(Buffer.compare(Buffer.from(g.bytes), ix.buf.subarray(ix.rAt[r], ix.rAt[r] + g.w * g.h)), 0);
  }
});

test('index: what is written is what is loaded; a font added at the end rebuilds one chunk; stale rasters stop the load', () => {
  const dir = mkdtempSync(join(tmpdir(), 'lookup-'));
  try {
    const bundle = bundleFrom(FREE.slice(0, 6));
    const a = ensureIndex({ dir, bundle }); assert.deepStrictEqual([a.built, a.reused], [1, 0]);
    const ix = loadIndex({ dir, bundle }), mem = memoryIndex(bundle);
    assert.deepStrictEqual(ix.sets, FREE.slice(0, 6));
    for (const k of ['rAt', 'rW', 'rH', 'rInk', 'oFrom', 'oSet', 'oCp', 'oPh', 'oDx', 'oDy', 'tT', 'tR', 'tX', 'tY']) assert.deepStrictEqual(ix[k], mem[k], k);
    assert.deepStrictEqual([ensureIndex({ dir, bundle }).built, ensureIndex({ dir, bundle }).reused], [0, 1]);
    const other = { buf: Buffer.from(bundle.buf), dir: bundle.dir }; other.buf[other.buf.length - 1] ^= 1;
    assert.throws(() => loadIndex({ dir, bundle: other }), /other rasters/);
    assert.strictEqual(build({ bundle: other, old: a.manifest, dir }).reused, 0);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('index: the persisted index is current and every set of the bundle is in it', { skip: !have.size ? 'no glyph bundle' : existsSync(join(dirname(BUNDLE_PATH), 'lookup', 'manifest.json')) ? false : 'no index built (node tools/lookup-index.mjs)' }, () => {
  assert.deepStrictEqual([...loadIndex().sets].sort(), SETS.map(([n]) => n).filter(n => have.has(n)).sort());
});

// ---- the drawn cases ----

// the work ends within its limit, and no line comes out clean with other letters than the reader finds there knowing the font
function bounded(r, known) {
  assert.ok(r.report.checks < Lookup.LIMITS.maxChecks * 1.1 && r.report.fonts.length <= Lookup.LIMITS.maxSets);
  const at = new Map(known.filter(l => !l.unread).flatMap(l => l.glyphs.map(g => [rowOf(l) + '|' + g[1], g[0]])));
  for (const l of records(r.lines)) if (!l.unread && l.clean) for (const g of l.glyphs) assert.strictEqual(at.get(rowOf(l) + '|' + g[1]) ?? g[0], g[0], l.text);
}

for (const c of DRAWN) test(`drawn: ${c.id}`, async () => {
  const d = c.make(), r = await readFree(d), recs = records(r.lines);
  if (c.whole === false) {                              // 8 and 4 grays: the reader itself does not read them with the font known
    const known = records((await Engine.readPage(c.make().page, [...new Set(d.truth.map(t => t.font))].map(freeSet), { tol: 0, quant: d.quant })).lines);
    return bounded(r, known);
  }
  const real = new Set(c.fonts ?? d.truth.map(t => t.font));
  for (const f of real) assert.ok(r.report.fonts.some(n => n.set === f), `${f} was not nominated: ${r.report.fonts.map(f => f.set)}`);
  assert.strictEqual(r.report.search, 'SHORTLIST');
  assert.deepStrictEqual(rows(recs), d.truth.map(t => [t.row, t.text, 0]));
  assert.ok(recs.every(x => x.clean));
});

test('two colours of ink: each is looked up through its own intervals', async () => {
  const { lines, report } = await readFree(twoInks());
  assert.deepStrictEqual(records(lines).map(r => [r.baseline, r.fails]), [[60, 0], [90, 0], [140, 0], [170, 0]]);
  assert.strictEqual(report.pens, 2);
  assert.deepStrictEqual(report.fonts.map(f => f.set).sort(), ['dejavuserif786', 'nimbusrom1024']);
});

test('under a bar: a letter only the shortlist finds unique is not claimed', async () => {
  const c = underBar(), clips = lines => lines.filter(L => L.set).flatMap(L => L.glyphs.filter(g => g.clip).map(g => g.ch));
  const told = await Engine.readPage({ ...c.page }, [Engine.unionSets(c.pool.map(freeSet))], { tol: 0 });
  assert.deepStrictEqual(clips(told.lines), ['K'], 'the reader, told the two fonts, claims it');
  const { lines, report } = await readFree(underBar());
  assert.deepStrictEqual(clips(lines), []);
  assert.strictEqual(report.refusedUnderBars, 1);
  assert.strictEqual(records(lines).find(r => r.baseline === c.row).text.replace(/\s+/g, ' '), 'From: <office>');
});

test('rows closer than a letter is tall: read with a taller window', async () => {
  const c = closeRows(), alone = await Engine.readPage({ ...c.page }, [freeSet('nimbussanslin1023')], { tol: 0 });
  assert.ok(score(records(alone.lines)).fails > 0, 'the plain read leaves marks here');
  const { lines, report } = await readFree(closeRows());
  assert.ok(score(records(lines)).complete);
  assert.ok(report.won['taller window'] > 0);
});

test('dashes: the line says that – could be — and the other way round, and claims no unique reading', async () => {
  const c = DASHES.make(), { lines } = await readFree(c), [L] = lines;
  assert.strictEqual(L.clean, true);
  assert.strictEqual(L.identity, 'AMBIGUOUS');
  assert.deepStrictEqual(L.ambiguous.map(a => [a.ch, a.also]).map(([ch, also]) => [ch, ...also].sort().join('')), ['–—', '–—']);
  assert.ok(lines.every(l => !/UNIQUE/.test(l.identity)));
});

// ---- withheld fonts: bounded, honest ----

test('withheld: a drawn page whose font the library lacks is given up on, not misread', async () => {
  const c = DRAWN.find(d => d.id.startsWith('lone 42')).make(), truth = c.truth;
  const r = await readFree(c, { without: ['nimbusrom1024', 'nimbusromlin1024', 'nimbusromg35_1024'] });
  assert.strictEqual(r.report.fonts[0]?.set, 'dejavuserif786');
  const recs = records(r.lines), field = recs.find(x => x.baseline === 180);
  assert.deepStrictEqual([field.text, field.clean], ['42', true]);
  for (const x of recs) if (x.clean) assert.strictEqual(x.text, truth.find(t => t.row === rowOf(x)).text);
  assert.ok(r.report.regions.length >= 4 && r.report.regions.every(g => ['UNKNOWN_FONT', 'NO_FONT_READS_IT', 'UNEXPLAINED_INK'].includes(g.reason)));
});

for (const w of WITHHELD) test(`withheld: ${w.id} without ${w.font} costs bounded work and certifies nothing false`, { skip: lacks(w.id, w.font) }, async () => {
  const p = page(w.id), was = records((await readCertified(p)).lines), r = await readLookup(p, { without: [w.font] }), recs = records(r.lines);
  assert.ok(r.report.fonts.length <= Lookup.LIMITS.maxSets && r.report.checks <= Lookup.LIMITS.maxChecks);
  assert.ok(!r.report.fonts.some(f => f.set === w.font));
  for (const x of recs) if (x.clean) assert.ok(was.some(y => rowOf(y) === rowOf(x) && y.text.includes(x.text)), `clean and wrong: ${JSON.stringify(x.text)} on row ${rowOf(x)}`);
  assert.ok(score(recs).clean < was.length / 10, 'the font is in the library under another name');
  assert.ok(r.report.regions.length > 0);
});

test('a page over its work limit says so', async () => {
  const r = await readFree(DRAWN[0].make(), { limits: { maxChecks: 5 } });
  assert.strictEqual(r.report.search, 'BUDGET_EXHAUSTED');
});

test('a bilevel page is not looked up', async () => {
  const { draw } = await import('../tools/lookup/cases.mjs');
  const r = await readFree(draw([{ font: 'nimbusrom1024', text: 'black and white', x: 30, y: 40 }], { Q: evenGrays(2) }));
  assert.strictEqual(r.report.levels, 2);
  assert.strictEqual(r.report.checks, 0);
  assert.deepStrictEqual(r.report.regions.map(g => g.reason), ['UNKNOWN_FONT']);
});

// ---- the real pages ----

for (const c of CERTIFIED) test(`automatic pools: ${c.id} reads as its certified pool ${c.pool}`, { skip: lacks(c.id) }, async t => {
  const pool = await readCertified(page(c.id)); if (pool.skipped) return t.skip(pool.skipped);
  const a = records(pool.lines), r = await readLookup(page(c.id)), b = records(r.lines);
  assert.ok(score(b).fails <= c.fails, `${score(b).fails} unread`);
  assert.deepStrictEqual(rows(b), rows(a));
  assert.ok(r.report.pools.some(p => p.length > 1));
});

test(`hyphens: all ${HYPHENS.count} of ${HYPHENS.id} are found by the lookup itself`, { skip: lacks(HYPHENS.id, HYPHENS.font) }, async () => {
  const ix = memoryIndex(readBundle(), [HYPHENS.font]), { page: pg } = await openPage(page(HYPHENS.id));
  const { hits } = Lookup.scan(ix, pg), at = new Set();
  for (let k = 0; k < hits.length; k += 3) for (let o = ix.oFrom[hits[k]]; o < ix.oFrom[hits[k] + 1]; o++) if (ix.oCp[o] === 45) at.add((hits[k + 1] - ix.oDx[o]) + (ix.oPh[o] & 3) / 4 + '|' + (hits[k + 2] - ix.oDy[o]));
  const { lines } = await Engine.readPage(pg, [loadSet(HYPHENS.font)], { tol: 0 });
  const missed = lines.flatMap(L => L.glyphs.filter(g => g.ch === '-' && !at.has(g.pen + '|' + L.baseline)).map(g => [L.baseline, g.pen]));
  assert.deepStrictEqual(missed, []);
});

for (const n of FEW_GRAYS.levels) test(`few grays: ${FEW_GRAYS.id} at ${n} levels ${n >= FEW_GRAYS.whole ? 'reads as before' : 'costs bounded work and certifies nothing false'}`, { skip: lacks(FEW_GRAYS.id, FEW_GRAYS.font) }, async () => {
  const Q = evenGrays(n), pg = async () => { const { page: q } = await openPage(page(FEW_GRAYS.id)); q.gray = Uint8Array.from(q.gray, v => Q[v]); return q; };
  const known = records((await Engine.readPage(await pg(), [loadSet(FEW_GRAYS.font)], { tol: 0, quant: Q })).lines);
  const r = await readLookup(page(FEW_GRAYS.id), { quant: Q, page: await pg() });
  if (n < FEW_GRAYS.whole) return bounded(r, known);
  assert.strictEqual(r.report.search, 'SHORTLIST');
  assert.strictEqual(r.report.fonts[0].set, FEW_GRAYS.font);
  assert.deepStrictEqual(rows(records(r.lines)), rows(known));
});

test('the reader the user sees does not use the lookup', () => {
  for (const f of ['blindocr.js', 'ocr-engine.js']) assert.ok(!/lookup\.js|OCRLookup/.test(readFileSync(join(REPO, 'engine', f), 'utf8')), f);
});
