// The solver for cut letters (engine/cuts.js): gaps, edges and marks it must get right. Every page is drawn here with free fonts.
import test from 'node:test';
import assert from 'node:assert';
import vm from 'node:vm';
import Cuts from '../engine/cuts.js';
import Engine from '../engine/ocr-engine.js';
import Render from '../engine/render.js';
import { coverAt, under } from '../tools/cut-bench.mjs';
import { draw, freeSet } from '../tools/lookup/cases.mjs';

const ROMAN = 'nimbusrom1024', LARGE = 'nimbussansbdlin1536', Y = 60;
/**
 * One line of words, each [text, x], under painted bars. The letters no bar touches are taken as read,
 * and those `given` names ({ index: character }) as the reader's own, not cut in its eyes if `whole`. → { truth, now, at(i) }
 */
function ask(font, words, bars, { given = {}, whole = false, only = bars, name = font } = {}) {
  const set = freeSet(font), { page } = draw(words.map(([text, x]) => ({ font, text, x, y: Y })), { w: 420, h: 110 });
  const truth = words.flatMap(([text, x]) => Render.layoutLine(set, text, x, { spaceAdv: 4 }).glyphs).map(g => ({ ...g, rec: set.byPhy.get(0).find(r => r.ch === g.ch && Math.abs(r.phx - (g.pen - Math.floor(g.pen))) < 1e-6) })).sort((a, b) => a.pen - b.pen);
  for (const b of bars) for (let y = Math.floor(b.y0); y < b.y1; y++) for (let x = Math.floor(b.x0); x < b.x1; x++) page.gray[y * page.w + x] = under(page.gray[y * page.w + x], coverAt(b, x, y));
  for (let v = 0; v < 256; v++) page.gray[page.gray.length - 1 - v] = v;                       // all grays, as a page has that is not reduced to a few
  for (const g of truth) { g.hid = 0; for (let k = 0; k < g.rec.inkC.length; k++) if (bars.some(b => coverAt(b, Math.floor(g.pen) + g.rec.dx + g.rec.inkC[k], Y + g.rec.dy + g.rec.inkR[k]))) g.hid++; }
  const glyphs = truth.flatMap((g, i) => (given[i] ? [{ ch: given[i], pen: g.pen, adv: Render.advanceOf(set, given[i]), ...(whole ? {} : { clip: g.hid, visible: g.rec.inkC.length - g.hid }) }] : g.hid ? [] : [{ ch: g.ch, pen: g.pen, adv: g.rec.adv }]));
  const line = { set, font: name, phy: 0, baseline: Y, top: Y - 20, bot: Y + 8, clean: true, tol: 0, fails: [], residual: 0, spaceAdv: set.sizePx / 4, glyphs };
  page._det = Engine.detectObjects(page);
  const now = Cuts.readCuts(page, [line], page._det.objects, { only }).lines[0].glyphs;
  return { truth, now, at: i => now.find(q => Math.abs(q.pen - truth[i].pen) <= 0.5 && q.ch === truth[i].ch) };
}
const sure = g => !!g && !g.unproven;
const penOf = (font, words, i) => ask(font, words, []).truth[i].pen;
function noneWrong({ truth, now }) { for (const q of now) if (!q.unproven) assert.ok(truth.some(g => g.ch === q.ch && Math.abs(g.pen - q.pen) <= 0.5), `${q.ch} at ${q.pen} was not there`); }

test('letters may stand closer or wider than their advance, whatever the font is called', () => {
  const set = freeSet(ROMAN), spaced = (text, x, more) => [...text].flatMap(ch => { const at = x; x += (ch === ' ' ? 4 : Render.advanceOf(set, ch)) + more; return ch === ' ' ? [] : [[ch, at]]; });
  for (const more of [-0.75, 0.5, 1, 1.5]) for (const row of [-7, -6, -4]) {
    const words = spaced('the small brown fox jumps', 30, more), r = ask(ROMAN, words, [{ x0: Math.floor(penOf(ROMAN, words, 4)), x1: Math.floor(penOf(ROMAN, words, 16)), y0: Y + row, y1: Y + 5 }], { name: 'times16' });
    noneWrong(r); r.truth.forEach((t, i) => assert.ok(!t.hid || r.at(i), `${more} px wider, row ${row}: ${t.ch}`));
  }
});

