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
import Render from '../engine/render.js';
import { PROVENANCE, SETS } from '../tools/glyph-registry.mjs';
import { BUNDLE_PATH, readBundle } from '../tools/glyph-bundle.mjs';
import { loadSet, pageFromRecord, pageResult, spacing, withSpaces } from '../tools/read-core.mjs';
import { expandPage, slimPage } from '../tools/bulk/slim.mjs';
import { build, bundleFrom, ensureIndex, loadIndex, memoryIndex } from '../tools/lookup-index.mjs';
import { CERTIFIED, DASHES, DRAWN, FEW_GRAYS, HYPHENS, WITHHELD, closeRows, draw, eitherLetter, evenGrays, freeSet, mostlyHidden, runs, twoInks, underBar } from '../tools/lookup/cases.mjs';
import { PAGES, missing, openPage } from '../tools/lookup/pages.mjs';
import { readCertified } from '../tools/lookup/readers.mjs';
import { anySet, readLookup, theIndex } from '../tools/lookup/read.mjs';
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
const readFree = (c, { index = freeIndex, ...opts } = {}) => Lookup.readPage(index(), c.page, { quant: c.quant, sets: freeSet, ...opts });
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

// ---- the second look: other pens ----

// Lines drawn in pens, [{ text, x, y, pen, font }], as the producer stores them: composed over
// white, then, with `step`, reduced to a palette whose entries are the means of `step`
// neighbouring colours of each coloured pen's ramp, through its palette step.
const ROMAN = 'nimbusrom1024', over = (C, e) => C.map(c => (65280 - (255 - c) * e) >> 8), pack = c => c[0] << 16 | c[1] << 8 | c[2];
function inInk(lines, { step = 0, w = 640, h = 200, spoil = null, under = [], tint = null } = {}) {
  const ideal = new Int32Array(w * h).fill(0xffffff), pens = new Map();
  for (const { text, x, y, pen = [0, 0, 0], font = ROMAN } of lines) {
    const { page: p } = draw([{ font, text, x, y }], { w, h }); pens.set(pen.join(), pen);
    for (let i = 0; i < w * h; i++) if (p.gray[i] < 255) ideal[i] = pack(over(pen, p.gray[i] ? 256 - Math.ceil(p.gray[i] * 256 / 255) : 256));
  }
  for (const [x0, x1, y, pen] of under) ideal.fill(pack(pen), y * w + x0, y * w + x1);
  let quant = null, px = ideal;
  if (step) {
    const entries = new Set([0xffffff]);
    // (every second gray, as on a page of black text; a gray pen has no entries of its own)
    for (const [pen, n] of [[[0, 0, 0], 2], ...[...pens.values()].filter(C => C[0] !== C[1]).map(C => [C, step])]) for (let e = 256; e > 0; e -= n) {
      const g = Array.from({ length: Math.min(n, e) }, (_, k) => over(pen, e - k)); entries.add(pack([0, 1, 2].map(c => Math.round(g.reduce((n, q) => n + q[c], 0) / g.length))));
    }
    // (tint: [from, to, entry], these grays share one entry that wears a tint)
    const list = [...[...entries].filter(c => !tint || (c >> 16) !== (c & 255) || (c & 255) < tint[0] || (c & 255) > tint[1]), ...(tint ? [pack(tint[2])] : [])], P = Engine.pagePalette({ w: list.length, h: 1, gray: new Uint8Array(list.length), rgb: Uint8Array.from(list.flatMap(c => [c >> 16, c >> 8 & 255, c & 255])) });
    px = Int32Array.from(Engine.producerPalette(P, ideal, w, 0), k => P.colours[k]);
    quant = Uint8Array.from({ length: 256 }, (_, v) => { let b = 0, bd = 1e9; for (const c of list) { const d = ((c >> 16) - v) ** 2 + ((c >> 8 & 255) - v) ** 2 + ((c & 255) - v) ** 2; if (d < bd) { bd = d; b = Math.round(((c >> 16) + (c >> 8 & 255) + (c & 255)) / 3); } } return b; });
  }
  if (spoil) px[spoil[1] * w + spoil[0]] = spoil[2];
  const rgb = Uint8Array.from({ length: 3 * w * h }, (_, i) => px[i / 3 | 0] >> 8 * (2 - i % 3) & 255);
  return { page: pageFromRecord(4, w, h, rgb, () => {}), quant, px };
}
const GRAY = [135, 135, 135], INK = [33, 33, 33], VIOLET = [112, 94, 250], WORD = [31, 73, 125];
const certified = r => records(r.lines).filter(l => !l.unread && l.clean).map(l => l.text.replace(/ +/g, ' '));
const body3 = [{ text: 'The quick brown fox jumps over the lazy dog', x: 30, y: 160 }];

for (const step of [0, 3]) test(`gray words: read beside black ones, each through its own pen (${step ? 'palette' : 'plain'} page)`, async () => {
  const c = () => inInk([{ text: 'When', x: 30, y: 40, pen: GRAY }, { text: 'Tue Nov 13', x: 90, y: 40 }, { text: 'Eastern Time', x: 190, y: 40, pen: GRAY }, { text: 'Calendar items', x: 320, y: 40, pen: INK },
    { text: 'Unauthorized use, disclosure or copying', x: 30, y: 80, pen: GRAY }, ...body3], { step });
  assert.deepStrictEqual(certified(await readFree(c(), { inks: false })), [body3[0].text]);
  const r = await readFree(c());
  assert.deepStrictEqual(certified(r).map(t => t.replace(/ /g, '')), ['WhenTueNov13EasternTimeCalendaritems', 'Unauthorizeduse,disclosureorcopying', body3[0].text.replace(/ /g, '')]);
  assert.deepStrictEqual(r.report.inks.pens.map(p => p[0]).sort(), ['135,135,135', '33,33,33']);
  assert.deepStrictEqual(r.lines.map(L => L.inks?.length ?? 0), [2, 1, 0]);
  assert.strictEqual(r.report.regions.length, 0);
});

