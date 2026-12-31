// readCuts with `apart`: the letters it names, for whoever goes on working with the lines (engine/cuts.js). Every page is drawn here with free fonts.
import test from 'node:test';
import assert from 'node:assert';
import Blind from '../engine/blindocr.js';
import Cuts from '../engine/cuts.js';
import Engine from '../engine/ocr-engine.js';
import Render from '../engine/render.js';
import { coverAt, under } from '../tools/cut-bench.mjs';
import { draw, evenGrays, freeSet } from '../tools/lookup/cases.mjs';

const FONT = 'nimbusrom1024', TEXT = ['The quick brown fox jumps over the lazy dog', 'while five wizards box and judge my vow', 'see page 17 for the list of 2,358 items sold'], set = freeSet(FONT);
const name = g => `${g.ch}${g.pen}`, at = (lines, y) => lines.find(L => L.set && L.baseline === y);

/** Row `n` with a bar from `dx0` px after the start of letter `from` to the end of letter `to`, rows y0 … y1 about its baseline. */
async function barred(n, from, to, y0, y1, dx0 = 0) {
  const y = 40 + 30 * n, { page } = draw(TEXT.map((text, i) => ({ font: FONT, text, x: 30, y: 40 + 30 * i })), { w: 560, h: 140 });
  const truth = at((await Engine.readPage(page, [set], { tol: 0 })).lines, y).glyphs, bar = { x0: Math.floor(truth[from].pen) + dx0, x1: Math.floor(truth[to + 1].pen), y0: y + y0, y1: y + y1 };
  for (let r = bar.y0; r < bar.y1; r++) for (let c = bar.x0; c < bar.x1; c++) page.gray[r * page.w + c] = under(page.gray[r * page.w + c], coverAt(bar, c, r));
  page._det = null;
  const read = await Engine.readPage(page, [set], { tol: 0 });
  return { page, y, truth, bar, read, cut: apart => Cuts.readCuts(page, read.lines, read.objects, { only: [bar], apart }).lines };
}

test('new letters leave the line with their marks, and the letters of the line stay where they were', async () => {
  let kept = 0;
  for (const n of [0, 1, 2]) for (const [y0, y1] of [[-6, 4], [-13, -4]]) {
    const { read, cut, y } = await barred(n, 10, 18, y0, y1), was = at(read.lines, y), all = at(cut(), y), now = at(cut(true), y);
    const both = [...now.glyphs, ...now.cut ?? []].sort((a, b) => a.pen - b.pen); assert.deepStrictEqual(both.map(name), all.glyphs.map(name), 'nothing lost, nothing twice');
    // each as readCuts has it, or as the reader does: where that doubts it, and where only its accent could be hidden
    both.forEach((g, i) => { const q = was.glyphs.find(q => name(q) === name(g)); if (g !== q) assert.deepStrictEqual(g, all.glyphs[i]); else assert.ok(q.unproven || !all.glyphs[i].unproven || all.glyphs[i].accent, name(g)); });
    for (const g of now.glyphs) assert.ok(was.glyphs.some(q => Math.abs(q.pen - g.pen) < 0.5 * q.adv) || g.visible > g.clip, `${name(g)} is hidden text`);
    for (const g of now.cut ?? []) { kept++; assert.ok(g.clip, `${name(g)}: nothing of it is hidden`); assert.ok(g.under && !was.glyphs.some(q => Math.abs(q.pen - g.pen) < 0.5), name(g)); assert.ok(now.frags.includes(Math.floor(g.pen))); }
    for (const c of was.fails) assert.ok(now.fails.includes(c) || now.cut.some(g => Math.abs(g.pen - c) < 12), `the open mark at ${c} went without a letter`);
    const { text } = Blind.shape([{ ...now }], read.objects, L => L.font).lines[0], before = Blind.shape([{ ...was }], read.objects, L => L.font).lines[0].text;
    const bare = new Set(now.glyphs.filter(g => g.visible > g.clip && !was.glyphs.some(q => Math.abs(q.pen - g.pen) < 0.5 * q.adv)).map(g => g.ch));
    assert.ok([...text.replace(/[\s□]/g, '')].filter(ch => !bare.has(ch)).join('') === [...before.replace(/[\s□]/g, '')].filter(ch => !bare.has(ch)).join(''), 'the text says what it said, and what is open');
  }
  assert.ok(kept > 20, `${kept} letters kept apart`);
});