test('large type kerns by more pixels than small type', () => {
  // 0.129 em of a 24 px font is 3.1 px
  const words = [['nor', 30], ['A', 80], ['V', 80 + 17.33 - 3.1], ['E', 80 + 17.33 - 3.1 + 16]], a = penOf(LARGE, words, 3), r = ask(LARGE, words, [{ x0: Math.floor(a), x1: 125, y0: Y - 8, y1: Y + 7 }]);
  noneWrong(r); assert.ok(sure(r.at(3)) && sure(r.at(4)), r.now.map(q => q.ch + (q.unproven ? '?' : '')).join(''));
});

test('one stem can darken all of a short soft edge', () => {
  let all = 0, read = 0;
  for (const words of [[['minimum little hill', 30]], [['until the third bill', 30.5]]]) for (let i = 3; i < 12; i++) for (const f of [0.25, 0.45, 0.65]) for (const wide of [30, 9]) {      // 9: too short for an object, only the caller names it
    const g = penOf(ROMAN, words, i), r = ask(ROMAN, words, [{ x0: Math.floor(g) + 3 - f, x1: Math.floor(g) + wide, y0: Y - 6, y1: Y - 2 }]);
    noneWrong(r); r.truth.forEach((t, k) => { if (t.hid) { all++; if (r.at(k)) read++; } });
  }
  assert.ok(read === all, `${read} of ${all}`);
});

test('a short bar no object is found for is read if the caller names it', () => {
  const words = [['the third house', 30]], g = penOf(ROMAN, words, 4), bar = { x0: Math.floor(g) + 1, x1: Math.floor(g) + 9, y0: Y - 6, y1: Y - 1 }, r = ask(ROMAN, words, [bar]);
  noneWrong(r); assert.ok(r.truth.every((t, i) => r.at(i)), r.now.map(q => q.ch).join(''));
  // Paper the caller names by mistake is no bar.
  const set = ask(ROMAN, words, []); assert.strictEqual(set.now.length, set.truth.length);
});

test('two bars of different height that touch are one bar with a step', () => {
  const words = [['some other people', 30]], a = Math.floor(penOf(ROMAN, words, 5)), b = Math.floor(penOf(ROMAN, words, 8));
  const r = ask(ROMAN, words, [{ x0: a, x1: b, y0: Y - 7, y1: Y + 5 }, { x0: b - 1, x1: b + 2, y0: Y - 2, y1: Y + 5 }]);
  noneWrong(r); for (const i of [5, 6, 7]) assert.ok(r.at(i), r.truth[i].ch);
});

test('the reader\'s own letter is in doubt if the font has it with an accent the bar may hide', () => {
  const words = [['one common house', 30]], bar = { x0: Math.floor(penOf(ROMAN, words, 2)), x1: Math.floor(penOf(ROMAN, words, 9)), y0: Y - 14, y1: Y - 7 };
  assert.ok(freeSet(ROMAN).byPhy.get(0).some(r => r.ch === 'ó'));
  const o = ask(ROMAN, words, [bar], { given: { 4: 'o' } }).at(4); assert.ok(o.unproven && o.accent, 'o or ó');
  noneWrong(ask(ROMAN, words, [bar], { given: { 4: 'ó' } }));                                // the accent read as sure, though nothing of it shows
});

test('the reader\'s own letter is in doubt if no chain holds it, though they agree on no other', () => {
  // Only the top of the 'h' is open: it is that of a 'b' and a 'k' too, but not of an 'x'
  const words = [['one that house', 30]], bar = { x0: Math.floor(penOf(ROMAN, words, 3)), x1: Math.floor(penOf(ROMAN, words, 7)), y0: Y - 8, y1: Y + 5 };
  noneWrong(ask(ROMAN, words, [bar], { given: { 4: 'x' } }));
});

