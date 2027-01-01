// Run node test/hypothesis.test.js to test engine/hypothesis.js on
// synthetic pages. Draw the proposed text, draw the bar last and compare
// the pixels outside its solid body.
//
// If a bar hides the difference between A and Æ, both must remain possible.
// For an A under an edge of gray value 187 (LAWS §8), the pixels should
// rule out a different letter of equal advance. See Recto's
// guide/plugins/redaction-refiner/pixel-evidence-plan.md.
const test = require('node:test');
const assert = require('node:assert');
const E = require('../engine/ocr-engine.js');
const R = require('../engine/render.js');
const Hy = require('../engine/hypothesis.js');

const ALPHA = { '#': 255, '+': 128, '~': 55, '.': 0 };
const gbOf = a => { const e = a + (a >> 7); return (255 * (256 - e)) >> 8; };
function makeGlyph(ch, pattern, { dy, adv, dx = 0, phx = 0 }) {
  const h = pattern.length, w = pattern[0].length;
  const bytes = new Uint8Array(w * h).fill(255), alpha = new Uint8Array(w * h);
  for (let r = 0; r < h; r++)
    for (let c = 0; c < w; c++) {
      const a = ALPHA[pattern[r][c]];
      if (a) { alpha[r * w + c] = a; bytes[r * w + c] = gbOf(a); }
    }
  const ink = []; let inkLeft = w;
  for (let c = 0; c < w; c++)
    for (let r = 0; r < h; r++)
      if (bytes[r * w + c] < 255) { ink.push(r * w + c); if (c < inkLeft) inkLeft = c; }
  const inkC = new Int16Array(ink.length), inkR = new Int16Array(ink.length),
    inkB = new Uint8Array(ink.length), inkA = new Uint8Array(ink.length);
  for (let k = 0; k < ink.length; k++) {
    inkC[k] = ink[k] % w; inkR[k] = (ink[k] / w) | 0;
    inkB[k] = bytes[ink[k]]; inkA[k] = alpha[ink[k]];
  }
  return { ch, adv, phx, w, h, dx, dy, bytes, alpha, ink, inkC, inkR, inkB, inkA, inkLeft };
}
function makeSet(name, glyphs) {
  let maxAsc = 0, maxDesc = 0;
  for (const g of glyphs) { maxAsc = Math.max(maxAsc, -g.dy); maxDesc = Math.max(maxDesc, g.dy + g.h); }
  return { name, sizePx: 16, linear: false, byPhy: new Map([[0, glyphs]]), maxAsc, maxDesc };
}
const makePage = (w, h) => ({ w, h, gray: new Uint8Array(w * h).fill(255) });
function drawGlyph(page, g, pen, baseline) {
  for (let k = 0; k < g.inkC.length; k++) {
    const x = pen + g.dx + g.inkC[k], y = baseline + g.dy + g.inkR[k];
    const a = g.inkA[k], e = a + (a >> 7);
    page.gray[y * page.w + x] = (page.gray[y * page.w + x] * (256 - e)) >> 8;
  }
}
// the bar, drawn LAST over the page: black body from xe+1, an edge column of
// byte E at xe (page byte × k, (255·k)>>8 = E), AA rows of 187 above and below
function drawBar(page, xe, x1, y0, y1, E, AA = 187) {
  const kOf = Ev => { for (let k = 1; k <= 256; k++) if (((255 * k) >> 8) === Ev) return k; throw new Error('k'); };
  const k = kOf(E), kAA = kOf(AA);
  for (let y = y0; y < y1; y++)
    for (let x = xe; x < x1; x++) {
      const i = y * page.w + x;
      if (y === y0 || y === y1 - 1) page.gray[i] = (page.gray[i] * kAA) >> 8;
      else if (x === xe) page.gray[i] = (page.gray[i] * k) >> 8;
      else page.gray[i] = 0;
    }
}

// the 6-wide test letters, drawn in HALF ink (a pure-black pixel composites
// to 0 under any edge, which is what another bar's body looks like too, so
// black under an edge is destroyed by rule; gray pixels carry the evidence):
// A and Æ agree on their first two columns; D6 has A's advance and a
// different first column
const A6 = ['.++++.', '+....+', '++++++', '+....+', '+....+'];
const AE6 = ['.++++.', '+.++++', '++++++', '+.++++', '+.++++'];
const D6 = ['++++..', '+...+.', '+....+', '+...+.', '++++..'];
const B3 = ['##.', '#.#', '##.', '#.#', '##.'];
function testSet() {
  return makeSet('synth', [makeGlyph('A', A6, { dy: -5, adv: 8 }), makeGlyph('Æ', AE6, { dy: -5, adv: 8 }),
    makeGlyph('D', D6, { dy: -5, adv: 8 }), makeGlyph('B', B3, { dy: -5, adv: 6 })]);
}
// a row "B <hidden> B": the left B at pen 20 (advance 6, space 4 → the name
// starts at pen 30), the right B at pen 30 + advanceW + 4; the bar runs from
// its edge column xe to the right B (a box needs ≥ 9 px of body to be
// detected on the small-box path and a bar of 40 px takes the long-run path
// the reader's real bars take, so the hidden strings below are six letters)
function rowPage(set, hidden, E, xe, W = 160, y1 = 29) {
  const page = makePage(W, 40);
  const g = ch => set.byPhy.get(0).find(r => r.ch === ch);
  const lay = R.layoutLine(set, hidden, 30, { spaceAdv: 4 });
  drawGlyph(page, g('B'), 20, 20);
  for (const gl of lay.glyphs) drawGlyph(page, g(gl.ch), gl.pen, 20);
  const penRight = 30 + lay.advanceW + 4;
  drawGlyph(page, g('B'), penRight, 20);
  drawBar(page, xe, penRight - 1, 9, y1, E);                          // the bar stops short of the right B
  const det = E_detect(page);
  const boxObj = det.objects.find(o => o.type === 'box');
  const line = { baseline: 20, phy: 0, tol: 0, spaceLine: 4, penLeft: 26, penRight, top: 15, bot: 20 };
  const neighbours = R.renderLine(set, [{ ch: 'B', pen: 20 }, { ch: 'B', pen: penRight }], 20, {});
  return { page, det, boxObj, line, neighbours, penRight };
}
const E_detect = page => E.detectObjects(page);