test('a wrong pen certifies nothing: 1 to 40 levels off, on a palette page', async () => {
  const { page: pg, quant } = inInk([{ text: 'Unauthorized use of this e-mail', x: 30, y: 60, pen: GRAY }, ...body3], { step: 3 });
  const det = Engine.detectObjects(pg), bands = Engine.findBands(pg, det.mask), look = Engine.otherInks(pg, det, quant, [bands[0]]);
  assert.deepStrictEqual(look.groups.map(g => [g.kind, g.pens[0]]), [['gray', GRAY]]);
  const read = async pen => certified(await Lookup.readPage(freeIndex(), look.page([pen]), { quant, sets: freeSet, inks: false, propose: true }));
  assert.strictEqual((await read(GRAY)).length, 1);
  for (const off of [-40, -20, -8, -3, -2, -1, 1, 2, 3, 8, 20, 40]) assert.deepStrictEqual(await read(GRAY.map(v => v + off)), [], `pen ${off} off`);
});

test('a pen has to be proven: one sign sets none, and takes one that other text has proven', async () => {
  const sign = { text: 'G', x: 30, y: 40, pen: GRAY }, more = { text: 'Unauthorized use of this', x: 30, y: 80, pen: GRAY };
  const alone = await readFree(inInk([sign, ...body3], { step: 3 }));
  assert.deepStrictEqual(certified(alone), [body3[0].text]);
  assert.strictEqual(alone.report.regions.length, 1);
  assert.deepStrictEqual(certified(await readFree(inInk([sign, more, ...body3], { step: 3 }))), ['G', more.text, body3[0].text]);
  // black letters prove no gray, though the edge of one can wear a tint and look like a word of it: 112 of them had
  // proven 84,84,84 (EFTA01140206 p1). The rows are read, as black ones
  const black = ['The information contained in this communication is', 'confidential, and is intended only for the use of'].map((text, k) => ({ text, x: 30, y: 80 + 24 * k }));
  const r = await readFree(inInk([sign, ...black, ...body3], { step: 3, tint: [126, 143, [131, 134, 139]] }));
  assert.deepStrictEqual(certified(r), [...black, ...body3].map(l => l.text));
  assert.deepStrictEqual(r.lines.filter(L => L.set).flatMap(L => L.inks ?? []), [], 'and no pen is named for them');
});

test('a colour paler than a pen of the page may be is read on the second look, or its row is open', async () => {
  const line = { text: 'On Friday, January 5, 2018, she wrote:', x: 30, y: 60, pen: VIOLET };
  const r = await readFree(inInk([line, ...body3], { step: 3 }));
  assert.deepStrictEqual(certified(r), [line.text, body3[0].text]);
  assert.deepStrictEqual(r.lines[0].inks, ['112,94,250']);
  assert.ok(r.lines[0].moved.length > 200, 'the pixels the page itself has as paper are named');
  const without = await readFree(inInk([line, ...body3], { step: 3 }), { inks: false });
  assert.deepStrictEqual([without.lines[0].wiped, without.report.regions[0].reason], [true, 'UNKNOWN_COLOUR']);
  // one stray pixel of that colour in the row, and nothing explains it
  const { px } = inInk([line, ...body3], { step: 3 }), stray = await readFree(inInk([line, ...body3], { step: 3, spoil: [290, 55, px.find(c => c !== 0xffffff)] }));
  assert.deepStrictEqual(certified(stray), [body3[0].text]);
});

// Twelve lines were certified without a sign in plain sight: the cleanup had taken it for dust or for the rest of a wiped
// shape, before the letters round it came back (2026-12-29)
const wide = (text, font = ROMAN) => { const L = [...freeSet(font).byPhy.values()].flat(), at = c => L.find(g => g.ch === c)?.adv ?? L.find(g => g.ch === 'n').adv / 2; return [...text].reduce((n, c) => n + at(c), 0); };
test('a gray full stop that stands alone is ink of its row, not dust', async () => {
  // `. not yet in the numbers` (EFTA00837400): the darkest pixel of a dot in #888888 is 161, and dust begins at 160
  for (const step of [0, 3]) {
    const c = inInk([{ text: '.', x: 30, y: 60, pen: GRAY }, { text: 'not yet in the numbers', x: 48, y: 60, pen: GRAY }, ...body3], { step }), dot = c.page.gray[59 * 640 + 32];
    assert.ok(Engine.detectObjects(c.page).mask[59 * 640 + 32] === 1 || dot === 255, 'the cleanup takes it off');
    const got = certified(await readFree(c)).map(t => t.replace(/ +/g, ' '));
    assert.deepStrictEqual(got, ['. not yet in the numbers', body3[0].text], `step ${step}`);
  }
});

test('a letter among wiped ones comes back with them: `Connie` is never `Conn e`', async () => {
  // black between letters of a violet too pale for the colour step: with a wiped seventh round it, it was the rest of a picture.
  // On the pages it was a letter of the same pen that the colour step had kept (EFTA01197575, EFTA00967177)
  const x = 30, a = 'please ask Conn', b = 'i', d = 'e R. Collingsworth', at = x + wide(a);
  for (const step of [0, 3]) {
    const c = inInk([{ text: a, x, y: 60, pen: VIOLET }, { text: b, x: at, y: 60 }, { text: d, x: at + wide(b), y: 60, pen: VIOLET }, ...body3], { step });
    const { mask } = Engine.detectObjects(c.page), dark = [...c.page.gray].findIndex((v, i) => v < 60 && i > 50 * 640 && i < 60 * 640);
    assert.ok(dark > 0 && mask[dark] === 1 && mask._debris.some(q => q.x0 <= dark % 640 && q.x1 >= dark % 640), 'the cleanup takes it off, and says so');
    assert.deepStrictEqual(certified(await readFree(c)), [a + b + d, body3[0].text], `step ${step}`);
  }
});