test('a comma that touches the bar is open text, also where the reader had left it open', async () => {
  const y = 40, { page } = draw([{ font: FONT, text: 'He met Miller, who was late', x: 30, y }, { font: FONT, text: TEXT[1], x: 30, y: 70 }], { w: 560, h: 100 });
  const truth = at((await Engine.readPage(page, [set], { tol: 0 })).lines, y).glyphs, comma = truth.find(g => g.ch === ','), bar = { x0: Math.floor(truth[5].pen), x1: Math.floor(comma.pen), y0: y - 14, y1: y + 4 };
  for (let r = bar.y0; r < bar.y1; r++) for (let c = bar.x0; c < bar.x1; c++) page.gray[r * page.w + c] = 0;
  page._det = null;
  const read = await Engine.readPage(page, [set], { tol: 0 }), lines = read.lines.map(L => (L.baseline === y ? { ...L, glyphs: L.glyphs.filter(g => g.ch !== ','), fails: [Math.floor(comma.pen) + 1], clean: false } : L));
  const L = at(Cuts.readCuts(page, lines, read.objects, { only: [bar], apart: true }).lines, y);
  assert.ok(L.glyphs.some(g => name(g) === name(comma)) && !L.cut?.some(g => g.ch === ',') && !L.fails.length, JSON.stringify([L.cut, L.fails]));
});

test('an open comma in the corner of two bars that touch is neither lost nor put in doubt', async () => {
  // bars over two lines set close, as in the archive: the lower one reaches further, and its edge meets the upper one's beside the comma
  for (const [font, dx, soft] of [[FONT, 0, 0], [FONT, 0, 0.08], [FONT, 0, 0.3], [FONT, 0.25, 0.6], [FONT, 0.5, 0], ['nimbus791', 0.25, 0.08], ['nimbus791', 0.5, 0.3]]) {
    const y = 40, own = freeSet(font), { page } = draw([{ font, text: 'He met Miller, who was late', x: 30 + dx, y }, { font, text: TEXT[1], x: 30, y: y + 17 }], { w: 560, h: 100 });
    const truth = at((await Engine.readPage(page, [own], { tol: 0 })).lines, y).glyphs, comma = truth.find(g => g.ch === ','), upper = { x0: truth[5].pen - soft, x1: comma.pen + soft, y0: y - 14.3, y1: y + 3.4 }, lower = { x0: upper.x0 - 20, x1: upper.x1 + 40, y0: y + 2.7, y1: y + 20.4 };
    for (const bar of [upper, lower]) for (let r = Math.floor(bar.y0); r < bar.y1; r++) for (let c = Math.floor(bar.x0); c < bar.x1; c++) page.gray[r * page.w + c] = under(page.gray[r * page.w + c], coverAt(bar, c, r));
    page._det = null;
    const read = await Engine.readPage(page, [own], { tol: 0 }), was = at(read.lines, y), now = at(Cuts.readCuts(page, read.lines, read.objects, { only: [upper, lower], apart: true }).lines, y), what = `${font} ${dx} ${soft}`;
    assert.ok(was.glyphs.some(g => name(g) === name(comma) && !g.unproven), `${what}: the reader has it`);
    assert.ok(now.glyphs.some(g => name(g) === name(comma) && !g.unproven), what);
    assert.strictEqual(now.clean, was.clean, what);
  }
});

test('two stray pixels over an open `<` or `>` do not put it in doubt: the page proves it', async () => {
  for (const sign of ['<', '>']) {
    const y = 40, { page } = draw([{ font: FONT, text: 'Write to <anna@muster.org> by noon', x: 30, y }, { font: FONT, text: TEXT[1], x: 30, y: 70 }], { w: 560, h: 100 }), truth = at((await Engine.readPage(page, [set], { tol: 0 })).lines, y).glyphs;
    const open = truth.find(g => g.ch === '<'), close = truth.find(g => g.ch === '>'), g = sign === '<' ? open : close, bar = { x0: Math.floor(open.pen + open.adv), x1: Math.floor(close.pen), y0: y - 14, y1: y + 4 };
    for (let r = bar.y0; r < bar.y1; r++) for (let c = bar.x0; c < bar.x1; c++) page.gray[r * page.w + c] = 0;
    const read = await Engine.readPage(page, [set], { tol: 0 });                       // the line as the reader has it, then two pixels of a hidden letter that reach out over the sign
    for (const [dx, dy] of [[4, -11], [4, -10]]) page.gray[(y + dy) * page.w + Math.floor(g.pen) + dx] = 120;
    page._det = null;
    const now = at(Cuts.readCuts(page, read.lines, read.objects, { only: [bar], apart: true }).lines, y).glyphs.find(q => name(q) === name(g));
    assert.ok(now && !now.unproven, `${sign}: ${JSON.stringify(now)}`);
  }
});