test('a doubtful endpoint leaves the width unknown without skipping over it', () => {
  const box = { x0: 30, x1: 70 };
  const left = { pen: 20, adv: 6 }, right = { pen: 70, adv: 4 };
  const glyphs = [{ pen: 13, adv: 6 }, left, right, { pen: 77, adv: 6 }];
  assert.deepStrictEqual(Hy.barNeighbours(glyphs, box), { prev: left, next: right, widthUnproven: false });
  right.unproven = true;
  assert.deepStrictEqual(Hy.barNeighbours(glyphs, box), { prev: left, next: null, widthUnproven: true });
  left.unproven = true;
  right.unproven = false;
  const { prev, next, widthUnproven } = Hy.barNeighbours(glyphs, box);
  assert.deepStrictEqual([prev, next, widthUnproven], [null, right, true]);

  // The sound right neighbour still locates a pixel test. Estimating the
  // start from that same neighbour cannot establish the fit of the width.
  const set = testSet(), { page, det, boxObj, line, neighbours } = rowPage(set, 'ABABAB', 74, 31);
  const v = Hy.testHypothesis(page, det, set, { ...line, penLeft: null, widthUnproven }, boxObj, 'ABABAB',
    { explained: [neighbours], minInk: 4 });
  assert.strictEqual(v.verdict, 'consistent');
  assert.strictEqual(v.penFit, null);
});

test('the A/Æ tie: a bar that hides the difference leaves both consistent, and the tie is reported', () => {
  const set = testSet();
  // the page holds "ÆB…"; the bar starts at column 31 with a DARK edge (74)
  // on the letters' shared second column, one open column — the differing
  // columns 32–35 are under the body (a dark edge judges too, with a byte of
  // slack, so it must sit where the letters agree for the tie to hold)
  const { page, det, boxObj, line, neighbours } = rowPage(set, 'ÆBABAB', 74, 31);
  assert.ok(boxObj, 'the bar is detected as a box');
  const opts = { explained: [neighbours], minInk: 4 };
  const a = Hy.testHypothesis(page, det, set, line, boxObj, 'ABABAB', opts);
  const ae = Hy.testHypothesis(page, det, set, line, boxObj, 'ÆBABAB', opts);
  assert.strictEqual(a.verdict, 'consistent', JSON.stringify(a.open) + ' ' + a.unexplained);
  assert.strictEqual(ae.verdict, 'consistent');
  assert.deepStrictEqual(a.open, ae.open, 'the same open pixels judge both');
  assert.strictEqual(a.edge.ink, 0, 'a dark edge is not a light edge');
  assert.ok(a.dark.ink > 0 && a.dark.differ === 0, 'the dark edge judged the shared column and agreed');
  // a name whose first column differs is contradicted on the open page
  const d = Hy.testHypothesis(page, det, set, line, boxObj, 'DBABAB', opts);
  assert.strictEqual(d.verdict, 'contradicted');
  assert.ok(d.open.differ > 0);
  // the width equation: all three fit the pens to the lattice
  for (const v of [a, ae, d]) assert.ok(Math.abs(v.penFit) < 1e-9, 'penFit ' + v.penFit);
});

test('the §8 page: A under a 187 edge — the truth consistent, a decoy of equal advance contradicted', () => {
  const set = testSet();
  // two open columns (30, 31), the light edge at 32: A's third column composites
  const { page, det, boxObj, line, neighbours } = rowPage(set, 'ABABAB', 187, 32);
  const opts = { explained: [neighbours], minInk: 6 };
  const a = Hy.testHypothesis(page, det, set, line, boxObj, 'ABABAB', opts);
  assert.strictEqual(a.verdict, 'consistent', JSON.stringify({ open: a.open, edge: a.edge, un: a.unexplained }));
  assert.ok(a.edge.ink > 0 && a.edge.differ === 0, 'the edge composite judges and matches');
  assert.strictEqual(a.unexplained, 0);
  const d = Hy.testHypothesis(page, det, set, line, boxObj, 'DBABAB', opts);
  assert.strictEqual(d.verdict, 'contradicted');
  // Æ differs from A only under the edge here: its column 2 has ink on rows
  // 1, 3, 4 where the page holds the bare edge byte — the light edge tells
  const ae = Hy.testHypothesis(page, det, set, line, boxObj, 'ÆBABAB', opts);
  assert.strictEqual(ae.verdict, 'contradicted');
  assert.ok(ae.edge.differ > 0);
});

test('the evidence floor: little ink is no-evidence, and a set without the glyph says so', () => {
  const set = testSet();
  const { page, det, boxObj, line, neighbours } = rowPage(set, 'ABABAB', 187, 32);
  const a = Hy.testHypothesis(page, det, set, line, boxObj, 'ABABAB', { explained: [neighbours], minInk: 12 });   // 8 px judged, under a floor of 12
  assert.strictEqual(a.verdict, 'no-evidence');
  assert.strictEqual(a.reason, 'below-floor');
  assert.strictEqual(a.open.differ + a.edge.differ + a.unexplained, 0);
  const z = Hy.testHypothesis(page, det, set, line, boxObj, 'ZBABAB', { explained: [neighbours] });
  assert.strictEqual(z.verdict, 'no-evidence');
  assert.deepStrictEqual(z.missing, ['Z']);
});

test('hidden ink the candidate does not draw is unexplained: a shorter name is contradicted', () => {
  const set = testSet();
  // the page holds "AB" with two open columns; the candidate "A" is one B
  // short of the right neighbour — the width equation (penFit) reports it,
  // the pixels alone cannot (B is under the body)
  const { page, det, boxObj, line, neighbours } = rowPage(set, 'ABABAB', 187, 32);
  const one = Hy.testHypothesis(page, det, set, line, boxObj, 'ABABA', { explained: [neighbours], minInk: 6 });
  assert.ok(Math.abs(one.penFit + 6) < 1e-9, 'one B short of the right neighbour: ' + one.penFit);
  const two = Hy.testHypothesis(page, det, set, line, boxObj, 'ABABAB', { explained: [neighbours], minInk: 6 });
  assert.strictEqual(two.verdict, 'consistent');
  assert.ok(Math.abs(two.penFit) < 1e-9);
});

test('edgePreds: white under a light edge predicts the edge byte; linear law keeps the shifts', () => {
  assert.deepStrictEqual(Hy.edgePreds(255, 187, false), [187]);
  assert.deepStrictEqual(Hy.edgePreds(255, 196, true), [196, 195]);
  // report's clipped S under its 196 edge (LAWS §8): 223 → 171, 31 → 24, 49 → 38, 0 → 0, 231 → 177
  assert.ok(Hy.edgePreds(223, 196, true).includes(171));
  assert.ok(Hy.edgePreds(31, 196, true).includes(24));
  assert.ok(Hy.edgePreds(49, 196, true).includes(38));
  assert.ok(Hy.edgePreds(0, 196, true).includes(0));
  assert.ok(Hy.edgePreds(231, 196, true).includes(177));
});

