// What the cut-letter solver (engine/cuts.js) takes from a bar's own pixels and from the line. Every page is drawn here with free fonts.
import test from 'node:test';
import assert from 'node:assert';
import Cuts from '../engine/cuts.js';
import Engine from '../engine/ocr-engine.js';
import { coverAt, under } from '../tools/cut-bench.mjs';
import { draw, freeSet } from '../tools/lookup/cases.mjs';

const ROMAN = 'nimbusrom1024', MONO = 'nimbus791';
const PROSE = ['The quick brown fox jumps over the lazy dog', 'while five wizards box and judge my vow', 'see page 17 for the list of 2,358 items sold', 'and the minutes of the meeting on Tuesday', 'were sent to everyone who asked for them'];

/** Draw PROSE, read it, paint a bar over the letters `from` … `to` of row `n` (its edges `off` px outside whole pixels) and read again. */
async function cut(font, n, from, to, y0, y1, off, objectsOf = o => o) {
  const set = freeSet(font), { page } = draw(PROSE.map((text, i) => ({ font, text, x: 30, y: 40 + 30 * i })), { w: 560, h: 200 });
  const truth = (await Engine.readPage(page, [set], { tol: 0 })).lines.find(L => L.baseline === 40 + 30 * n).glyphs, y = 40 + 30 * n;
  const bar = { x0: Math.floor(truth[from].pen) - off, x1: Math.floor(truth[to + 1].pen) + off, y0: y + y0 - off, y1: y + y1 + off }, was = page.gray.slice();
  for (let r = Math.floor(bar.y0); r < bar.y1; r++) for (let c = Math.floor(bar.x0); c < bar.x1; c++) { const a = coverAt(bar, c, r), i = r * page.w + c; page.gray[i] = under(page.gray[i], a); }
  page._det = null;
  const read = await Engine.readPage(page, [set], { tol: 0 }), at = lines => lines.find(M => M.set && Math.abs(M.baseline - y) <= 1);
  const rec = g => set.byPhy.get(at(read.lines)?.phy ?? 0).find(r => r.ch === g.ch && Math.abs(r.phx - (g.pen - Math.floor(g.pen))) < 1e-6);
  // open ink of a letter: its cells the bar leaves alone
  const open = g => { const r = rec(g); let n = 0; for (let k = 0; k < r.inkC.length; k++) if (!coverAt(bar, Math.floor(g.pen) + r.dx + r.inkC[k], y + r.dy + r.inkR[k])) n++; return n; };
  return { page, set, read, truth, bar, was, open, y, at, after: Cuts.readCuts(page, read.lines, objectsOf(read.objects), { only: [bar] }).lines };
}
const same = (g, q) => g.ch === q.ch && Math.abs(g.pen - q.pen) <= 0.5;

for (const font of [ROMAN, MONO]) for (const off of [0, 0.3, 0.7]) test(`${font}: bars ${off} px over whole pixels, no letter made up and nearly all with open ink read`, async () => {
  let all = 0, right = 0;
  for (let n = 0; n < PROSE.length; n++) for (const [y0, y1] of [[-5, 4], [-7, 4], [-13, -4]]) {
    const { truth, open, at, after, bar } = await cut(font, n, 12, 20, y0, y1, off), now = at(after); assert.ok(now);
    for (const q of now.glyphs) if (q.under) assert.ok(q.unproven || truth.some(g => same(g, q)), `row ${n}: ${q.ch} at ${q.pen} was not there`);
    for (const g of truth) if (g.pen >= bar.x0 && g.pen < bar.x1 - 1 && open(g) >= 6) { all++; if (now.glyphs.some(q => same(g, q))) right++; }
  }
  assert.ok(all > 40 && right >= 0.95 * all, `${right} of ${all}`);
});

test('a bar found too short is taken from its pixels', async () => {
  for (let n = 0; n < PROSE.length; n++) {
    const text = L => L.glyphs.map(g => `${g.ch}${g.pen}${g.unproven ? '?' : ''}`).join(' '), whole = await cut(ROMAN, n, 12, 18, -7, 4, 0), short = await cut(ROMAN, n, 12, 18, -7, 4, 0, list => list.map(o => (o.type === 'box' ? { ...o, y1: o.y1 - 4 } : o)));
    assert.strictEqual(text(short.at(short.after)), text(whole.at(whole.after)));
  }
});

test('a dash read out of the black of a bar is dropped', async () => {
  const { page, set, read, at, bar, y } = await cut(ROMAN, 1, 12, 18, -12, 4, 0), L = at(read.lines), dash = set.byPhy.get(L.phy).find(r => r.ch === '-' && r.phx === 0);
  const lines = read.lines.map(M => (M === L ? { ...L, glyphs: [...L.glyphs, { ch: '-', pen: Math.ceil(bar.x0) + 12, adv: dash.adv }].sort((a, b) => a.pen - b.pen) } : M));
  assert.ok(at(lines).glyphs.some(g => g.ch === '-') && y);
  assert.ok(!at(Cuts.readCuts(page, lines, read.objects, { only: [bar] }).lines).glyphs.some(g => g.ch === '-'));
});

test('a wrong letter of the reader gives way to the one that fits, also where that one stays in doubt', async () => {
  let all = 0, doubtful = 0;
  for (let n = 0; n < PROSE.length; n++) for (const [y0, y1] of [[-9, 4], [-13, -2]]) {
    const { page, set, read, truth, bar, at, after } = await cut(ROMAN, n, 12, 20, y0, y1, 0), L = at(read.lines);
    for (const g of at(after).glyphs.filter(g => g.under && truth.some(q => same(q, g)))) {
      const bad = 'eolnhtaid'.split('').find(ch => ch !== g.ch && set.byPhy.get(L.phy).some(r => r.ch === ch && Math.abs(r.phx - (g.pen - Math.floor(g.pen))) < 1e-6 && Math.abs(r.adv - g.adv) < 1.5)); if (!bad) continue;
      const lines = read.lines.map(M => (M === L ? { ...L, glyphs: [...L.glyphs.filter(q => Math.abs(q.pen - g.pen) > 1), { ch: bad, pen: g.pen, adv: g.adv, clip: 9, visible: 4 }].sort((a, b) => a.pen - b.pen) } : M));
      const now = at(Cuts.readCuts(page, lines, read.objects, { only: [bar] }).lines).glyphs.filter(q => Math.abs(q.pen - g.pen) <= 0.5);
      all++; if (g.unproven) doubtful++; assert.deepEqual(now.map(q => q.ch), [g.ch], `row ${n}: ${bad} given for ${g.ch} at ${g.pen}`);
    }
  }
  assert.ok(all > 40 && doubtful > 10, `${all}, ${doubtful} in doubt`);
});
