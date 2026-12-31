// Rows the reader loses beside a bar, and bars it does not name (engine/cuts.js). Every page is drawn here with free fonts.
import test from 'node:test';
import assert from 'node:assert';
import Cuts from '../engine/cuts.js';
import Engine from '../engine/ocr-engine.js';
import Render from '../engine/render.js';
import { draw, evenGrays, freeSet } from '../tools/lookup/cases.mjs';

const ROMAN = 'nimbusrom1024', MONO = 'nimbus791';
const PROSE = ['The quick brown fox jumps over the lazy dog', 'while five wizards box and judge my vow', 'see page 17 for the list of 2,358 items sold', 'and the minutes of the meeting on Tuesday', 'were sent to everyone who asked for them'];
const SPANS = [[0, 7], [1, 8], [2, 6], [14, 24]];                    // letters a bar goes over
const plain = text => text.replace(/ /g, '');

/** Draw PROSE, read it, cover the letters `from` … `to` of row `n` below (or above) the row `edge` and read it again. */
async function cut(font, n, from, to, y0, y1) {
  const set = freeSet(font), { page } = draw(PROSE.map((text, i) => ({ font, text, x: 30, y: 40 + 30 * i })), { w: 560, h: 200 });
  const before = (await Engine.readPage(page, [set], { tol: 0 })).lines, L = before.find(L => L.baseline === 40 + 30 * n), g = L.glyphs;
  assert.strictEqual(g.map(g => g.ch).join(''), plain(PROSE[n]));
  const x0 = Math.floor(g[from].pen), x1 = Math.floor(g[to + 1].pen);
  for (let y = L.baseline + y0; y < L.baseline + y1; y++) page.gray.fill(0, y * page.w + x0, y * page.w + x1);
  page._det = null;
  const only = [{ x0, x1, y0: L.baseline + y0, y1: L.baseline + y1 }], read = await Engine.readPage(page, [set], { tol: 0 }), after = Cuts.readCuts(page, read.lines, read.objects, { only }).lines;
  return { page, truth: g, baseline: L.baseline, bar: [x0, x1], only, read, after, of: lines => lines.find(M => M.set && Math.abs(M.baseline - L.baseline) <= 1) };
}
const same = (g, q) => g.ch === q.ch && Math.abs(g.pen - q.pen) <= 0.5;

for (const font of [ROMAN, MONO]) for (const [what, y0, y1] of [['lower', -5, 4], ['upper', -13, -3]]) test(`${font}: a bar over the ${what} half of some letters does not take the line`, async () => {
  let lost = 0;
  for (let n = 0; n < PROSE.length; n++) for (const [from, to] of SPANS) {
    const { read, after, of, truth, bar } = await cut(font, n, from, to, y0, y1), was = of(read.lines), now = of(after);
    if (!was) lost++;
    assert.ok(now, `row ${n}, letters ${from} to ${to}`);
    for (const g of truth) if (g.pen > bar[1] + 1) assert.ok(now.glyphs.some(q => same(g, q)), `row ${n}: ${g.ch} at ${g.pen}`);
    // Beside a bar the lookup marks the reader's letters that have a rival. It is not asked here.
    for (const q of now.glyphs) if (q.under || !was) assert.ok(q.unproven || truth.some(g => same(g, q)), `row ${n}: ${q.ch} at ${q.pen} was not there`);
    if (!was) assert.ok(!now.clean, 'a line found again has no certificate');
  }
  assert.ok(lost > 0, 'the reader alone finds every line: the test shows nothing');
});

test('a row in a font no certified line has stays unread', async () => {
  let one = null; for (const [from, to] of SPANS) for (let n = 0; n < PROSE.length && !one; n++) { const c = await cut(MONO, n, from, to, -5, 4); if (!c.of(c.read.lines)) one = c; }
  assert.ok(one, 'the reader finds every line');
  const { read, after, page, of } = one;
  const other = { set: freeSet(ROMAN), clean: true, phy: 0, glyphs: [], fails: [], baseline: null, font: ROMAN }, lines = [...read.lines.filter(L => !L.set), other];
  assert.deepStrictEqual(Cuts.findLost(page, lines, read.objects, Cuts.barsOf(read.objects), null), lines);
  assert.ok(of(after));
});

test('on a page with a handful of grays no line is looked for: dots and colons would be found in anything', async () => {
  // the reader leaves the first row open, as its letters under the bar are of another font
  const font = 'nimbussanslin853', own = freeSet(font);
  for (const levels of [3, 4, 8]) for (const [text, dy] of [['Uj237DsFU', -2], ['csbEmm7Lg', 3], ['p:9qznHI', 2]]) {
    const Q = evenGrays(levels), { page } = draw([{ font, text: 'Bright oak', x: 7, y: 40 }, { font: MONO, text, x: 110.25, y: 40 + dy }, { font, text: 'more sun', x: 235, y: 40 }, { font, text: 'Quiet hills', x: 18, y: 90 }], { w: 350, h: 104, Q });
    for (let y = 27; y < 33; y++) page.gray.fill(0, y * page.w + 102, y * page.w + 140);
    page.rgbQuant = Q; page._det = null;
    const read = await Engine.readPage(page, [own], { tol: 0, quant: Q }); for (const L of read.lines) L.quant = true;
    const { lines } = Cuts.readCuts(page, read.lines, read.objects, { only: [{ x0: 102, x1: 140, y0: 27, y1: 33 }] });
    lines.forEach((L, i) => assert.ok(!L.set || read.lines[i].set, `${levels} grays, ${text}: row ${i} was not a line`));
  }
});