// letters of the line that the reader did not have and whose body stands under one of the bars
const clashes = (a, b) => Math.min(a.pen + a.adv, b.pen + b.adv) > Math.max(a.pen, b.pen);
const leaked = (now, was, bars) => now.glyphs.filter(g => !was?.glyphs.some(q => Math.abs(q.pen - g.pen) < 0.6) && bars.some(b => g.pen + g.adv / 2 > b.x0 && g.pen + g.adv / 2 < b.x1 && b.y0 < now.baseline - 5 && b.y1 >= now.baseline - 3));

test('a letter whose foot shows between two bars is not open text: what the other bar hides counts too', async () => {
  // e-mail headers: a bar on each of two lines set close, and between them two rows in which the tails of the upper line show
  let named = 0;
  for (const dx of [0, 0.25, 0.5, 0.75]) for (const gap of [1, 2]) {
    const font = 'nimbus791', y = 40, own = freeSet(font), { page } = draw([{ font, text: 'write to jiggy.pop@muster.org at noon', x: 30 + dx, y }, { font, text: 'copy for somebody else at noon today', x: 30, y: y + 14 }, { font, text: TEXT[1], x: 30, y: 80 }], { w: 560, h: 110 });
    const truth = at((await Engine.readPage(page, [own], { tol: 0 })).lines, y).glyphs, from = truth.find(g => g.ch === 'j'), end = truth.filter(g => g.ch === 'g').at(-1), upper = { x0: Math.floor(from.pen), x1: Math.ceil(end.pen + end.adv), y0: y - 9, y1: y + 2 }, lower = { x0: upper.x0 - 40, x1: upper.x1 + 20, y0: y + 2 + gap, y1: y + 15 };
    for (const bar of [upper, lower]) for (let r = bar.y0; r < bar.y1; r++) for (let c = bar.x0; c < bar.x1; c++) page.gray[r * page.w + c] = 0;
    page._det = null;
    const read = await Engine.readPage(page, [own], { tol: 0 }), was = at(read.lines, y), now = at(Cuts.readCuts(page, read.lines, read.objects, { only: [upper, lower], apart: true }).lines, y);
    assert.deepStrictEqual(leaked(now, was, [upper, lower]).map(name), [], `${dx} ${gap}`);
    named += now.cut?.length ?? 0;
  }
  assert.ok(named, 'some letters are named, apart from the line');
});

test('a letter with its body under the bar is hidden text, also when more of it shows than is hidden', async () => {
  let named = 0;
  for (const dx of [0, 0.25, 0.5, 0.75]) for (const foot of [-2, -1, 0]) {      // the loop of a Times `g` has more ink than the rest of it
    const y = 40, { page } = draw([{ font: FONT, text: 'He met a gang of eggs, who was late', x: 30 + dx, y }, { font: FONT, text: TEXT[1], x: 30, y: 70 }], { w: 560, h: 100 });
    const truth = at((await Engine.readPage(page, [set], { tol: 0 })).lines, y).glyphs, g = truth.filter(q => q.ch === 'g'), bar = { x0: Math.floor(g[0].pen), x1: Math.ceil(g.at(-1).pen + g.at(-1).adv), y0: y - 14, y1: y + foot };
    for (let r = bar.y0; r < bar.y1; r++) for (let c = bar.x0; c < bar.x1; c++) page.gray[r * page.w + c] = 0;
    page._det = null;
    const read = await Engine.readPage(page, [set], { tol: 0 }), was = at(read.lines, y), now = at(Cuts.readCuts(page, read.lines, read.objects, { only: [bar], apart: true }).lines, y);
    assert.deepStrictEqual(leaked(now, was, [bar]).map(name), [], `${dx} ${foot}`);
    named += now.cut?.length ?? 0;
  }
  assert.ok(named, 'some letters are named, apart from the line');
});

// What Astra found on 31 December 2026: a slit between two bars, a foot taken for a comma, a comma under a bar.
const cover = (page, bars) => { for (const b of bars) for (let r = b.y0; r < b.y1; r++) for (let c = b.x0; c < b.x1; c++) page.gray[r * page.w + c] = b.tone ?? 0; page._det = null; };

test('under another bar that is not quite black a letter with its accent is as possible as without', async () => {
  // of the word only one row shows; the upper bar hides the accents, whatever its gray
  for (const font of [FONT, 'nimbus791']) for (const tone of [0, 15, 45]) for (const end of [28, 29, 30]) {
    const own = freeSet(font), text = 'ÉÇÖÑÜáéïçÖ', { page } = draw([{ font, text: 'Bright', x: 10, y: 40 }, ...[...text].map((c, i) => ({ font, text: c, x: 100 + 16 * i, y: 40 }))], { w: 300, h: 60 }), bars = [{ x0: 78, x1: 280, y0: 20, y1: end, tone }, { x0: 78, x1: 280, y0: end + 1, y1: 48 }];
    cover(page, bars);
    const read = await Engine.readPage(page, [own], { tol: 0 }), L = at(Cuts.readCuts(page, read.lines, read.objects, { only: bars, apart: true }).lines, 40);
    assert.deepStrictEqual([...L?.glyphs ?? [], ...L?.cut ?? []].filter(g => g.pen > 80 && !g.unproven && !text.includes(g.ch)).map(name), [], `${font}, gray ${tone}, slit at row ${end}`);
  }
});