// ── what a flattener does to the byte under an edge (LAWS §8, 2026-12-22) ──
const judgeOf = (set, P, text, more = {}) => Hy.testHypothesis(P.page, E_detect(P.page), set, P.line, P.boxObj, text, { explained: [P.neighbours], minInk: 4, ...more });

test('a bar program that rounds instead of cutting is a byte off, on a light edge too', () => {
  const set = testSet(), P = rowPage(set, 'ABABAB', 187, 32), open = rowPage(set, 'ABABAB', 255, 32).page;
  let moved = 0;
  for (let y = 10; y < 28; y++) { const i = y * P.page.w + 32, v = Math.round(open.gray[i] * 188 / 256); if (v !== P.page.gray[i]) moved++; P.page.gray[i] = v; }
  assert.ok(moved > 0, 'the page is not the one the law draws');
  assert.strictEqual(judgeOf(set, P, 'ABABAB').verdict, 'consistent');
  assert.strictEqual(judgeOf(set, P, 'DBABAB').verdict, 'contradicted');
});

test('a palette page shows the nearest grey it has: of the letter and of the bar', () => {
  const set = testSet(), P = rowPage(set, 'ABABAB', 187, 32), i0 = P.page.gray;
  // the page has 184 for the edge's 187, and 89 and 93 around the letter's 92:
  // the edge as read says 91, and the grey nearest to that is the wrong one
  for (let y = 10; y < 28; y++) { const i = y * P.page.w + 32; i0[i] = { 187: 184, 92: 93 }[i0[i]] ?? i0[i]; }
  i0[36 * P.page.w + 150] = 89;
  const quant = E.quantMap(P.page);
  assert.strictEqual(quant[91], 89);
  assert.strictEqual(judgeOf(set, P, 'ABABAB', { quant }).verdict, 'consistent');
  assert.strictEqual(judgeOf(set, P, 'DBABAB', { quant }).verdict, 'contradicted');
});

const Q8 = ['.++++.', '+....+', '+....+', '.+++++', '.....+', '.....+', '.....+', '.....+'];
const deepSet = () => { const set = testSet(); set.byPhy.get(0).push(makeGlyph('q', Q8, { dy: -4, adv: 8 }), makeGlyph('@', A6, { dy: -5, adv: 8 })); set.maxDesc = 4; return set; };

test('the seam of two bars has no byte of its own', () => {
  const set = deepSet(), P = rowPage(set, 'ABABAB', 187, 32, 160, 23);
  P.line.bot = 24;                                                  // the band reaches the seam
  drawBar(P.page, 6, 150, 22, 38, 187, 71);                             // the next line's bar begins on this one's last row
  assert.ok(E_detect(P.page).objects.filter(o => o.type === 'box').length >= 2);
  assert.ok(P.page.gray[22 * 160 + 50] < 71, 'twice darkened');
  const v = judgeOf(set, P, 'ABABAB');
  assert.strictEqual(v.verdict, 'consistent', JSON.stringify([v.open, v.edge, v.dark, v.unexplained]));
});

test('an address may be a link: its underline and its blue speak against none, a word\'s would', () => {
  const set = deepSet();
  const page = text => { const P = rowPage(set, text, 187, 32); P.line.bot = 24; for (const y of [21, 22]) P.page.gray[y * P.page.w + 32] = 60; return P; };
  assert.strictEqual(judgeOf(set, page('AB@BAB'), 'AB@BAB').verdict, 'consistent', 'underlined');
  assert.strictEqual(judgeOf(set, page('ABABAB'), 'ABABAB').verdict, 'contradicted', 'ink a word does not draw');
  // blue: under the bar the page keeps the mean of its channels, lighter than black ink's
  const P = rowPage(set, 'AB@BAB', 187, 32), black = rowPage(set, 'AB@BAB', 255, 32).page;
  for (let y = 10; y < 28; y++) { const i = y * P.page.w + 32, g = black.gray[i]; if (g < 255) P.page.gray[i] = (Math.round((2 * g + 255) / 3) * 188) >> 8; }
  assert.strictEqual(judgeOf(set, P, 'AB@BAB').verdict, 'consistent');
  assert.strictEqual(judgeOf(set, P, 'DB@BAB').verdict, 'contradicted', 'another letter is another shape, blue or not');
  assert.strictEqual(judgeOf(set, P, 'ABABAB').verdict, 'contradicted', 'a word is black');
});

// ── 2026-12-23: the archive's own bars end on the text (LAWS §8) ──
test('a letter nobody read, cut by the bar\'s edge, is not the hidden text\'s', () => {
  const set = testSet(), P = rowPage(set, 'ABABAB', 187, 27), w = P.page.w, end = P.penRight - 4;
  // the bar ends on the text's last pen, softly; a mark stands against it, half under the edge
  for (let y = 9; y < 29; y++) for (let x = end; x < P.penRight + 3; x++) P.page.gray[y * w + x] = 255;
  for (let y = 9; y < 29; y++) P.page.gray[y * w + end] = 187;
  for (const y of [17, 18]) { P.page.gray[y * w + end] = 163; P.page.gray[y * w + end + 1] = 140; }
  P.line.penRight = null;
  const v = judgeOf(set, P, 'ABABAB', { explained: [R.renderLine(set, [{ ch: 'B', pen: 20 }], 20, {})] });
  const right = [...v.mism.keys()].filter(i => v.mism[i] && i % v.window.w + v.window.x0 === end);
  assert.deepStrictEqual(right, [], 'the edge does not speak against the text');
});

test('where in a quarter the text starts decides which letters round up', () => {
  // four letters with tails, 8.1 px apart, drawn at each quarter; the text starts
  // at 30 1/16, so the second stands at 38 1/4, and from 30 it would stand at 38.
  // The bar's last row is a soft one through the tails
  const TAIL = [['+.', 0], ['~+', 0.25], ['~~', 0.5], ['+~', 0.75]];
  const q = TAIL.map(([t, phx]) => makeGlyph('q', ['.++++..', '+....+.', '+....+.', '.+++++.', ...Array(4).fill('.....' + t)], { dy: -4, adv: 8.1, phx }));
  const set = makeSet('tails', [...q, makeGlyph('B', B3, { dy: -5, adv: 6 })]);
  const page = makePage(160, 40), pens = R.layoutLine(set, 'qqqq', 30.0625, { spaceAdv: 4 }).glyphs;
  assert.deepStrictEqual(pens.map(g => g.pen), [30, 38.25, 46.25, 54.25]);
  const put = r => { for (let y = 0; y < r.h; y++) for (let x = 0; x < r.w; x++) { const v = r.gray[y * r.w + x]; if (v < 255) page.gray[(y + r.y0) * page.w + x + r.x0] = v; } };
  const left = R.renderLine(set, [{ ch: 'B', pen: 20 }], 20, {});
  put(left); put(R.renderLine(set, pens.map(g => ({ ch: g.ch, pen: g.pen })), 20, {}));
  drawBar(page, 28, 72, 9, 23, 187, 153);
  const det = E_detect(page), boxObj = det.objects.find(o => o.type === 'box');
  const line = { baseline: 20, phy: 0, tol: 0, spaceLine: 4, penLeft: 26, penRight: null, top: 15, bot: 24 };
  const v = Hy.testHypothesis(page, det, set, line, boxObj, 'qqqq', { explained: [left], minInk: 3 });
  assert.strictEqual(v.verdict, 'consistent', JSON.stringify([v.pens, v.open, v.edge, v.dark, v.unexplained]));
  assert.ok(v.rows.match >= 3, 'the tails were judged');
});