test('letters under a low bar that has no box are asked for', async () => {
  let right = 0, all = 0;
  for (let n = 0; n < PROSE.length; n++) {
    const { page, read, truth, bar, only, of } = await cut(ROMAN, n, 12, 16, -4, 1), hit = g => g.pen >= bar[0] && g.pen < bar[1];
    const lines = read.lines.map(L => (L === of(read.lines) ? { ...L, glyphs: L.glyphs.filter(g => !hit(g)) } : L)), now = of(Cuts.readCuts(page, lines, [], { only }).lines);
    for (const g of truth) if (hit(g)) { all++; if (now.glyphs.some(q => same(g, q) && q.under && !q.unproven)) right++; }
    for (const q of now.glyphs) if (q.under) assert.ok(q.unproven || truth.some(g => same(g, q)), `row ${n}: ${q.ch} at ${q.pen} was not there`);
  }
  assert.ok(right > 0.6 * all, `${right} of ${all}`);
});

test('a bar the caller does not name is not read, and without a list nothing is', async () => {
  let more = 0;
  for (let n = 0; n < PROSE.length; n++) {
    const { page, read, after } = await cut(ROMAN, n, 12, 16, -5, 4), count = lines => lines.reduce((n, L) => n + L.glyphs.length, 0);
    more += count(after) - count(read.lines);
    for (const only of [[], [{ x0: 500, x1: 540, y0: 0, y1: 9 }]]) assert.deepStrictEqual(Cuts.readCuts(page, read.lines, read.objects, { only }).lines, read.lines);
    assert.throws(() => Cuts.readCuts(page, read.lines, read.objects), /only/);
  }
  assert.ok(more > 5, 'the bars hide nothing that can be read: the test shows nothing');
});

test('missedBars: a black rectangle, but no dash of a heading', () => {
  const w = 200, h = 80, page = { w, h, gray: new Uint8Array(w * h).fill(255) }, black = (x0, x1, y0, y1) => { for (let y = y0; y < y1; y++) page.gray.fill(0, y * w + x0, y * w + x1); };
  black(20, 48, 40, 44); black(100, 130, 38, 45);
  const cells = Array.from({ length: 28 * 4 }, (_, k) => k), dash = { ch: '—', phx: 0, dx: 0, dy: -10, w: 28, h: 4, inkC: cells.map(k => k % 28), inkR: cells.map(k => k / 28 | 0), inkB: cells.map(() => 0) };
  const set = { maxAsc: 30, maxDesc: 10, byPhy: new Map([[0, [dash]]]) }, line = { set, phy: 0, baseline: 50, glyphs: [{ ch: '—', pen: 20, adv: 30 }] }, at = (lines, objects) => Cuts.missedBars(page, lines, objects).map(o => [o.x0, o.x1, o.y0, o.y1]);
  assert.deepStrictEqual(at([], []), [[20, 48, 40, 44], [100, 130, 38, 45]]);
  assert.deepStrictEqual(at([line], []), [[100, 130, 38, 45]]);
  assert.deepStrictEqual(at([line], [{ type: 'box', x0: 100, x1: 130, y0: 38, y1: 45 }]), []);
  assert.deepStrictEqual(at([line], [{ type: 'box', x0: 100, x1: 130, y0: 38, y1: 41 }]), [[100, 130, 38, 45]], 'a box that ends too early');
});

test('a line lost beside two bars is found, also where the left one is known to the caller only', async () => {
  let lost = 0, found = 0;
  for (let n = 0; n < PROSE.length; n++) for (const [y0, y1] of [[-5, 4], [-13, -3]]) for (const from of [6, 9]) {
    const { page, truth, baseline, only } = await cut(ROMAN, n, from, plain(PROSE[n]).length - 2, y0, y1), left = { ...only[0], x0: Math.floor(truth[0].pen), x1: Math.floor(truth[2].pen) };
    for (let y = left.y0; y < left.y1; y++) page.gray.fill(255, y * page.w + left.x0, y * page.w + left.x1); page._det = null;      // white: no reader sees it
    const read = await Engine.readPage(page, [freeSet(ROMAN)], { tol: 0 }), of = lines => lines.find(M => M.set && Math.abs(M.baseline - baseline) <= 1);
    if (of(read.lines)) continue; lost++; if (of(Cuts.readCuts(page, read.lines, read.objects, { only: [left, ...only] }).lines)) found++;
  }
  assert.ok(lost >= 8 && found === lost, `${found} of ${lost}`);
});