test('the soft edge of a bar tells nothing where it lies on another bar', async () => {
  // a black bar with a soft edge over a gray one: of `!` the last rows show, as they would of `:`
  const font = 'nimbusrombd1024', own = freeSet(font); let named = 0;
  for (const levels of [0, 32]) for (const tone of [45, 128]) for (const [text, x0, x1] of [['JB7N9!BçS', 138.4, 177.6], ['no!no!Ñb', 126.4, 170.6], ['Hi!Éb!d', 120.4, 168.6]]) for (const top of [28.4, 29.4, 30.4]) {
    const Q = levels ? evenGrays(levels) : null, { page } = draw([{ font, text: 'Bright oak', x: 7, y: 40 }, { font, text, x: 110.25, y: 40 }, { font, text: 'more sun', x: 235, y: 40 }, { font, text: 'Quiet hills', x: 18, y: 90 }], { w: 350, h: 104, ...(Q ? { Q } : {}) });
    for (const [b, t] of [[{ x0: 112, x1: 191, y0: 22, y1: 32 }, tone], [{ x0, x1, y0: top, y1: 38.6 }, 0]]) for (let r = Math.floor(b.y0); r < b.y1; r++) for (let c = Math.floor(b.x0); c < b.x1; c++) { const a = coverAt(b, c, r) / 256, i = r * page.w + c, v = Math.round(page.gray[i] * (1 - a) + a * t); page.gray[i] = Q ? Q[v] : v; }
    if (Q) page.rgbQuant = Q; page._det = null; const read = await Engine.readPage(page, [own], { tol: 0, ...(Q ? { quant: Q } : {}) }); if (Q) for (const L of read.lines) L.quant = true;
    const truth = Render.layoutLine(own, text, 110.25, { spaceAdv: 4 }).glyphs, L = at(Cuts.readCuts(page, read.lines, read.objects, { only: read.objects.filter(o => o.type === 'box'), apart: true }).lines, 40);
    for (const g of [...L.glyphs, ...L.cut ?? []]) if (g.under) { named++; assert.ok(g.unproven || truth.some(t => t.ch === g.ch && Math.abs(t.pen - g.pen) <= 0.5), `${levels} grays, bar ${tone}, from ${top}, ${text}: ${name(g)} is certain and wrong`); }
  }
  assert.ok(named > 20, `${named} letters named`);
});

test('where the reader took what shows of a letter for signs, the signs go and the letter stands apart', async () => {
  // between two bars the reader sees `í.` where an `m` shows its middle
  const font = 'nimbussanslin853', own = freeSet(font), { page } = draw([{ font, text: 'Bright oak', x: 7, y: 40 }, { font, text: 'ÉIiYm.B9g', x: 110.5, y: 40 }, { font, text: 'more sun', x: 235, y: 40 }, { font, text: 'Quiet hills', x: 18, y: 90 }], { w: 350, h: 104 }), bars = [{ x0: 93, x1: 171, y0: 27, y1: 34 }, { x0: 99.1, x1: 138.9, y0: 31.1, y1: 43.9 }];
  for (const bar of bars) for (let r = Math.floor(bar.y0); r < bar.y1; r++) for (let c = Math.floor(bar.x0); c < bar.x1; c++) page.gray[r * page.w + c] = under(page.gray[r * page.w + c], coverAt(bar, c, r));
  page._det = null;
  const read = await Engine.readPage(page, [own], { tol: 0 }), was = at(read.lines, 40), now = at(Cuts.readCuts(page, read.lines, read.objects, { only: bars, apart: true }).lines, 40), wrong = was.glyphs.filter(g => clashes(g, { pen: 136, adv: 9 }) && g.ch !== 'm');
  assert.ok(wrong.length, 'the reader took it for something else');
  assert.ok(!now.glyphs.some(g => name(g) === 'm135'), 'the letter is not in the line');
  assert.ok(now.cut.some(g => name(g) === 'm135'), 'it stands apart');
});