// ── 2026-12-31: bars that leave parts of the letters open ──
// A name between `to` and nothing in a free font, `at` px for each of its words, under a bar from row y0 to y1 (from the baseline)
async function openPage(words, y0, y1, font = 'nimbusrom1024', more = {}) {
  const { draw, freeSet } = await import('../tools/lookup/cases.mjs'), y = 40, set = freeSet(font), space = set.sizePx / 4;
  const { page } = draw([{ font, text: 'to', x: 30, y }, ...words.map(([text, x]) => ({ font, text, x, y })), { font, text: 'and the minutes of the meeting', x: 30, y: y + 40 }], { w: 320, h: 110 });
  const end = words.reduce((e, [text, x]) => Math.max(e, x + R.layoutLine(set, text, 0, { spaceAdv: space }).advanceW), 0), x0 = Math.floor(words[0][1]) - 2, x1 = Math.ceil(end) + 2;
  const bare = page.gray.slice(); for (let r = y + y0; r < y + y1; r++) page.gray.fill(0, r * page.w + x0, r * page.w + x1);
  const lay = R.layoutLine(set, 'to', 30, { spaceAdv: space }), left = R.renderLine(set, lay.glyphs.map(g => ({ ch: g.ch, pen: g.pen })), y, {});
  const ask = text => { const det = E.detectObjects(page), box = det.objects.find(o => o.type === 'box'); assert.ok(box, 'no bar'); return Hy.testHypothesis(page, det, set, { baseline: y, phy: 0, tol: 0, spaceLine: space, penLeft: R.snapX(words[0][1]) - space, penRight: null, top: y - 14, bot: y + 5, ...more }, box, text, { explained: [left] }); };
  return { page, bare, y, ask };
}
const says = v => JSON.stringify([v.verdict, v.pens, v.open, v.edge, v.dark, v.unexplained]);

test('under a bar that leaves half of the letters open, a start a hundredth of a pixel off is no contradiction', async () => {
  // Some letters round up then, and that speaks from dozens of pixels. The start the neighbours give was itself rounded to a quarter once
  for (const [y0, y1, others] of [[-14, -5, ['Maren Vance', 'Karen Vanse', 'Kanon Vence']], [-7, 3, ['Maren Vance', 'Karen Yance', 'Haven Young']]]) for (const off of [-0.11, -0.06, 0.03, 0.08, 0.12]) {
    const { ask } = await openPage([['Karen Vance', 60 + off]], y0, y1);
    assert.strictEqual(ask('Karen Vance').verdict, 'consistent', `${y0} ${off}: ${says(ask('Karen Vance'))}`);
    for (const other of others) assert.strictEqual(ask(other).verdict, 'contradicted', `${y0} ${off}: ${other}`);
  }
});

test('a word stands off its place only as far as the line\'s space is open', async () => {
  const { freeSet } = await import('../tools/lookup/cases.mjs'), adv = R.layoutLine(freeSet('nimbusrom1024'), 'Karen', 0, { spaceAdv: 4 }).advanceW; let moved = 0;
  for (const [y0, y1, others] of [[-14, -5, ['Karen Vanse', 'Kanon Vance']], [-7, 3, ['Karen Yance', 'Haren Vance']]]) for (const off of [-0.1, 0, 0.1]) for (const more of [-0.14, -0.05, 0.05, 0.14]) {
    const words = [['Karen', 60 + off], ['Vance', 60 + off + adv + 4 + more]], { ask } = await openPage(words, y0, y1, undefined, { spaceTol: 0.16 }), v = ask('Karen Vance');
    assert.strictEqual(v.verdict, 'consistent', `${y0} ${off} ${more}: ${says(v)}`); if ((await openPage(words, y0, y1)).ask('Karen Vance').verdict === 'contradicted') moved++;
    for (const other of others) assert.strictEqual(ask(other).verdict, 'contradicted', `${y0} ${off} ${more}: ${other}`);
  }
  assert.ok(moved >= 4, `${moved} of them with a space that is known`);
  // a space that is open by a third of a pixel, and three words: the last stands further off than a quarter
  const { ask } = await openPage([['Karen', 60], ['Q.', 60 + adv + 4.3], ['Vance', 60 + adv + 8.6 + R.layoutLine(freeSet('nimbusrom1024'), 'Q.', 0, { spaceAdv: 4 }).advanceW]], -14, -5, undefined, { spaceTol: 0.33 });
  assert.strictEqual(ask('Karen Q. Vance').verdict, 'consistent', says(ask('Karen Q. Vance'))); assert.strictEqual(ask('Karen Q. Vanse').verdict, 'contradicted');
});