test('a bar that reaches past the side of the page is asked for once', async () => {
  const { page, only: [b] } = await cut(ROMAN, 0, 0, 3, -5, 4); for (let y = b.y0; y < b.y1; y++) page.gray.fill(0, y * page.w, y * page.w + b.x1); page._det = null;
  const read = await Engine.readPage(page, [freeSet(ROMAN)], { tol: 0 }), ask = x0 => Cuts.readCuts(page, read.lines, read.objects, { only: [{ ...b, x0 }] }), was = ask(0);
  assert.strictEqual(was.bars, 1); assert.deepStrictEqual(ask(-100), was);
});

test('a page whose objects were not kept can have a row that was not read', async () => {
  const { page, read, only } = await cut(ROMAN, 1, 12, 16, -5, 4), row = { set: null, baseline: null, glyphs: [], fails: [40], top: only[0].y0, bot: only[0].y1 }, ask = () => Cuts.readCuts(page, [...read.lines, row], read.objects, { only }).lines, was = ask();
  page._det = null; assert.deepStrictEqual(ask(), was);
});

test('what a bar leaves of a letter in a font nobody has is no certain letter of a line that is found again', async () => {
  // of a bold `É` a gray bar takes the top. Its stem was read twice, as an `í` and an `i` of the line's font, and each left ink unexplained
  const font = 'nimbussanslin853', other = 'nimbusrombd1024', own = freeSet(font), bold = freeSet(other); let found = 0, right = 0;
  for (const tone of [0, 85]) for (const word of ['QW!dÜrwÉ.', 'THE FILM', 'Hill Dr. É', 'ÜbEÉlIL']) for (const dx of [0, 0.25, 0.5, 0.75]) {
    const rows = [{ font, text: 'Bright oak', x: 7, y: 40 }, { font: other, text: word, x: 110.5 + dx, y: 40 }, { font, text: 'more sun', x: 235, y: 40 }, { font, text: 'Rainy days okzLkw9,8 in May', x: 19, y: 53 }, { font, text: 'Quiet hills', x: 18, y: 90 }], { page } = draw(rows, { w: 350, h: 104 });
    for (let y = 24; y < 30; y++) page.gray.fill(tone, y * page.w + 121, y * page.w + 213); page._det = null;
    const at = lines => lines.find(L => L.set && L.baseline === 40), read = await Engine.readPage(page, [own], { tol: 0 }), L = at(Cuts.readCuts(page, read.lines, read.objects, { only: read.objects.filter(o => o.type === 'box') }).lines);
    if (!L || at(read.lines)) continue; found++;
    const truth = rows.slice(0, 3).flatMap(r => Render.layoutLine(r.font === other ? bold : own, r.text, r.x, { spaceAdv: r.font === other ? 4 : null }).glyphs);
    for (const g of L.glyphs) if (!g.unproven) { const ok = truth.some(q => same(g, q)); right += ok; assert.ok(ok || (g.pen < 100 || g.pen >= 234), `gray ${tone}, ${word} ${dx}: ${g.ch}@${g.pen} is certain and wrong`); }
  }
  assert.ok(found >= 4 && right > 8 * found, `${found} lines found, ${right} letters right`);
});

test('stripes of a barcode are no line, also where they look like the font\'s I', async () => {
  // Two dark blocks and thin stripes between them. The second look found a line there: `I I I` (found by Carbon)
  const font = 'nimbussanslin853', own = freeSet(font), bar = own.byPhy.get(0).find(r => r.ch === 'I' && r.phx === 0), { page } = draw([{ font, text: 'INVOICE NUMBER 2026-8841', x: 48, y: 52 }, ...PROSE.map((text, i) => ({ font, text, x: 48, y: 96 + 22 * i }))], { w: 560, h: 220 });
  const block = (x0, x1) => { for (let y = 62; y < 76; y++) page.gray.fill(0, y * page.w + x0, y * page.w + x1); }; block(48, 62); block(92, 118);
  for (const x of [68, 74, 80]) for (let r = 0; r < bar.h; r++) for (let c = 0; c < bar.w; c++) page.gray[(74 + bar.dy + r) * page.w + x + bar.dx + c] = bar.bytes[r * bar.w + c];
  for (let x = 124; x < 170; x += 5) for (let y = 62; y < 76; y++) page.gray.fill(x % 2 ? 0 : 90, y * page.w + x, y * page.w + x + 2 + x % 3);
  page._det = null; const read = await Engine.readPage(page, [own], { tol: 0 }), only = [{ x0: 48, x1: 62, y0: 62, y1: 76 }, { x0: 92, x1: 118, y0: 62, y1: 76 }], text = lines => lines.filter(L => L.set).map(L => L.glyphs.map(g => g.ch).join(''));
  assert.deepStrictEqual(text(Cuts.readCuts(page, read.lines, read.objects, { only, apart: true }).lines), text(read.lines));
});