test('a sign of which nothing is hidden stays in the line, also below a bar', async () => {
  let seen = 0;
  for (const dx of [0, 0.25, 0.5, 0.75]) for (const y1 of [36, 37, 38]) {
    const y = 40, { page } = draw([{ font: FONT, text: 'We saw Ed, Al, Bo here', x: 30 + dx, y }, { font: FONT, text: TEXT[1], x: 30, y: 70 }], { w: 560, h: 100 }), truth = at((await Engine.readPage(page, [set], { tol: 0 })).lines, y).glyphs, commas = truth.filter(g => g.ch === ','), from = truth[5], bar = { x0: Math.floor(from.pen), x1: Math.ceil(commas.at(-1).pen + commas.at(-1).adv) + 2, y0: y - 12, y1 };
    cover(page, [bar]);
    const read = await Engine.readPage(page, [set], { tol: 0 }), now = at(Cuts.readCuts(page, read.lines, read.objects, { only: [bar], apart: true }).lines, y);
    for (const c of commas) { assert.ok(!(now.cut ?? []).some(g => name(g) === name(c)), `${dx} ${y1}: an open comma went apart`); if (now.glyphs.some(g => name(g) === name(c))) seen++; }
  }
  assert.ok(seen, 'commas stay in the line');
});

// A bar drawn a little aslant: its top runs through several rows, and each cell of the edge has a gray of its own.
const aslant = (page, b) => { for (let y = 0; y < page.h; y++) for (let x = Math.floor(b.x0); x < b.x1; x++) { const top = b.y0 + b.slope * (x - b.x0), a = Math.max(0, Math.min(y + 1, b.y1 + b.slope * (x - b.x0)) - Math.max(y, top)); if (a) page.gray[y * page.w + x] = Math.round(page.gray[y * page.w + x] * (1 - a) + b.tone * a); } page._det = null; };

test('a bar drawn a little aslant: no letter from under it in the line, and none that is certain and wrong', async () => {
  let apart = 0;
  for (const [font, ch] of [[FONT, 'É'], ['nimbusromi1024', 'à'], ['nimbus791', 'Ü']]) for (const tone of [0, 25]) for (const top of [32, 34, 36, 37]) for (const dx of [0, 0.25]) {
    const own = freeSet(font), { page } = draw([{ font, text: 'Bright', x: 5, y: 40 }, ...Array.from({ length: 20 }, (_, k) => ({ font, text: ch, x: 68 + dx + 20 * k, y: 40 }))], { w: 490, h: 60 });
    aslant(page, { x0: 50, x1: 480, y0: top + 0.725, y1: 51, slope: -0.01, tone });
    const read = await Engine.readPage(page, [own], { tol: 0 }), only = read.objects.filter(o => o.type === 'box'), was = at(read.lines, 40), now = at(Cuts.readCuts(page, read.lines, read.objects, { only, apart: true }).lines, 40), what = `${font} gray ${tone} top ${top} ${dx}`; if (!now) continue;
    const fresh = L => L.filter(g => g.pen > 60 && !was?.glyphs.some(q => q.ch === g.ch && Math.abs(q.pen - g.pen) <= 0.5));
    assert.deepStrictEqual(fresh([...now.glyphs, ...now.cut ?? []]).filter(g => !g.unproven && g.ch !== ch).map(name), [], `${what}: certain and wrong`);
    assert.deepStrictEqual(fresh(now.glyphs).filter(g => { let n = 0; for (let y = 33; y < 40; y++) if (y >= Math.ceil(top + 0.725 - 0.01 * (g.pen + 4 - 50))) n++; return n >= 4; }).map(name), [], `${what}: in the line`);
    apart += now.cut?.length ?? 0;
  }
  assert.ok(apart, 'some are named, apart');
});

test('a pixel that the next letter darkens takes no proof from an open letter', async () => {
  const font = 'nimbusrombd1024', own = freeSet(font), { page } = draw([{ font, text: 'gJ', x: 151.5, y: 60 }], { w: 220, h: 70 });
  cover(page, [{ x0: 132, x1: 186, y0: 33, y1: 49 }, { x0: 154, x1: 199, y0: 35, y1: 52, tone: 55 }]);
  const read = await Engine.readPage(page, [own], { tol: 0 }), g = L => L.glyphs.find(q => q.ch === 'g'), was = at(read.lines, 60), now = at(Cuts.readCuts(page, read.lines, read.objects, { only: read.objects.filter(o => o.type === 'box'), apart: true }).lines, 60);
  assert.ok(g(was) && !g(was).unproven, 'the reader is sure of it');
  assert.ok(g(now) && !g(now).unproven);
});