test('where a bracket leans over the first letter, the page shows both inks', async () => {
  // `(Wolf)`: one pixel has ink of the bracket and of the letter. Judged by the letter alone it contradicted the right name on real pages
  const { draw, freeSet } = await import('../tools/lookup/cases.mjs'); let shared = 0;
  for (const font of ['nimbusrom1024', 'nimbusromlin768', 'nimbussanslin853']) for (const text of ['Wolf', 'Jones', 'Adam', 'York']) for (const at of [30, 30.25, 30.5, 30.75]) {
    const set = freeSet(font), y = 40, all = R.layoutLine(set, `(${text})`, at, {}).glyphs, { page } = draw([{ font, text: `(${text})`, x: at, y }, { font, text: 'and the minutes of the meeting', x: 30, y: 80 }], { w: 320, h: 110 });
    const marks = [all[0], all.at(-1)].map(g => R.renderLine(set, [{ ch: g.ch, pen: g.pen }], y, {})), word = R.renderLine(set, all.slice(1, -1).map(g => ({ ch: g.ch, pen: g.pen })), y, {});
    const inkOf = (w, x, r) => (x >= w.x0 && r >= w.y0 && x < w.x0 + w.w && r < w.y0 + w.h ? w.gray[(r - w.y0) * w.w + x - w.x0] : 255); let both = 0;
    for (let r = word.y0; r < word.y0 + word.h; r++) for (let x = word.x0; x < word.x0 + word.w; x++) if (inkOf(word, x, r) < 250 && marks.some(m => inkOf(m, x, r) < 250) && r < y - 8) both++;
    // the bar leaves the tops open, where a bracket leans towards the letter
    for (let r = y - 8; r < y + 4; r++) for (let x = Math.ceil(all[1].pen); x < Math.floor(all.at(-1).pen); x++) page.gray[r * 320 + x] = 0;
    page._det = null; const det = E_detect(page), box = det.objects.find(o => o.type === 'box'), line = { baseline: y, phy: 0, tol: 0, spaceLine: 4, penLeft: all[0].penRaw + all[0].adv, gapLeft: 0, penRight: all.at(-1).penRaw, gapRight: 0, top: y - 14, bot: y + 5, tolLeft: 0.02, tolRight: 0.02, placed: true };
    const v = Hy.testHypothesis(page, det, set, line, box, text, { explained: marks }); assert.notStrictEqual(v.verdict, 'contradicted', `${font} (${text}) ${at}: ${both} shared, ${says(v)}`); if (both) shared++;
  }
  assert.ok(shared >= 3, `${shared} cases with a shared pixel`);
});

test('a text of many words is as quick as one of two, each word with room of its own', async () => {
  // The starts one word leaves open were once kept apart for the next. A bar over eight words that fit in many places and a ninth that
  // shows and is another one: that took all the memory there is
  const { freeSet } = await import('../tools/lookup/cases.mjs'), set = freeSet('nimbusrom1024'), text = 'we met on the stairs at ten to six', words = []; let x = 60, k = 0;
  for (const w of text.split(' ')) { words.push([w, x]); x += R.layoutLine(set, w, 0, { spaceAdv: 4 }).advanceW + 4 + [0.05, -0.04, 0.06, -0.05][k++ % 4]; }
  const { page, bare, y, ask } = await openPage(words, -14, 5, undefined, { spaceTol: 0.1, tolLeft: 0.3 }), last = Math.floor(words.at(-1)[1]) - 2, t0 = performance.now();
  for (let r = y - 14; r < y + 5; r++) for (let c = last; c < page.w; c++) page.gray[r * page.w + c] = bare[r * page.w + c];
  assert.strictEqual(ask(text).verdict, 'consistent', says(ask(text))); assert.strictEqual(ask('we met on the stairs at ten to sin').verdict, 'contradicted'); assert.ok(performance.now() - t0 < 3000, `${Math.round(performance.now() - t0)} ms`);
  // and a long text in a line whose space is hardly known, with more starts than anybody can try
  const long = Array.from({ length: 12 }, () => 'we met on the stairs').join(' '), wide = await openPage([[long, 60]], -14, 5, undefined, { spaceTol: 0.27, tolLeft: 0.4 }), t1 = performance.now(); wide.ask(`${long}!`); assert.ok(performance.now() - t1 < 6000, `${Math.round(performance.now() - t1)} ms for ${long.length} characters`);
});

test('a name of the same width with one word wider and one narrower does not pass for the right one', async () => {
  // With a quarter of a pixel for the text and one for each word it did, on 26 open pixels (found by Carbon)
  const { freeSet } = await import('../tools/lookup/cases.mjs'), font = 'dejavuserif786', set = freeSet(font), width = t => R.layoutLine(set, t, 0, { spaceAdv: set.sizePx / 4 }).advanceW; let told = 0;
  for (const [right, wrong] of [['Lisa Gomez', 'Liza Gomes'], ['Clare Mora', 'Clara More'], ['Rosa Nunez', 'Roza Nunes']]) for (const off of [0.02, 0.09, 0.17]) for (const [y0, y1] of [[-6, 3], [-12, -4]]) {
    assert.ok(Math.abs(width(right) - width(wrong)) < 0.05, `${right} and ${wrong} are not as wide`);
    const { ask } = await openPage([[right, 60 + off]], y0, y1, font, { penLeft: 60 + off - set.sizePx / 4, tolLeft: 0.03, placed: true });
    assert.strictEqual(ask(right).verdict, 'consistent', `${right} ${off} ${y0}: ${says(ask(right))}`); if (ask(wrong).verdict === 'contradicted') told++;
  }
  assert.ok(told >= 12, `${told} of 18 told apart`);
});

test('a text that is said to stand in one place only is tried nowhere else', async () => {
  // a pixel further right it would stand on the printed letters
  const { ask } = await openPage([['Karen Vance', 61]], -14, -5, undefined, { penLeft: 56, penRight: null }), { ask: sure } = await openPage([['Karen Vance', 61]], -14, -5, undefined, { penLeft: 56, penRight: null, placed: true });
  assert.strictEqual(ask('Karen Vance').verdict, 'consistent'); assert.strictEqual(sure('Karen Vance').verdict, 'contradicted');
});

