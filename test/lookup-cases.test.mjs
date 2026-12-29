// lookup-cases.test.mjs — the hard cases of the font lookup (tools/lookup/
// cases.mjs) are what they claim to be: the v1 reader, given the right fonts,
// reads each of them whole. test/lookup.test.mjs then holds the lookup, which
// is NOT told the fonts, to the same answers.
import test from 'node:test';
import assert from 'node:assert';
import Engine from '../engine/ocr-engine.js';
import { SETS } from '../tools/glyph-registry.mjs';
import { existsSync } from 'node:fs';
import { BUNDLE_PATH, readBundle } from '../tools/glyph-bundle.mjs';
import { loadSet, loadSets } from '../tools/read-core.mjs';
import { CERTIFIED, DASHES, DRAWN, FEW_GRAYS, HYPHENS, baselineReport, evenGrays, freeSet } from '../tools/lookup/cases.mjs';
import { PAGES, missing, openPage } from '../tools/lookup/pages.mjs';
import { readCertified } from '../tools/lookup/readers.mjs';
import { digest, records, rowOf, score } from '../tools/lookup/compare.mjs';

const have = existsSync(BUNDLE_PATH) ? readBundle().dir : new Map();
const page = id => PAGES.find(p => p.id === id);
const lacks = (id, ...sets) => missing(page(id)) ?? (sets.some(s => !have.has(s)) ? `set ${sets.find(s => !have.has(s))} not in the bundle` : null);

const holds = (recs, truth) => {
  assert.deepStrictEqual(recs.map(r => [rowOf(r), r.text, r.fails]), truth.map(t => [t.row, t.text, 0]));
  assert.ok(recs.every(r => r.clean));
};

for (const c of DRAWN) test(`drawn: ${c.id} — readable with its fonts known${c.whole === false ? ' (not whole)' : ''}`, async () => {
  const { page: pg, quant, truth } = c.make();
  if (c.levels) assert.strictEqual(new Set(pg.gray).size, c.levels);
  const fonts = (c.fonts ?? [...new Set(truth.map(t => t.font))]).map(freeSet);
  const mixed = truth.some(t => !t.font);
  const recs = records((await Engine.readPage(pg, mixed ? [Engine.unionSets(fonts)] : fonts, { tol: 0, quant })).lines);
  if (c.whole === false) assert.ok(score(recs).fails > 0, 'v1 reads this now: make the case `whole`');
  else holds(recs, truth);
});

test('dashes: – and — of DejaVu Sans Mono are one picture and one advance at every phase', () => {
  const g = freeSet(DASHES.set).byPhy.get(0);
  for (const phx of [0, 0.25, 0.5, 0.75]) {
    const [a, b] = ['–', '—'].map(ch => g.find(q => q.ch === ch && q.phx === phx));
    assert.deepStrictEqual([a.adv, a.w, a.h, a.dx, a.dy, ...a.bytes], [b.adv, b.w, b.h, b.dx, b.dy, ...b.bytes]);
  }
});

// Baselines 233 (phase ½) and 234 (phase 0) of courier_1 p1 are one place: in
// every set but the tnr8 three (drawn with true half-row pens) the
// half-row picture is the whole-row one, one row further down.
test('phases: a half-row picture is the whole-row picture one row down', { skip: have.size ? false : 'no glyph bundle' }, () => {
  let sets = 0; const other = [];
  for (const n of have.keys()) {
    const { byPhy } = loadSet(n), a = byPhy.get(0), b = byPhy.get(0.5);
    if (!a || !b) continue;
    const at = new Map(a.map(g => [g.ch + g.phx, g]));
    const same = b.every(g => { const q = at.get(g.ch + g.phx); return q && q.w === g.w && q.dx === g.dx && g.dy === q.dy + 1 && Buffer.compare(Buffer.from(q.bytes), Buffer.from(g.bytes)) === 0; });
    if (same) sets++; else other.push(n);
  }
  assert.ok(sets > 0 || !other.length);
  assert.deepStrictEqual(other.filter(n => !n.startsWith('tnr8')), []);
});

test('courier_1 p1: one pool reports two lines a row higher because it tries the phase of the line before first',
  { skip: lacks('courier_1 p1', 'times16', 'timesbd16', 'timesi16', 'cour13') ?? false }, async () => {
  const read = async sets => (await Engine.readPage((await openPage(page('courier_1 p1'))).page, sets, { tol: 0 })).lines;
  const apart = await read(loadSets(['times16+timesbd16+timesi16', 'cour13'])), one = await read(loadSets(['times16+timesbd16+timesi16+cour13']));
  const moved = one.map((L, i) => [L, apart[i]]).filter(([a, b]) => a.baseline !== b.baseline);
  assert.deepStrictEqual(moved.map(([a, b]) => [a.baseline, a.phy, b.baseline, b.phy]), [[233, 0.5, 234, 0], [263, 0.5, 264, 0]]);
  for (const [a] of moved) assert.strictEqual(one[one.indexOf(a) - 1].phy, 0.5);
  assert.deepStrictEqual(digest(records(one)), digest(records(apart)));
});

for (const c of CERTIFIED) test(`certified: ${c.id} with pool ${c.pool} leaves ${c.fails} unread`, { skip: missing(page(c.id)) ?? false }, async t => {
  const r = await readCertified(page(c.id));
  if (r.skipped) return t.skip(r.skipped);
  const recs = records(r.lines), was = baselineReport()?.pages[c.id].pool;
  assert.strictEqual(score(recs).fails, c.fails);
  // (letters, pens, marks and certificates as v1 had them; its transcript had the page's one space, two for one in a wider font)
  if (was) assert.deepStrictEqual({ ...digest(recs), text: null }, { ...was.hash, text: null });
});

test(`hyphens: ${HYPHENS.count} on ${HYPHENS.id}`, { skip: lacks(HYPHENS.id, HYPHENS.font) ?? false }, async () => {
  const { page: pg } = await openPage(page(HYPHENS.id));
  const { lines } = await Engine.readPage(pg, [loadSet(HYPHENS.font)], { tol: 0 });
  assert.strictEqual(lines.flatMap(L => L.glyphs).filter(g => g.ch === '-').length, HYPHENS.count);
});

for (const n of FEW_GRAYS.levels) test(`few grays: ${FEW_GRAYS.id} at ${n} levels ${n >= FEW_GRAYS.whole ? 'reads' : 'does not read whole'} with its font known`, { skip: lacks(FEW_GRAYS.id, FEW_GRAYS.font) ?? false }, async () => {
  const Q = evenGrays(n), read = async quant => {
    const { page: pg } = await openPage(page(FEW_GRAYS.id));
    if (quant) pg.gray = Uint8Array.from(pg.gray, v => quant[v]);
    return records((await Engine.readPage(pg, [loadSet(FEW_GRAYS.font)], { tol: 0, quant })).lines);
  };
  const plain = await read(null), few = await read(Q);
  assert.strictEqual(score(plain).fails, 0);
  if (n < FEW_GRAYS.whole) return assert.ok(!score(few).complete, 'v1 reads this now: lower FEW_GRAYS.whole');
  assert.deepStrictEqual(few.map(r => [rowOf(r), r.text, r.fails]), plain.map(r => [rowOf(r), r.text, r.fails]));
});