test('ink beside a line that no letter covers: found behind the last letter, before the first, and under what the cleanup calls debris', async () => {
  const line = { text: 'see Article 4', x: 60, y: 60, pen: INK }, end = Math.ceil(60 + wide(line.text));
  for (const [where, x] of [['behind', end + 4], ['before', 52]]) for (const step of [0, 3]) {
    const c = inInk([line, ...body3], { step, under: [[60, end + 7, 61, INK]], spoil: [x, 59, pack(INK)] });
    assert.deepStrictEqual(certified(await readFree(c)), [body3[0].text], `${where} ${step}`);
  }
  // the count itself: a reading without the comma, the page's mask with and without the debris
  const c = inInk([{ text: 'Anyway, please', x: 30, y: 60 }]), r = await readFree(c), L = r.lines[0], less = { ...L, glyphs: L.glyphs.filter(g => g.ch !== ',') }, none = new Uint8Array(c.page.w * c.page.h), dust = none.slice();
  const comma = L.glyphs.find(g => g.ch === ',').pen | 0; for (let y = 52; y < 66; y++) dust.fill(1, y * c.page.w + comma, y * c.page.w + comma + 4);
  const n = (all, mask) => Lookup.uncovered([freeIndex()], c.page, less, all, mask);
  assert.strictEqual(Lookup.uncovered([freeIndex()], c.page, L, [L], none), 0);
  assert.strictEqual(n([less, { set: null, glyphs: [], top: 45, bot: 70, fails: [comma], failPix: new Map([[comma, [...dust.keys()].filter(i => dust[i]).map(i => i % c.page.w << 16 | i / c.page.w | 0)]]) }], none), 0, 'said already: another line has it as a □');
  assert.ok(n([less], none) >= 0.8, 'the comma counts'); assert.strictEqual(n([less, L], none), 0, 'an earlier reading in the list would hide it'); assert.strictEqual(n([less], dust), 0, 'and so would the debris in the mask');
  // against a bar: a strip one pixel thick is the rim of what it hides, and is noted; two pixels are a sign
  const edge = Math.ceil(L.glyphs.at(-1).pen + L.glyphs.at(-1).adv) + 6, bar = none.slice(); for (let y = 45; y < 65; y++) bar.fill(2, y * c.page.w + edge, y * c.page.w + edge + 40);
  for (const [thick, noted] of [[1, true], [2, false]]) {
    const gray = c.page.gray.slice(), rims = []; for (let y = 52; y < 58; y++) gray.fill(0, y * c.page.w + edge - thick, y * c.page.w + edge);
    const sum = Lookup.uncovered([freeIndex()], { ...c.page, gray, rgb: null }, L, [L], bar, rims);
    assert.deepStrictEqual([sum >= 0.8, rims], noted ? [false, [edge - 1]] : [true, []], `${thick} px`);
  }
});

test('a sign of which a wide bar leaves two columns on its far side is named, or opens the line', async () => {
  // `Dear ███,` in a colour: the second look asked for ink 12 px beside a line's letters, the bar is wider, and `Dear` was certified without a word about the comma (EFTA00359627)
  const x0 = 60 + Math.ceil(wide('Dear')) + 4, read = async (x, step, sign) => {
    const [from, to, soft] = x > 60 ? [x0, x, 0] : [x + 2, 56, 1];                        // the bar, one soft column on the side the sign is on
    const c = inInk([{ text: 'Dear', x: 60, y: 60, pen: VIOLET }, ...body3], { step, under: Array.from({ length: 18 }, (_, k) => 46 + k).flatMap(y => [[from, to, y, [0, 0, 0]], [soft ? x + 1 : x, soft ? x + 2 : x + 1, y, [224, 224, 224]],
      ...(sign && y > 56 && y < 61 ? [[soft ? x + 1 : x, soft ? x + 2 : x + 1, y, VIOLET], [soft ? x : x + 1, soft ? x + 1 : x + 2, y, [172, 162, 252]]] : [])]) });
    const r = await readFree(c); assert.ok(r.report.inks, 'read on the second look'); const L = r.lines.find(l => l.set && l.baseline === 60); assert.strictEqual(L.glyphs.map(g => g.ch).join(''), 'Dear');
    return [L.clean, L.frags ?? []];
  };
  for (const step of [0, 3]) for (const x of [x0 + 20, x0 + 60, 24]) {
    const [clean, frags] = await read(x, step, true); assert.ok(!clean || frags.length, `${x}, ${step}: certified without a word`);
    assert.deepStrictEqual(await read(x, step, false), [true, []], `${x}, ${step}: nothing there, nothing said`);
  }
});

test('one space for each font: a fixed-width body under a header, justified text, the columns of a table', async () => {
  const mono = 'dejavusansmonolin1024', head = ['From: a friend of the house in the hills', 'Sent: on a day in the middle of the week', 'Subject: the list of items to be sent to us'].map((text, k) => ({ text, x: 30, y: 20 + 18 * k }));
  // (one gap does not say by itself what a space is, nor do two typed ones in the line before)
  const body = ['the first line of a body in', 'a face of one width.  And it', 'Best regards'].map((text, k) => ({ text, x: 30, y: 84 + 22 * k, font: mono }));
  const texts = async c => { const r = await readFree(c); return pageResult(1, r.lines, r.objects).json.lines.map(l => l.text); };
  assert.deepStrictEqual(await texts(inInk([...head, ...body])), [...head, ...body].map(l => l.text));
  // set word by word: gaps of 7 px are one space each, where all are alike; 60 px are a column
  const words = (ws, y, gap) => { let x = 30; return ws.map(text => { const l = { text, x: Math.round(x), y }; x = l.x + wide(text) + gap; return l; }); };
  assert.deepStrictEqual(await texts(inInk([...head, ...words(['justified', 'to', 'both', 'margins'], 80, 7)])), [...head.map(l => l.text), 'justified to both margins']);
  const [, , , row] = await texts(inInk([...head, ...words(['Item', 'Price', 'Sum'], 80, 60)])); assert.match(row, /^Item {10,}Price {10,}Sum$/);
});