test('a stem that darkens every row of the edge\'s column hides the edge\'s own byte', async () => {
  // A bar no taller than the l: its soft right edge shows the l's shade in each row, and that was taken for the edge itself
  const { freeSet } = await import('../tools/lookup/cases.mjs'), font = 'nimbussanslin853', set = freeSet(font), text = 'Earl Hill'; let shaded = 0;
  for (const off of [0, 0.25, 0.5, 0.75]) for (const E of [58, 100, 140]) {
    const { page, bare, y, ask } = await openPage([[text, 60 + off]], -9, -3, font), end = R.layoutLine(set, text, 60 + off, { spaceAdv: set.sizePx / 4 }).glyphs.at(-1), l = R.renderLine(set, [{ ch: end.ch, pen: end.pen }], y, {});
    // the bar ends in the last column of the l's stem, where that has a shade between black and white
    const col = Array.from({ length: l.w }, (_, c) => c).findLast(c => l.gray[(y - 6 - l.y0) * l.w + c] < 235), v = l.gray[(y - 6 - l.y0) * l.w + col]; if (v < 40) continue; shaded++;
    const x = l.x0 + col; for (let r = y - 9; r < y - 3; r++) { for (let c = x; c < page.w; c++) page.gray[r * page.w + c] = bare[r * page.w + c]; page.gray[r * page.w + x] = (bare[r * page.w + x] * (E + 1)) >> 8; }
    assert.strictEqual(ask(text).verdict, 'consistent', `${off} ${E} ${v}: ${says(ask(text))}`); assert.strictEqual(ask('Farl Hill').verdict, 'contradicted', `${off} ${E}: another first letter`);
  }
  assert.ok(shaded >= 3, `${shaded} stems with such a column`);
  // A bar that begins a row above the l shows the edge itself once, and once under the l's soft top. The reader wants to see it twice and takes the shade
  let once = 0; for (const off of [0, 0.25, 0.5, 0.75]) for (const E of [100, 157]) {
    const pens = R.layoutLine(set, text, 60 + off, { spaceAdv: set.sizePx / 4 }).glyphs, l = R.renderLine(set, [{ ch: 'l', pen: pens.at(-1).pen }], 40, {}), rows = 40 - l.y0 + 1, { page, bare, y, ask } = await openPage([[text, 60 + off]], -rows, -3, font); assert.strictEqual(y, 40);
    const col = Array.from({ length: l.w }, (_, c) => c).findLast(c => l.gray[(y - 6 - l.y0) * l.w + c] < 235), v = l.gray[(y - 6 - l.y0) * l.w + col]; if (v < 40) continue;
    const x = l.x0 + col; for (let r = y - rows; r < y - 3; r++) { for (let c = x; c < page.w; c++) page.gray[r * page.w + c] = bare[r * page.w + c]; page.gray[r * page.w + x] = (bare[r * page.w + x] * (E + 1)) >> 8; }
    once++; assert.strictEqual(ask(text).verdict, 'consistent', `a row above, ${off} ${E} ${v}: ${says(ask(text))}`); assert.strictEqual(ask('Farl Hill').verdict, 'contradicted', `a row above, ${off} ${E}`);
  }
  assert.ok(once >= 3, `${once} such bars`);
  // but a bare edge tells: `d` has a stem in every row where only the lower part of an `n` is, also in black and on a palette page (found by Carbon)
  const { page, y, ask } = await openPage([['Ron', 60]], -9, 0, font, { quant: null }), n = R.renderLine(set, [{ ch: 'n', pen: R.layoutLine(set, 'Ron', 60, {}).glyphs.at(-1).pen }], y, {}); assert.ok(n && page);
  for (const E of [92, 189]) for (const levels of [0, 85]) {
    const { evenGrays, draw } = await import('../tools/lookup/cases.mjs'), Q = levels ? evenGrays(levels) : null, P = draw([{ font, text: 'to', x: 30, y }, { font, text: 'Ron', x: 60, y }, { font, text: 'and the minutes of the meeting', x: 30, y: y + 40 }], { w: 320, h: 110 }).page;
    const lay = R.layoutLine(set, 'Rod', 60, {}).glyphs, d = R.renderLine(set, [{ ch: 'd', pen: lay.at(-1).pen }], y, {}), stem = Array.from({ length: d.w }, (_, c) => c).findLast(c => d.gray[(y - 6 - d.y0) * d.w + c] < 200), x = d.x0 + stem;
    for (let r = y - 12; r < y + 2; r++) { for (let c = 58; c < x; c++) P.gray[r * P.w + c] = 0; P.gray[r * P.w + x] = (P.gray[r * P.w + x] * (E + 1)) >> 8; } if (Q) for (let k = 0; k < P.gray.length; k++) P.gray[k] = Q[P.gray[k]];
    const det = E_detect(P), box = det.objects.find(o => o.type === 'box'), left = R.renderLine(set, R.layoutLine(set, 'to', 30, {}).glyphs.map(g => ({ ch: g.ch, pen: g.pen })), y, {}), line = { baseline: y, phy: 0, tol: 0, spaceLine: set.sizePx / 4, penLeft: 60 - set.sizePx / 4, penRight: null, top: y - 14, bot: y + 5 };
    assert.strictEqual(Hy.testHypothesis(P, det, set, line, box, 'Rod', { explained: [left], quant: Q }).verdict, 'contradicted', `edge ${E}, ${levels} grays`);
  }
});

test('white where the reader took coloured ink away is no missing letter, white where it took a tint away is', async () => {
  const { page, bare, y, ask } = await openPage([['jill@mail.com', 60]], -9, -3), dots = [];
  for (let r = y - 13; r < y - 9; r++) for (let c = 58; c < 160; c++) if (bare[r * page.w + c] < 255) dots.push(r * page.w + c);
  assert.ok(dots.length > 10); assert.strictEqual(ask('jill@mail.com').verdict, 'consistent', 'black dots');
  for (const i of dots) page.gray[i] = 255; assert.strictEqual(ask('jill@mail.com').verdict, 'contradicted', 'no dots on the paper');
  page.whitened = new Uint8Array(page.gray.length); for (const i of dots) page.whitened[i] = 1;
  page.rgb = Uint8Array.from({ length: 3 * page.gray.length }, (_, k) => page.gray[Math.floor(k / 3)]); assert.strictEqual(ask('jill@mail.com').verdict, 'contradicted', 'white paper, whatever the map says');
  for (const i of dots) { page.rgb[3 * i] = page.rgb[3 * i + 1] = bare[i]; page.rgb[3 * i + 2] = 237 + Math.round(18 * bare[i] / 255); } assert.strictEqual(ask('jill@mail.com').verdict, 'consistent', `blue dots: ${says(ask('jill@mail.com'))}`);
  // the same map over a pale blue or a yellow field: nothing stood there (found by Carbon)
  for (const tint of [[232, 240, 254], [255, 255, 0]]) { page.whitened.fill(0); for (let r = y - 20; r < y + 10; r++) for (let c = 50; c < 200; c++) { const i = r * page.w + c; if (page.gray[i] === 255) { page.whitened[i] = 1; page.rgb.set(tint, 3 * i); } } assert.strictEqual(ask('jill@mail.com').verdict, 'contradicted', `a field of ${tint}`); }
});

// Of a pen that is already as wrong as the best one so far the count stops. A
// trace is only taken of whole counts, so with one nothing is cut short.
test('the shortcut changes no answer: a list judged with it and in full', () => {
  const set = testSet(), names = [];
  const add = t => { names.push(t); if (t.length < 7) for (const c of 'AÆDB') if ((names.length * 7 + t.length) % 3 || t.length < 3) add(t + c); };
  for (const c of 'AÆDB') add(c);
  const some = names.filter((t, i) => i % 11 === 0 || t.length === 6).slice(0, 400), seen = {};
  for (const [hidden, E, xe] of [['ABABAB', 187, 32], ['ÆBABAB', 74, 31], ['DBABAD', 187, 30], ['BABABA', 128, 33]]) {
    const { page, det, boxObj, line, neighbours } = rowPage(set, hidden, E, xe), opts = { explained: [neighbours] };
    for (const t of some) {
      const short = Hy.testHypothesis(page, det, set, line, boxObj, t, opts);
      assert.deepStrictEqual(short, Hy.testHypothesis(page, det, set, line, boxObj, t, { ...opts, trace: [] }), t);
      seen[short.verdict] = (seen[short.verdict] || 0) + 1;
    }
  }
  assert.ok(seen.consistent && seen.contradicted > 100, JSON.stringify(seen));
});

