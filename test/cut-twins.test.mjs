// The search for letters of two fonts that look alike (tools/cut-twins.mjs), and what follows from it. Drawn with free fonts.
import test from 'node:test';
import assert from 'node:assert';
import Proof from '../engine/cut-proof.js';
import { proofFile, worst } from '../tools/cut-twins.mjs';
import { drawn } from '../tools/cut-worst.mjs';
import { freeSet } from '../tools/lookup/cases.mjs';

const FREE = ['nimbusrom1024', 'nimbusrombd1024', 'nimbusromi1024', 'nimbus791', 'dejavuserif786'], library = { bundle: { dir: new Map(FREE.map(n => [n, 1])) }, setOf: freeSet }, CASES = FREE.flatMap(own => worst(library, own, FREE).cases.map(c => ({ own, ...c })));

test('a set needs one pixel more than its worst look-alike shows, five at least, and an unknown one the most', () => {
  assert.equal(Proof.proofOf('times16'), 5); assert.equal(Proof.proofOf('nimbusrom1024'), 6); assert.equal(Proof.proofOf('tahoma853'), 9); assert.equal(Proof.proofOf('no such set'), 9);
  const m = { exports: {} }; new Function('module', 'self', proofFile({ a: 3, b: 4, c: 7 }))(m, {}); assert.deepEqual(['a', 'b', 'c', 'd'].map(m.exports.proofOf), [5, 5, 8, 8]);
});

test('outside the rectangle the two letters have the same bytes', () => {
  assert.ok(CASES.length > 5 && CASES.some(c => c.own === 'nimbusrom1024' && c.ch === '.' && c.as === '…' && c.i === 5));
  for (const c of CASES) {
    const [x0, x1, y0, y1] = c.hide, f = freeSet(c.F).byPhy.get(0).find(r => r.ch === c.ch && r.phx === c.phx), open = new Map(); f.inkC.forEach((q, k) => { const x = q + f.dx, y = f.inkR[k] + f.dy; if (f.inkB[k] < 255 && (x < x0 || x > x1 || y < y0 || y > y1)) open.set(`${x} ${y}`, f.inkB[k]); });
    const same = g => { for (let s = -20; s <= 20; s++) { let n = 0, off = 0; g.inkC.forEach((q, k) => { const x = q + g.dx + s, y = g.inkR[k] + g.dy; if (g.inkB[k] < 255 && (x < x0 || x > x1 || y < y0 || y > y1)) open.get(`${x} ${y}`) === g.inkB[k] ? n++ : off++; }); if (!off && n === open.size) return true; } return false; };
    assert.equal(open.size, c.k); assert.ok(freeSet(c.own).byPhy.get(0).some(g => g.ch === c.as && same(g)), `${c.ch} as ${c.as}`);
  }
});

test('the worst look-alikes are never called certain, alone or inside a word', () => {
  const n = {}; for (const c of CASES) for (const inside of [false, true]) { const v = drawn(library, c.own, c, inside); n[v] = (n[v] ?? 0) + 1; }
  assert.ok(!n['wrong and certain'] && n['wrong, in doubt'] > 5, JSON.stringify(n));
});