test('a line keeps its certificate and gets no new unread place, and what the reader doubts stays in doubt', async () => {
  // The bar starts late or ends early, so part of the first or last letter shows. The reader's guess at it was dropped
  // as the bar's own black, or became certain and passed for the word beside the bar. Both cost the right width (found with Carbon's pages).
  let doubted = 0, partly = 0;
  for (const n of [0, 1, 2]) for (const [from, to] of [[4, 9], [10, 18], [13, 20], [19, 26]]) for (const dx of [1, 2, 3, 4]) for (const [y0, y1] of [[-13, 4], [-13, -4], [-6, 4]]) {
    const { page, bar, read, y } = await barred(n, from, to, y0, y1, dx), what = `row ${n}, letters ${from} to ${to}, ${dx} px late, ${y0} to ${y1}`; if (!at(read.lines, y)) continue;
    const lines = read.lines.map(L => (L.baseline === y ? { ...L, glyphs: L.glyphs.map(g => (g.clip ? { ...g, unproven: true } : g)) } : L));      // as the lookup marks a letter at a bar that has a rival
    const was = at(lines, y), now = at(Cuts.readCuts(page, lines, read.objects, { only: [bar], apart: true }).lines, y);
    assert.ok(now.fails.every(c => was.fails.includes(c)), `${what}: ${was.fails} became ${now.fails}`); assert.ok(now.clean || !was.clean, `${what}: the certificate is gone`);
    for (const q of was.glyphs) if (q.unproven) { doubted++; const g = now.glyphs.find(g => name(g) === name(q)); assert.ok(!g || g.unproven, `${what}: ${name(q)} was in doubt`); }
    for (const g of now.cut ?? []) if (g.shows) { partly++; assert.ok(g.shows[0] >= Math.floor(g.pen) && g.shows[1] <= Math.ceil(g.pen + g.adv), `${what}: ${name(g)} shows in ${g.shows}`); }
  }
  assert.ok(doubted > 5 && partly > 50, `${doubted} in doubt, ${partly} that show`);
});

test('the overhang of a letter is not where the hidden text starts', async () => {
  // `From:  jill`: the `j` begins a pixel before its own place. Taken for the start, one space was counted and not two, and the right name no longer fitted.
  const font = 'nimbusromlin768', own = freeSet(font), y = 54, { page } = draw([{ font, text: 'To: Jane Doe at the main office today', x: 48, y: 40 }, { font, text: 'From:  jill miller today at noon', x: 48, y }, { font, text: TEXT[1], x: 48, y: 80 }], { w: 300, h: 100 });
  const truth = at((await Engine.readPage(page, [own], { tol: 0 })).lines, y).glyphs, j = truth[5], bar = { x0: Math.floor(j.pen), x1: Math.floor(truth[14].pen + truth[14].adv), y0: y - 11, y1: y + 3 }, upper = { x0: 62, x1: 116, y0: 29, y1: y - 7 }; assert.strictEqual(j.ch, 'j');
  cover(page, [bar, upper]); const read = await Engine.readPage(page, [own], { tol: 0 }), L = at(Cuts.readCuts(page, read.lines, read.objects, { only: [bar, upper], apart: true }).lines, y), g = L.cut?.find(g => g.ch === 'j' && Math.abs(g.pen - j.pen) <= 0.5);
  assert.ok(g, 'the j is named'); assert.ok(!g.shows || g.shows[0] >= bar.x0, `it shows from ${g.shows}`); assert.ok(!(L.tips ?? []).some(([a]) => a < bar.x0), JSON.stringify(L.tips));
});

test('a comma whose foot the next line\'s bar covers stays in a line that is found again', async () => {
  // The bar takes the start of the line, and the reader had none of the rest (it is handed on unread here). The comma was
  // kept apart, and the word before it came out a comma too narrow.
  let found = 0;
  for (const [font, dx] of [[FONT, 0], [FONT, 0.5], ['nimbusromlin942', 0.25], ['nimbusrombd1024', 0]]) for (const foot of [2.28, 3.28]) {
    const y = 40, own = freeSet(font), { page } = draw([{ font, text: 'Wednesday, and the clerk was late', x: 45 + dx, y }, { font, text: TEXT[1], x: 30, y: y + 18 }, { font, text: TEXT[0], x: 30, y: y + 60 }], { w: 560, h: 120 });
    const truth = at((await Engine.readPage(page, [own], { tol: 0 })).lines, y).glyphs, comma = truth.find(g => g.ch === ','), upper = { x0: 43.95, x1: comma.pen - 0.05, y0: y - 8.38, y1: y + 4.16 }, lower = { x0: comma.pen - 10.5, x1: comma.pen + 107, y0: y + foot, y1: y + 17 };
    for (const bar of [upper, lower]) for (let r = Math.floor(bar.y0); r < bar.y1; r++) for (let c = Math.floor(bar.x0); c < bar.x1; c++) page.gray[r * page.w + c] = under(page.gray[r * page.w + c], coverAt(bar, c, r));
    page._det = null; const read = await Engine.readPage(page, [own], { tol: 0 }), lines = read.lines.map(L => (L.baseline === y ? { glyphs: [], fails: [Math.floor(comma.pen) + 12], top: L.top, bot: L.bot, objects: L.objects, boxes: L.boxes } : L));
    const L = at(Cuts.readCuts(page, lines, read.objects, { only: [upper, lower], apart: true }).lines, y), of = l => (l ?? []).find(g => g.ch === ',' && Math.abs(g.pen - comma.pen) <= 0.5), what = `${font} ${dx} foot ${foot}`;
    if (!L) continue; found++; assert.ok(!of(L.cut), `${what}: kept apart`); assert.ok(of(L.glyphs), `${what}: the comma is gone`);
  }
  assert.ok(found >= 6, `${found} lines found: the test shows nothing`);
});