test('cells of a table whose rows overlap: every piece of a □ is read or said, by the line whose it is, from top to bottom', async () => {
  // pages drawn at random until a reader without one of its rules said something else; the smallest of each
  const say = lines => lines.filter(L => !L.fragOnly).map(L => (L.set ? `${L.baseline} ${L.glyphs.map(g => g.ch).join('')} ${L.clean ? 'certified' : 'open'}` : 'unread'));
  const read = async (known, cells) => say((await Engine.readPage(draw(cells.map(([text, x, y, font = known[0]]) => ({ text, x, y, font })), { w: 360, h: 130 }).page, known.map(freeSet), { tol: 0 })).lines);
  const rom = 'nimbusrom1024', it = 'nimbusromi1024', small = 'nimbusromlin768', sans = 'nimbussanslin853';
  assert.deepStrictEqual(await read([rom, sans], [['Q3', 28, 32], ['Name', 133, 39]]), ['32 Q3 certified', '39 Name certified'], 'a cell before the lower line of its band');
  assert.deepStrictEqual(await read([small, sans], [['Paris Q3', 23, 31], ['Name', 22, 47], ['Total (b)', 134, 37]]), ['31 ParisQ3 certified', '37 Total(b) certified', '47 Name certified'], 'one □ over two rows, read row by row');
  assert.deepStrictEqual(await read([rom, sans], [['Email', 27, 35], ['jog', 25, 49], ['12 Total', 133, 32, sans]]), ['32 12Total certified', '35 Email certified', '49 jog certified'], 'one □ for a whole cell');
  assert.deepStrictEqual(await read([small, it], [['10:00:00', 27, 32], ['Name', 23, 45], ['paid by', 136, 31, it], ['query fly', 130, 42, it]]), ['31 paidby certified', '32 10:00:00 certified', '42 queryfly open', '45 Name certified'], 'a cell takes over the rows it has judged, no more');
  assert.deepStrictEqual(await read([it, rom], [['Q3 gypsy', 23, 33], ['Item', 25, 46], ['Total', 26, 55]]), ['33 Q3gypsy certified', '46 Item open', '55 Total certified'], 'what one line has as its □ another does not repeat');
  const [up] = (await Engine.readPage(draw([['10:00:00', 21, 36], ['10:00:00', 22, 45]].map(([text, x, y]) => ({ text, x, y, font: small })), { w: 360, h: 130 }).page, [freeSet(small)], { tol: 0 })).lines;
  assert.deepStrictEqual([up.fails.length > 0, up.residual], [true, 0], 'a □ has the pixels of its whole run: none is left over beside it');
});

test('gray rows in one band: a line beside an open one proves its pen, and what a new reading does not meet stays', async () => {
  // (found like the cells above) black and blue letters beside gray ones: the certified lines of a row were lost with its open one
  const it = 'nimbusromi1024', small = 'nimbusromlin768', G = [132, 132, 132], B = [31, 73, 125];
  const say = async cells => (await readFree(inInk(cells.map(([text, x, y, pen, font = small]) => ({ text, x, y, pen, font }))))).lines.filter(L => L.set).map(L => L.glyphs.map(g => g.ch).join('') + (L.clean ? '' : ' open'));
  const table = await say([['Total (b)', 20, 31, G, it], ['Q3 paid by', 134, 30, [0, 0, 0]], ['US', 20, 45, G, 'nimbussanslin1023'], ['12 gypsy', 132, 48, B], ['Email Email', 20, 66, B], ['fly Name', 123, 66, [0, 0, 0]]]);
  for (const text of ['Total(b)', 'Q3paidby', 'EmailEmail', 'flyName']) assert.ok(table.includes(text), `${text} in ${table}`);
  const kept = await say([['Total', 20, 26, [128, 128, 128]], ['Q3', 133, 27, [0, 0, 0]], ['Total (b)', 243, 32, B], ['gypsy paid by', 20, 48, G], ['12 Paris', 120, 50, [69, 69, 69]]]);
  assert.ok(kept.some(t => t.startsWith('Q3')), `Q3 in ${kept}`);
});