test('a text on a printer\'s grid: letters a unit off their even places are right where one of the ways has them so', async () => {
  // the third letter a sixth of a pixel further on and the fifth as much nearer, as at 600 dpi: laid evenly two letters round the other way
  const { draw, freeSet } = await import('../tools/lookup/cases.mjs'), set = freeSet('nimbusrom1024'), y = 40; let even = 0, n = 0;
  for (const text of ['Wolfgang', 'Anna Lee', 'Marianne']) for (const at of [30.05, 30.3, 30.55]) {
    const lay = R.layoutLine(set, text, at, {}), off = lay.glyphs.map((_, k) => (k === 2 || k === 3 ? 0.17 : k === 4 ? -0.17 : 0)), places = [...lay.glyphs.map((g, k) => g.penRaw - at + off[k]), lay.advanceW], { page } = draw([{ font: 'nimbusrom1024', text: 'and the minutes of the meeting', x: 30, y: 90 }], { w: 320, h: 120 });
    R.paste(page, R.renderLine(set, lay.glyphs.map((g, k) => ({ ch: g.ch, pen: at + places[k] })), y, {}), set);
    for (let r = y - 9; r < y + 4; r++) for (let x = Math.floor(at) - 1; x < at + lay.advanceW + 1; x++) page.gray[r * 320 + x] = 0;      // the tops of the capitals and of the tall letters stay open
    page._det = null; const det = E_detect(page), box = det.objects.find(o => o.type === 'box'), line = { baseline: y, phy: 0, tol: 0, spaceLine: R.advanceOf(set, ' ') ?? 4, penLeft: at, gapLeft: 0, penRight: at + lay.advanceW, gapRight: 0, top: y - 14, bot: y + 5, tolLeft: 0.02, tolRight: 0.02, spaceTol: 0.02, placed: true };
    const wrong = places.map((v, k) => v + (k > 1 && k < 7 ? 0.5 : 0)), with_ = ways => Hy.testHypothesis(page, det, set, { ...line, ways }, box, text, {}); n++;
    assert.notStrictEqual(with_([wrong, places]).verdict, 'contradicted', `${text} ${at}: ${says(with_([wrong, places]))}`); assert.strictEqual(with_([wrong]).verdict, 'contradicted', `${text} ${at}`);
    even += Hy.testHypothesis(page, det, set, line, box, text, {}).verdict === 'contradicted';
  }
  assert.ok(even >= n / 3, `laid evenly ${even} of ${n} are contradicted`);
});

test('a word that stands off its place is not charged to the word before it', async () => {
  // the line's space is open by 0.6 px and the second word stands up to half a pixel off the first one: what speaks against it there says nothing against the first
  const { draw, freeSet } = await import('../tools/lookup/cases.mjs'), y = 40;
  for (const font of ['nimbusrom1024', 'nimbusromlin768', 'nimbussanslin853']) for (const [one, two] of [['Karen', 'Johnson'], ['Lisa', 'Yates'], ['Fred', 'Wolf']]) for (const first of [-0.5, 0, 0.5]) for (const more of [-0.5, 0.5]) {
    const set = freeSet(font), text = `${one} ${two}`, at = 30.3, space = R.advanceOf(set, ' ') ?? 4, lay = R.layoutLine(set, text, at, { spaceAdv: space }), { page } = draw([{ font, text: 'and the minutes of the meeting', x: 30, y: 90 }], { w: 320, h: 120 });
    R.paste(page, R.renderLine(set, lay.glyphs.map((g, k) => ({ ch: g.ch, pen: g.penRaw + first + (k < one.length ? 0 : more) })), y, {}), set);
    for (let r = y - 8; r < y + 4; r++) for (let x = Math.floor(at) - 2; x < at + lay.advanceW + 2; x++) page.gray[r * 320 + x] = 0;
    page._det = null; const det = E_detect(page), box = det.objects.find(o => o.type === 'box'), line = { baseline: y, phy: 0, tol: 0, spaceLine: space, penLeft: at, gapLeft: 0, penRight: at + lay.advanceW, gapRight: 0, top: y - 14, bot: y + 5, tolLeft: 0.6, tolRight: 1.1, spaceTol: 0.6, placed: true };
    const v = Hy.testHypothesis(page, det, set, line, box, text, {}); assert.notStrictEqual(v.verdict, 'contradicted', `${font} ${text} ${first} ${more}: ${says(v)}`);
  }
});

test('no two words stand further apart than the line says, also where each is near the one before it', async () => {
  // `Liza Roza Lopes Peres` over `Lisa Rosa Lopez Perez`: two words a sixth of a pixel wider, two as much narrower (found by Carbon)
  const { draw, freeSet } = await import('../tools/lookup/cases.mjs'), set = freeSet('dejavuserif786'), y = 44, sp = set.sizePx * 0.318, truth = 'Lisa Rosa Lopez Perez', wrong = 'Liza Roza Lopes Peres';
  const lay = (t, x) => R.layoutLine(set, t, x, { spaceAdv: sp }), pre = lay('From:', 20), x0 = pre.advanceW + 20 + sp - 0.06, own = lay(truth, x0), post = lay('on Tuesday', x0 + own.advanceW + sp), { page } = draw([{ font: 'dejavuserif786', text: 'The quick brown fox', x: 20, y: 90 }], { w: 520, h: 120 });
  for (const l of [pre, own, post]) R.paste(page, R.renderLine(set, l.glyphs, y, {}), set);
  for (let r = Math.round(y - 0.46 * set.sizePx); r < y + 0.2 * set.sizePx; r++) for (let x = Math.ceil(x0 - 1.2); x < Math.floor(x0 + own.advanceW + 1.2); x++) page.gray[r * 520 + x] = 0;
  page._det = null; const det = E_detect(page), box = det.objects.find(o => o.type === 'box'), line = { baseline: y, phy: 0, tol: 0, spaceLine: sp, penLeft: 20 + pre.advanceW, penRight: post.glyphs[0].pen, tolLeft: 0.25, tolRight: 0.25, spaceTol: 0.18, placed: true, top: y - 12, bot: y + 4 };
  const ask = (text, drift) => Hy.testHypothesis(page, det, set, { ...line, ...(drift ? { drift } : {}) }, box, text, { explained: [R.renderLine(set, [...pre.glyphs, ...post.glyphs], y, {})] }).verdict;
  assert.strictEqual(ask(truth, 0.2), 'consistent'); assert.strictEqual(ask(wrong, 0.2), 'contradicted'); assert.strictEqual(ask(wrong, 0), 'consistent', 'without that limit each word has its room');
});