test('the open half of an `h` read as a whole `i` or `l` beside a bar is no sure letter', () => {
  for (const [text, i, ch] of [['one that house', 4, 'i'], ['one that house', 4, 'l'], ['my old book', 5, 'l'], ['my old bark is', 8, 'i']]) for (const show of [5, 7]) {
    const words = [[text, 30]], r = ask(ROMAN, words, [{ x0: Math.floor(penOf(ROMAN, words, i)) + show, x1: Math.floor(penOf(ROMAN, words, i + 2)), y0: Y - 14, y1: Y + 5 }], { given: { [i]: ch }, whole: true });
    noneWrong(r); assert.ok(sure(r.at(i)), `${r.truth[i].ch} for ${ch}`);
  }
});

test('without an answer the reader\'s own letters still need their five pixels', () => {
  // The hidden word is of another font, so no chain fits. One column of the reader's letter is open.
  const set = freeSet(ROMAN), { page } = draw([{ font: ROMAN, text: 'house', x: 30, y: Y }, { font: 'dejavuserif786', text: 'WQ@', x: 74, y: Y }, { font: ROMAN, text: 'there', x: 150, y: Y }], { w: 420, h: 110 });
  const lay = (text, x) => Render.layoutLine(set, text, x, { spaceAdv: 4 }).glyphs.map(({ ch, pen, adv }) => ({ ch, pen, adv }));
  for (let y = Y - 13; y < Y + 5; y++) page.gray.fill(0, y * page.w + 76, y * page.w + 118);
  page._det = Engine.detectObjects(page);
  const own = { ch: '|', pen: 74, adv: 3.2, clip: 20, visible: 3 }, line = { set, font: ROMAN, phy: 0, baseline: Y, top: Y - 20, bot: Y + 8, clean: true, tol: 0, fails: [], residual: 0, spaceAdv: 4, glyphs: [...lay('house', 30), own, ...lay('there', 150)] };
  const now = Cuts.readCuts(page, [line], page._det.objects, { only: [{ x0: 76, x1: 118, y0: Y - 13, y1: Y + 5 }] }).lines[0].glyphs;
  assert.ok(!now.some(q => q.ch === '|' && !q.unproven));
});

test('letters cut by one bar stay sure when another bar far along the line is asked for too', () => {
  const words = [['Subject', 20], ['meeting', 220], ['house', 300]], low = (from, to) => ({ x0: Math.floor(penOf(ROMAN, words, from)) - 1, x1: Math.floor(penOf(ROMAN, words, to)) + 9, y0: Y - 5, y1: Y + 5 }), bars = [low(0, 6), low(7, 13)];
  const marks = r => r.now.filter(g => g.pen < 100).map(g => g.ch + (sure(g) ? '' : '?')).join(''), one = ask(ROMAN, words, bars, { only: [bars[0]] }), both = ask(ROMAN, words, bars);
  assert.ok(one.truth.filter((t, i) => i < 7 && sure(one.at(i))).length >= 5, marks(one)); assert.strictEqual(marks(both), marks(one));
});

/** A line on a page of its own size: the letters no bar touches as read, and `own`. The search may take 20 s. */
function lone(text, x, y, { w, h }, bar, { own = [], before = () => {} } = {}) {
  const set = freeSet(ROMAN), { page } = draw([{ font: ROMAN, text, x, y }], { w, h }); before(page);
  const glyphs = Render.layoutLine(set, text, x, { spaceAdv: 4 }).glyphs.map(({ ch, pen, adv }) => ({ ch, pen, adv })), b = bar(glyphs);
  for (let r = b.y0; r < b.y1; r++) page.gray.fill(0, r * w + b.x0, r * w + b.x1); page._det = Engine.detectObjects(page);
  const line = { set, font: ROMAN, phy: 0, baseline: y, top: y - 14, bot: y + 4, clean: true, tol: 0, fails: [], residual: 0, spaceAdv: 4, glyphs: [...glyphs.filter(g => g.pen + g.adv < b.x0 || g.pen > b.x1), ...own.map(f => f(glyphs))].sort((a, b) => a.pen - b.pen) };
  return { glyphs, now: vm.runInNewContext('run()', { run: () => Cuts.readCuts(page, [line], page._det.objects, { only: [b] }).lines[0].glyphs }, { timeout: 20000 }) };
}