test('a gap\'s number of spaces: justified lines, typed spaces, a bold label, a pool in a pool', () => {
  // widths as in the faces themselves: Times 16, a fixed-width face, Verdana 13.33
  const face = (name, sizePx, adv) => ({ name, sizePx, byPhy: new Map([[0, Object.entries(adv).map(([ch, a]) => ({ ch, adv: a }))]]) });
  const times = face('times16', 16, { i: 4.45, m: 12.45, x: 8, '.': 4 }), mono = face('courier16', 16, { i: 9.6, m: 9.6, x: 9.6, '.': 9.6 }), verdana = face('verdana1333', 13.33, { i: 3.66, m: 12.97, x: 7.89, '.': 4.85 }), segoe = face('segoeui16', 16, { i: 3.87, m: 13.8, x: 7.35, '.': 3.47 });
  const line = (set, gaps, more = {}) => { let pen = 30; const x = set.byPhy.get(0).find(g => g.ch === 'x').adv, glyphs = [{ ch: 'x', pen, adv: x }]; for (const g of gaps) { pen += x + g; glyphs.push({ ch: 'x', pen, adv: x }); } return { set, font: set.name, glyphs, fails: [], boxes: [], baseline: 40, ...more }; };
  const counts = (L, all = [L]) => withSpaces(L, spacing(all).spaceOf(L)).text.split('x').slice(1, -1).map(s => s.length);
  const plain = [line(times, [4, 4, 4, 4, 4]), line(times, [4, 4, 4])];
  assert.deepStrictEqual(counts(line(times, [7.1, 7.3, 7, 7.2, 24]), plain), [1, 1, 1, 1, 3], 'justified, a tab in it');
  assert.deepStrictEqual(counts(line(times, [14, 14.2, 14, 14.1]), plain), [1, 1, 1, 1], 'justified, very wide');
  assert.deepStrictEqual(counts(line(times, [60, 60]), plain), [15, 15], 'columns');
  assert.deepStrictEqual(counts(line(times, [8, 8]), plain), [2, 2], 'two spaces typed in a short line');
  assert.deepStrictEqual(counts(line(mono, [19.2, 19.2, 19.2, 19.2, 19.2, 19.2]), plain), [2, 2, 2, 2, 2, 2], 'typed in a fixed-width face');
  assert.deepStrictEqual(counts(line(times, [4, 8, 4, 4, 4]), plain), [1, 2, 1, 1, 1], 'two after a full stop');
  assert.deepStrictEqual(counts(line(verdana, [4.69, 4.69, 9.38, 4.69]), [line(verdana, [4.69, 4.69, 9.38, 4.69])]), [1, 1, 2, 1], 'a wide face');
  assert.deepStrictEqual(counts(line(segoe, [4.38, 4.33, 8.78, 4.4]), [line(segoe, [4.38, 4.33, 8.78, 4.4])]), [1, 1, 2, 1], 'a full stop narrower than the space');
  const label = line(times, [1.92, 4, 4]); label.glyphs[0].src = 'timesbd16'; for (const g of label.glyphs.slice(1)) g.src = 'times16';
  assert.deepStrictEqual(counts(label, plain), [1, 1, 1], '`From: Caviar`'); assert.deepStrictEqual(counts(line(times, [1.92, 4, 4]), plain), [0, 1, 1], 'not in one font');
  const pool = { name: 'courier16,times16+timesbd16', sizePx: 16, parts: [mono, times], byPhy: mono.byPhy }, inPool = line(times, [4, 4, 4], { set: pool, font: 'times16+timesbd16' });
  assert.deepStrictEqual(counts(inPool), [1, 1, 1], 'a pool in a pool');
});

test('a row of colour taken off does not keep the app\'s ladder from stopping', async () => {
  // it counted as a failure on every rung: 7 rungs instead of 1, and a tolerant one could win over a full exact read
  const ran = [], c = inInk([{ text: 'On Friday she wrote a letter', x: 30, y: 60, pen: VIOLET }, ...body3]), { res, pass } = await Blind.readPageAuto(c.page, [freeSet(ROMAN)], { onPass: p => ran.push(p) });
  assert.ok(res.lines.some(L => L.wiped), 'the row is said'); assert.strictEqual(ran.length, 1); assert.strictEqual(pass.tol, 0);
  assert.strictEqual(Blind.unreadIn([{ set: null, wiped: true, fails: [30] }, { set: null, unsaid: true, fails: [30] }, { set: null, fails: [30] }, { set: {}, fails: [4, 9] }, { set: null, fragOnly: true, fails: [] }]), 4);
});

test('a blank is read with the line it stands on: after its label, under a caption\'s slash', async () => {
  // underscores lie two rows under the baseline, a band of their own, and in Times their pale row went as a drawn line: `/` was
  // certified without its blank (EFTA00655529 p1 y589), and so was `Name:`
  for (const [what, line] of [['a label', [[ROMAN, 'Name: ____________________']]], ['a caption', [[ROMAN, '______________________/']]], ['a bold label', [['nimbusrombd1024', 'Name:'], [ROMAN, ' ____________________ (signed)']]]]) {
    const want = line.map(l => l[1]).join(''), r = await readFree(draw([...runs(line, 30, 60), { font: ROMAN, text: body3[0].text, x: 30, y: 120 }], { w: 640, h: 200 }));
    assert.deepStrictEqual(records(r.lines).map(l => [l.unread ? 'unread' : l.baseline, l.text.replace(/ +/g, ' '), l.clean]), [[60, want, true], [120, body3[0].text, true]], what);
  }
});

test('of two cells, one a few pixels higher or lower, none is certified without a sign the other has the □ of', async () => {
  // the quotes of a cell hang where a comma of the higher one would, a blank lies under its own baseline and on the letters of the lower
  // one: `so` was certified for `"so"`, `its` for `it's` and `Name:` without its blank, each beside a line that was open for it
  let open = 0;
  for (const font of [ROMAN, 'nimbusromlin768', 'dejavuserif786']) for (const text of ['"so"', "it's", 'Name: ______']) for (const other of ['Price paid', 'Total']) for (let dy = -13; dy <= 13; dy++) {
    const at = text.length > 4 ? 124 : 60, { page: p } = draw([{ font, text, x: 24, y: 40 }, { font, text: other, x: at, y: 40 + dy }], { w: 300, h: 90 }), { lines } = await Engine.readPage(p, [freeSet(font)], { tol: 0 }), det = Engine.detectObjects(p);
    const out = Engine.withAccount(p, Engine.withWiped(lines, Engine.wipedRows(p, det, lines)), det.objects).filter(L => L.set);
    for (const [s, from, to] of [[text, 0, at - 2], [other, at - 2, 300]]) {
      const own = out.filter(L => L.glyphs.some(g => g.pen >= from && g.pen < to)), read = own.flatMap(L => L.glyphs.filter(g => g.pen >= from && g.pen < to).map(g => g.ch)).sort().join('');
      if (own.some(L => !L.clean)) open++; else if (own.length) assert.strictEqual(read, [...s.replace(/ /g, '')].sort().join(''), `${font}, ${text} beside ${other}, ${dy} px`);
    }
  }
  assert.ok(open > 0 && open < 260, `${open} of 972 cells open`);      // (241; none of them for a cell that was certified and whole)
});

