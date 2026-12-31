// Cut letters (engine/cuts.js) where the page is not black ink on clean paper with a black bar. Every page is drawn here with free fonts.
import test from 'node:test';
import assert from 'node:assert';
import Cuts from '../engine/cuts.js';
import Engine from '../engine/ocr-engine.js';
import { coverAt, paint } from '../tools/cut-bench.mjs';
import { stepsOf } from '../tools/cut-papers.mjs';
import { draw, evenGrays, freeSet } from '../tools/lookup/cases.mjs';

const ROMAN = 'nimbusrom1024', MONO = 'nimbus791';
const PROSE = ['The quick brown fox jumps over the lazy dog', 'while five wizards box and judge my vow', 'see page 17 for the list of 2,358 items sold', 'and the minutes of the meeting on Tuesday'];
const same = (g, q) => g.ch === q.ch && Math.abs(g.pen - q.pen) <= 0.5;

/** Every row with a bar over letters 12 to 20, drawn as `how` says, on a page in the grays Q. → right, all (letters with six open pixels or more), wrong and sure */
async function read(font, how, { Q = null, saved = false } = {}) {
  const set = freeSet(font), rows = PROSE.map((text, i) => ({ font, text, x: 30, y: 40 + 30 * i })), first = draw(rows, { w: 560, h: 170, Q }).page, quant = Q ?? undefined;
  const truth = (await Engine.readPage(first, [set], { tol: 0, quant })).lines.filter(L => L.set); let all = 0, right = 0, wrong = 0;
  for (const [y0, y1] of [[-5, 4], [-7, 4], [-13, -4]]) {
    const { page } = draw(rows, { w: 560, h: 170, Q }), bars = truth.map(L => ({ x0: Math.floor(L.glyphs[12].pen), x1: Math.floor(L.glyphs[21].pen), y0: L.baseline + y0, y1: L.baseline + y1, ...how }));
    for (const b of bars) paint({ w: page.w, h: page.h, mode: 1, body: page.gray }, b);
    if (saved) for (let i = 0; i < page.gray.length; i++) page.gray[i] = Q[page.gray[i]];
    const got = await Engine.readPage(page, [set], { tol: 0, quant }), lines = got.lines.map(L => ({ ...L, quant: !!Q })), after = Cuts.readCuts(page, lines, got.objects, { only: bars }).lines;
    truth.forEach((L, i) => {
      const now = after.filter(M => M.set && Math.abs(M.baseline - L.baseline) <= 1).flatMap(M => M.glyphs), b = bars[i];
      for (const q of now) if (!q.unproven && !L.glyphs.some(g => same(g, q))) wrong++;
      for (const g of L.glyphs) {
        const r = set.byPhy.get(L.phy).find(r => r.ch === g.ch && Math.abs(r.phx - (g.pen - Math.floor(g.pen))) < 1e-6); let open = 0, hid = 0;
        for (let k = 0; k < r.inkC.length; k++) if (coverAt(b, Math.floor(g.pen) + r.dx + r.inkC[k], L.baseline + r.dy + r.inkR[k])) hid++; else open++;
        if (hid && open >= 6) { all++; if (now.some(q => same(g, q))) right++; }
      }
    });
  }
  return { all, right, wrong };
}
const holds = ({ all, right, wrong }, share) => { assert.strictEqual(wrong, 0, `${wrong} wrong and sure`); assert.ok(all > 40 && right >= share * all, `${right} of ${all}`); };

for (const font of [ROMAN, MONO]) {
  for (const color of [20, 40, 60]) test(`${font}: a bar of gray ${color}`, async () => holds(await read(font, { color }), 0.9));
  test(`${font}: a white bar, which no reader sees, is taken where the caller names it`, async () => holds(await read(font, { color: 255 }), 0.75));
  test(`${font}: two soft rows above and below the bar`, async () => holds(await read(font, { fade: 2 }), 0.85));
  test(`${font}: rounded corners`, async () => holds(await read(font, { corner: 3 }), 0.8));
  for (const n of [64, 32, 16]) for (const saved of [false, true]) test(`${font}: a page in ${n} grays, the bar drawn ${saved ? 'before' : 'after'} it was saved`, async () => holds(await read(font, {}, { Q: evenGrays(n), saved }), 0.8));
}

test('the steps of a paper', () => {
  assert.deepStrictEqual(stepsOf('ink-0563c1+pal256-after'), { before: [], ink: '0563c1', bar: [], after: ['pal256-after'] });
  assert.throws(() => stepsOf('gray64'), /unknown/);
});

test('on a page with a handful of grays a sliver of bold text is no certain letter', async () => {
  // two bars leave a corner of `S74eNT` in bold. In four grays it looks like a `J` of the line's font; pixels of one shade on the page tell nothing (Carbon's example)
  const font = 'dejavuserif786', bold = 'nimbusrombd1024', own = freeSet(font);
  for (const levels of [3, 4, 6]) for (const dx of [0, 0.25, 0.5, 0.75]) {
    const Q = evenGrays(levels), { page } = draw([{ font, text: 'Bright oak', x: 14, y: 42 }, { font: bold, text: 'S74eNT', x: 115 + dx, y: 44 }, { font, text: 'warm sun', x: 225, y: 42 }, { font, text: 'Quiet hills in the morning', x: 14, y: 74 }], { w: 360, h: 96, Q });
    for (const [x0, x1, y0, y1] of [[107, 192, 23, 38], [120, 186, 26, 45]]) for (let y = y0; y < y1; y++) page.gray.fill(0, y * page.w + x0, y * page.w + x1);
    page.rgbQuant = Q; page._det = null; const read = await Engine.readPage(page, [own], { tol: 0, quant: Q }); for (const L of read.lines) L.quant = true;
    for (const L of Cuts.readCuts(page, read.lines, read.objects, { only: read.objects.filter(o => o.type === 'box') }).lines) for (const g of L.glyphs) if (g.under && L.baseline < 50) assert.ok(g.unproven, `${levels} grays, ${dx}: ${g.ch} at ${g.pen}`);
  }
});
