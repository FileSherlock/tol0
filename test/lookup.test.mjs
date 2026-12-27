// lookup.test.mjs — engine/lookup.js finds the fonts of a page by itself.
//
// The hard cases (tools/lookup/cases.mjs, shown to be readable by
// test/lookup-cases.test.mjs) are read here without a word about their fonts.
// The drawn ones search every free set of the repo, so a fresh clone runs
// them; the real pages search this machine's whole library and are skipped by
// name where a document or a set is missing.
import test from 'node:test';
import assert from 'node:assert';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Engine from '../engine/ocr-engine.js';
import Blind from '../engine/blindocr.js';
import { PROVENANCE, SETS } from '../tools/glyph-registry.mjs';
import { BUNDLE_PATH, readBundle } from '../tools/glyph-bundle.mjs';
import { loadSet, pageResult } from '../tools/read-core.mjs';
import { expandPage, slimPage } from '../tools/bulk/slim.mjs';
import { build, bundleFrom, ensureIndex, loadIndex, memoryIndex } from '../tools/lookup-index.mjs';
import { CERTIFIED, DASHES, DRAWN, FEW_GRAYS, HYPHENS, WITHHELD, closeRows, draw, eitherLetter, evenGrays, freeSet, mostlyHidden, twoInks, underBar } from '../tools/lookup/cases.mjs';
import { PAGES, missing, openPage } from '../tools/lookup/pages.mjs';
import { readCertified } from '../tools/lookup/readers.mjs';
import { readLookup } from '../tools/lookup/read.mjs';
import { diff, digest, records, rowOf, score } from '../tools/lookup/compare.mjs';
import { openSink } from '../tools/bulk/sink.mjs';
import { count, run as compareOne } from '../tools/bulk/job-compare.mjs';
import { addUp } from '../tools/lookup-report.mjs';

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
    // another library than the one it was built from: a font more, a font fewer
    assert.throws(() => loadIndex({ dir, bundle: bundleFrom(FREE.slice(0, 7)) }), new RegExp(`lacks ${FREE[6]}.*run: node tools/lookup-index`));
    assert.throws(() => loadIndex({ dir, bundle: bundleFrom(FREE.slice(0, 5)) }), new RegExp(`still holds ${FREE[5]}`));
    // a chunk file that is not the one the manifest names
    const file = join(dir, a.manifest.tiers[0].chunks[0].file), bytes = readFileSync(file); bytes[bytes.length - 8] ^= 1; writeFileSync(file, bytes);
    assert.throws(() => loadIndex({ dir, bundle }), /damaged file/);
    rmSync(file); assert.throws(() => loadIndex({ dir, bundle }), /lacks its file/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('index: the persisted index is current and every set of the bundle is in it', { skip: !have.size ? 'no glyph bundle' : existsSync(join(dirname(BUNDLE_PATH), 'lookup', 'manifest.json')) ? false : 'no index built (node tools/lookup-index.mjs)' }, () => {
  assert.deepStrictEqual([...loadIndex().sets].sort(), SETS.map(([n]) => n).filter(n => have.has(n)).sort());
});

// ---- the drawn cases ----

// the work ends within its limit, and no line comes out clean with other letters than the reader finds there knowing the font
function bounded(r, known) {
  assert.ok(r.report.checks <= Lookup.LIMITS.maxChecks && r.report.fonts.length <= Lookup.LIMITS.maxSets);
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

test('under a bar: the one-pixel K stays marked in the UI, JSON and compact bulk read', async () => {
  const c = underBar();
  const { lines, objects } = await Blind.readPage(c.page, c.pool.map(freeSet), { tol: 0, union: true });
  const L = lines.find(l => l.baseline === c.row), entry = L.entries.find(e => e.unproven);
  assert.deepStrictEqual([entry.ch, entry.visible, L.text[entry.i]], ['K', 1, 'K']);
  const { json, texts, tot } = pageResult(1, lines, objects);
  assert.strictEqual(tot.unproven, 1);
  const saved = expandPage(JSON.parse(JSON.stringify(slimPage(json))));
  const row = saved.lines.find(l => l.baseline === c.row);
  assert.deepStrictEqual(row.barEvidence, [{ index: 5, visible: 1, unproven: true }]);
  assert.deepStrictEqual(row.glyphs[5], ['K', entry.pen, entry.clip]);
  assert.ok(texts.includes(row.text) && row.text.includes('K'));
  assert.ok(saved.lines.every(l => l === row || !l.barEvidence));
});

test('under a bar: a letter only the shortlist finds unique is not claimed', async () => {
  const c = underBar(), clips = lines => lines.filter(L => L.set).flatMap(L => L.glyphs.filter(g => g.clip).map(g => g.ch));
  const told = await Engine.readPage({ ...c.page }, [Engine.unionSets(c.pool.map(freeSet))], { tol: 0 });
  assert.deepStrictEqual(clips(told.lines), ['K'], 'the reader, told the two fonts, claims it');
  const narrow = await Lookup.readPage(memoryIndex(bundleFrom(c.pool)), underBar().page, { sets: freeSet });
  assert.deepStrictEqual(clips(narrow.lines), ['K']);
  assert.strictEqual(narrow.report.unprovenUnderBars, 1);
  const { lines, report } = await readFree(underBar());
  assert.deepStrictEqual(clips(lines), []);
  assert.strictEqual(report.refusedUnderBars, 1);
  assert.strictEqual(report.unprovenUnderBars, 0, 'a refusal is not also a retained warning');
  assert.strictEqual(records(lines).find(r => r.baseline === c.row).text.replace(/\s+/g, ' '), 'From: <office>');
});

// Hand-made pictures, two sets of one size. `Y` is `X` with other ink everywhere
// but in its last two columns; only `a` has pictures at the ½-row phase, where a
// picture is the whole-row one a row further down.
function twoSets() {
  const X = [90, 200, 40, 170, 60, 30, 150, 220, 110, 80, 250, 120, 70, 210, 140, 20], Y = X.map((v, i) => (i % 4 < 2 ? 255 - v : v)), W = X.map((v, i) => (i === 15 ? 21 : v));
  const buf = Uint8Array.from([...X, ...Y, ...W]), glyph = (ch, off, ph) => ({ off, cp: ch.codePointAt(0), ph: ph << 2, dx: 0, dy: ph ? -3 : -4, w: 4, h: 4 });
  const sets = [{ name: 'a', glyphs: [glyph('X', 0, 0), glyph('X', 0, 1), glyph('W', 32, 0)] }, { name: 'b', glyphs: [glyph('Y', 16, 0)] }];
  return { X, Y, ix: Lookup.joinChunks([Lookup.buildChunk(sets, (i, g) => buf.subarray(g.off, g.off + g.w * g.h))], [['a', 'b']], buf, () => 0, () => ({ sizePx: 16 })) };
}

test('under a bar: rivals are asked in both row phases, whichever the line was read in', () => {
  const { X, Y, ix } = twoSets(), w = 20, h = 12, at = (x, y) => (4 + y) * w + 6 + x;             // both stand on row 8
  for (const drawn of [X, Y]) for (const hide of [2, 0]) {
    const gray = new Uint8Array(w * h).fill(255), mask = new Uint8Array(w * h);
    drawn.forEach((v, i) => { gray[at(i % 4, i >> 2)] = v; });
    for (let y = 0; y < 4; y++) for (let x = 0; x < hide; x++) { gray[at(x, y)] = 0; mask[at(x, y)] = 2; }
    const accept = (i, p) => gray[i] === p, line = (baseline, phy, ch, font) => ({ baseline, phy, font, glyphs: [{ ch, pen: 6, adv: 4 }] });
    const ask = (...l) => { const L = line(...l); return Lookup.rivalsAtBar(ix, { w, h, gray }, mask, accept, L, L.glyphs[0]); };
    if (!hide) { assert.strictEqual(ask(8, 0, drawn === X ? 'X' : 'Y', drawn === X ? 'a' : 'b'), null, 'nothing hidden, nothing to ask'); continue; }
    assert.deepStrictEqual(ask(8, 0, 'X', 'a'), ['Y']);
    assert.deepStrictEqual(ask(7, .5, 'X', 'a'), ['Y'], 'b has no picture at this phase, and is a rival all the same');
    assert.deepStrictEqual(ask(8, 0, 'Y', 'b'), ['X']);
  }
});

test('under a bar: the line above does not decide which letter is claimed', { skip: ['arial16', 'nimbusromilin1024'].some(n => !have.has(n)) ? 'needs arial16 and nimbusromilin1024' : false }, async () => {
  const ix = memoryIndex(readBundle(), ['arial16', 'nimbusromilin1024']), sets = loadSet;
  for (const above of [false, true]) {
    assert.deepStrictEqual(eitherLetter({ sets, above }).page.gray, eitherLetter({ sets, above, other: true }).page.gray, 'the page does not say which was drawn');
    const { lines, report } = await Lookup.readPage(ix, eitherLetter({ sets, above }).page, { sets });
    assert.strictEqual(report.refusedUnderBars, 1);
    assert.ok(lines.every(L => !L.glyphs.some(g => g.clip)));
  }
});

test('beside a bar: a letter half or more visible stays, and the line says what else it could be', async () => {
  const make = text => draw([{ font: 'nimbusrom1024', text, x: 60, y: 68 }, { font: 'nimbusrom1024', text: 'the office of the list', x: 60, y: 110 }]), c = make('Alone');
  const { mask } = Engine.detectObjects(c.page), L = (await Engine.readPage(c.page, [freeSet('nimbusrom1024')], { tol: 0 })).lines[0], A = L.glyphs[0];
  const ask = () => Lookup.rivalsAtBar(freeIndex(), c.page, mask, (i, p) => c.page.gray[i] === p, L, A);
  assert.strictEqual(ask(), null);
  for (let y = 50; y < 59; y++) mask.fill(2, y * c.page.w + 55, y * c.page.w + 80);                 // over the letter's tip: an accent could stand there
  assert.ok(['À', 'Á', 'Ä'].every(ch => ask().includes(ch)) && !ask().includes('A'));
});

test('ink under a bar is no evidence for a font', async () => {
  const c = mostlyHidden(), r = await readFree(c);
  assert.deepStrictEqual(r.report.fonts, []);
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

test('twins: of two versions of Times that explain the same letters, the one that reads the rest is found', { skip: lacks('email p1', 'times16', 'tnr8_16') }, async () => {
  const p = page('email p1'), { page: pg, quant } = await openPage(p), was = records((await Engine.readPage(pg, [loadSet('times16')], { tol: 0, quant })).lines);
  const { lines, report } = await readLookup(p), [f] = report.fonts;
  assert.ok([['times16', 'tnr8_16'], ['tnr8_16', 'times16']].some(([a, b]) => f.set === a && f.twins.includes(b)), JSON.stringify(report.fonts));
  assert.strictEqual(diff(was, records(lines)).lost, 0);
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
  assert.strictEqual(r.report.checks, 5);
  // …inside one row of pixels too: a page of two rows, one pattern of the library all along it
  const ix = memoryIndex(bundleFrom(['nimbusrombd1024'])), [a, b, d, e] = ix.tT;
  const strip = { w: 256, h: 2, gray: Uint8Array.from({ length: 512 }, (_, i) => (i < 256 ? (i % 2 ? a : b) : (i % 2 ? d : e))) };
  const s = Lookup.scan(ix, strip, { limits: { maxChecks: 5 } });
  assert.deepStrictEqual([s.checks, s.exhausted], [5, true]);
  const all = Lookup.scan(ix, strip), just = Lookup.scan(ix, strip, { limits: { maxChecks: all.checks } });
  assert.deepStrictEqual([all.exhausted, just.exhausted], [false, false], 'a limit just met cut nothing off');
});

test('a font left out by a limit: its rows say the search was cut short, not that the font is unknown', async () => {
  const ix = memoryIndex(bundleFrom(['nimbusrom1024', 'dejavuserif786'])), r = await Lookup.readPage(ix, twoInks().page, { sets: freeSet, limits: { maxSets: 1 } });
  assert.deepStrictEqual([r.report.search, r.report.cut], ['BUDGET_EXHAUSTED', 1]);
  assert.ok(r.report.regions.length > 0 && r.report.regions.every(g => g.reason === 'BUDGET_EXHAUSTED'));
});

// ---- counting ----

test('a line with ink left over is not certified: not in the counts, not in the saved baseline', () => {
  const line = residual => ({ baseline: 10, phy: 0, text: 'a', fails: 0, failCols: [], residual, clean: !residual, glyphs: [['a', 1]] });
  const [a, b] = [0, 1].map(r => [line(r)]);
  assert.deepStrictEqual([count(a), count(b)].map(s => [s.whole, s.clean, s.unmarkedWhole, s.unmarked]), [[true, 1, true, 1], [false, 0, true, 1]]);
  assert.strictEqual(diff(a, b).lost, 1);
  const [x, y] = [digest(a), digest(b)];
  assert.notStrictEqual(x.certificate, y.certificate);
  assert.deepStrictEqual({ ...x, certificate: 0 }, { ...y, certificate: 0 });
});

test('a document is compared with the read of the same bytes, not of the same name', async () => {
  const path = join(REPO, 'synth', 'out', 'email.pdf');
  await assert.rejects(compareOne({ path, name: 'email.pdf', v1: { name: 'email.pdf', sha: 'another file', p: [] } }, {}, {}), /not the file/);
});

test('the second look with every font stops at its time, and a row it did not finish is not counted', async () => {
  // the memo without its fonts in the index: every row is left open, and the plain reader has them
  const path = join(REPO, 'synth', 'out', 'memo.pdf'), roster = JSON.parse(readFileSync(path.replace('.pdf', '.answer.json'), 'utf8')).read.sets;
  const sha = createHash('sha256').update(readFileSync(path)).digest('hex').slice(0, 16);
  const v1 = { name: 'memo.pdf', sha, pages: 1, p: [{ pno: 1, lines: [] }], pms: [0] }, ctx = { index: memoryIndex(bundleFrom(['dejavuserif786'])), sets: freeSet, roster, without: [], unions: new Map() };
  const look = async recallS => (await compareOne({ path, v1 }, { recallS }, ctx)).p[0].all;
  const none = await look(1e-6), all = await look(60);
  assert.deepStrictEqual([none.done, none.cut], [0, true]);
  assert.ok(all.bands > 0 && all.done === all.bands && !all.cut && all.d.gained > 0, JSON.stringify({ ...all, d: 0 }));
});

test('the report counts a run whose parts were closed and compressed, each document once', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'lookup-run-'));
  try {
    const sink = openSink(dir, { partBytes: 1 }), no = { v1: false, lk: false, eq: false };
    sink.logRun({ job: 'compare', config: { glyphs: ['nimbus791'], recallS: 0 }, documents: 3, workers: 1, versions: { lookup: 'x' } });
    for (const name of ['a', 'b', 'c', 'a']) sink.write(name, 'ok', 1, { name, pages: 1, right: no, rightUnmarked: no, p: [{ pno: 1, skipped: 'blank' }] }, []);
    await sink.close();
    assert.strictEqual(addUp(dir).documents, 3);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a bilevel page is not looked up', async () => {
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