test('the underscores of a file name are not a second line', { skip: have.has('times16') && have.has('timesbd16') ? false : 'sets times16 and timesbd16 not in the bundle' }, async () => {
  // behind a bold label `Je_Travel_Instructions.docx` came out whole, and `_          _` once more, certified (EFTA00405023 p1 y156)
  for (const x of [30, 45.25]) {
    const { page: p } = draw([{ font: 'timesbd16', text: 'Attachments:', x, y: 60 }, { font: 'times16', text: 'Je_Travel_Instructions.docx', x: x + 96.25, y: 60 }, { font: 'times16', text: body3[0].text, x: 30, y: 120 }], { w: 640, h: 200, sets: anySet });
    const r = await Lookup.readPage(theIndex(), p, { quant: null, sets: anySet });
    assert.deepStrictEqual(records(r.lines).map(l => [l.baseline, l.text.replace(/ +/g, ' '), l.clean]), [[60, 'Attachments: Je_Travel_Instructions.docx', true], [120, body3[0].text, true]]);
  }
});

test('the app takes the ±1 read that completes a page, though the account names specks on it', async () => {
  const text = ['The quick brown fox jumps over the lazy dog and', 'runs along the river until the evening comes and', 'nobody has seen him since then in all the villages', 'between the hills, where the old mill stands alone', 'and the water turns the wheel all night and all day', 'as it has done for as long as anyone remembers now'];
  const fonts = ['nimbusromlin1024', 'nimbusromlin849'], { page: p } = draw(text.map((s, i) => ({ font: fonts[i % 2], text: s, x: 30, y: 60 + 24 * i })), { w: 640, h: 300 });
  for (const [x, y] of [[24, 210], [31, 218], [25, 227], [34, 235], [28, 244]]) for (let k = 0; k < 9; k++) p.gray[(y + (k / 3 | 0)) * 640 + x + k % 3] = 0;      // dust to the cleanup
  const i = [...p.gray.keys()].find(k => k > 78 * 640 && p.gray[k] > 60 && p.gray[k] < 200); p.gray[i] += 1;      // one rounding straggler
  const ran = [], { res, pass } = await Blind.readPageAuto(p, fonts.map(freeSet), { onPass: q => ran.push(q.tol) });
  assert.deepStrictEqual([ran, pass.tol], [[0, 1], 1]); assert.ok(res.lines.some(L => !L.set && L.unsaid)); assert.strictEqual(res.lines.filter(L => L.set && L.clean).length, text.length);
});

test('a picture nobody names is an open row, in the lookup and in the app, with a palette and with too many colours for one', async () => {
  const line = body3[0], photo = colours => c => { for (let y = 100; y < 140; y++) for (let x = 300; x < 360; x++) c[y * 640 + x] = colours((x - 300) + 60 * (y - 100)); };
  for (const [what, colours] of [['256 colours', k => pack([40 + k % 90, 120, 200 - k % 50])], ['more', k => pack([40 + k % 199, 60 + k % 97, 200 - k % 31])]]) {
    const { px, page } = inInk([line]); photo(colours)(px);
    const rgb = new Uint8Array(3 * px.length); px.forEach((c, i) => { rgb[3 * i] = c >> 16; rgb[3 * i + 1] = c >> 8 & 255; rgb[3 * i + 2] = c & 255; });
    const at = lines => lines.filter(L => !L.set && !L.fragOnly && L.top < 140 && L.bot > 100), text = lines => lines.filter(L => L.set).map(L => [L.glyphs.map(g => g.ch).join(''), L.clean]), want = [[line.text.replace(/ /g, ''), true]];
    const own = await Lookup.readPage(freeIndex(), pageFromRecord(4, page.w, page.h, rgb, () => {}), { quant: null, sets: freeSet });
    assert.ok(at(own.lines).length >= 1, `lookup, ${what}`); assert.deepStrictEqual(text(own.lines), want);
    const rgba = new Uint8Array(4 * px.length).fill(255); px.forEach((c, i) => { rgba[4 * i] = c >> 16; rgba[4 * i + 1] = c >> 8 & 255; rgba[4 * i + 2] = c & 255; });
    const app = await Blind.readPageAuto(Blind.whitenColored({ w: page.w, h: page.h, gray: Float32Array.from(px, c => ((c >> 16) + (c >> 8 & 255) + (c & 255)) / 3 | 0) }, rgba), [freeSet(ROMAN)], {});
    assert.ok(at(app.res.lines).length >= 1, `app, ${what}`); assert.deepStrictEqual(text(app.res.lines), want);
  }
});

test('open lines that a new reading of part of their band does not meet are kept', () => {
  const line = (baseline, from, to, clean = false) => ({ set: {}, baseline, clean, glyphs: [{ pen: from }, { pen: to }] }), left = line(60, 30, 200), right = line(66, 400, 470), row = { set: null, glyphs: [] };
  assert.deepStrictEqual(Lookup.notMet([left, right, row], [line(61, 28, 210)]), [right], 'another column stays, the row read again goes, and so does its unread mark');
  assert.deepStrictEqual(Lookup.notMet([left, right], [line(60, 30, 480)]), [], 'one line over both takes both');
  assert.deepStrictEqual(Lookup.notMet([left], [line(76, 30, 200)]), [left], 'a line eight rows lower is another');
});