test('half a comma beside the bar is open text, not the hidden text\'s last sign', async () => {
  let seen = 0;
  for (const [font, x] of [[FONT, 30], ['dejavuserif786', 48], ['nimbusromlin768', 30.5]]) for (const over of [1, 2]) for (const top of [-13, -6]) {
    const y = 40, own = freeSet(font), { page } = draw([{ font, text: 'He met Greta Vance, who came late', x, y }, { font, text: TEXT[1], x: 30, y: 70 }], { w: 560, h: 100 });
    const truth = at((await Engine.readPage(page, [own], { tol: 0 })).lines, y).glyphs, comma = truth.find(g => g.ch === ','), bar = { x0: Math.floor(truth[5].pen), x1: Math.floor(comma.pen) + over, y0: y + top, y1: y + 4 };
    cover(page, [bar]); const read = await Engine.readPage(page, [own], { tol: 0 }), L = at(Cuts.readCuts(page, read.lines, read.objects, { only: [bar], apart: true }).lines, y), of = list => (list ?? []).find(g => g.ch === ',' && Math.abs(g.pen - comma.pen) <= 0.5);
    assert.ok(!of(L.cut)?.shows || of(L.cut).shows[0] < bar.x1, `${font} ${over} ${top}: kept apart`); if (of(L.glyphs)) { seen++; assert.ok(of(L.glyphs).unproven || of(L.glyphs).visible > of(L.glyphs).clip || of(at(read.lines, y).glyphs), `${font} ${over} ${top}: certain`); }
  }
  assert.ok(seen >= 3, `${seen} commas in the line`);
});

test('the line below a bar that reaches down to its letters is handed on as it was', async () => {
  // only an accent could be hidden there, and an accent changes neither a letter's place nor its width
  for (const font of ['dejavusansmonolin1024', FONT, 'nimbusromlin768']) {
    const own = freeSet(font), y = 55, { page } = draw([{ font, text: 'Upper line with secret word here', x: 20, y: 40 }, { font, text: 'we see more warm sun now', x: 20, y }, { font, text: 'Third clean line with four words', x: 20, y: 85 }], { w: 460, h: 105 });
    const top = Math.min(...at((await Engine.readPage(page, [own], { tol: 0 })).lines, y).glyphs.map(g => { const r = own.byPhy.get(0).find(r => r.ch === g.ch); return y + r.dy + Math.min(...r.inkR); })), bar = { x0: 60, x1: 210, y0: 25, y1: top };
    cover(page, [bar]); const read = await Engine.readPage(page, [own], { tol: 0 }), i = read.lines.findIndex(L => L.set && L.baseline === y);
    assert.ok(Cuts.readCuts(page, read.lines, read.objects, { only: [bar] }).lines[i].glyphs.some(g => g.accent), `${font}: without apart the doubt is told`);
    assert.strictEqual(Cuts.readCuts(page, read.lines, read.objects, { only: [bar], apart: true }).lines[i], read.lines[i], font);
  }
});

test('a letter that shows beside the black says how far out: the hidden text starts there', async () => {
  let seen = 0;
  for (const [n, from] of [[0, 4], [0, 7], [0, 10], [1, 5], [1, 9], [2, 9]]) for (const show of [1, 2, 3]) {
    const { cut, y, bar, truth } = await barred(n, from, from + 5, -13, 5, show), L = at(cut(true), y), g = L?.cut?.find(q => name(q) === name(truth[from])); if (!g) continue;
    if (!g.shows) { assert.ok(!L.tips && g.visible < 3, name(g)); continue; }      // paler than the reader counts (gray over 244)
    seen++; assert.ok(L.tips.some(([a, b]) => a >= Math.floor(truth[from].pen) - 1 && a < bar.x0 && b <= bar.x0), `${name(g)}: ${JSON.stringify(L.tips)}, black from ${bar.x0}`);
  }
  assert.ok(seen >= 3, `${seen} such letters`);
});