test('a grey the palette lacks can have become either of its neighbours in the open page too', async () => {
  const { draw, freeSet } = await import('../tools/lookup/cases.mjs'), set = freeSet('nimbusrom1024'), y = 40, text = 'Karen Vance', lay = R.layoutLine(set, text, 40, { spaceAdv: 4 }), end = 40 + lay.advanceW; let n = 0;
  const { page: clean } = draw([{ font: 'nimbusrom1024', text, x: 40, y }], { w: 320, h: 80 });
  for (let x = 40; x < end && n < 4; x++) for (let r = y - 12; r < y - 8 && n < 4; r++) {
    const grey = clean.gray[r * 320 + x]; if (grey < 20 || grey > 235) continue;
    const page = { w: 320, h: 80, gray: clean.gray.map(v => (v === grey ? grey + 1 : v)) }; for (let q = y - 8; q < y + 3; q++) for (let c = 39; c < end + 1; c++) page.gray[q * 320 + c] = 0;
    const det = E_detect(page), box = det.objects.find(o => o.type === 'box'), line = { baseline: y, phy: 0, tol: 0, spaceLine: 4, penLeft: 40, gapLeft: 0, penRight: end, gapRight: 0, tolLeft: 0.05, tolRight: 0.05, spaceTol: 0.02, placed: true, top: y - 14, bot: y + 5 }, quant = Uint8Array.from({ length: 256 }, (_, v) => (v === grey ? grey - 1 : v));
    const v = Hy.testHypothesis(page, det, set, line, box, text, { quant }); assert.strictEqual(v.verdict, 'consistent', `${grey}: ${says(v)}`); n++;
  }
  assert.ok(n, 'a grey to ask about');
});

test('what shows at the end of the bar speaks against a text that stops before it, a comma nobody read does not', async () => {
  // only the left end is measured: `Jill Tod` must not pass for `Jill Todd`, the last letter stands above the black (remarked by Carbon)
  const { draw, freeSet } = await import('../tools/lookup/cases.mjs'), set = freeSet('nimbusrom1024'), y = 40;
  const ask = (truth, text) => {
    const end = 40 + R.layoutLine(set, truth, 0, { spaceAdv: 4 }).advanceW, { page } = draw([{ font: 'nimbusrom1024', text: truth, x: 40, y }], { w: 320, h: 80 });
    for (let r = y - 6; r < y + 1; r++) for (let x = 39; x < end + 1; x++) page.gray[r * 320 + x] = 0;
    page._det = null; const det = E_detect(page), box = det.objects.find(o => o.type === 'box'), line = { baseline: y, phy: 0, tol: 0, spaceLine: 4, penLeft: 40, gapLeft: 0, penRight: null, tolLeft: 0.05, tolRight: 0.05, spaceTol: 0.02, placed: true, top: y - 14, bot: y + 5 };
    return Hy.testHypothesis(page, det, set, line, box, text, {});
  };
  for (const truth of ['Jill Todd', 'Jill Tod ,', 'Jill Tod']) assert.strictEqual(ask(truth, truth).verdict, 'consistent', truth);
  const short = ask('Jill Todd', 'Jill Tod'); assert.strictEqual(short.verdict, 'contradicted', says(short)); assert.ok(short.unexplained >= 4, says(short));
  assert.strictEqual(ask('Jill Tod ,', 'Jill Tod').verdict, 'consistent', 'the tail of a comma further on, below the black');
});

test('a bar that shows nothing takes no longer for a text of many words and ways', async () => {
  const { draw, freeSet } = await import('../tools/lookup/cases.mjs'), set = freeSet('nimbusrom1024'), y = 40, text = 'we met on the stairs at ten to six and then went back to the old house by the park', lay = R.layoutLine(set, text, 30, { spaceAdv: 4 }), end = 30 + lay.advanceW, w = Math.ceil(end) + 40, { page } = draw([{ font: 'nimbusrom1024', text, x: 30, y }], { w, h: 80 });
  for (let r = y - 15; r < y + 6; r++) for (let x = 27; x < end + 3; x++) page.gray[r * w + x] = 0; page._det = null; const det = E_detect(page), box = det.objects.find(o => o.type === 'box'), places = lay.glyphs.map(g => g.penRaw - 30);
  const ways = Array.from({ length: 50 }, (_, k) => [...places.map((v, i) => v + (i > k ? 0.16 : 0)), lay.advanceW]), line = { baseline: y, phy: 0, tol: 0, spaceLine: 4, penLeft: 30, gapLeft: 0, penRight: end, gapRight: 0, tolLeft: 0.4, tolRight: 2.6, spaceTol: 0.3, drift: 3, placed: true, top: y - 14, bot: y + 5, ways };
  let drawn = 0; const layout = R.layoutLine; R.layoutLine = (...a) => { drawn++; return layout(...a); }; let v; try { v = Hy.testHypothesis(page, det, set, line, box, text, {}); } finally { R.layoutLine = layout; }
  assert.strictEqual(v.verdict, 'no-evidence'); assert.ok(drawn < 3000, `laid out ${drawn} times`);
  assert.ok(!('judgedAt' in v), 'what the search counts for itself stays there: a caller keeps the answer with every name');
});

test('a grey midway between two of the palette can have become either', () => {
  // 78 is missing, 77 and 79 are there. The reader's table says 77, the program that drew the bar took 79
  const quant = Uint8Array.from({ length: 256 }, (_, v) => (v === 78 ? 77 : v)), plain = Hy.edgeRange(234, 79, false, null), tied = Hy.edgeRange(234, 79, false, quant);
  assert.deepStrictEqual(plain, [72, 74]); assert.deepStrictEqual(tied, [71, 74]);
  assert.deepStrictEqual(Hy.edgeRange(234, 90, false, quant), Hy.edgeRange(234, 90, false, null), 'no tie there');
});

test('a grey the page has nowhere stands for the next one it has', () => {
  const set = testSet(), P = rowPage(set, 'ABABAB', 187, 32), g = P.page.gray, i = [...g.keys()].find(k => k % P.page.w === 32 && k > 15 * P.page.w && k < 20 * P.page.w && g[k] < 187), v = g[i];
  for (let k = 0; k < g.length; k++) if (g[k] >= v && g[k] <= v + 2) g[k] = v + 3;
  assert.strictEqual(judgeOf(set, P, 'ABABAB').verdict, 'consistent');
  P.page.gray = Uint8Array.from(g); P.page.gray[36 * P.page.w + 150] = v + 2;                                            // the page has the grey after all
  assert.strictEqual(judgeOf(set, P, 'ABABAB').verdict, 'contradicted');
});