test('small gray print does not change the spaces of the lines above it', async () => {
  const big = ['Subject: Andrew Farkas and the list of items', 'From: a friend of the house in New York'].map((text, k) => ({ text, x: 30, y: 40 + 24 * k }));
  const small = ['Unauthorized use of this message is not', 'allowed to anyone but the one it was sent to', 'and you are asked to tell us of any error'].map((text, k) => ({ text, x: 30, y: 100 + 16 * k, pen: GRAY, font: 'nimbusromlin686' }));
  const texts = async (lines, opts) => { const r = await readFree(inInk(lines), opts); return pageResult(1, r.lines, r.objects).json.lines.map(l => l.text); };
  assert.deepStrictEqual(await texts(big), big.map(l => l.text));
  assert.deepStrictEqual(await texts([...big, ...small]), [...big, ...small].map(l => l.text));
});

test('underlined text of another pen: the dot in the underline\'s pad is read, and never passed over', async () => {
  // `…@gmail.com` was certified as `…@gmailcom` (EFTA01039843): seven of the dot's nine pixels lie in the pad
  for (const pen of [GRAY, INK]) for (const step of [0, 3]) {
    const line = { text: 'write to someone@gmail.com today', x: 30, y: 60, pen }, c = more => inInk([line, ...body3], { step, under: [[30, 205, 61, pen]], ...more });
    const r = await readFree(c()), got = certified(r);
    assert.deepStrictEqual(got, [line.text, body3[0].text], `${pen} ${step}`);
    // a mark in the pad that no letter is: the line is open
    const at = [...c().px].findIndex((q, i) => i > 59 * 640 && i < 60 * 640 && i % 640 > 60 && i % 640 < 80 && q === 0xffffff && c().px[i + 1] === 0xffffff && c().px[i - 1] === 0xffffff);
    assert.ok(at > 0); assert.strictEqual(Engine.detectObjects(c().page).mask[at], 4, 'the mark lies in the pad');
    assert.deepStrictEqual(certified(await readFree(c({ spoil: [at % 640, at / 640 | 0, pack(pen)] }))), [body3[0].text], `a mark, ${pen} ${step}`);
  }
});

// A link as a browser draws it: its underline on `rows` (the ink of each), from the first letter's pen to the last one's end, with `gap` px of paper round what hangs down
// into it. `behind`: text right after the link. → what is certified on its line and on what others
async function linked(font, link, behind, { x = 60, dy = 2, rows = [1], gap = 0, sets = freeSet, index = freeIndex } = {}) {
  const w = 520, y = 60, other = { font, text: 'The quick brown fox jumps over the lazy dog', x: 30, y: 160 };
  const set = sets(font), end = t => { const L = Render.layoutLine(set, t, x, { spaceAdv: set.sizePx / 4 }); return Math.round(4 * (x + L.advanceW)) / 4; }, e = end(link);
  const page = draw([{ font, text: 'not', x: 20, y }, { font, text: link, x, y }, ...(behind ? [{ font, text: behind, x: e, y }] : []), other], { w, sets }).page, src = page.gray.slice();
  const near = c => { for (let u = -gap; gap && u <= gap; u++) for (let j = 0; j < rows.length; j++) if (src[(y + dy + j) * w + c + u] < 255) return true; return false; };
  for (let c = Math.floor(x); c < Math.round(e); c++) if (!near(c)) rows.forEach((k, j) => { const i = (y + dy + j) * w + c; page.gray[i] = (page.gray[i] * (256 - Math.round(256 * k))) >> 8; });
  return records((await readFree({ page }, { sets, index })).lines).filter(l => !l.unread && l.clean).map(l => l.text.replace(/ +/g, ' ')).filter(t => t !== other.text);
}
test('a full stop between two descenders, and the underscores of a link and right behind it: read, whatever the underline does there', async () => {
  // two pixels of the underline stand under the `.` of `g.g`, between the gaps of its neighbours: no tail of a comma
  for (const [dy, rows, gap] of [[1, [1], 1], [1, [1, 1], 1], [2, [0.6, 0.3], 1]]) assert.deepStrictEqual(await linked(ROMAN, 'blog.google.com', '', { dy, rows, gap }), ['not blog.google.com'], `${dy} ${rows}`);
  // a `_` typed right behind a link: the whole underline was counted as typed signs nobody read
  for (const [dy, rows] of [[2, [1]], [2, [1, 1]], [2, [0.6, 0.3]], [2, [0.55]]]) assert.deepStrictEqual(await linked(ROMAN, 'www.play.com', '_', { dy, rows }), ['not www.play.com_'], `${dy} ${rows}`);
  for (const [behind, x] of [['_', 60], ['__', 60.5]]) assert.deepStrictEqual(await linked('nimbus791', 'www.play.com', behind, { x, dy: 1 }), [`not www.play.com${behind}`], `mono ${behind}`);
  // two in a short link darken more than half of its pad, which had been taken for the underline's own soft row
  for (const [dy, rows] of [[1, [0.55]], [3, [1, 1]]]) assert.deepStrictEqual(await linked('nimbussanslin1023', 'my__box', ' and more', { x: 60.5, dy, rows, gap: 2 }), ['not my__box and more'], `${dy} ${rows}`);
});
test('the two pixels of an underline under a full stop count although the dot\'s own foot is pale over them', { skip: have.has('times13') ? false : 'set times13 not in the bundle' }, async () => {
  // `Learning.pdf`, EFTA00813960 p3: the line lost its certificate for the soft end that stands under the `g`
  for (const link of ['doug.gray@mail.com', 'blog.google.com']) for (const rows of [[1], [1, 1], [0.6, 0.3]]) assert.deepStrictEqual(await linked('times13', link, '', { dy: 2, rows, gap: 1, sets: anySet, index: theIndex }), [`not ${link}`], `${link} ${rows}`);
});
test('a second underscore behind a link is no piece of its underline', async () => {
  // `www.play.com__` was certified as `www.play.com`: 50 beside 0 on one row (drawn in 26 fonts, 97 of 4,800)
  for (const font of ['nimbussanslin1023', 'dejavuserif786', ROMAN]) for (const dy of [1, 2, 3]) for (const rows of [[1], [1, 1], [0.55]]) for (const got of await linked(font, 'www.play.com', '__', { dy, rows })) assert.strictEqual(got, 'not www.play.com__', `${font} ${dy} ${rows}`);
});
test('the piece of a two-row underline before its first gap is the underline\'s on both rows', async () => {
  // its paler row was a □ in `info`: the rule of the page had one row, the darker
  assert.deepStrictEqual(await linked('nimbussanslin1023', 'info@play.net', '...', { x: 60, dy: 2, rows: [0.6, 0.3], gap: 1 }), ['not info@play.net...']);
});