test('ink that runs along the first or the last row of the page ends at its side', () => {
  for (const [y, h, row] of [[12, 60, 0], [40, 43, 42]]) {
    const { glyphs, now } = lone('the small brown fox hats', 10, y, { w: 200, h }, g => ({ x0: Math.floor(g[8].pen) + 3, x1: Math.floor(g[13].pen), y0: y - 9, y1: y + 2 }), { before: page => { for (let x = 0; x < page.w; x++) if (page.gray[row * page.w + x] === 255) page.gray[row * page.w + x] = x % 3 ? 210 : 240; } });
    for (const g of now) if (!g.unproven) assert.ok(glyphs.some(q => q.ch === g.ch && Math.abs(q.pen - g.pen) <= 0.5), `${g.ch} at ${g.pen} was not there`);
  }
});

test('a bar across a very wide page is asked about, and one too long for that leaves the letter at its end in doubt', () => {
  // the reader made an `l` of the end of a `t`
  const at = (words, w, long) => { const { glyphs, now } = lone(Array(words).fill('the house').join(' '), 20, Y, { w, h: 110 }, g => ({ x0: Math.floor(g[8].pen) + 2, x1: Math.floor(g[8].pen) + long, y0: Y - 14, y1: Y + 5 }), { own: [g => ({ ch: 'l', pen: g[8].pen, adv: 4.4, clip: 20, visible: 6 })] }); return { t: glyphs[8], now: now.filter(g => Math.abs(g.pen - glyphs[8].pen) < 3) }; };
  const wide = at(24, 1700, 1300), long = at(66, 4500, 4200); assert.strictEqual(wide.t.ch, 't');
  assert.ok(!wide.now.some(g => g.ch !== 't' && !g.unproven), JSON.stringify(wide.now)); assert.ok(wide.now.some(g => g.ch === 't'), 'the t is found');
  assert.ok(long.now.length && long.now.every(g => g.unproven), JSON.stringify(long.now));
});

test('an open letter beside a bar as wide as a scan stays certain', () => {
  const { glyphs, now } = lone('Start', 20, Y, { w: 1480, h: 110 }, () => ({ x0: 70, x1: 1290, y0: Y - 14, y1: Y + 5 }), { own: Render.layoutLine(freeSet(ROMAN), 'End of the line here', 1290, { spaceAdv: 4 }).glyphs.map(({ ch, pen, adv }) => () => ({ ch, pen, adv })), before: page => Render.paste(page, Render.renderLine(freeSet(ROMAN), Render.layoutLine(freeSet(ROMAN), 'End of the line here', 1290, { spaceAdv: 4 }).glyphs, Y, {}), freeSet(ROMAN)) });
  assert.ok(glyphs.length); const E = now.find(g => g.ch === 'E'); assert.ok(E && !E.unproven, JSON.stringify(E));
});

test('where the text does not add up, a `.` whose upper half could lie under the bar is in doubt', async () => {
  // a field printed over the end of its label, off the grid of this font: no chain holds, and no chain told of the `:` (Carbon's example)
  const font = 'nimbus791', own = freeSet(font), page = draw([{ font, text: 'Account ID:', x: 20, y: 40 }, { font, text: 'E4829', x: 95.75, y: 40 }, { font, text: 'Status: active record on file', x: 20, y: 70 }], { w: 380, h: 95 }).page;
  for (let y = 24; y < 35; y++) for (let x = 91; x < 161; x++) page.gray[y * page.w + x] = x === 91 ? Math.round(0.75 * page.gray[y * page.w + x]) : 0; page._det = null;
  const read = await Engine.readPage(page, [own], { tol: 0 }), dot = L => L.glyphs.find(g => '.:'.includes(g.ch) && Math.abs(g.pen - 94.25) <= 0.5), row = lines => lines.find(L => L.set && L.baseline === 40);
  assert.strictEqual(dot(row(read.lines))?.ch, '.', 'the reader takes the colon for a full stop');
  const now = dot(row(Cuts.readCuts(page, read.lines, read.objects, { only: read.objects.filter(o => o.type === 'box') }).lines)); assert.ok(now.ch === ':' || now.unproven, JSON.stringify(now));
});