test('a line without a new letter is what readCuts gives, and a page the reader copied gets the same answer', async () => {
  const { page, read, cut, y } = await barred(0, 10, 18, -6, 4), lines = cut(true);
  lines.forEach((L, i) => { if (L.baseline !== y) assert.strictEqual(L, read.lines[i]); });
  const say = list => JSON.stringify(list.map(L => [L.glyphs, L.cut].map(l => (l ?? []).map(g => [g.ch, g.pen, !!g.unproven])))), was = say(lines); delete page._det;
  assert.strictEqual(say(cut(true)), was);
});

test('an entry says why its letter is in doubt', () => {
  const L = { set, font: FONT, baseline: 40, fails: [], boxes: [], glyphs: [{ ch: 'e', pen: 10, adv: 7, unproven: true, accent: true, also: 'é' }, { ch: 'i', pen: 17, adv: 4, unproven: true, also: 'j' }, { ch: 'n', pen: 21, adv: 8 }] };
  const { entries } = Blind.shape([L], [], () => FONT).lines[0];
  assert.deepStrictEqual(entries.map(({ unproven, accent, also }) => ({ unproven, accent, also })), [{ unproven: true, accent: true, also: 'é' }, { unproven: true, accent: undefined, also: 'j' }, { unproven: undefined, accent: undefined, also: undefined }]);
});

test('a letter can be in doubt and where it starts not', async () => {
  // of the first letter some pixels show. Too few to be sure which it is, but nothing else that fits begins anywhere else (`stands`)
  let doubts = 0, stand = 0;
  for (const [font, text] of [['nimbusromlin768', 'John Underhill'], [FONT, 'Thomas Fuchs'], ['dejavuserif786', 'Adam Adams'], ['nimbussanslin853', 'Laura Egan']]) for (const top of [-13, -12, -11]) for (const foot of [-3, -2, -1]) {
    const y = 40, own = freeSet(font), { page } = draw([{ font, text: `From: ${text} today at noon`, x: 48, y }, { font, text: TEXT[1], x: 30, y: y + 24 }, { font, text: TEXT[0], x: 30, y: y + 48 }], { w: 560, h: 120 });
    const truth = at((await Engine.readPage(page, [own], { tol: 0 })).lines, y).glyphs, hid = truth.slice(5, 5 + text.replace(' ', '').length), bar = { x0: hid[0].pen + 1.4, x1: hid.at(-1).pen + hid.at(-1).adv, y0: y + top, y1: y + foot };
    for (let r = bar.y0; r < bar.y1; r++) for (let c = Math.floor(bar.x0); c < bar.x1; c++) page.gray[r * page.w + c] = under(page.gray[r * page.w + c], coverAt(bar, c, r));
    page._det = null; const read = await Engine.readPage(page, [own], { tol: 0 }), L = at(Cuts.readCuts(page, read.lines, read.objects, { only: [bar], apart: true }).lines, y); if (!L) continue;
    for (const g of [...L.glyphs, ...L.cut ?? []]) if (g.unproven) { doubts++; if (g.stands) { stand++; assert.ok(truth.some(t => Math.abs(t.pen - g.pen) < 0.01), `${font} ${top} ${foot}: ${name(g)} does not begin there`); } }
  }
  assert.ok(stand >= 60, `${stand} of ${doubts} doubtful letters stand`);
  // a `d` under the bar up to its stem looks like an `l` and starts elsewhere
  for (const font of [FONT, 'nimbusromlin768', 'nimbussanslin853']) for (const text of ['Quentin Reed', 'John Bird', 'Tom Ruh']) for (const inside of [0.4, 0.55, 0.7]) {
    const y = 40, own = freeSet(font), { page } = draw([{ font, text: `From: ${text} let me know`, x: 48, y }, { font, text: TEXT[1], x: 30, y: y + 24 }, { font, text: TEXT[0], x: 30, y: y + 48 }], { w: 560, h: 120 });
    const truth = at((await Engine.readPage(page, [own], { tol: 0 })).lines, y).glyphs, hid = truth.slice(5, 5 + text.replace(' ', '').length), bar = { x0: hid[0].pen - 1, x1: hid.at(-1).pen + inside * hid.at(-1).adv, y0: y - 13, y1: y + 4 };
    for (let r = bar.y0; r < bar.y1; r++) for (let c = Math.floor(bar.x0); c < bar.x1; c++) page.gray[r * page.w + c] = under(page.gray[r * page.w + c], coverAt(bar, c, r));
    page._det = null; const read = await Engine.readPage(page, [own], { tol: 0 }), L = at(Cuts.readCuts(page, read.lines, read.objects, { only: [bar], apart: true }).lines, y); if (!L) continue;
    for (const g of [...L.glyphs, ...L.cut ?? []]) if (g.stands) assert.ok(truth.some(t => Math.abs(t.pen - g.pen) < 0.01), `${font} ${text} ${inside}: ${name(g)} does not begin there`);
  }
});