test('a comma, a full stop and an underscore round the end of a link are read, or their line is open', async () => {
  // the end of the underline comes from two pixels before the sign to its middle; black after a link of another colour, and all in one
  for (const pen of [[0, 0, 237], [0, 0, 0]]) for (const sign of [',', '.', ';', ':']) {
    const link = { text: 'or by e-mail to someone@gmail.com', x: 30, y: 60, pen }, plain = await readFree(inInk([link, ...body3])), last = plain.lines.find(L => L.baseline === 60).glyphs.at(-1), end = last.pen + last.adv;
    const rest = { text: `${sign} and`, x: end, y: 60 }, want = link.text + rest.text; let read = 0;
    for (const to of [-1, 0, 1, 2]) {
      const got = certified(await readFree(inInk([link, rest, ...body3], { under: [[130, Math.round(end) + to, 61, pen]] })));
      assert.ok(got.length === 1 || got[0] === want, `${sign} ${to} ${pen}: ${got[0]}`); if (got.length === 2) read++;
    }
    assert.ok(read >= 3, `${sign} ${pen}: read ${read} times of 4`);
  }
  // the same through the producer's palette step
  const link = { text: 'or by e-mail to someone@gmail.com', x: 30, y: 60, pen: [5, 99, 193] }, last = (await readFree(inInk([link, ...body3]))).lines.find(L => L.baseline === 60).glyphs.at(-1), end = last.pen + last.adv, rest = { text: ', and', x: end, y: 60 };
  for (const to of [-1, 0, 1]) assert.deepStrictEqual(certified(await readFree(inInk([link, rest, ...body3], { step: 3, under: [[130, Math.round(end) + to, 61, link.pen]] }))), [link.text + rest.text, body3[0].text], `palette, ${to}`);
  const names = { text: 'see the list of file_names_here for more', x: 30, y: 60, pen: [0, 0, 237] };
  assert.deepStrictEqual(certified(await readFree(inInk([names, ...body3], { under: [[30, 280, 61, names.pen]] }))), [names.text, body3[0].text]);
});

test('coloured text with moved pixels everywhere: a loose read proposes, the redrawn palette step proves', async () => {
  const line = { text: 'More for your amusement: see page 17', x: 30, y: 60, pen: WORD }, c = spoil => inInk([line, ...body3], { step: 12, spoil });
  const r = await readFree(c());
  assert.deepStrictEqual(certified(r), [line.text, body3[0].text]);
  assert.strictEqual(r.report.inks.by[0].loose, true);
  // the same with a pixel the step does not give
  const { px, page: pg } = c(), at = px.findIndex((q, i) => i > 52 * pg.w && q !== 0xffffff && pg.gray[i] < 120), other = [at % pg.w, at / pg.w | 0, px.find(q => q !== 0xffffff && q !== px[at])];
  assert.deepStrictEqual(certified(await readFree(c(other))), [body3[0].text]);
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
  // …and the line says where its ink shows, for whoever measures the bar
  const [[from, to]] = lines.find(l => l.baseline === c.row).tips, open = x => [...Array(c.page.h).keys()].some(y => c.page.gray[y * c.page.w + x] < 245);
  const K = told.lines.find(l => l.baseline === c.row).glyphs.find(g => g.clip);
  assert.ok(to - from >= 1 && to - from <= 2 && from >= K.pen - 1 && to <= K.pen + K.adv + 1 && open(from), JSON.stringify([from, to, K.pen]));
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

test('text in a coloured frame, on a tinted panel, or in a colour too pale to be wiped with a word: its row is open', async () => {
  const say = async (line, draw) => { const c = inInk([{ x: 40, y: 60, ...line }, ...body3]); draw?.(c.px); const rgb = new Uint8Array(3 * c.px.length); c.px.forEach((q, i) => { rgb[3 * i] = q >> 16; rgb[3 * i + 1] = q >> 8 & 255; rgb[3 * i + 2] = q & 255; });
    const { lines } = await Engine.readPage(pageFromRecord(4, c.page.w, c.page.h, rgb, () => {}), [freeSet(ROMAN)], { tol: 0 }); return lines.some(L => !L.fragOnly && (L.set ? !L.clean : true) && L.top < 62 && L.bot > 48); };
  const text = 'On Friday she wrote', frame = px => { for (let x = 30; x < 300; x++) px[30 * 640 + x] = px[89 * 640 + x] = 0x3070d0; for (let y = 30; y < 90; y++) px[y * 640 + 30] = px[y * 640 + 299] = 0x3070d0; };
  assert.ok(await say({ text, pen: VIOLET }, frame), 'in a frame');
  assert.ok(await say({ text, pen: [0xb4, 0xc6, 0xe7] }), 'pale blue');
  assert.ok(!await say({ text }, frame), 'black text in the frame is read, and the frame is a line');
});
