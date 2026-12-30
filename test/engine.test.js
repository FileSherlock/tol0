// ---------------------------------------------------------------------------
// engine.test.js — fast, isolated unit tests for the engine primitives in
// src/ocr-engine.js (detectObjects, findBands, quantMap, anchorGroups,
// scanLine, spaceCalib, readPage).
//
// Dependency-free and corpus-free: synthetic glyph sets and pages are
// fabricated in memory and rendered through the SAME proven blend law the
// scanner checks (dst = (dst·(256−e))>>8, e = cov + (cov>>7)), so every
// assertion exercises the real acceptance physics. Runs in milliseconds:
//
//     node test/engine.test.js
//
// This is the quick "did I break something" signal for engine edits; the
// full corpus gate (npm run gate) and app test remain the final
// certification. Glyph records here mirror the exact shape
// tools/glyph-bundle.mjs materializeSet produces ({ch, adv, phx, w, h, dx,
// dy, bytes, alpha, ink, inkC/R/B/A, inkLeft}).
// ---------------------------------------------------------------------------
const test = require('node:test');
const assert = require('node:assert');
const E = require('../engine/ocr-engine.js');
const Blind = require('../engine/blindocr.js');

// ---- synthetic glyph / page helpers ----

// pattern rows: '#' = full ink (alpha 255), '+' = half ink (alpha 128),
// '~', '*' and ',' = 55, 150 and 1, '.' = blank. Page byte over white is gb = (255·(256−e))>>8 by the law.
const ALPHA = { '#': 255, '+': 128, '~': 55, '*': 150, ',': 1, '.': 0 };
const gbOf = a => { const e = a + (a >> 7); return (255 * (256 - e)) >> 8; };

function makeGlyph(ch, pattern, { dy, adv, dx = 0, phx = 0 }) {
  const h = pattern.length, w = pattern[0].length;
  const bytes = new Uint8Array(w * h).fill(255);
  const alpha = new Uint8Array(w * h);
  for (let r = 0; r < h; r++)
    for (let c = 0; c < w; c++) {
      const a = ALPHA[pattern[r][c]];
      if (a) { alpha[r * w + c] = a; bytes[r * w + c] = gbOf(a); }
    }
  // ink in the loader's column-major order (candidate order is significant)
  const ink = [];
  let inkLeft = w;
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

function makeSet(name, glyphs, phy = 0) {
  let maxAsc = 0, maxDesc = 0;
  for (const g of glyphs) {
    maxAsc = Math.max(maxAsc, -g.dy);
    maxDesc = Math.max(maxDesc, g.dy + g.h);
  }
  return { name, sizePx: 16, linear: false, fontFile: name,
    byPhy: new Map([[phy, glyphs]]), maxAsc, maxDesc };
}

const makePage = (w, h) => ({ w, h, gray: new Uint8Array(w * h).fill(255) });
const zeroMask = page => new Uint8Array(page.w * page.h);

// composite a glyph onto the page through the blend law (over white this
// reproduces the glyph's bytes exactly — same construction as the renderer)
function drawGlyph(page, g, pen, baseline) {
  for (let k = 0; k < g.inkC.length; k++) {
    const x = pen + g.dx + g.inkC[k], y = baseline + g.dy + g.inkR[k];
    const a = g.inkA[k], e = a + (a >> 7);
    page.gray[y * page.w + x] = (page.gray[y * page.w + x] * (256 - e)) >> 8;
  }
}

// the shared 5-row test font: three distinct letters, all ink on/above the
// baseline (dy = −5), advance 6 px
const PAT = {
  A: ['.##.', '#..#', '####', '#..#', '#..#'],
  B: ['##.', '#.#', '##.', '#.#', '##.'],
  C: ['.##', '#..', '#..', '#..', '.##'],
};
function abcSet() {
  return makeSet('synth', Object.entries(PAT).map(([ch, p]) =>
    makeGlyph(ch, p, { dy: -5, adv: 6 })));
}
function drawWord(page, set, word, pens, baseline) {
  const byCh = new Map(set.byPhy.get(0).map(g => [g.ch, g]));
  [...word].forEach((ch, i) => drawGlyph(page, byCh.get(ch), pens[i], baseline));
}

// ---- quantMap ----

test('an indexed raster chooses the nearest RGB sample before rounding gray', () => {
  const rgba = Uint8Array.of(0, 0, 0, 255, 59, 60, 60, 255, 62, 62, 62, 255, 255, 255, 255, 255);
  const page = Blind.whitenColored(makePage(4, 1), rgba);
  assert.equal(E.quantMap({ gray: page.gray })[61], 60);  // rounded grays tie
  assert.equal(E.quantMap(page)[61], 62);                 // squared RGB distances 6 and 3
  assert.equal(E.rgbQuantMap(rgba.subarray(0, 12)), null, 'no white paper');
  assert.equal(E.rgbQuantMap(rgba.subarray(8)), null, 'plain gray');
  const continuous = new Uint8Array(257 * 4).fill(255);
  for (let i = 0; i < 256; i++) continuous.set([i, 10, 40], i * 4);
  assert.equal(E.rgbQuantMap(continuous), null, 'over 256 colors');
});

test('quantMap: nearest available gray, ties toward darker, fixpoints', () => {
  const page = makePage(4, 1);
  page.gray.set([0, 100, 255, 255]);
  const Q = E.quantMap(page);
  assert.strictEqual(Q[0], 0);        // available bytes are fixpoints
  assert.strictEqual(Q[100], 100);
  assert.strictEqual(Q[255], 255);
  assert.strictEqual(Q[49], 0);       // nearest
  assert.strictEqual(Q[51], 100);
  assert.strictEqual(Q[50], 0);       // tie → darker
  assert.strictEqual(Q[200], 255);    // |200−100|=100 > |200−255|=55
});

// ---- findBands ----

test('findBands: blank-row-separated ink bands; mask pixels are invisible', () => {
  const page = makePage(20, 20);
  for (const y of [3, 4, 5, 10, 11, 12]) page.gray[y * 20 + 7] = 0;
  const mask = zeroMask(page);
  assert.deepStrictEqual(E.findBands(page, mask), [[3, 6], [10, 13]]);
  for (const y of [10, 11, 12]) mask[y * 20 + 7] = 1;   // masked → band gone
  assert.deepStrictEqual(E.findBands(page, mask), [[3, 6]]);
});

// ---- detectObjects ----

test('detectObjects: text-sized ink produces NO objects', () => {
  const page = makePage(60, 30);
  drawWord(page, abcSet(), 'ABC', [10, 16, 22], 20);
  const { objects, mask } = E.detectObjects(page);
  assert.strictEqual(objects.length, 0);
  assert.ok(mask.every(v => v === 0));
});

test('detectObjects: dark horizontal rule (≥40px run) with ±2-row mask pad', () => {
  const page = makePage(80, 30);
  for (let x = 5; x < 56; x++) page.gray[10 * 80 + x] = 0;
  const { objects, mask } = E.detectObjects(page);
  assert.strictEqual(objects.length, 1);
  const o = objects[0];
  assert.strictEqual(o.type, 'rule');
  assert.deepStrictEqual([o.y0, o.y1, o.x0, o.x1], [10, 11, 5, 56]);
  assert.ok(mask[8 * 80 + 30]);   // rules pad ±2 rows
  assert.ok(mask[12 * 80 + 30]);
  assert.strictEqual(mask[13 * 80 + 30], 0);
});

test('detectObjects: near-constant LIGHT run ≥40px is a rule too', () => {
  const page = makePage(80, 30);
  for (let x = 5; x < 50; x++) page.gray[10 * 80 + x] = 200;
  const { objects } = E.detectObjects(page);
  assert.strictEqual(objects.length, 1);
  assert.strictEqual(objects[0].type, 'rule');
});

test('detectObjects: vertical rule down a column', () => {
  const page = makePage(80, 60);
  for (let y = 5; y < 55; y++) page.gray[y * 80 + 70] = 0;
  const { objects } = E.detectObjects(page);
  assert.strictEqual(objects.length, 1);
  const o = objects[0];
  assert.strictEqual(o.type, 'vrule');
  assert.deepStrictEqual([o.x0, o.x1, o.y0, o.y1], [70, 71, 5, 55]);
});

test('detectObjects: small solid redaction box (10–39px runs, ≥8 rows)', () => {
  const page = makePage(80, 60);
  for (let y = 30; y < 42; y++)
    for (let x = 10; x < 30; x++) page.gray[y * 80 + x] = 0;
  const { objects, mask } = E.detectObjects(page);
  assert.strictEqual(objects.length, 1);
  const o = objects[0];
  assert.strictEqual(o.type, 'box');
  assert.deepStrictEqual([o.y0, o.y1, o.x0, o.x1], [30, 42, 10, 30]);
  assert.ok(mask[35 * 80 + 20]);          // interior masked
  assert.strictEqual(mask[35 * 80 + 40], 0);          // beside it: not masked
});

test('detectObjects: wide solid box goes through mode-voted segmentation', () => {
  const page = makePage(100, 60);
  for (let y = 20; y < 34; y++)
    for (let x = 10; x < 70; x++) page.gray[y * 100 + x] = 0;
  const { objects } = E.detectObjects(page);
  assert.strictEqual(objects.length, 1);
  const o = objects[0];
  assert.strictEqual(o.type, 'box');
  assert.deepStrictEqual([o.y0, o.y1, o.x0, o.x1], [20, 34, 10, 70]);
});

// Redaction-block absorption (2026-07-26) — three separate ways a solid box
// used to escape the mask. Each case FAILS on the pre-fix engine.

test('detectObjects: small box survives one glyph-bridged ≥40px row', () => {
  // A glyph one blank column off the right edge bridges that row's dark run
  // past 40 (the rule bridges ≤1px gaps), putting the row in `rows[]` — which
  // used to make the box-extent pass replace the 12-row box with a 1-row rule.
  const page = makePage(80, 60);
  for (let y = 30; y < 42; y++)
    for (let x = 10; x < 48; x++) page.gray[y * 80 + x] = 0;
  for (let x = 49; x < 52; x++) page.gray[35 * 80 + x] = 0;   // the bridging glyph
  const { objects, mask } = E.detectObjects(page);
  const box = objects.find(o => o.type === 'box');
  assert.ok(box, 'the box must survive as a box');
  assert.deepStrictEqual([box.y0, box.y1, box.x0, box.x1], [30, 42, 10, 48]);
  assert.ok(mask[31 * 80 + 20]);          // top of box masked
  assert.ok(mask[41 * 80 + 20]);          // bottom of box masked
});

test('detectObjects: a box row fused to a touching glyph still holds the stack', () => {
  // Glyph TOUCHING the edge (0 gap) makes one strict run ≥40, which used to
  // drop out of shortRuns entirely and split the stack into two short ones.
  const page = makePage(80, 60);
  for (let y = 30; y < 48; y++)
    for (let x = 10; x < 48; x++) page.gray[y * 80 + x] = 0;
  for (let x = 48; x < 52; x++) page.gray[40 * 80 + x] = 0;   // touches the edge
  const { objects, mask } = E.detectObjects(page);
  const box = objects.find(o => o.type === 'box');
  assert.ok(box);
  assert.deepStrictEqual([box.y0, box.y1], [30, 48], 'stack must span the whole box');
  assert.ok(mask[47 * 80 + 20]);          // bottom rows still masked
});

test('detectObjects: stacked boxes do not split each other AA-padding vote', () => {
  // Two boxes sharing a boundary row: that row is BOTH boxes' AA edge, so its
  // composite value differs across the overlap and the constancy vote failed.
  // The lower box must still pad over the row it solely owns.
  const page = makePage(120, 80);
  const put = (y0, y1, x0, x1, v) => { for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++) page.gray[y * 120 + x] = v; };
  put(20, 40, 40, 100, 0);                            // upper box
  put(41, 60, 10, 70, 0);                             // lower box, offset left
  put(40, 41, 10, 40, 187);                           // lower box's own AA row
  put(40, 41, 40, 100, 112);                          // both boxes' AA composited
  const { mask } = E.detectObjects(page);
  assert.ok(mask[40 * 120 + 20], 'shared AA row must be masked');
  assert.ok(mask[40 * 120 + 60]);
});

// Glyphs fused to a redaction bar (2026-09-03). The pixels are EFTA00434905
// p1 y90 (`To: "…" <…`), transcribed: a 16px Times '"' whose last column
// sits against the bar's own AA edge column, so on one row the two are
// strictly contiguous and on the others a ≤1px gap bridges them into the
// bar's dark run. Pre-fix those rows split the box into 1–2 row slices,
// typed RULE and padded ±2 rows — the quote vanished under the mask and the
// line read `To: < >`. FAILS on the pre-fix engine.

test('detectObjects: a quote glued to a bar keeps its pixels, the bar keeps its body', () => {
  const W = 140, page = makePage(W, 60);
  const put = (y0, y1, x0, x1, v) => { for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++) page.gray[y * W + x] = v; };
  put(20, 37, 40, 100, 0);                            // the bar body
  put(20, 37, 39, 40, 119);                           // its dark AA edge (as on the page)
  put(20, 37, 100, 101, 210);                         // its light AA edge
  put(19, 20, 40, 100, 187); put(37, 38, 40, 100, 153); // top/bottom AA rows
  page.gray[19 * W + 39] = 219; page.gray[37 * W + 39] = 201;   // AA corners
  page.gray[19 * W + 100] = 243; page.gray[37 * W + 100] = 237;
  // the opening quote (times16 '"' phx 0) against the dark edge, the closing
  // one (phx ¼) against the light edge — a one-sided bridge is a burst the
  // segmentation already absorbs; the page has both, and that is the split
  const open = [[90, 171, 248, 68, 195], [21, 113, 236, 0, 149],
    [59, 156, 255, 21, 177], [105, 203, 255, 68, 226], [177, 246, 255, 161, 255]];
  const close = [[143, 119, 255, 111, 146], [85, 49, 255, 43, 84],
    [123, 91, 255, 85, 112], [170, 139, 255, 133, 162], [223, 201, 255, 197, 220]];
  open.forEach((row, r) => row.forEach((v, c) => { page.gray[(24 + r) * W + 34 + c] = v; }));
  close.forEach((row, r) => row.forEach((v, c) => { page.gray[(24 + r) * W + 101 + c] = v; }));
  const { objects, mask } = E.detectObjects(page);
  assert.strictEqual(objects.length, 1, 'one object, not slices');
  const o = objects[0];
  assert.strictEqual(o.type, 'box');
  assert.deepStrictEqual([o.y0, o.y1, o.x0, o.x1], [19, 38, 39, 100]);
  for (let r = 0; r < 5; r++)
    for (let c = 0; c < 5; c++) {
      assert.strictEqual(mask[(24 + r) * W + 34 + c], 0, `quote pixel (${34 + c},${24 + r}) must stay readable`);
      assert.strictEqual(mask[(24 + r) * W + 101 + c], 0, `quote pixel (${101 + c},${24 + r}) must stay readable`);
    }
  assert.ok(mask[25 * W + 39]);           // the bar's edges are the bar's
  assert.ok(mask[25 * W + 100]);
});

// A TALL glyph glued to a bar (2026-10-11). The pixels are recto-eval's
// synthetic Calibri 12 pt seams page, `The clerk (████) kept`: the '(' ends
// one column short of the bar's 119 AA edge, and its two left columns are
// dark on 9 of the bar's 19 rows — over the 8-row floor that tells a bar
// column from an x-height glyph. They went under the mask with the bar in
// five slices, and the line certified as `The clerk ) kept`. FAILS on the
// pre-fix engine.

test('detectObjects: a parenthesis glued to a bar keeps its pixels', () => {
  const W = 300, page = makePage(W, 190);
  const put = (y0, y1, x0, x1, v) => { for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++) page.gray[y * W + x] = v; };
  put(149, 167, 164, 260, 0);                         // the bar body
  put(149, 167, 163, 164, 119);                       // its AA edge column
  put(148, 149, 164, 260, 118); page.gray[148 * W + 163] = 183;   // top AA row
  put(167, 168, 164, 260, 170); page.gray[167 * W + 163] = 210;   // bottom AA row
  // the '(' — columns 159..162, rows 151..165, as on the page
  const paren = [
    [255, 255, 248, 244], [255, 255,  80, 126], [255, 222,   4, 226], [255, 134,  55, 255],
    [255,  56, 122, 255], [251,   7, 168, 255], [224,   0, 198, 255], [209,   0, 211, 255],
    [215,   0, 206, 255], [234,   0, 188, 255], [255,  21, 150, 255], [255,  80,  94, 255],
    [255, 161,  23, 254], [255, 245,  18, 186], [255, 255, 158, 155]];
  paren.forEach((row, r) => row.forEach((v, c) => { page.gray[(151 + r) * W + 159 + c] = v; }));
  const { objects, mask } = E.detectObjects(page);
  assert.strictEqual(objects.length, 1, 'one object, not slices');
  const o = objects[0];
  assert.strictEqual(o.type, 'box');
  assert.deepStrictEqual([o.y0, o.y1, o.x0, o.x1], [148, 168, 163, 260]);
  paren.forEach((row, r) => row.forEach((v, c) => {
    if (v < 255) assert.strictEqual(mask[(151 + r) * W + 159 + c], 0, `'(' pixel (${159 + c},${151 + r}) must stay readable`);
  }));
  assert.ok(mask[155 * W + 163]);         // the bar's edge is the bar's
});

// A SHORT underline (2026-10-11): recto-eval's synthetic Times 12 pt page,
// `will not be accepted` with `not` underlined — a 20-px stroke on two flat
// rows (153, 170), under the 40-px run rule, so its line read `will □not`.
// FAILS on the pre-fix engine. An `=` sign's bars (the e-mail sources' `=3D`)
// are two flat strokes with no word over them, and stay ink.

test('detectObjects: an underline under one short word is a rule', () => {
  const W = 60, page = makePage(W, 40);
  const not = [
    [255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 210, 255, 255, 255, 255, 255],
    [255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 213, 111, 255, 255, 255, 255, 255],
    [255, 255, 255, 255, 255, 232, 202, 254, 186, 186, 255, 255, 255, 255, 243, 177, 173, 237, 255, 255, 219, 35, 90, 216, 246, 255, 255, 255],
    [255, 255, 255, 255, 164, 11, 92, 103, 91, 7, 140, 255, 255, 197, 81, 197, 157, 22, 184, 255, 174, 45, 64, 156, 231, 255, 255, 255],
    [255, 255, 255, 255, 255, 64, 62, 248, 255, 108, 54, 255, 248, 27, 207, 255, 255, 117, 21, 242, 255, 75, 107, 255, 255, 255, 255, 255],
    [255, 255, 255, 255, 255, 73, 103, 255, 255, 137, 39, 255, 179, 0, 249, 255, 255, 211, 0, 173, 255, 75, 107, 255, 255, 255, 255, 255],
    [255, 255, 255, 255, 255, 75, 103, 255, 255, 140, 39, 255, 148, 0, 238, 255, 255, 243, 0, 149, 255, 75, 107, 255, 255, 255, 255, 255],
    [255, 255, 255, 255, 255, 75, 103, 255, 255, 140, 39, 255, 182, 0, 193, 255, 255, 240, 0, 194, 255, 75, 107, 255, 255, 255, 255, 255],
    [255, 255, 255, 255, 255, 71, 101, 255, 255, 138, 36, 255, 251, 35, 91, 255, 255, 186, 49, 254, 255, 80, 88, 250, 221, 255, 255, 255],
    [255, 255, 255, 255, 189, 20, 39, 195, 209, 60, 5, 168, 255, 208, 34, 106, 150, 82, 222, 255, 255, 161, 2, 72, 240, 255, 255, 255],
    [255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 253, 212, 220, 255, 255, 255, 255, 255, 241, 253, 255, 255, 255, 255],
    [255, 255, 255, 249, 153, 153, 153, 153, 153, 153, 153, 153, 153, 153, 153, 153, 153, 153, 153, 153, 153, 153, 153, 153, 219, 255, 255, 255],
    [255, 255, 255, 250, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 225, 255, 255, 255]];
  not.forEach((row, r) => row.forEach((v, c) => { page.gray[(10 + r) * W + 16 + c] = v; }));
  const { objects } = E.detectObjects(page);
  assert.strictEqual(objects.length, 1);
  const o = objects[0];
  assert.strictEqual(o.type, 'rule');
  assert.deepStrictEqual([o.y0, o.y1, o.x0, o.x1], [21, 23, 20, 40]);
  // the same stroke with no word over it (an em dash's, an `=` bar's) is ink
  const bare = makePage(W, 40);
  not.slice(11).forEach((row, r) => row.forEach((v, c) => { bare.gray[(21 + r) * W + 16 + c] = v; }));
  assert.strictEqual(E.detectObjects(bare).objects.length, 0);
});

test('detectObjects: a glyph tip fused to a bar edge does not cost the edge its padding', () => {
  // The right bar of the same line: a '<' whose tip is dark on two rows of
  // the bar's light AA edge column split the box at those rows, and the
  // lower slice's 7-row constancy vote over that column then failed (2 of 7
  // rows are the glyph's) — the bar's own AA edge stayed unmasked as 6 px of
  // residual on an otherwise byte-exact line. One box, one 19-row vote.
  const W = 140, page = makePage(W, 60);
  const put = (y0, y1, x0, x1, v) => { for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++) page.gray[y * W + x] = v; };
  put(20, 37, 40, 100, 0);
  put(20, 37, 39, 40, 180);                           // light AA edge column
  put(19, 20, 40, 100, 187); put(37, 38, 40, 100, 153);
  page.gray[19 * W + 39] = 235; page.gray[37 * W + 39] = 225;   // AA corners
  page.gray[32 * W + 37] = 92; page.gray[32 * W + 38] = 106; page.gray[32 * W + 39] = 158;
  page.gray[33 * W + 38] = 223; page.gray[33 * W + 39] = 144;   // the tip, two rows
  const { objects, mask } = E.detectObjects(page);
  assert.strictEqual(objects.filter(o => o.type === 'box').length, 1, 'one box, not two slices');
  const o = objects.find(o => o.type === 'box');
  assert.deepStrictEqual([o.y0, o.y1, o.x0, o.x1], [19, 38, 40, 100]);
  for (let y = 20; y < 37; y++)
    assert.ok(mask[y * W + 39], `AA edge (39,${y}) must be padded`);
  assert.strictEqual(mask[32 * W + 38], 0);           // the tip itself stays readable
});

test('detectObjects: stacked boxes of different widths keep the wider protrusion', () => {
  // The column profile clips only what is dark on fewer than 8 rows; a wider
  // box under a narrower one is dark on all of its own rows and must still
  // come out of the segmentation as its own full-width box.
  const W = 160, page = makePage(W, 80);
  const put = (y0, y1, x0, x1, v) => { for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++) page.gray[y * W + x] = v; };
  put(20, 38, 40, 100, 0);                            // upper, narrow
  put(38, 56, 40, 140, 0);                            // lower, wider
  const { objects, mask } = E.detectObjects(page);
  const boxes = objects.filter(o => o.type === 'box').sort((a, b) => a.y0 - b.y0);
  assert.strictEqual(boxes.length, 2);
  assert.deepStrictEqual([boxes[0].y0, boxes[0].y1, boxes[0].x0, boxes[0].x1], [20, 38, 40, 100]);
  assert.deepStrictEqual([boxes[1].y0, boxes[1].y1, boxes[1].x0, boxes[1].x1], [38, 56, 40, 140]);
  assert.ok(mask[45 * W + 120], 'the protrusion is masked');
  assert.strictEqual(mask[25 * W + 120], 0);
});

test("scanLine: the pieces an underline leaves at a descender are the rule's own, not a □", () => {
  // "ABC" on an underline that a descender broke at x 27–31: the 17-px
  // piece before the break is ink no glyph explains — with the rules known
  // it is absorbed and the line stays clean
  // the set needs a descender so the scan window reaches the underline row
  const set = makeSet('synth', [...abcSet().byPhy.get(0), makeGlyph('p', ['#..', '#..', '##.', '#..', '#..', '#..'], { dy: -3, adv: 4 })]);
  const page = makePage(140, 30);
  drawWord(page, set, 'ABC', [10, 16, 22], 20);
  for (let x = 10; x < 27; x++) page.gray[22 * 140 + x] = 0;
  page.gray[22 * 140 + 27] = 181; page.gray[22 * 140 + 28] = 238; page.gray[22 * 140 + 29] = 0;
  page.gray[22 * 140 + 30] = 195; page.gray[22 * 140 + 31] = 211;
  for (let x = 32; x < 120; x++) page.gray[22 * 140 + x] = 0;
  const det = E.detectObjects(page);
  const rules = det.objects.filter(o => o.type === 'rule');
  assert.ok(rules.length >= 1 && rules[0].x0 >= 32, 'the long piece is a rule, the short one is not');
  const bare = E.scanLine(page, det.mask, set, 0, 20, 0, 140);
  assert.ok(bare.fails.length >= 1, 'without the rules the piece is a fail');
  const L = E.scanLine(page, det.mask, set, 0, 20, 0, 140, Infinity, Infinity, 0, null, null, null, null, null, { rules });
  assert.deepStrictEqual(L.glyphs.map(g => g.ch), ['A', 'B', 'C']);
  assert.strictEqual(L.fails.length, 0);
  assert.strictEqual(L.residual, 0);
});

test("scanLine: a rule's pieces on a page that cannot hold their byte are retired, not spun on", () => {
  // The same broken underline, on a palettized page whose palette has no 0:
  // the absorbed byte is never accepted, so only an explicit retire takes the
  // piece's columns off the books. The rule branch forgot the ones past
  // col+2, and the scan came back to them for good (EFTA00039989 p4: any set,
  // one probe, no end — a worker's whole heap in flood-cache steps). A scan
  // that returns at all is the test; node:test has no clock for one that does not.
  const set = makeSet('synth', [...abcSet().byPhy.get(0), makeGlyph('p', ['#..', '#..', '##.', '#..', '#..', '#..'], { dy: -3, adv: 4 })]);
  const page = makePage(140, 30);
  for (let x = 10; x < 27; x++) page.gray[22 * 140 + x] = 0;
  for (let x = 32; x < 120; x++) page.gray[22 * 140 + x] = 0;
  const det = E.detectObjects(page);
  const rules = det.objects.filter(o => o.type === 'rule');
  const Q = new Uint8Array(256).map((_, v) => (v < 8 ? 8 : v));          // no entry below 8: a 0 on the page is nobody's fixpoint
  const L = E.scanLine(page, det.mask, set, 0, 20, 0, 140, Infinity, Infinity, 0, Q, null, null, null, null, { rules });
  assert.strictEqual(L.glyphs.length, 0);
  assert.strictEqual(L.fails.length, 0, "the piece is the rule's own: absorbed, no □");
});

test("scanLine: a dot resting on an underline is read — a byte that sits in the rule's pad as on white paper is evidence", () => {
  // "AB.C" underlined as a browser underlines a link: the rule one row under
  // the glyphs' feet. Letters are rows 15–19, the dot rows 17–19, the rule row
  // 20, its ±2 pad rows 18–19 and 21–22: the letters keep three open rows of
  // five, the dot ONE of three — 2 open pixels of 6, as the real one has 2 of
  // 9. Masked cells were no evidence either way, so the dot had too little
  // and was refused: every underlined "gmail.com" of the corpus lost its dot
  // to this, and the line its certificate.
  const dot = makeGlyph('.', ['##', '##', '##'], { dy: -3, adv: 4 });
  const set = makeSet('synth', [...abcSet().byPhy.get(0), dot]);
  const draw = () => {
    const page = makePage(140, 30);
    drawWord(page, set, 'AB', [10, 16], 20);
    drawGlyph(page, dot, 22, 20);
    drawWord(page, set, 'C', [26], 20);
    for (let x = 6; x < 70; x++) page.gray[20 * 140 + x] = 0;
    return page;
  };
  const read = page => {
    const det = E.detectObjects(page);
    const rules = det.objects.filter(o => o.type === 'rule');
    assert.deepStrictEqual([rules[0].y0, rules[0].y1], [20, 21]);
    assert.ok(det.mask[19 * 140 + 22] && det.mask[18 * 140 + 22] && !det.mask[17 * 140 + 22], "rows 18–19 are the rule's pad, 17 is open");
    return E.scanLine(page, det.mask, set, 0, 20, 0, 140, Infinity, Infinity, 0, null, null, null, null, null, { rules });
  };
  const L = read(draw());
  assert.deepStrictEqual(L.glyphs.map(g => g.ch), ['A', 'B', '.', 'C']);
  assert.strictEqual(L.fails.length, 0);
  // a pad byte that is NOT the glyph's is what it always was — don't-care, no
  // evidence: the composite zone over a real underline costs nothing new
  const off = draw();
  for (const y of [18, 19]) for (const x of [22, 23]) off.gray[y * 140 + x] -= 3;      // every pad pixel of the dot a composite's worth off
  const L2 = read(off);
  assert.ok(!L2.glyphs.some(g => g.ch === '.'), 'too little evidence again: refused, as before');
  assert.deepStrictEqual(L2.glyphs.map(g => g.ch), ['A', 'B', 'C']);
});

// AN UNDERLINE IS A RECTANGLE OF ONE SHADE (2026-12-30): what is lighter than it, past its soft end or in a gap of it, is
// not its own. The helper reads a page's one line through detectObjects, as readPage hands it to scanLine.
const linkSet = () => makeSet('synth', [...abcSet().byPhy.get(0),
  makeGlyph('.', ['##', '##'], { dy: -2, adv: 4 }), makeGlyph(',', ['##', '##', '.+', '+.'], { dy: -2, adv: 4 }),
  makeGlyph('_', ['########', '++++++++'], { dy: 2, adv: 8 })]);
const readLine = (page, set, B) => {
  const det = E.detectObjects(page), touches = o => det.objects.some(b => b.type === 'box' && o.y1 >= b.y0 && o.y0 <= b.y1 && Math.min(o.x1, b.x1) > Math.max(o.x0, b.x0));
  const L = E.scanLine(page, det.mask, set, 0, B, 0, page.w, Infinity, Infinity, 0, null, null, null, null, null, { rules: det.objects.filter(o => o.type === 'rule' && !touches(o)) });
  return { text: L.glyphs.map(g => g.ch).join(''), certified: !L.fails.length && !L.residual, L, det };
};
const underline = (page, y, x0, x1, v = 0) => page.gray.fill(v, y * page.w + x0, y * page.w + x1);

test('a comma one white pixel behind an underline is read: its foot is not the rule\'s', () => {
  // the comma's foot (row 21, 126) stands one pixel behind the link's end, and the run of dark pixels went on into it
  for (const [ch, off] of [[',', 0], [',', 1], ['.', 0]]) {
    const set = linkSet(), glyph = set.byPhy.get(0).find(g => g.ch === ch), page = makePage(120, 30);
    drawWord(page, set, 'AB', [50, 56], 20); underline(page, 21, 6, 62); page.gray[21 * 120 + 62 - off] = off ? 90 : 255;
    drawGlyph(page, glyph, 63, 20); drawWord(page, set, 'C', [72], 20);
    const { text, certified, det } = readLine(page, set, 20);
    assert.deepStrictEqual([text, certified], [`AB${ch}C`, true], `${ch} ${off}`);
    if (ch === ',') assert.ok(!det.mask[21 * 120 + 63] && det.mask[21 * 120 + 50], 'the foot is open, the rule is masked');
  }
});

test('the tail of a comma in a gap of the underline is no pad: never a full stop', () => {
  // An underlined address: the underline leaves a gap for the comma, and the bars of the next lines, fused with it, had made one object
  // across the gap. What the comma shows under the baseline was masked, and its upper half certified as `.` (EFTA00880826 p1)
  const set = linkSet(), page = makePage(160, 60), at = (x, y) => y * 160 + x;
  drawWord(page, set, 'AB', [50, 56], 20); drawGlyph(page, set.byPhy.get(0).find(g => g.ch === ','), 63, 20); drawWord(page, set, 'C', [70], 20);
  underline(page, 21, 6, 61); underline(page, 21, 67, 130);
  for (let y = 22; y < 40; y++) page.gray.fill(0, at(74, y), at(140, y));
  for (let y = 40; y < 56; y++) page.gray.fill(0, at(40, y), at(140, y));
  const { text, certified, det } = readLine(page, set, 20);
  assert.ok(det.objects.some(o => o.y0 === 21 && o.x0 < 63 && o.x1 > 70), 'one object lies across the gap');
  assert.deepStrictEqual([text, certified], ['AB,C', true]);
  // with a tail that is no comma's the line is open, whatever it reads
  page.gray[at(64, 20)] = 60;
  assert.strictEqual(readLine(page, set, 20).certified, false);
});

test('the line between two cells of a table that stands on a rule is no ink the rule hides', () => {
  // The rule under a row of a table runs on under a bar in the last cell. Away from the bar its pad is evidence, and the feet of the lines between the
  // cells lay there: a right line lost its certificate (EFTA00173953 p25). A stub that begins in the pad has nothing over it, and counts
  const draw = top => {
    const set = linkSet(), page = makePage(200, 44); drawWord(page, set, 'ABC', [20, 26, 32], 26);
    for (const y of [10, 28]) underline(page, y, 6, 180, 100); for (const x of [6, 60, 100]) for (let y = top; y < 28; y++) page.gray[y * 200 + x] = 152;
    for (let y = 12; y < 28; y++) page.gray.fill(0, y * 200 + 140, y * 200 + 178);
    return readLine(page, set, 26);
  };
  const { text, L, det } = draw(11);
  assert.ok(det.mask[27 * 200 + 60] === 4 && det.objects.some(o => o.type === 'box' && o.y1 === 29), 'the feet lie in the pad of a rule that touches a bar');
  assert.deepStrictEqual([text, L.residual], ['ABC', 0]);
  assert.strictEqual(draw(26).L.residual > 0, true);
});

test('an underscore under a link\'s underline is read where every pixel of it shows', () => {
  const draw = change => {
    const set = linkSet(), page = makePage(160, 30), us = set.byPhy.get(0).find(g => g.ch === '_');
    drawWord(page, set, 'AB', [10, 16], 20); drawGlyph(page, us, 22, 20); drawGlyph(page, us, 30, 20); drawWord(page, set, 'C', [40], 20);
    underline(page, 21, 6, 60); change?.(page);
    return readLine(page, set, 20);
  };
  const got = draw();
  assert.ok(got.det.mask[22 * 160 + 25] === 4 && got.det.mask[23 * 160 + 25] === 4, 'the strokes lie in the pad');
  assert.deepStrictEqual([got.text, got.certified], ['AB__C', true]);
  // one pixel of the second that is not its own: the line is open
  const off = draw(p => { p.gray[23 * 160 + 33] = 20; });
  assert.strictEqual(off.certified, false);
});

test('a piece of an underline between two descenders costs no sign over it, and its soft end no certificate', () => {
  // Between the `j` and the `g` of one link a piece of 33 px touches the letters' feet, too short for a rule of its own. It was one blot
  // with the full stop behind, whose first columns went with it (EFTA00711323). And the soft end of a piece that stands in a
  // letter's first column, on no pixel of the letter, was counted as ink nobody explains (EFTA00649311 p3)
  const tail = makeGlyph('j', ['.#', '.#', '.#', '.#', '.#', '.#', '+#', '#.'], { dy: -5, adv: 4 }), set = makeSet('synth', [...linkSet().byPhy.get(0), tail]);
  const draw = change => {
    const page = makePage(200, 34), j = [60, 96];
    drawWord(page, set, 'AB', [40, 46], 20); for (const x of j) drawGlyph(page, tail, x, 20);
    drawWord(page, set, 'ABAB', [66, 72, 80, 86], 20); drawGlyph(page, set.byPhy.get(0).find(g => g.ch === '.'), 77, 20); drawWord(page, set, 'C', [102], 20);
    underline(page, 20, 6, 58); underline(page, 20, 64, 94); underline(page, 20, 100, 150);
    page.gray[20 * 200 + 96] = 180;                                      // the next piece's first pixel, in the column of the second `j`'s tail
    change?.(page);
    return readLine(page, set, 20);
  };
  const { text, certified, det } = draw();
  assert.strictEqual(det.objects.length, 2, 'the piece is no rule of its own');
  assert.deepStrictEqual([text, certified], ['ABjAB.ABjC', true]);
  assert.strictEqual(draw(p => { p.gray[16 * 200 + 96] = 180; }).certified, false, 'the same pixel off the rule\'s row is ink');
});

test("scanLine: a sliver of underline left against a descender is the rule's own once the descender is read", () => {
  // A browser breaks a link's underline around every descender. Between two
  // breaks — '@' and 'g' of "…@gmail.com" — a sliver survives: one pixel at
  // 3 % on the rule's row, touching the 'g'. At fail time its component IS the
  // unread 'g' (tall: not a rule's piece), so it was recorded; judged again
  // when the line is done, its survivors are the sliver alone.
  const g = makeGlyph('g', ['.###.', '#...#', '#...#', '.####', '....#', '#...#', '.###.'], { dy: -4, adv: 6 });
  const set = makeSet('synth', [...abcSet().byPhy.get(0), g]);
  const page = makePage(160, 30), W = 160, B = 20, R = B + 1, pen = 60;          // the rule one row under the baseline
  drawWord(page, set, 'AB', [10, 16], B);
  drawGlyph(page, g, pen, B);
  drawWord(page, set, 'C', [70], B);
  for (let x = 6; x < pen - 3; x++) page.gray[R * W + x] = 0;                     // the underline, broken around the 'g'…
  for (let x = pen + 8; x < 140; x++) page.gray[R * W + x] = 0;
  page.gray[R * W + pen - 1] = 247;                                               // …and the sliver, touching its descender
  const det = E.detectObjects(page);
  const rules = det.objects.filter(o => o.type === 'rule');
  assert.strictEqual(rules.length, 2, 'two pieces of one underline');
  const L = E.scanLine(page, det.mask, set, 0, B, 0, W, Infinity, Infinity, 0, null, new Uint8Array(W * 30), null, null, null, { rules });
  assert.deepStrictEqual(L.glyphs.map(x => x.ch), ['A', 'B', 'g', 'C']);
  assert.strictEqual(L.fails.length, 0, "the sliver is the underline's, not a □");
  // the same pixel with no rule on its rows is ink nobody explains
  const bare = E.scanLine(page, det.mask, set, 0, B, 0, W, Infinity, Infinity, 0, null, new Uint8Array(W * 30), null, null, null, { rules: [] });
  assert.strictEqual(bare.fails.length, 1);
});

test("detectObjects: the neutral residue of a whitened emblem is a graphic's, not a □", () => {
  // An agency seal is a disc of colours no pen explains — colourInk whitens
  // them — with black parts inside (an eagle, the ring's lettering) that
  // survive as components no set can read: one seal cost a 69-page memo
  // 2,700 of its 5,598 □ (2026-09-23). A big component whose padded bbox is
  // ≥ 15 % whitened colour is the emblem's own and is masked; the black word
  // beside it, on white paper, keeps every pixel and reads clean.
  const set = abcSet(), w = 160, h = 60;
  const gray = new Uint8Array(w * h).fill(255), page0 = { w, h, gray };
  drawWord(page0, set, 'ABC', [100, 106, 112], 40);
  const rgb = new Uint8Array(w * h * 3);
  for (let i = 0; i < w * h; i++) rgb[3 * i] = rgb[3 * i + 1] = rgb[3 * i + 2] = gray[i];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {                     // the seal: noise colours in a disc
    const dx = x - 40, dy = y - 30; if (dx * dx + dy * dy > 20 * 20) continue;
    const i = y * w + x; rgb[3 * i] = (x * 37) & 255; rgb[3 * i + 1] = (y * 91) & 255; rgb[3 * i + 2] = ((x + y) * 53) & 255;
  }
  for (let y = 26; y < 34; y++) for (let x = 36; x < 44; x++) { const i = y * w + x; rgb[3 * i] = rgb[3 * i + 1] = rgb[3 * i + 2] = 0; }   // its black eagle
  const c = E.colourInk(w, h, rgb, 3);
  assert.ok(c.removed > 500 && c.whitened, 'the noise is whitened');
  const page = { w, h, gray: c.gray, converted: c.convertedN ? c.converted : null, bandLo: c.bandLo, bandHi: c.bandHi, whitened: c.whitened };
  const det = E.detectObjects(page);
  assert.ok(det.mask[30 * w + 40], 'the eagle is masked');
  for (const g of set.byPhy.get(0)) for (let k = 0; k < g.inkC.length; k++) assert.strictEqual(det.mask[(40 + g.dy + g.inkR[k]) * w + 100 + g.dx + g.inkC[k]], 0, 'the word is not');
  assert.strictEqual(E.findBands(page, det.mask).length, 1, 'one band: the text line; the eagle makes none');
  const L = E.scanLine(page, det.mask, set, 0, 40, 0, w);
  assert.deepStrictEqual(L.glyphs.map(g => g.ch), ['A', 'B', 'C']);
  assert.strictEqual(L.fails.length, 0);
  // without the whitened map (a cached gray page) the eagle is what it was: ink nobody reads
  const det0 = E.detectObjects({ ...page, whitened: null });
  assert.strictEqual(det0.mask[30 * w + 40], 0);
  assert.strictEqual(E.findBands(page, det0.mask).length, 2);
});

// ---- colourInk (LAWS §9) ----
test('an indexed primary ramp can start at a bin center, a solid colored pen stays as measured', () => {
  const rgba = new Uint8Array(16 * 8 * 4);
  for (let i = 0; i < 128; i++) {
    const v = 5 + 5 * (i >> 4);
    rgba.set([255, v, v, 255], 4 * i);
  }
  const ramp = E.colourInk(16, 8, rgba, 4, true);
  assert.deepEqual(ramp.pens[0].slice(0, 3), [255, 0, 0]);
  assert.deepEqual([ramp.bandLo[0], ramp.bandHi[0]], [0, 7]);
  assert.deepEqual(E.colourInk(16, 8, rgba, 4).pens[0].slice(0, 3), [255, 5, 5]);
  assert.deepEqual(E.colourInk(16, 1, rgba, 4, true).pens[0].slice(0, 3), [255, 5, 5]);
});

test('a pale neutral palette sample uses a color band only against that ink', () => {
  const w = 24, h = 10, rgba = new Uint8Array(w * h * 4).fill(255);
  for (let y = 1; y <= 8; y++) for (let x = 1; x <= 16; x++)
    rgba.set([255, y * 5, y * 5], 4 * (w * y + x));
  rgba.set([255, 247, 247], 4 * (w + 16));
  for (const x of [17, 20]) rgba.set([253, 253, 253], 4 * (w + x));
  const c = E.colourInk(w, h, rgba, 4, true);
  assert.equal(c.converted[w + 17], 1);
  assert.ok(c.bandLo[w + 17] <= 252 && c.bandHi[w + 17] >= 252);
  assert.equal(c.converted[w + 20], 0, 'the same gray, away from color');
});

test('neutral palette entries do not narrow the range of a pixel that carries colour', () => {
  // a blue link's palest edge, 253,254,254, beside a neutral 254,254,254: the
  // neutrals once took its outer bytes, and one pale pixel cost the letter
  const w = 24, h = 10, rgba = new Uint8Array(w * h * 4).fill(255);
  for (let y = 1; y <= 8; y++) for (let x = 1; x <= 16; x++) rgba.set([0, 0, 237], 4 * (w * y + x));
  rgba.set([253, 254, 254], 4 * (w + 17));
  rgba.set([254, 254, 254], 4 * (w * 2 + 17));
  const c = E.colourInk(w, h, rgba, 4, true), plain = E.colourInk(w, h, rgba, 4), i = w + 17;
  assert.equal(c.converted[i], 1);
  assert.ok(c.bandLo[i] <= 253 && c.bandHi[i] === 255, `${c.bandLo[i]}-${c.bandHi[i]}`);
  assert.deepEqual([c.bandLo[i], c.bandHi[i]], [plain.bandLo[i], plain.bandHi[i]]);
});

test('indexed page: black ink stored as a tinted palette entry keeps its pixels, the seal beside it goes', () => {
  // the palette of a page with a seal: gray 42 is there only as (39,45,42)
  const w = 60, h = 30, at = (x, y) => y * w + x;
  const rgba = new Uint8Array(w * h * 4).fill(255);
  for (let y = 8; y < 20; y++) { rgba.set([0, 0, 0], 4 * at(40, y)); rgba.set([39, 45, 42], 4 * at(41, y)); }   // a stem and its soft side
  for (let y = 5; y < 25; y++) for (let x = 5; x < 25; x++) rgba.set([200, 30 + 4 * (x % 9), 90 + 5 * (y % 7)], 4 * at(x, y));
  const c = E.colourInk(w, h, rgba, 4, true);
  for (let y = 8; y < 20; y++) { assert.equal(c.gray[at(41, y)], 42); assert.equal(c.whitened[at(41, y)], 0); }
  assert.equal(c.gray[at(15, 15)], 255);
  // on a page that never had a palette the same colour is a tint of its own
  assert.equal(E.colourInk(w, h, rgba, 4, false).gray[at(41, 12)], 255);
});

test('an indexed emblem masks isolated neutral flecks inside it and preserves nearby lettering', () => {
  const w = 120, h = 60, raw = makePage(w, h), set = abcSet();
  drawWord(raw, set, 'ABC', [55, 61, 67], 30);
  const rgba = new Uint8Array(w * h * 4).fill(255);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, v = raw.gray[i];
    if (x >= 10 && x < 50 && y >= 10 && y < 50 && (Math.abs(x - 30) > 4 || Math.abs(y - 30) > 4))
      rgba.set([255, 180 + x % 20, 200], 4 * i);
    else rgba.set([v, v, v], 4 * i);
  }
  const fleck = 30 * w + 30;
  rgba.set([0, 0, 0, 255, 0, 0, 0, 255], 4 * fleck);
  const page = Blind.whitenColored(raw, rgba);
  assert.equal(page.graphics.length, 1);
  const { mask } = E.detectObjects(page);
  assert.ok(mask[fleck]);
  const line = E.scanLine(page, mask, set, 0, 30, 0, w);
  assert.equal(line.glyphs.map(g => g.ch).join(''), 'ABC');
  assert.equal(line.fails.length, 0);
});

// A coloured pen composites over white per channel, page_c = (65280 −
// (255 − C_c)·e) >> 8 — so a blue word is the black word seen through the
// pen. Draw "ABC" in blue and in black by that law, and a three-colour blob
// that is nobody's ramp.
function colourPage() {
  const W = 90, H = 30, rgb = new Uint8Array(W * H * 3).fill(255);
  const set = abcSet(), byCh = new Map(set.byPhy.get(0).map(g => [g.ch, g]));
  const draw = (ch, pen, C) => {
    const g = byCh.get(ch);
    for (let k = 0; k < g.inkC.length; k++) {
      const x = pen + g.dx + g.inkC[k], y = 16 + g.dy + g.inkR[k], a = g.inkA[k], e = a + (a >> 7);
      for (let c = 0; c < 3; c++) rgb[(y * W + x) * 3 + c] = (65280 - (255 - C[c]) * e) >> 8;
    }
  };
  byCh.set('M', makeGlyph('M', ['+~+', '#+#', '~#~', '+.+'], { dy: -5, adv: 4 }));   // anti-aliased pixels too
  [...'ABCM'].forEach((ch, i) => draw(ch, 4 + 6 * i, [31, 73, 124]));     // blue
  [...'ABCM'].forEach((ch, i) => draw(ch, 30 + 6 * i, [0, 0, 0]));        // black twin
  for (let y = 4; y < 20; y++) for (let x = 60; x < 84; x++) {          // the blob
    const C = [[200, 30, 30], [30, 200, 30], [30, 30, 200]][(x + y) % 3];
    for (let c = 0; c < 3; c++) rgb[(y * W + x) * 3 + c] = C[c];
  }
  // the pen's whole ramp, so the page's own colours are dense along it — the
  // evidence a real anti-aliased page carries and a 3-level synthetic one
  // does not (colourInk reads the palette off the page, LAWS §9)
  for (let e = 0; e <= 256; e++) {
    const x = 4 + (e & 63), y = 24 + (e >> 6);
    for (let c = 0; c < 3; c++) rgb[(y * W + x) * 3 + c] = (65280 - (255 - [31, 73, 124][c]) * e) >> 8;
  }
  return { W, H, rgb };
}

test('colourInk: a blue word becomes its black twin byte for byte, flagged as converted', () => {
  const { W, H, rgb } = colourPage();
  const c = E.colourInk(W, H, rgb, 3);
  assert.ok(c.pens.some(p => p[0] === 31 && p[1] === 73 && p[2] === 124), 'the blue pen is found: ' + JSON.stringify(c.pens));
  let compared = 0;
  for (let y = 0; y < 22; y++) for (let x = 0; x < 26; x++) {
    const blue = c.gray[y * W + x], black = c.gray[y * W + x + 26];
    if (black !== 255 || blue !== 255) { assert.strictEqual(blue, black, `(${x},${y})`); compared++; }
    if (blue !== 255) assert.strictEqual(c.converted[y * W + x], 1);
  }
  assert.ok(compared >= 38, 'compared ' + compared);   // 12 + 10 + 7 + 10 ink pixels
  assert.strictEqual(c.converted[16 * W + 30], 0, 'black ink is not "converted"');
  // the palette map of a page leaves converted bytes out of the available set,
  // and snapConverted puts them into that space once
  const page = { w: W, h: H, gray: Uint8Array.from(c.gray), converted: c.converted };
  page.gray[12 * W + 4] = 7;                                // a converted pixel, a byte no neutral pixel holds
  const Q = E.quantMap(page);
  assert.notStrictEqual(Q[7], 7, 'a converted-only byte is not "available"');
  E.snapConverted(page, Q);
  assert.strictEqual(page.gray[12 * W + 4], Q[7]);
  assert.ok(page._snapped, 'snapped once');
});

test("colourInk: a multicolour blob is nobody's ramp and is whitened, neutral ink untouched", () => {
  const { W, H, rgb } = colourPage();
  const c = E.colourInk(W, H, rgb, 3);
  for (let y = 4; y < 20; y++) for (let x = 60; x < 84; x++) assert.strictEqual(c.gray[y * W + x], 255);
  assert.ok(c.removed >= 16 * 24, 'removed ' + c.removed);
  assert.ok(c.convertedN > 0 && c.convertedN < 400, 'converted ' + c.convertedN);   // the word + the ramp strip
});

// A pen is a colour that shows fully covered 12 times (20 until 2026-10-11:
// a short light-blue word, 18 such pixels, was whitened from its certified
// line), and colour no pen explains but shaped like text — a dark core — is
// LOST INK the reader must not certify over (page.lost).
test('colourInk: a colour fully covered 16 times is a pen; a text-shaped blob no pen fits is lost ink', () => {
  const W = 40, H = 20, rgb = new Uint8Array(W * H * 3).fill(255);
  for (let y = 4; y < 8; y++) for (let x = 4; x < 8; x++) rgb.set([46, 116, 181], (y * W + x) * 3);   // 16 px of one pen
  const c = E.colourInk(W, H, rgb, 3);
  assert.ok(c.pens.some(p => p[0] === 46 && p[1] === 116 && p[2] === 181), JSON.stringify(c.pens));
  assert.strictEqual(c.convertedN, 16);
  assert.strictEqual(c.removed, 0);
  assert.strictEqual(c.lost, null);
  const { W: W2, H: H2, rgb: rgb2 } = colourPage();
  const b = E.colourInk(W2, H2, rgb2, 3);
  assert.strictEqual(b.lost[10 * W2 + 70], 1, "the blob's dark core is lost ink");
  assert.strictEqual(b.lost[12 * W2 + 4] ?? 0, 0, 'the converted blue word is not');
});

// A page the producer QUANTIZED after compositing: the same blue word, with
// every channel snapped to a multiple of 16. Several coverages then share one
// colour, so a single recovered byte is a guess and the band is the answer.
function quantColourPage() {
  const { W, H, rgb } = colourPage();
  const out = Uint8Array.from(rgb, v => Math.min(255, Math.round(v / 32) * 32));
  return { W, H, rgb: out };
}

test('colourInk: a quantized colour ramp yields a BAND that holds the true byte', () => {
  const plain = colourPage(), quant = quantColourPage();
  const a = E.colourInk(plain.W, plain.H, plain.rgb, 3);
  const b = E.colourInk(quant.W, quant.H, quant.rgb, 3);
  let widened = 0, holds = 0, ink = 0;
  for (let i = 0; i < quant.W * quant.H; i++) {
    if (!b.converted[i] || !a.converted[i]) continue;
    ink++;
    assert.ok(b.bandLo[i] <= b.bandHi[i], 'a band is an interval');
    if (b.bandHi[i] - b.bandLo[i] > 0) widened++;
    // the byte the UNquantized page gives is the truth; the band must hold it
    if (a.gray[i] >= b.bandLo[i] && a.gray[i] <= b.bandHi[i]) holds++;
  }
  assert.ok(ink >= 20, 'ink ' + ink);
  assert.strictEqual(holds, ink, 'every true byte is inside its band');
  assert.ok(widened >= ink / 2, 'quantization widens most bands: ' + widened + '/' + ink);
  // …and where the page's own colours ARE the ramp, the band is one byte:
  // the width is the evidence the producer destroyed, nothing else
  let tight = 0, n = 0;
  for (let i = 0; i < plain.W * plain.H; i++)
    if (a.converted[i]) { n++; if (a.bandLo[i] === a.bandHi[i]) tight++; }
  assert.ok(tight >= 0.9 * n, 'dense ramp, no slack: ' + tight + '/' + n);
});

test('scanLine: a quantized blue word reads byte-exactly through the band', () => {
  const { W, H, rgb } = quantColourPage();
  const c = E.colourInk(W, H, rgb, 3);
  const page = { w: W, h: H, gray: c.gray, converted: c.converted, bandLo: c.bandLo, bandHi: c.bandHi };
  const L = E.scanLine(page, zeroMask(page), abcSet(), 0, 16, 0, 26);
  assert.deepStrictEqual(L.glyphs.map(g => [g.ch, g.pen]), [['A', 4], ['B', 10], ['C', 16]]);
  assert.strictEqual(L.fails.length, 0);
  assert.strictEqual(L.residual, 0);
  // The control for "the band is what makes it exact" cannot live in a
  // fixture: this font has three ink levels, far enough apart that the
  // best-fit byte survives even coarse quantization. On a real page the ramp
  // is dense and it does not — that control is the gate, where the band took
  // the email document's links from 37 unread clusters to 14 and added 137
  // glyphs (fixtures/gate-ref/README.md).
});

test('colourInk: a dot beside converted text is that text, not noise', () => {
  // an 'i' dot is 1–2 dark pixels — under the dark-core rule — and was
  // whitened while its own word was read ("visacentral.com" came back
  // "v sacentral com" on the email gate document)
  const { W, H, rgb } = colourPage();
  const C = [31, 73, 124], pen = e => (65280 - (255 - C[0]) * e) >> 8;
  const put = (x, y, e) => { const o = (y * W + x) * 3;
    rgb[o] = (65280 - (255 - C[0]) * e) >> 8; rgb[o + 1] = (65280 - (255 - C[1]) * e) >> 8; rgb[o + 2] = (65280 - (255 - C[2]) * e) >> 8; };
  put(8, 8, 256); put(9, 8, 200); put(8, 9, 190);      // a dot two rows above the word
  const c = E.colourInk(W, H, rgb, 3);
  assert.strictEqual(c.converted[8 * W + 8], 1, 'the dot is read as ink');
  assert.strictEqual(c.gray[8 * W + 8], 0, 'at its own coverage');
  assert.ok(c.bandLo[8 * W + 8] <= 0 && c.bandHi[8 * W + 8] >= 0);
  // a speck of a colour no pen explains stays whitened
  const o2 = (8 * W + 12) * 3; rgb[o2] = 200; rgb[o2 + 1] = 40; rgb[o2 + 2] = 40;
  const c2 = E.colourInk(W, H, rgb, 3);
  assert.strictEqual(c2.converted[8 * W + 12], 0, 'a colour no pen explains stays out');
  assert.strictEqual(c2.gray[8 * W + 12], 255);
});

test('colourInk: an all-neutral page is returned as its gray, nothing converted or removed', () => {
  const W = 20, H = 10, rgb = new Uint8Array(W * H * 3).fill(255);
  for (let x = 2; x < 12; x++) for (let c = 0; c < 3; c++) rgb[(5 * W + x) * 3 + c] = 40;
  const c = E.colourInk(W, H, rgb, 3);
  assert.strictEqual(c.gray[5 * W + 5], 40);
  assert.strictEqual(c.convertedN + c.removed, 0);
  assert.deepStrictEqual(c.pens, []);
});

// ---- boxBetween: a redaction box always separates the glyphs on its two sides ----

test('boxBetween: a bar between two pens splits, whatever the advances do; a bar elsewhere does not', () => {
  const B = E.boxBetween;
  // Recto's startup line: opening quote flush against the bar (its advance
  // overlaps the bar by half a pixel), closing quote flush against its end
  const openQ = { pen: 124, adv: 6.53 }, closeQ = { pen: 272.25, adv: 6.53 }, bar = [[128, 274]];
  assert.ok(B(bar, openQ, closeQ), 'quotes on both sides of the bar');
  assert.ok(!B(bar, { pen: 114.75, adv: 4.44 }, openQ), 'the colon and the opening quote are both left of it');
  // a clipped glyph whose advance runs on under the bar, then the word after
  assert.ok(B([[233, 359]], { pen: 232.5, adv: 8.9 }, { pen: 357, adv: 7 }));
  // a right-clipped glyph whose pen sits under the bar's end
  assert.ok(B([[318, 446]], { pen: 307.5, adv: 8 }, { pen: 440, adv: 12 }));
  // two glyphs left of a bar that starts after the second one's pen
  assert.ok(!B([[108, 160]], { pen: 100, adv: 6 }, { pen: 106, adv: 6 }));
  assert.ok(!B([], openQ, closeQ));
  // a left-clipped J whose pen sits within 2 px of the bar: the split comes
  // AFTER it, not before (EFTA00754474 y595: "yscIJ" | bar | "<")
  const I = { pen: 475.5, adv: 7.4 }, J = { pen: 482.25, adv: 7.4 }, lt = { pen: 700, adv: 7.4 };
  assert.ok(!B([[482, 678]], I, J));
  assert.ok(B([[482, 678]], J, lt));
});

// ---- the producer's palette step (LAWS §4: libimagequant) ----
// What 601 prints of one e-mail footer show, in miniature. The rasters here
// are made up; the entries and what comes of them are the corpus's.
const blueInk = e => [(65280 - 255 * e) >> 8, (65280 - 255 * e) >> 8, (65280 - 18 * e) >> 8];   // through the pen 0,0,237
const pack = c => c[0] << 16 | c[1] << 8 | c[2];
const eOf = v => { for (let e = 0; e <= 256; e++) if ((65280 - 255 * e) >> 8 === v) return e; };
// the blues of one document's palette (EFTA00420798), with `keep` for its 205, 208, 213 and 216
const BLUES = [0, 4, 9, 14, 18, 21, 25, 31, 33, 38, 44, 49, 54, 56, 63, 67, 71, 73, 77, 80, 85, 88, 91, 95, 98, 99, 103, 109, 112, 115, 120, 125, 131, 134, 136,
  139, 143, 146, 149, 152, 155, 157, 160, 163, 168, 170, 171, 173, 177, 181, 185, 190, 193, 196, 200, 202, 220, 224, 227, 230, 233, 234, 236, 238, 240, 242, 244, 247, 248, 250, 252, 253];
const bluePalette = keep => [[255, 255, 255], [254, 254, 254], ...[...BLUES, ...keep].map(v => blueInk(eOf(v)))];
function swatches(colours, W = 160) {                   // a page that holds nothing but its palette
  const rgb = new Uint8Array(W * 40 * 3).fill(255);
  colours.forEach((c, i) => rgb.set(c, 3 * ((30 + (i / W | 0)) * W + i % W)));
  return { w: W, h: 40, rgb, gray: new Uint8Array(W * 40) };
}

test('producerPalette: the error of one pixel turns the paper beside it 254, by the entries and the row', () => {
  const dot = [[253, 250], [102, 68], [211, 194]];        // the dot of a Times 12 pt `i`, pen phase ¾
  const left = (keep, y0, at = 120) => {
    const palette = E.pagePalette(swatches(bluePalette(keep))), W = 160, ideal = new Int32Array(W * 40).fill(0xffffff);
    dot.forEach((row, r) => row.forEach((v, c) => { ideal[(18 + r) * W + at + c] = pack(blueInk(eOf(v))); }));
    const out = E.producerPalette(palette, ideal, W, y0);
    return [palette.colours[out[20 * W + at - 1]], palette.colours[out[20 * W + at]]].map(c => c >> 16);
  };
  // 211 between 208 and 213 goes to 213, two too light: noticeable, and handed on to the left
  assert.deepStrictEqual(left([205, 208, 213, 216], 1), [254, 213]);
  assert.deepStrictEqual(left([205, 208, 213, 216], 0), [255, 213], 'on the row that runs the other way it goes right');
  assert.deepStrictEqual(left([205, 208, 211, 216], 1), [255, 211], 'its own entry: nothing is left over');
  assert.deepStrictEqual(left([205, 208, 212, 216], 1), [255, 212], 'one off is not noticeable');
  assert.deepStrictEqual(left([205, 209, 213, 216], 1), [255, 209], 'two too dark: paper gets no lighter than white');
  assert.deepStrictEqual(left([205, 208, 213, 216], 1, 8), [255, 213], 'close to other ink or the margin less is handed on');
});

test('producerPalette: entries are compared in gamma space, and black text passes nothing on', () => {
  const palette = E.pagePalette(swatches([[255, 255, 255], [0, 0, 237], [10, 10, 237], [18, 18, 238], [61, 61, 241], [51, 51, 240]])), W = 60;
  const at = c => { const ideal = new Int32Array(W * 30).fill(0xffffff); ideal[15 * W + 30] = pack(c); return palette.colours[E.producerPalette(palette, ideal, W, 0)[15 * W + 30]]; };
  assert.strictEqual(at([14, 14, 238]), pack([10, 10, 237]));   // by plain distance 18,18,238 (32 against 33)
  assert.strictEqual(at([56, 56, 241]), pack([51, 51, 240]));   // by plain distance 61,61,241 (50 against 51)
  // grays with every other entry missing: one off, everywhere, and still each at its nearest (the darker of two)
  const grays = E.pagePalette(swatches(Array.from({ length: 128 }, (_, i) => [2 * i + 1, 2 * i + 1, 2 * i + 1])));
  const ideal = Int32Array.from({ length: W * 30 }, (_, i) => (i * 2654435761 >>> 24) * 0x010101);
  const out = E.producerPalette(grays, ideal, W, 0);
  for (let i = 0; i < ideal.length; i++) { const v = ideal[i] & 255; assert.strictEqual(grays.colours[out[i]] & 255, v & 1 ? v : Math.max(1, v - 1)); }
});

test('pagePalette: a page of more than 256 colours, or without paper, has none', () => {
  const rgb = new Uint8Array(300 * 3).fill(255);
  for (let i = 0; i < 257; i++) rgb.set([i & 255, i >> 8, 7], 3 * i);
  assert.strictEqual(E.pagePalette({ w: 300, h: 1, rgb, gray: new Uint8Array(300) }), null);
  assert.strictEqual(E.pagePalette({ w: 4, h: 1, gray: Uint8Array.of(0, 9, 200, 254) }), null);
  // nor one whose colours were taken off and are not at hand: its grays are not all its entries
  const grays = { w: 4, h: 1, gray: Uint8Array.of(0, 9, 200, 255) };
  assert.ok(E.pagePalette({ ...grays }));
  assert.strictEqual(E.pagePalette({ ...grays, whitened: Uint8Array.of(0, 0, 0, 1) }), null);
});

// a blue word and its page after the palette step. `|` has a foot of ideal 211
// whose left neighbour the step turns 254 (see above)
function palettePage(spoil) {
  ALPHA[':'] = 44; ALPHA['x'] = 152; ALPHA['y'] = 186; ALPHA['z'] = 61;
  const set = abcSet(); set.byPhy.get(0).push(makeGlyph('|', ['xy', 'xy', 'xy', 'xy', ':z'], { dy: -5, adv: 6 }));
  const W = 160, colours = bluePalette([205, 208, 213, 216]), page = swatches(colours), palette = E.pagePalette({ ...page });
  const ideal = new Int32Array(W * 40).fill(0xffffff), baseline = 18;               // the foot on row 17, an odd one
  [['|', 100], ['A', 106], ['B', 112], ['C', 118]].forEach(([ch, pen]) => {
    const g = set.byPhy.get(0).find(q => q.ch === ch);
    for (let k = 0; k < g.inkC.length; k++) { const a = g.inkA[k]; ideal[(baseline + g.dy + g.inkR[k]) * W + pen + g.inkC[k]] = pack(blueInk(a + (a >> 7))); }
  });
  const out = E.producerPalette(palette, ideal, W, 0);
  for (let i = 0; i < 24 * W; i++) { const c = palette.colours[out[i]]; page.rgb.set([c >> 16, c >> 8 & 255, c & 255], 3 * i); }
  if (spoil) page.rgb.set([254, 254, 254], 3 * (spoil[1] * W + spoil[0]));
  const c = E.colourInk(W, 40, page.rgb, 3);
  const pg = { w: W, h: 40, gray: c.gray, converted: c.converted, bandLo: c.bandLo, bandHi: c.bandHi, rgb: page.rgb, pens: c.pens, penAt: c.penAt };
  return { set, page: pg, at: (x, y) => page.rgb[3 * (y * W + x)] };
}

// a page's colours the way a browser's canvas hands them to the app
const asCanvas = ({ w, h, rgb }) => {
  const rgba = new Uint8ClampedArray(4 * w * h).fill(255), gray = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) { rgba.set(rgb.subarray(3 * i, 3 * i + 3), 4 * i); gray[i] = (rgb[3 * i] + rgb[3 * i + 1] + rgb[3 * i + 2]) / 3; }
  return Blind.whitenColored({ w, h, gray }, rgba);
};

test('the app hands its page\'s colours over: a moved pixel is proven there too, and named', async () => {
  const { set, page } = palettePage(), own = asCanvas(page);
  assert.deepStrictEqual([...own.rgb], [...page.rgb]);
  assert.ok(own.pens.length && own.penAt && own.pictures.length === 0);
  const read = async pg => (await Blind.readPage(pg, [set], { tol: 0 })).lines.find(L => L.baseline === 18);
  const L = await read(own);
  assert.ok(L.clean, `□ ${L.fails.length}, left ${L.residual}`);
  // the pixel, and the bytes it may stand for: what the page shows and what belongs there
  assert.strictEqual(L.moved.length, L.dithered);
  const [[x, y, lo, hi]] = L.moved;
  assert.deepStrictEqual([x, y, hi], [99, 17, 255]);
  assert.ok(lo <= 254);
  // the same page without its colours
  assert.ok(!(await read({ ...asCanvas(page), rgb: null, pens: null, penAt: null })).clean, 'it stays open');
  // a page of more than 256 colours went through no palette: it carries none along
  const many = Uint8Array.from(page.rgb);
  for (let i = 0; i < 300; i++) many.set([i & 255, 90 + (i >> 8), 200], 3 * (30 * page.w + i));
  assert.strictEqual(asCanvas({ ...page, rgb: many }).rgb, undefined);
});

test('readPage: a pixel the palette step moved is proven by redrawing it, and only then', async () => {
  const { set, page, at } = palettePage();
  assert.strictEqual(at(99, 17), 254, 'the page has the moved pixel');
  const read = async pg => (await E.readPage({ ...pg }, [set], { tol: 0 })).lines.find(L => L.baseline === 18);
  const L = await read(page);
  assert.deepStrictEqual(L.glyphs.map(g => g.ch), ['|', 'A', 'B', 'C']);
  assert.ok(L.clean && L.dithered === 1, `□ ${L.fails.length}, left ${L.residual}, moved ${L.dithered}`);
  // the same page without its colours: the strict scan alone leaves the line open
  const plain = await read({ ...page, rgb: null, pens: null, penAt: null, gray: page.gray });
  assert.ok(!plain.clean);
  // the same pale pixel where the step does not put it is ink nobody explains
  for (const where of [[99, 15], [105, 16], [111, 17]]) {
    const other = palettePage(where);
    const M = (await E.readPage(other.page, [other.set], { tol: 0 })).lines.find(q => q.baseline === 18);
    assert.ok(!M || !M.clean, `a stray pixel at ${where} certified`);
  }
});

test('scanLine: the prefilter asks a coloured pixel for its range, not for the byte in its middle', () => {
  // the stem needs 95; the page's colour stands for 94 to 101 and was recovered as 98
  ALPHA['s'] = 159;
  const set = makeSet('stem', [makeGlyph('|', ['s', 's', 's', 's', 's'], { dy: -5, adv: 4 })]), page = makePage(20, 12);
  assert.strictEqual(set.byPhy.get(0)[0].inkB[0], 95);
  Object.assign(page, { converted: new Uint8Array(240), bandLo: new Uint8Array(240), bandHi: new Uint8Array(240) });
  for (let y = 5; y < 10; y++) { const i = y * 20 + 8; page.gray[i] = 98; page.converted[i] = 1; page.bandLo[i] = 94; page.bandHi[i] = 101; }
  const L = E.scanLine(page, zeroMask(page), set, 0, 10, 0, 20);
  assert.deepStrictEqual(L.glyphs.map(g => g.ch), ['|']);
  assert.strictEqual(L.fails.length + L.residual, 0);
});

test("colourInk: the pale lower bar of a blue `=` stays, a compressed page's halo goes", () => {
  const W = 60, H = 30, rgb = new Uint8Array(W * H * 3).fill(255), put = (x, y, v) => rgb.set(blueInk(eOf(v)), 3 * (y * W + x));
  for (let y = 10; y < 14; y++) for (let x = 5; x < 11; x++) rgb.set([0, 0, 237], 3 * (y * W + x));
  for (let x = 14; x < 23; x++) { put(x, 10, 91); put(x, 12, 164); put(x, 13, 184); }
  for (let x = 28; x < 44; x++) { put(x, 12, x < 32 ? 246 : 250); }                 // pale through and through
  for (let y = 10; y < 14; y++) for (let x = 46; x < 50; x++) rgb.set([0, 0, 237], 3 * (y * W + x));
  const c = E.colourInk(W, H, rgb, 3);
  for (let x = 14; x < 23; x++) assert.deepStrictEqual([c.gray[12 * W + x], c.gray[13 * W + x]], [164, 184]);
  assert.strictEqual(c.gray[12 * W + 35], 255);
  // given back, it is no colour taken off any more: with that mark still on it, the cleanup took the comma of `Jeffrey,` for the rest
  // of a picture and masked it (EFTA00777891 p1, 13 pixels)
  const { mask } = E.detectObjects({ w: W, h: H, gray: c.gray, rgb, converted: c.converted, whitened: c.whitened, lost: c.lost });
  for (let x = 14; x < 23; x++) for (const y of [12, 13]) assert.deepStrictEqual([c.whitened[y * W + x], mask[y * W + x]], [0, 0], `${x},${y}`);
});

// ---- a bar over a link (LAWS §8: colour under a bar's edge) ----
// Black letters, then a bar that hides a blue word, drawn LAST: its right
// column covers by 35 % (165 on paper), its bottom row by 40 % (153), and the
// row above that by 98 %, so blue feet and a blue underline shine through.
function barOverLink({ stray = null } = {}) {
  const W = 120, H = 40, set = abcSet(), rgb = new Uint8Array(W * H * 3).fill(255), page = makePage(W, H), y0 = 10, y1 = 27, x0 = 40, x1 = 80;
  drawWord(page, set, 'AB', [8, 14], 24); drawWord(page, set, 'C', [90], 24);
  for (let i = 0; i < W * H; i++) rgb.fill(page.gray[i], 3 * i, 3 * i + 3);
  const blue = (x, y) => rgb.set([0, 0, 237], 3 * (y * W + x));
  for (let x = 44; x <= x1; x++) blue(x, 20);                                       // the hidden link's underline, and the arm of a letter
  blue(x1, 14); blue(x1, 15);
  for (const x of [50, 51, 52, 60, 61, 70, 71]) { blue(x, y1 - 1); blue(x, y1); }   // descenders reaching the bar's foot
  const under = (x, y, k) => { for (let c = 0; c < 3; c++) { const i = 3 * (y * W + x) + c; rgb[i] = (rgb[i] * k) >> 8; } };
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++)
    under(x, y, y === y1 ? 154 : y === y1 - 1 ? 5 : x === x1 ? 166 : 0);
  under(x1, y1, 166);
  if (stray) for (const [x, y] of stray) rgb.fill(0, 3 * (y * W + x), 3 * (y * W + x) + 3);
  const c = E.colourInk(W, H, rgb, 3);
  return { set, W, page: { w: W, h: H, gray: c.gray, converted: c.convertedN ? c.converted : null, bandLo: c.bandLo, bandHi: c.bandHi, whitened: c.removed ? c.whitened : null, lost: c.lost, rgb, pens: c.pens, penAt: c.penAt } };
}

test('detectObjects: a bar keeps its soft edges where a link shows through them', () => {
  const { page, W } = barOverLink(), { mask } = E.detectObjects(page);
  assert.ok(page.whitened[27 * W + 51] && page.gray[27 * W + 51] === 255, 'the tint of a blue foot is no pen');
  assert.strictEqual(page.gray[26 * W + 51], 1, 'black with a tint stays black: 0,0,4');
  for (let y = 11; y < 26; y++) {
    assert.strictEqual(mask[y * W + 80], 2, `the right column is the bar's, row ${y}`);
    const under = [14, 15, 20].includes(y);
    assert.strictEqual(mask._edge[y * W + 80], under ? 0 : 165, under ? 'a tinted cell is no evidence' : "the bar's own byte");
  }
  for (let x = 41; x < 79; x++) assert.strictEqual(mask[27 * W + x], 2, `the bottom row is the bar's, column ${x}`);
});

test('readPage: a line beside a bar over a link is certified; ink the bar does not explain still is not', async () => {
  const read = async o => { const { set, page } = barOverLink(o); return (await E.readPage(page, [set], { tol: 0 })).lines.find(L => L.baseline === 24); };
  const L = await read();
  assert.deepStrictEqual(L.glyphs.map(g => g.ch), ['A', 'B', 'C']);
  assert.ok(L.clean, `□ ${L.fails.length}, left ${L.residual}`);
  assert.strictEqual(L.frags.length, 0);
  // the end of a letter that reaches out from under the bar is the redacted word's:
  // reported as a fragment, never taken for the bar's edge
  for (const stray of [[[81, 21], [82, 21]], [[81, 21]], [[81, 19], [81, 20], [81, 21], [81, 22], [81, 23]]]) {
    const M = await read({ stray });
    assert.ok(!M || !M.clean || M.frags.length, `ink at ${JSON.stringify(stray)} went without a word`);
  }
  // and a stroke that stands apart from it is unread text
  const M = await read({ stray: [19, 20, 21, 22, 23].map(y => [85, y]) });
  assert.ok(!M || !M.clean);
});

test('scanLine: a glyph under the soft edge of a bar on a palette page is held to the edge the palette hides', () => {
  // The bar leaves 195; the page has no 195 and shows 194, and the glyph's cells
  // come out as 195 has them. One k for all of them: cells that need two are refused.
  const set = makeSet('edge', [makeGlyph('>', ['x..', '~#.', '.+#', '~#.', 'x..'], { dy: -5, adv: 4 })]), W = 40;
  const build = spoil => {
    const page = makePage(W, 30), y0 = 6, y1 = 24, x = 20, base = 18;
    for (let y = y0; y < y1; y++) { for (let k = 5; k < x; k++) page.gray[y * W + k] = 0; page.gray[y * W + x] = 194; }
    const g = set.byPhy.get(0)[0], at = [];
    for (let k = 0; k < g.inkC.length; k++) {
      const i = (base + g.dy + g.inkR[k]) * W + x + g.inkC[k];
      if (g.inkC[k] === 0) { page.gray[i] = (g.inkB[k] * 196) >> 8; at.push(i); } else page.gray[i] = g.inkB[k];
    }
    if (spoil) page.gray[at[0]] += spoil;
    const quant = Uint8Array.from({ length: 256 }, (_, v) => (v === 195 ? 194 : v));
    return { page, quant, det: E.detectObjects(page), base, at, page0: at.map(i => page.gray[i]) };
  };
  const read = ({ page, quant, det, base }, q) => E.scanLine(page, det.mask, set, 0, base, 0, W, Infinity, Infinity, 0, q === undefined ? quant : q);
  const ok = build();
  assert.strictEqual(ok.det.mask._edge[8 * W + 20], 194);
  assert.ok(ok.page0.some((v, k) => v !== (set.byPhy.get(0)[0].inkB[k] * 195) >> 8), 'the shown edge does not give these cells');
  assert.deepStrictEqual(read(ok).glyphs.map(g => g.ch), ['>']);
  assert.deepStrictEqual(read(ok, null).glyphs, [], 'without a palette 194 is 194');
  assert.deepStrictEqual(read(build(-1)).glyphs, [], 'one cell off by one is another edge than the rest');
  // a cell DARKER than the glyph leaves it is somebody else's to darken, as on the
  // open page — on a page with coloured ink elsewhere too, and a lighter one is not
  const colour = o => { Object.assign(o.page, { converted: new Uint8Array(W * 30), bandLo: new Uint8Array(W * 30), bandHi: new Uint8Array(W * 30) }); return o; };
  for (const page of [build(-60), colour(build(-60))]) assert.deepStrictEqual(read(page).glyphs.map(g => g.ch), ['>']);
  for (const page of [build(9), colour(build(9))]) assert.deepStrictEqual(read(page).glyphs, []);
});

test('readPage: the underline of a link that ends at a bar stays an underline, and its last letter is read at the soft edge', async () => {
  // `ABAB████`: blue letters underlined up to the bar, the last one a pixel under its soft edge
  const W = 160, H = 44, set = abcSet(), rgb = new Uint8Array(W * H * 3).fill(255), base = 24;
  set.byPhy.get(0).push(makeGlyph('E', ['#####', '#....', '####.', '#....', '#####'], { dy: -5, adv: 7 }));
  const put = (x, y, e) => { for (let c = 0; c < 3; c++) { const i = 3 * (y * W + x) + c; rgb[i] = (rgb[i] * 256 - (rgb[i] - [0, 0, 237][c]) * e) >> 8; } };
  for (let e = 1; e <= 256; e++) put(2 + e % 128, 38 + 2 * (e >> 7), e);               // the pen's ramp, as a real page has it (LAWS §9)
  const word = [['A', 20], ['B', 26], ['C', 32], ['A', 38], ['B', 44], ['C', 50], ['E', 56]];
  for (const [ch, pen] of word) { const g = set.byPhy.get(0).find(q => q.ch === ch); for (let k = 0; k < g.inkC.length; k++) put(pen + g.inkC[k], base + g.dy + g.inkR[k], g.inkA[k] + (g.inkA[k] >> 7)); }
  const edge = 60;                                       // the bar's soft column: the last one of the last letter
  for (let x = 20; x < 120; x++) for (let c = 0; c < 3; c++) rgb[3 * ((base + 3) * W + x) + c] = [0, 0, 237][c];
  for (let y = 12; y < 32; y++) for (let x = edge; x < 120; x++) for (let c = 0; c < 3; c++) { const i = 3 * (y * W + x) + c; rgb[i] = x === edge ? (rgb[i] * 196) >> 8 : 0; }
  const c = E.colourInk(W, H, rgb, 3);
  const pg = { w: W, h: H, gray: c.gray, converted: c.converted, bandLo: c.bandLo, bandHi: c.bandHi, whitened: c.removed ? c.whitened : null, lost: c.lost, rgb, pens: c.pens, penAt: c.penAt };
  const rule = E.detectObjects(pg).objects.find(o => o.type === 'rule' && o.y0 === base + 3);
  assert.ok(rule && rule.x0 === 20 && rule.x1 >= edge, JSON.stringify(rule));
  const L = (await E.readPage(pg, [set], { tol: 0 })).lines.find(q => q.baseline === base);
  assert.deepStrictEqual(L.glyphs.map(g => g.ch), word.map(q => q[0]));
  assert.ok(L.clean && !L.frags.length, `□ ${L.fails.length}, left ${L.residual}, fragments ${L.frags.length}`);
});

test('detectObjects: a bar covers no paper — what stands between two bars of a row is read, whatever the row below does', async () => {
  // three bars with a letter in each gap, and the next line's bar, which reaches under all of them
  const W = 300, H = 60, set = abcSet(), page = makePage(W, H), fill = (x0, x1, y0, y1) => { for (let y = y0; y < y1; y++) page.gray.fill(0, y * W + x0, y * W + x1); };
  drawWord(page, set, 'AB', [8, 14], 24); drawWord(page, set, 'CA', [100, 166], 24);
  fill(30, 94, 12, 30); fill(110, 162, 12, 30); fill(174, 280, 12, 30); fill(70, 200, 30, 48);
  const { mask, objects } = E.detectObjects(page);
  for (let y = 19; y < 24; y++) for (const x of [96, 97, 98, 99, 100, 104, 164, 165, 168, 171]) assert.strictEqual(mask[y * W + x], 0, `paper at ${x},${y} under a mask: ${JSON.stringify(objects)}`);
  for (const [x, y] of [[31, 20], [92, 20], [111, 20], [160, 20], [175, 20], [278, 20], [72, 40], [198, 40], [100, 40]]) assert.ok(mask[y * W + x], `bar at ${x},${y}`);
  const L = (await E.readPage(page, [set], { tol: 0 })).lines.find(q => q.baseline === 24);
  assert.deepStrictEqual(L.glyphs.map(g => g.ch), ['A', 'B', 'C', 'A']);
  // every bar in one piece on its own row, though a letter bridges a gap for seven rows and the bars of
  // the row below begin a little inside the ones above (a run that only reaches in is another bar's)
  const bridged = makePage(W, H), fill2 = (x0, x1, y0, y1) => { for (let y = y0; y < y1; y++) bridged.gray.fill(0, y * W + x0, y * W + x1); };
  fill2(30, 94, 12, 30); fill2(100, 162, 12, 30); fill2(200, 280, 12, 30); fill2(93, 101, 17, 24); fill2(30, 80, 30, 48); fill2(90, 210, 30, 48);
  const bars = E.detectObjects(bridged).objects.filter(q => q.type === 'box').map(q => [q.x0, q.x1, q.y0, q.y1].join()).sort();
  for (const want of ['30,94,12,30', '100,162,12,30', '200,280,12,30', '30,80,30,48', '90,210,30,48']) assert.ok(bars.includes(want), `${want} in ${bars.join(' ')}`);
  assert.ok(L.clean);
});

test('detectObjects: white lettering on a dark band is no paper between bars — the band stays whole', () => {
  // a footer over the full width, white block letters in its middle
  const W = 300, H = 60, page = makePage(W, H);
  page.gray.fill(0, 28 * W, 56 * W);
  for (let x = 110; x < 190; x += 8) for (let y = 36; y < 48; y++) for (let k = 0; k < 6; k++)
    if (k < 2 || (k < 5 && (y === 36 || y === 41 || y === 47))) page.gray[y * W + x + k] = 255;
  const { objects } = E.detectObjects(page);
  assert.ok(objects.some(o => o.type === 'box' && o.x0 === 0 && o.x1 === W && o.y0 === 28 && o.y1 === 56), JSON.stringify(objects));
});

// bars as rows of runs: [y0, y1, 'x0-x1 x0-x1g'], g = a soft row (100)
function barPage(W, H, rows, dx = 20, dy = 10) {
  const page = makePage(W, H);
  for (const [y0, y1, runs] of rows) for (const run of runs.split(' ')) {
    const [, a, b, g] = /^(\d+)-(\d+)(g?)$/.exec(run);
    for (let y = y0; y < y1; y++) page.gray.fill(g ? 100 : 0, (y + dy) * W + +a + dx, (y + dy) * W + +b + dx);
  }
  return page;
}

test('detectObjects: rows of a cut go to the bars they belong to — a word under a wide bar stays open, the next bar\'s first rows stay covered', () => {
  // EFTA00410043: `" ███ Mary ███"` under a bar over all of it, a quote glued to
  // each bar. The rows of the first letters went to the bar above, and the `"`
  // went with the four rows it shares with its bar.
  const W = 520, H = 60, page = makePage(W, H), ink = [];
  for (const [x0, x1, y0, y1] of [[165, 414, 3, 22], [170, 209, 22, 40], [251, 307, 22, 40], [327, 502, 22, 40]]) for (let y = y0; y < y1; y++) page.gray.fill(0, y * W + x0, y * W + x1);
  for (let y = 25; y < 36; y++) { for (const x of [215, 216, 227, 228]) ink.push([x, y]); if (y > 28) for (const x of [232, 238, 243, 247]) ink.push([x, y]); }
  for (let y = 25; y < 29; y++) for (const x of [165, 166, 168, 169, 307, 308, 311, 312]) ink.push([x, y]);
  for (const [x, y] of ink) page.gray[y * W + x] = 0;
  const { mask } = E.detectObjects(page);
  assert.deepStrictEqual(ink.filter(([x, y]) => mask[y * W + x]), []);
  // EFTA00324374: the next line's bar (71-196) starts in the last rows of an
  // object with a gap at 169-182; across the gap it was left as ink
  const W2 = 260, rows = [[0, 1, '10-185 202-220'], [1, 2, '27-57g 61-128g 141-185g 202-220g'], [2, 19, '0-10 27-57 61-128 141-220'],
    [19, 20, '0-10g 27-49g 66-115g 119-128g 141-169g 182-220g'], [20, 32, '0-49 66-115 119-168 168-169g 182-220'], [32, 37, '0-61 61-62g 66-115 119-168 168-169g 182-220'],
    [37, 38, '7-61 61-62g 71-115g 119-168g 182-196g'], [38, 42, '7-61 61-62g 71-196'], [42, 53, '7-61 61-62g 63-209 209-210g'], [53, 55, '13-58 63-209 209-210g'], [55, 57, '63-209 209-210g'], [57, 58, '63-209g']];
  const next = E.detectObjects(barPage(W2, 80, rows)).mask, left = [];
  for (let y = 38; y < 42; y++) for (let x = 71; x < 196; x++) if (!next[(y + 10) * W2 + x + 20]) left.push([x, y]);
  assert.deepStrictEqual(left, []);
});

test('detectObjects: a sign that reaches from one bar to the next is no bar — both keep their last rows', () => {
  // EFTA00685197: `███<███`, four pixels apart, the lower arm of the `<` in the last rows of the left one
  const W = 420, H = 50, page = makePage(W, H);
  for (let y = 10; y < 28; y++) page.gray.fill(0, y * W + 20, y * W + 157);
  for (let y = 12; y < 31; y++) page.gray.fill(0, y * W + 161, y * W + 367);
  for (let y = 24; y < 28; y++) page.gray.fill(100, y * W + 158, y * W + 160);
  const { mask } = E.detectObjects(page), left = [];
  for (let y = 10; y < 31; y++) for (let x = 20; x < 367; x++) if (page.gray[y * W + x] === 0 && !mask[y * W + x]) left.push([x, y]);
  assert.deepStrictEqual(left.slice(0, 4), []);
});

test('readPage: a letter over the bar of the next line is no fragment of the word under it; a tip that ends at the bar is', async () => {
  const W = 160, H = 60, set = abcSet();
  const read = async ink => {
    const page = makePage(W, H);
    drawWord(page, set, 'AB', [8, 14], 24); drawWord(page, set, 'C', [60], 24);
    for (let y = 27; y < 45; y++) page.gray.fill(0, y * W + 6, y * W + 120);         // the next line's bar, two white rows under this one
    for (const [x, y] of ink) page.gray[y * W + x] = 0;
    const { lines } = await E.readPage(page, [set], { tol: 0 });
    return { L: lines.find(q => q.baseline === 24), lines };
  };
  assert.ok((await read([])).L.clean);
  const stem = [19, 20, 21, 22, 23].map(y => [40, y]);                                // an `i` no set has
  const dot = [[40, 23], [41, 23], [40, 22], [41, 22]];                             // a `.` on the baseline, paper under it
  for (const ink of [stem, dot]) { const { L } = await read(ink); assert.ok(!L.clean && !L.frags.length, JSON.stringify(ink)); }
  const tip = [[40, 25], [40, 26], [41, 26]];                                       // the head of a hidden letter, touching the bar
  const { lines } = await read(tip);
  assert.ok(lines.every(q => !q.fails.length), 'the hidden word is not this line\'s to read');
});

// ---- signs at a bar (LAWS §8): in plain sight they are read or marked, the rest of a hidden letter is neither ----
// `>` is 7 px wide, `D` 8 with its stem on the left, and `0` starts as `D` does.
const SIGN = { '>': ['###....', '..###..', '....###', '......#', '....###', '..###..', '###....'], D: ['######..', '#.....#.', '#......#', '#......#', '#......#', '#.....#.', '######..'],
  0: ['########', '#......#', '#......#', '#......#', '#......#', '#......#', '########'] };
const signSet = (...chs) => makeSet('signs', [...abcSet().byPhy.get(0), ...chs.map(ch => makeGlyph(ch, SIGN[ch], { dy: -7, adv: SIGN[ch][0].length + 1 }))]);
async function atBar(draw, set, { x0 = 40, x1 = 80, edge = null, W = 160 } = {}) {
  const page = makePage(W, 50);
  drawWord(page, set, 'ABC', [8, 14, 20], 30);
  draw(page);
  for (let y = 16; y < 36; y++) {
    if (edge) for (const x of [x0 - 1, x1]) page.gray[y * W + x] = (page.gray[y * W + x] * edge) >> 8;
    page.gray.fill(0, y * W + x0, y * W + x1);
  }
  const { lines } = await E.readPage(page, [set], { tol: 0 });
  const L = lines.find(q => q.baseline === 30);
  return { page, L, text: L.glyphs.map(g => g.ch).join('') };
}

test('readPage: a sign beside a bar that no letter of the font fits is a □, not a remnant (EFTA00381241)', async () => {
  const has = signSet('>'), lacks = abcSet(), put = page => drawWord(page, has, '>', [79], 30);   // one column under the bar
  const read = await atBar(put, has);
  assert.deepStrictEqual([read.text, read.L.clean], ['ABC>', true]);
  const { L, text } = await atBar(put, lacks);
  assert.strictEqual(text, 'ABC');
  assert.ok(L.fails.length === 1 && !L.clean && !L.frags.length, `□ ${L.fails.length}, fragments ${L.frags.length}`);
});

test('readPage: what fits letters most of which are hidden is their remnant, and so is a strip against the bar', async () => {
  const two = signSet('D', '0'), draw = page => drawWord(page, two, 'D', [37], 30);  // two columns of eight and the edge: `D` or `0`, nobody can tell
  const rest = await atBar(draw, two, { edge: 226 });
  assert.ok(rest.L.frags.length === 1 && rest.L.clean && rest.text === 'ABC', JSON.stringify([rest.text, rest.L.fails, rest.L.frags]));
  const other = await atBar(draw, abcSet(), { edge: 226 });
  assert.ok(!other.L.clean, 'with neither in the pool nothing says that most of it is hidden');
  const rim = await atBar(page => { for (let y = 18; y < 30; y++) page.gray[y * 160 + 80] = 210; }, two);
  assert.ok(rim.L.clean, 'the border of the bar, one pixel thick');
});

test('readPage: a line that ends at a bar is read under it — a letter with its stem in sight fits the window (EFTA00393815)', async () => {
  const set = signSet('D'), { L, text } = await atBar(page => drawWord(page, set, 'D', [36], 30), set, { x1: 160 });
  assert.deepStrictEqual([text, L.clean, L.frags.length], ['ABCD', true, 0]);
});

test('readPage: a bar edge a byte lighter than the letter under it leaves the letter read and the line uncertified', async () => {
  const set = signSet('>'), draw = page => drawWord(page, set, '>', [80], 30), W = 160;
  const exact = await atBar(draw, set, { edge: 226 });
  assert.deepStrictEqual([exact.text, exact.L.clean], ['ABC>', true]);
  const again = async by => {
    const page = { ...exact.page, gray: exact.page.gray.slice() };
    page.gray[23 * W + 80] += by;                                                    // the first cell of the `>`, on the bar's edge
    delete page._det;
    const L = (await E.readPage(page, [set], { tol: 0 })).lines.find(q => q.baseline === 30);
    return [L.glyphs.map(g => g.ch).join(''), L.fails.length, L.residual];
  };
  assert.deepStrictEqual(await again(1), ['ABC>', 0, 1]);
  const far = await again(9);
  assert.ok(far[1] + far[2] > 0, 'nine bytes off is no edge of this sign');
});

test('colourInk: a gray in its palette\'s clothes beside a tint stays gray', () => {
  // EFTA00670498: 61,61,70 is a bar's edge over a link; 248,248,249 beside it the 248 in the tip of a `<`
  const w = 12, h = 12, rgb = new Uint8Array(w * h * 3).fill(255), put = (x, y, ...c) => rgb.set(c, 3 * (y * w + x));
  put(6, 5, 61, 61, 70); put(5, 6, 248, 248, 249); put(4, 7, 121, 121, 121); put(5, 7, 98, 98, 98);
  put(6, 3, 250, 250, 252);                                                        // the tint's own fringe, no neutral ink beside it
  put(6, 4, 200, 200, 212);
  const c = E.colourInk(w, h, rgb, 3);
  assert.strictEqual(c.gray[6 * w + 5], 248);
  assert.ok(!c.whitened[6 * w + 5] && c.whitened[5 * w + 6] && c.whitened[3 * w + 6]);
});

test('detectObjects: the first rows of a bar that come as a slice of their own keep the bar\'s soft side', async () => {
  // EFTA00670517: two bars with one right end, the shorter one two rows higher
  const W = 420, H = 60, page = makePage(W, H), set = abcSet();
  const row = (y, x0, v, side) => { page.gray.fill(v, y * W + x0, y * W + 355); page.gray[y * W + 355] = side; };
  row(13, 196, 187, 235); row(14, 196, 0, 179); for (let y = 15; y < 30; y++) row(y, 123, 0, 179); row(30, 123, 4, 179); row(31, 123, 153, 225);
  drawWord(page, set, 'AB', [360, 366], 26);
  const { objects, mask } = E.detectObjects(page);
  assert.ok(objects.some(o => o.type === 'rule' && o.y0 === 13 && o.y1 === 15), JSON.stringify(objects));
  for (let y = 13; y < 32; y++) assert.strictEqual(mask[y * W + 355], 2, `row ${y}`);
  const L = (await E.readPage(page, [set], { tol: 0 })).lines.find(q => q.baseline === 26);
  assert.ok(L.clean && !L.frags.length, `□ ${L.fails.length}, left ${L.residual}`);
});

test('scanLine: a table line through the window beside a dark cell stays that cell\'s; one that ends in the window is unread text', () => {
  // EFTA00173953 p23: a cell's side line, running into the masked border row
  const W = 80, set = abcSet(), base = 20;
  const read = (y0, y1) => {
    const page = makePage(W, 40), mask = zeroMask(page);
    drawWord(page, set, 'AB', [8, 14], base);
    for (let y = y0; y < y1; y++) { page.gray[y * W + 50] = 196; page.gray[y * W + 51] = 166; }
    for (let y = 4; y < 14; y++) for (let x = 40; x < 80; x++) mask[y * W + x] = 1;       // the dark cell above, over the window's first rows
    return E.scanLine(page, mask, set, 0, base, 0, W, Infinity, Infinity, 0, null, [[38, 82, 1, 17]]);
  };
  const through = read(4, 40), stub = read(4, 19);
  assert.deepStrictEqual([through.fails, through.frags], [[], [50]]);
  assert.deepStrictEqual([stub.fails, stub.frags], [[50], []]);
});

// ---- a bar right under a line (LAWS §8): what its soft top row and corners say ----
// Letters whose tails end in the soft top row of the next line's bar; `cover` is
// what the bar hides, 256 = all.
function overBar(glyphs, pens, bars, { W = 160, H = 60, base = 24, extra = null } = {}) {
  const page = makePage(W, H), set = makeSet('tails', glyphs), by = new Map(glyphs.map(g => [g.ch, g]));
  for (const [ch, pen] of pens) drawGlyph(page, by.get(ch), pen, base);
  extra?.(page);
  for (const b of bars) for (let y = b.y0; y < b.y1; y++) for (let x = b.x0; x < b.x1; x++) {
    const hide = (y === b.y0 ? b.top : 1) * (x === b.x1 - 1 ? b.right : 1), i = y * W + x;
    page.gray[i] = Math.round(page.gray[i] * (1 - hide));
  }
  return { page, set, base };
}
const TAIL = makeGlyph('g', ['.##.', '#..#', '#..#', '.###', '...#', '#..#', '.##+'], { dy: -5, adv: 6 });
const lineAt = async ({ page, set, base }) => (await E.readPage(page, [set], { tol: 0 })).lines.find(q => q.baseline === base);

test('readPage: a tail that ends at the corner of the next line\'s bar is read — a corner holds the product of both sides', async () => {
  // top row 0.267 and right side 0.47, as in EFTA00165228: 187, 135, and 223 where they meet
  const bar = { x0: 10, x1: 44, y0: 25, y1: 42, top: 0.267, right: 0.47 };
  const o = overBar([TAIL], [['g', 20], ['g', 40], ['g', 60]], [bar]);
  assert.strictEqual(o.page.gray[25 * 160 + 15], 187);
  assert.ok(o.page.gray[25 * 160 + 43] > 187 * 128 / 256, 'the corner is lighter than the row');
  const L = await lineAt(o);
  assert.deepStrictEqual(L.glyphs.map(g => g.ch), ['g', 'g', 'g']);
  assert.ok(L.clean && !L.frags.length, `□ ${L.fails.length}, left ${L.residual}`);
});

test('readPage: …and at the corner of two fused bars, whose top row has two shades and is nobody\'s edge', async () => {
  // EFTA00527877: 137 over the left bar, 187 over the right one
  const o = overBar([TAIL], [['g', 20], ['g', 126], ['g', 150]], [{ x0: 10, x1: 60, y0: 25, y1: 42, top: 0.463, right: 1 }, { x0: 60, x1: 130, y0: 25, y1: 42, top: 0.267, right: 0.294 }], { W: 200 });
  const { objects, mask } = E.detectObjects(o.page), corner = 25 * 200 + 129;
  assert.ok(objects.some(q => q.type === 'box' && q.y0 === 25 && q.x0 <= 11), JSON.stringify(objects));
  assert.strictEqual(mask[corner], 2); assert.strictEqual(mask._edge[corner], 0, 'no evidence at the corner');
  assert.strictEqual(mask._edge[33 * 200 + 129], 180, 'the side keeps its byte');
  const L = await lineAt(o);
  assert.ok(L.glyphs.some(g => g.ch === 'g' && g.pen === 126), JSON.stringify(L.glyphs.map(g => [g.ch, g.pen])));
});

test("detectObjects: a rule inside a bar is the bar's own row and hides nothing over it", () => {
  // EFTA00890546 p5: the soft top row, dark enough to be listed once more
  const W = 260, H = 70, page = makePage(W, H);
  for (let y = 31; y < 58; y++) page.gray.fill(y === 31 ? 204 : 0, y * W + 76, y * W + 192);
  page.gray[32 * W + 191] = 25;                           // (EFTA00400658: not every cell of the body is black)
  const comma = [[130, 29, 225], [131, 29, 117], [132, 29, 228], [130, 30, 233], [131, 30, 131], [130, 31, 194], [131, 31, 141], [132, 31, 203]];
  for (const [x, y, v] of comma) page.gray[y * W + x] = v;
  const { objects, mask } = E.detectObjects(page);
  assert.ok(objects.some(o => o.type === 'box' && o.x0 === 76 && o.y1 === 58), JSON.stringify(objects));
  assert.ok(objects.some(o => o.type === 'rule' && o.y0 === 31 && o.x0 === 132), JSON.stringify(objects));
  for (const [x, y] of comma) if (y < 31) assert.strictEqual(mask[y * W + x], 0, `the comma's body at ${y} stands on open paper`);
});

test("readPage: the '.' that rests on a link's underline is read over the next line's bar too", async () => {
  const dot = makeGlyph('.', ['~~', '##', '++'], { dy: -2, adv: 4 }), abc = abcSet().byPhy.get(0);
  const pens = [['A', 10], ['B', 16], ['.', 23], ['C', 28], ['A', 34]];
  const line = page => { page.gray.fill(0, 25 * 160 + 8, 25 * 160 + 60); };
  for (const bars of [[], [{ x0: 14, x1: 50, y0: 28, y1: 45, top: 1, right: 1 }], [{ x0: 14, x1: 50, y0: 27, y1: 45, top: 1, right: 1 }]]) {
    const L = await lineAt(overBar([...abc, dot], pens, bars, { extra: line }));
    assert.deepStrictEqual(L.glyphs.map(g => g.ch), ['A', 'B', '.', 'C', 'A'], `bars: ${bars.map(b => b.y0)}`);
    assert.ok(L.clean);
  }
});

test('scanLine: white paper in the rows of an underline refutes a glyph that needs ink there', () => {
  const W = 80, page = makePage(W, 30), plain = makeGlyph('c', ['.##', '#..', '#..', '#..', '.##'], { dy: -5, adv: 6 });
  const tailed = makeGlyph('q', ['.##', '#..', '#..', '#..', '.##', '...', '.#.', '.#.'], { dy: -5, adv: 6 });
  drawGlyph(page, plain, 20, 16); for (let x = 10; x < 70; x++) page.gray[17 * W + x] = 0;
  const { mask } = E.detectObjects(page);
  assert.ok(mask[18 * W + 21], "the tail's rows are the underline's");
  assert.deepStrictEqual(E.scanLine(page, mask, makeSet('tailed', [tailed]), 0, 16, 0, W).glyphs, []);
  assert.deepStrictEqual(E.scanLine(page, mask, makeSet('both', [tailed, plain]), 0, 16, 0, W).glyphs.map(g => g.ch), ['c']);
});

test('colourInk: dark colour that is no bar goes as it went', () => {
  const W = 40, H = 30, rgb = new Uint8Array(W * H * 3).fill(255);
  for (let y = 5; y < 12; y++) for (let x = 5; x < 15; x++) rgb.set([(x * 5) & 31, (y * 9) & 31, 40], 3 * (y * W + x));      // a dark emblem, no black in it
  const c = E.colourInk(W, H, rgb, 3);
  for (let y = 5; y < 12; y++) for (let x = 5; x < 15; x++) assert.strictEqual(c.gray[y * W + x], 255);
});

test('readPage: cells of a table row on their own baselines read as side lines', async () => {
  // one ink band, two baselines, and no split can separate them: a cell in
  // a taller face beside a shorter cell whose ink lies wholly inside the
  // tall line's scan window (EFTA00173953 p20–26: two-line agency cells
  // beside vertically centred dates, ~900 □). The band's pick reads the
  // cell its probe anchor fell in; the other fails at THAT baseline, and
  // its run of fails is re-probed on its own x-window over the baselines
  // its ink rows allow — and read as a line of its own
  const T = makeGlyph('T', ['####', '.##.', '.##.', '.##.', '.##.', '.##.', '.##.', '.##.'], { dy: -8, adv: 6 });
  const set = makeSet('synth', [...abcSet().byPhy.get(0), T]), page = makePage(400, 40);
  drawWord(page, set, 'TAT', [10, 16, 22], 20);        // rows 12–19: the window is rows 12–19
  drawWord(page, set, 'CBA', [300, 306, 312], 17);     // rows 12–16, inside it, three rows up (±2 is another set's y-phase, not a cell)
  const { lines } = await E.readPage(page, [set], {});
  const read = lines.filter(l => l.set).sort((a, b) => a.baseline - b.baseline);
  assert.deepStrictEqual(read.map(l => [l.baseline, l.glyphs.map(g => g.ch).join(''), l.fails.length, !!l.side]),
    [[17, 'CBA', 0, true], [20, 'TAT', 0, false]]);
  assert.ok(read.every(l => l.clean), "both clean: the run's fails left the line they failed on");
  assert.strictEqual(lines.filter(l => !l.set).length, 0, 'no unread band');
});

test('readPage: a table cell that begins right at a bar is read on its own baseline (EFTA01219078)', async () => {
  // `███> Gia ███` beside the label `Email`: another row, and the first sign touches the bar
  const T = makeGlyph('T', ['####', '.##.', '.##.', '.##.', '.##.', '.##.', '.##.', '.##.'], { dy: -8, adv: 6 });
  const set = makeSet('synth', [...abcSet().byPhy.get(0), T]), page = makePage(400, 40);
  drawWord(page, set, 'TAT', [10, 16, 22], 20);
  drawWord(page, set, 'CBA', [300, 306, 312], 17);
  for (let y = 9; y < 20; y++) { page.gray.fill(0, y * 400 + 250, y * 400 + 299); page.gray[y * 400 + 299] = 225; }
  const { lines } = await E.readPage(page, [set], { tol: 0 });
  const read = lines.filter(l => l.set).sort((x, y) => x.baseline - y.baseline);
  assert.deepStrictEqual(read.map(l => [l.baseline, l.glyphs.map(g => g.ch).join(''), l.clean]), [[17, 'CBA', true], [20, 'TAT', true]]);
});

test('readPage: capitals whose tops join on the cap line are read, not voided as a strike-through (LAWS §14)', async () => {
  // a T whose bar spans its whole advance: seven side by side are a 42-px
  // dark run on the cap line, which detectObjects types as a rule. Before
  // §14 the strike-through test voided every glyph under it ('AB' was all
  // that remained, with no □), and a line OPENING with the run could not be
  // pinned at all. Both cases, with the run first and in the middle.
  const T = makeGlyph('T', ['######', '..##..', '..##..', '..##..', '..##..', '..##..', '..##..', '..##..'], { dy: -8, adv: 6 });
  const set = makeSet('synth', [...abcSet().byPhy.get(0), T]);
  for (const [word, x0] of [['TTTTTTTAB', 10], ['ABTTTTTTTC', 10]]) {
    const page = makePage(200, 40);
    drawWord(page, set, word, [...word].map((_, i) => x0 + 6 * i), 20);
    assert.ok(E.detectObjects(page).objects.some(o => o.type === 'rule'), 'the joined bars are a rule to the detector');
    const { lines } = await E.readPage(page, [set], {});
    const read = lines.filter(l => l.set);
    assert.deepStrictEqual(read.map(l => [l.glyphs.map(g => g.ch).join(''), l.fails.length, l.struck ?? null]), [[word, 0, null]], word);
    assert.strictEqual(lines.filter(l => !l.set).length, 0, `${word}: no unread band`);
  }
});

test('readPage: a table border under the next column\'s text strikes nothing out — it has to run through ink', async () => {
  // EFTA00173953 p25: one row, two baselines; the border of the right cells lies
  // at the height of the left line's letters, two white rows under their own text
  const W = 200, page = makePage(W, 60), set = abcSet();
  drawWord(page, set, 'ABCAB', [8, 14, 20, 26, 32], 29);
  drawWord(page, set, 'CABAC', [80, 86, 92, 98, 104], 24);
  for (let x = 60; x < 140; x++) page.gray[26 * W + x] = 0;
  const { lines } = await E.readPage(page, [set], { tol: 0 });
  assert.deepStrictEqual(lines.map(L => [L.baseline, L.glyphs.map(g => g.ch).join(''), !!L.struck, L.clean]), [[24, 'CABAC', false, true], [29, 'ABCAB', false, true]]);
});

test('readPage: letter tops that join to a dark run are no strike-through', async () => {
  // bold x-heights: the tops touch in one row of 47 px, with a lighter seam between
  // two letters, and an ascender goes through it (EFTA01252255: `transaction`)
  const W = 140, base = 30, stem = '##..##', page = makePage(W, 50), set = abcSet();
  const n = makeGlyph('n', ['#####~', ...Array(8).fill(stem)], { dy: -9, adv: 6 }), h = makeGlyph('h', ['##....', '##....', '##....', '#####~', ...Array(8).fill(stem)], { dy: -12, adv: 6 });
  set.byPhy.get(0).push(n, h); set.maxAsc = 12;
  drawWord(page, set, 'ABC', [8, 14, 20], base);
  [n, n, h, n, n, h, n, n].forEach((g, i) => drawGlyph(page, g, 40 + 6 * i, base));
  assert.ok(E.detectObjects(page).objects.some(o => o.type === 'rule' && o.y0 === 21), 'the tops are listed as a rule');
  const { lines } = await E.readPage(page, [set], { tol: 0 }), L = lines.find(q => q.baseline === base);
  assert.ok(!L.struck, 'they struck the word out');
  assert.ok(!L.clean || L.glyphs.length === 11, `certified with ${L.glyphs.length} of 11 letters`);
});

test('readPage: a real strike-through below the cap line still voids its span', async () => {
  // the §14 exception is the cap line only: a 2-row bar through the middle of
  // the letters (rows baseline −3, −2) is a strike-through as before
  const T = makeGlyph('T', ['######', '..##..', '..##..', '..##..', '..##..', '..##..', '..##..', '..##..'], { dy: -8, adv: 6 });
  const set = makeSet('synth', [...abcSet().byPhy.get(0), T]);
  const page = makePage(200, 40);
  drawWord(page, set, 'ABCABCABC', [10, 16, 22, 28, 34, 40, 46, 52, 58], 20);
  for (let x = 8; x < 66; x++) { page.gray[17 * 200 + x] = 0; page.gray[18 * 200 + x] = 0; }
  const { lines } = await E.readPage(page, [set], {});
  const read = lines.filter(l => l.set);
  assert.ok(read.length <= 1 && (!read.length || read[0].struck), 'struck, not read through');
});

test('detectObjects: a rule crossing a redaction box is kept as a rule, and the box stays whole', () => {
  // a table's horizontal border through a redacted column (EFTA00173953 p24):
  // the border row joins the box object by overlap, the box segmentation
  // keeps the box's own extent — and without this rule the border's stub had
  // no mask and every cell row ended in a □ at it
  const page = makePage(400, 120), W = 400;
  for (let y = 10; y < 110; y++) for (let x = 300; x < 360; x++) page.gray[y * W + x] = 0;   // the box
  for (let x = 20; x < 380; x++) page.gray[60 * W + x] = 84;                                    // the border (one row, dark)
  const det = E.detectObjects(page);
  const rules = det.objects.filter(o => o.type === 'rule'), boxes = det.objects.filter(o => o.type === 'box');
  assert.deepStrictEqual(rules.map(o => [o.y0, o.y1, o.x0, o.x1]), [[60, 61, 20, 380]]);
  assert.deepStrictEqual(boxes.map(o => [o.y0, o.y1, o.x0, o.x1]), [[10, 110, 300, 360]]);
  assert.ok(det.mask[60 * W + 100] && det.mask[60 * W + 370], 'the border is masked outside the box');
  assert.ok(!det.mask[40 * W + 100], 'the open page beside the box is not');
});

test("readPage: a line's boxes are its redaction boxes, not its rules", async () => {
  const set = abcSet(), page = makePage(160, 40);
  drawWord(page, set, 'AB', [10, 16], 20);
  drawWord(page, set, 'C', [110], 20);
  for (let y = 12; y < 24; y++) for (let x = 40; x < 100; x++) page.gray[y * 160 + x] = 0;   // a box between B and C
  for (let x = 10; x < 60; x++) page.gray[23 * 160 + x] = 0;                                 // an underline under AB…
  const { lines } = await E.readPage(page, [set], {});
  const L = lines.find(l => l.set);
  assert.ok(L);
  assert.deepStrictEqual(L.boxes, [[38, 102]], 'the box, padded ±2; the rule is not a box');
  assert.ok(E.boxBetween(L.boxes, L.glyphs[1], L.glyphs[2]));
  assert.ok(!E.boxBetween(L.boxes, L.glyphs[0], L.glyphs[1]));
  // a second line right under the box (its band starts where the box ends)
  // must not list it: a neighbour's bar is not this line's bar
  const page2 = makePage(160, 60);
  drawWord(page2, set, 'AB', [10, 16], 20);
  drawWord(page2, set, 'ABC', [10, 16, 60], 34);     // baseline 34 → rows 29–33
  for (let y = 12; y < 26; y++) for (let x = 40; x < 100; x++) page2.gray[y * 160 + x] = 0;   // box rows 12–25
  const r2 = await E.readPage(page2, [set], {});
  const below = r2.lines.find(l => l.set && l.baseline === 34);
  assert.ok(below);
  assert.deepStrictEqual(below.boxes, [], 'the box overlaps only the line above');
});

// ---- unionSets ----

test('unionSets: merges pools, tags per-glyph src and lin', () => {
  const a = makeSet('a', [makeGlyph('A', PAT.A, { dy: -5, adv: 6 })]);
  const b = makeSet('b', [makeGlyph('B', PAT.B, { dy: -5, adv: 6 })]);
  b.linear = true;
  const u = E.unionSets([a, b]);
  assert.strictEqual(u.name, 'a+b');
  assert.strictEqual(u.linear, true);
  const pool = u.byPhy.get(0);
  assert.deepStrictEqual(pool.map(g => [g.ch, g.src, g.lin]),
    [['A', 'a', false], ['B', 'b', true]]);
  assert.strictEqual(u.maxAsc, 5);
});

// ---- anchorGroups ----

test('anchorGroups: builds group + chain index; span > 64 falls back to null', () => {
  const set = abcSet();
  const idx = E.anchorGroups(set, 0, null, 0);
  assert.ok(idx && idx.groups.length >= 1);
  const members = idx.groups.flatMap(g => g.subs.flatMap(s => s.members));
  assert.strictEqual(members.length, 3);
  assert.ok(idx.chain[0]);                             // phx 0 → phase bucket 0
  const tall = { byPhy: new Map([[0, []]]), maxAsc: 40, maxDesc: 30 };
  assert.strictEqual(E.anchorGroups(tall, 0, null, 0), null);
});

// ---- scanLine ----

test('scanLine: reads back a rendered word byte-exactly, clean certificate', () => {
  const set = abcSet(), page = makePage(60, 30);
  drawWord(page, set, 'ABC', [10, 16, 22], 20);
  const L = E.scanLine(page, zeroMask(page), set, 0, 20, 0, 60);
  assert.deepStrictEqual(L.glyphs.map(g => g.ch), ['A', 'B', 'C']);
  assert.deepStrictEqual(L.glyphs.map(g => g.pen), [10, 16, 22]);
  assert.strictEqual(L.fails.length, 0);
  assert.strictEqual(L.residual, 0);
});

test('scanLine: unknown ink becomes ONE □ fail, no hallucinated glyphs', () => {
  const set = abcSet(), page = makePage(60, 30);
  for (let y = 15; y < 20; y++)                        // checkerboard blob ∉ dict
    for (let x = 30; x < 34; x++)
      if ((x + y) & 1) page.gray[y * 60 + x] = 0;
  const L = E.scanLine(page, zeroMask(page), set, 0, 20, 0, 60);
  assert.strictEqual(L.glyphs.length, 0);
  assert.strictEqual(L.fails.length, 1);
});

test('scanLine: a bad glyph mid-word fails alone — neighbours still read', () => {
  const set = abcSet(), page = makePage(60, 30);
  drawWord(page, set, 'AC', [10, 22], 20);
  for (let y = 15; y < 20; y++)                        // blob where B would sit
    for (let x = 16; x < 20; x++)
      if ((x + y) & 1) page.gray[y * 60 + x] = 0;
  const L = E.scanLine(page, zeroMask(page), set, 0, 20, 0, 60);
  assert.deepStrictEqual(L.glyphs.map(g => g.ch), ['A', 'C']);
  assert.strictEqual(L.fails.length, 1);
});

test('scanLine: object-mask pixels are don\'t-care, not fails', () => {
  const set = abcSet(), page = makePage(60, 30);
  drawWord(page, set, 'AC', [10, 22], 20);
  const mask = zeroMask(page);
  for (let y = 14; y < 21; y++)                        // pretend a box covers 16..20
    for (let x = 16; x < 21; x++) {
      page.gray[y * 60 + x] = 0;
      mask[y * 60 + x] = 1;
    }
  const L = E.scanLine(page, mask, set, 0, 20, 0, 60);
  assert.deepStrictEqual(L.glyphs.map(g => g.ch), ['A', 'C']);
  assert.strictEqual(L.fails.length, 0);
  assert.strictEqual(L.residual, 0);
});

// A PAD HIDES NO GLYPH (2026-10-11): a lone rule's ±2 pad rows are
// don't-care, so ink there that no glyph reads used to vanish from a clean
// line — recto-eval's `Tuesday, May 8` underlined lost its comma and
// certified. Dark pad ink that no accepted glyph's ink lies on is residual
// now: the line reads as before and does not certify. FAILS pre-fix.

test('scanLine: dark ink in an underline\'s pad that no glyph explains blocks the certificate', () => {
  const set = abcSet();
  const underlined = blob => {
    const page = makePage(60, 30), mask = zeroMask(page);
    drawWord(page, set, 'AC', [10, 22], 20);
    for (let x = 8; x < 30; x++) {
      page.gray[21 * 60 + x] = 100; mask[21 * 60 + x] = 1;              // the rule, baseline + 1
      for (const y of [19, 20, 22, 23]) if (!mask[y * 60 + x]) mask[y * 60 + x] = 4;   // its pad
    }
    // a comma's head in the pad, on the glyphs' feet row (this font has no
    // descent: the scan's window ends at the baseline)
    if (blob) { page.gray[19 * 60 + 16] = 40; page.gray[19 * 60 + 17] = 0; }
    const rules = [{ type: 'rule', x0: 8, y0: 21, x1: 30, y1: 22 }];
    return E.scanLine(page, mask, set, 0, 20, 0, 60, Infinity, Infinity, 0, null, null, null, null, null, { rules });
  };
  const plain = underlined(false);
  assert.deepStrictEqual(plain.glyphs.map(g => g.ch), ['A', 'C']);
  assert.strictEqual(plain.residual, 0, 'the glyphs\' own feet in the pad are theirs');
  const hidden = underlined(true);
  assert.deepStrictEqual(hidden.glyphs.map(g => g.ch), ['A', 'C']);
  assert.strictEqual(hidden.fails.length, 0);
  assert.strictEqual(hidden.residual, 2);
});

test('scanLine: lost colour between a line\'s glyphs or right beside them blocks the certificate, a logo beside them not', () => {
  const set = abcSet();
  const read = (lostAt, as = 1) => {
    const page = makePage(90, 30);
    drawWord(page, set, 'AC', [40, 52], 20);
    page.lost = new Uint8Array(90 * 30);
    for (const [x, y] of lostAt) page.lost[y * 90 + x] = as;
    return E.scanLine(page, zeroMask(page), set, 0, 20, 30, 70);
  };
  const core = x => [[x, 16], [x + 1, 16], [x, 17], [x + 1, 17]], between = read(core(46));   // a whitened word's core, mid-line
  assert.deepStrictEqual(between.glyphs.map(g => g.ch), ['A', 'C']);
  assert.strictEqual(between.residual, 4);
  for (const x of [68, 20]) {                                        // `Erika` before `A. Kellerhals`, an emoji after the last word
    assert.strictEqual(read(core(x)).residual, 4, `beside, at ${x}`);
    assert.strictEqual(read(core(x), 2).residual, 0, 'a logo, a frame, a coloured quote bar');
  }
  for (const x of [2, 88]) assert.strictEqual(read(core(x)).residual, 0, `30 px off, at ${x}`);
  const corner = (x, y) => [[x, y], [x + 1, y], [x + 1, y + 1]];              // three pixels: a dot counts, a tail under the line does not
  assert.strictEqual(read(corner(68, 16), 3).residual, 3);
  assert.strictEqual(read(corner(46, 16), 3).residual, 3);
  assert.strictEqual(read(corner(46, 20), 3).residual, 0);
  assert.strictEqual(read([[68, 16], [69, 16], [70, 16]]).residual, 3, 'the arm of a `+` that a bar hides');
  assert.strictEqual(read([[68, 16], [69, 16]]).residual, 0);
  assert.strictEqual(read(core(68).map(([a, y]) => [a, y - 9])).residual, 0, 'over the letters');
});

// ---- redaction boxes: the EDGE MODEL (2026-09-03) ----
// A box is a black rectangle drawn LAST over the text (LAWS §8): the body
// destroys, the anti-aliased edge line keeps the glyph as a composite
// (gb·k)>>8 with (255·k)>>8 = edge byte, and a glyph flush against the box
// leaves a column or two of its own ink outside. The page below is built
// exactly that way: a 6-wide 'A' (16 ink px) whose right two thirds are under
// a box with a 187 edge.
const A6 = ['.####.', '#....#', '######', '#....#', '#....#'];
function boxPage(pen, extra = [], drawCh = 'A') {
  const set = makeSet('synth', [makeGlyph('A', A6, { dy: -5, adv: 8 }),
    ...['B', 'C'].map(ch => makeGlyph(ch, PAT[ch], { dy: -5, adv: 6 })), ...extra]);
  const page = makePage(120, 40), W = 120;
  drawGlyph(page, set.byPhy.get(0).find(g => g.ch === drawCh), pen, 20);
  for (let y = 9; y < 29; y++)                          // the box: rows 10–27 black,
    for (let x = 39; x < 100; x++) {                    // 187 AA rows above/below
      const i = y * W + x;                              // and a 187 AA column on the left
      if (x >= 40) page.gray[i] = y === 9 || y === 28 ? 187 : 0;
      else page.gray[i] = y === 9 || y === 28 ? 187 : (page.gray[i] * 188) >> 8;   // bar-last: (255·188)>>8 = 187
    }
  const det = E.detectObjects(page);
  return { set, page, det, halos: [[37, 102, 6, 32]] };
}

test('edge model: detectObjects marks the light AA lines as edges with their byte, the body as none', () => {
  const { det } = boxPage(38);
  const edge = det.mask._edge, W = 120;
  assert.strictEqual(edge[15 * W + 39], 187, 'left edge column carries the bar byte');
  assert.strictEqual(edge[9 * W + 60], 187, 'top AA row too');
  assert.strictEqual(edge[15 * W + 60], 0, 'the black body is not an edge');
  assert.strictEqual(edge[15 * W + 38], 0, 'the open page is not an edge');
  assert.strictEqual(det.mask[15 * W + 60], 2, 'box cells are mask 2');
});

test('edge model: a glyph clipped by a box reads from its open column plus its edge composite', () => {
  const { set, page, det, halos } = boxPage(38);      // A: column 0 open, 1 under the edge, 2–5 under the body
  assert.strictEqual(page.gray[15 * 120 + 39], 0);     // the edge composite: (0·188)>>8
  assert.strictEqual(page.gray[19 * 120 + 39], 187);   // the edge alone where A is blank
  const L = E.scanLine(page, det.mask, set, 0, 20, 0, 120, Infinity, Infinity, 0, null, halos);
  assert.deepStrictEqual(L.glyphs.map(g => [g.ch, g.pen, g.clip]), [['A', 38, 10]]);  // 16 ink px, 10 destroyed
  assert.strictEqual(L.glyphs[0].exact, 6, '4 open + 2 edge pixels, all exact');
  assert.strictEqual(L.glyphs[0].visible, 4);
  assert.strictEqual(L.glyphs[0].unproven, false);
  assert.strictEqual(L.fails.length + L.frags.length, 0);
  assert.strictEqual(L.residual, 0);
});

test('pagePalette: of two entries equally near a colour the page can have either (EFTA00399448, EFTA01136829)', () => {
  const colours = [0xffffff, 0xf4f4f4, 0xf4f5f5, 0x5c616d], rgb = Uint8Array.from(colours.flatMap(c => [c >> 16, c >> 8 & 255, c & 255]));
  const P = E.pagePalette({ w: 4, h: 1, gray: new Uint8Array(4), rgb }), lut = v => Math.fround(Math.pow(v / 255, 0.5499 / 0.45455));
  assert.deepStrictEqual(P.tied(lut(0xf4), lut(0xf4), lut(0xf5)), [1, 2], 'f4f4f5 lies one step from both');
  assert.deepStrictEqual(P.tied(lut(0xf4), lut(0xf4), lut(0xf4)), [1]);
  assert.deepStrictEqual(P.tied(lut(0xf5), lut(0xf5), lut(0xf5)), [2]);
});

test('scanLine: a run of unreadable pieces is one □, and the □ has the pixels of them all', () => {
  // three strange shapes, each reaching under the next one's first column by a stroke on another row
  const set = abcSet(), page = makePage(120, 40), W = 120, drawn = [], put = (x, y) => { page.gray[y * W + x] = 0; drawn.push(x << 16 | y); };
  for (const x of [40, 47, 54]) for (let y = 15; y < 18; y++) for (let k = 0; k < 5; k++) if ((k + y) % 3) put(x + k, y);
  for (const x of [44, 51]) for (let k = 0; k < 4; k++) put(x + k, 19);
  const { mask } = E.detectObjects(page), L = E.scanLine(page, mask, set, 0, 20, 0, W, Infinity, Infinity, 0);
  const said = new Set(L.fails.flatMap(c => L.failPix.get(c)));
  assert.deepStrictEqual(drawn.filter(k => !said.has(k)).map(k => (k >> 16) + ',' + (k & 0xffff)), [], `fails ${L.fails}`);
});

test('edge model: coloured cells under the edge are no evidence, too dark ones neither: a letter in a pen is read from its open column', () => {
  // the `$` of `███$3000` (EFTA00842046): blue ink shows through the bar's edge darker than black ink times the edge would be. Those
  // cells waited for a later letter to explain them, and a letter cut by a bar may wait for nothing.
  const X = makeGlyph('X', ['#+####', '++####', '#+####', '#+####', '++####'], { dy: -5, adv: 8 }), W = 120;
  const read = colour => {
    const { set, page, det, halos } = boxPage(38, [X], 'X');
    for (let y = 15; y < 20; y++) page.gray[y * W + 39] = 37;                 // darker than any k of the edge gives
    if (colour) { page.converted = new Uint8Array(page.gray.length); page.bandLo = page.gray.slice(); page.bandHi = page.gray.slice(); for (let y = 15; y < 20; y++) page.converted[y * W + 38] = page.converted[y * W + 39] = 1; }
    return E.scanLine(page, det.mask, set, 0, 20, 0, W, Infinity, Infinity, 0, null, halos);
  };
  const L = read(true);
  assert.deepStrictEqual(L.glyphs.map(g => [g.ch, g.pen, g.visible]), [['X', 38, 5]]);
  assert.strictEqual(L.fails.length + L.frags.length + L.residual, 0);
  assert.strictEqual(read(false).glyphs.length, 0, 'black ink stays held to the edge');
});

test('edge model: keep thin reads but count only open ink towards the three-pixel floor', () => {
  for (const n of [1, 2, 3]) {
    // Five more pixels match through the soft edge. They cannot clear the floor.
    const rows = Array.from({ length: 5 }, (_, i) => (i < n ? '+' : '.') + '######');
    const X = makeGlyph('X', rows, { dy: -5, adv: 8 });
    const { set, page, det, halos } = boxPage(38, [X], 'X');
    const L = E.scanLine(page, det.mask, set, 0, 20, 0, 120, Infinity, Infinity, 0, null, halos);
    assert.deepStrictEqual(L.glyphs.map(g => [g.ch, g.clip, g.exact, g.visible, g.unproven]),
      [['X', 25, n + 5, n, n < 3]]);
    assert.strictEqual(L.fails.length + L.frags.length + L.residual, 0);
  }
});

test('edge model: two glyphs that agree on the visible columns are ambiguous — refused, never guessed', () => {
  // D shares A's first two columns and differs only under the body
  const D = makeGlyph('D', ['.####.', '#.####', '######', '#.####', '#.####'], { dy: -5, adv: 8 });
  const { set, page, det, halos } = boxPage(38, [D]);
  const L = E.scanLine(page, det.mask, set, 0, 20, 0, 120, Infinity, Infinity, 0, null, halos);
  assert.strictEqual(L.glyphs.length, 0);
  assert.strictEqual(L.fails.length + L.frags.length, 1, 'the leak stays a box fragment');
});

test('edge model: a shadow-only fit is refused by default, and reads flagged under opts.shadow', () => {
  const { set, page, det, halos } = boxPage(39);      // A's column 0 under the edge, the rest under the body
  const off = E.scanLine(page, det.mask, set, 0, 20, 0, 120, Infinity, Infinity, 0, null, halos);
  assert.strictEqual(off.glyphs.length, 0, 'no ink on the open page: refused');
  assert.strictEqual(off.fails.length + off.residual, 0, 'edge cells never seed a fail or residual');
  const L = E.scanLine(page, det.mask, set, 0, 20, 0, 120, Infinity, Infinity, 0, null, halos, null, null, null, { shadow: true });
  assert.deepStrictEqual(L.glyphs.map(g => [g.ch, g.pen, g.clip, g.shadow]), [['A', 39, 12, true]]);
  assert.strictEqual(L.glyphs[0].exact, 4, 'the four shadow pixels of the first column');
  assert.strictEqual(L.glyphs[0].visible, 0);
  assert.strictEqual(L.glyphs[0].unproven, true);
  assert.strictEqual(L.fails.length, 0);
  assert.strictEqual(L.residual, 0);
});

test('edge model: a shadow under 3 pixels is refused — edge cells never seed a fail or residual', () => {
  // a 2-wide glyph whose first column holds ONE pixel, that column under the edge
  const j = makeGlyph('j', ['.#', '.#', '.#', '##', '.#'], { dy: -5, adv: 3 });
  const { set, page, det, halos } = boxPage(39, [j], 'j');
  const L = E.scanLine(page, det.mask, set, 0, 20, 0, 120, Infinity, Infinity, 0, null, halos, null, null, null, { shadow: true });
  assert.strictEqual(L.glyphs.length, 0);
  assert.strictEqual(L.fails.length, 0);
  assert.strictEqual(L.residual, 0);
});

test('edge model: a glyph merely touching the edge is judged on the composite, exact and unclipped', () => {
  const { set, page, det, halos } = boxPage(36);      // A columns 0–2 open, 3 under the edge, 4–5 under the body
  const L = E.scanLine(page, det.mask, set, 0, 20, 0, 120, Infinity, Infinity, 0, null, halos);
  assert.deepStrictEqual(L.glyphs.map(g => [g.ch, g.pen, g.clip ?? null]), [['A', 36, null]]);
  assert.strictEqual(L.glyphs[0].exact, 10, '8 open + 2 edge pixels');
  assert.ok(!('unproven' in L.glyphs[0]));
  assert.strictEqual(L.glyphs[0].pending, 0);
  assert.strictEqual(L.residual, 0);
});

test('scanLine: kerned AA overlap composites through the blend law', () => {
  // two half-ink glyphs overlapping one column: the shared pixels are a true
  // composite (126 over 126 → 62), so this exercises tryCand's non-fresh
  // branch AND the accept-blend prediction — the paths the fresh-canvas fast
  // path skips (a wrong e/shift here is invisible to non-overlapping text)
  // alphas 55 (gb 200) and 128 (gb 126) chosen so the composite 200·127>>8
  // = 99 actually moves if e is off by one (126-over-126 wouldn't — both
  // floor to 62 and a wrong e passes unseen)
  const n = makeGlyph('n', ['~~~', '~~~', '~~~'], { dy: -3, adv: 2 });
  const m = makeGlyph('m', ['+++', '+++', '+++'], { dy: -3, adv: 2 });
  const set = makeSet('ov', [n, m]);
  const page = makePage(40, 30);
  drawGlyph(page, n, 10, 20);
  drawGlyph(page, m, 12, 20);                          // overlap column 12
  assert.strictEqual(page.gray[18 * 40 + 12], 99);     // composite by the law
  const L = E.scanLine(page, zeroMask(page), set, 0, 20, 0, 40);
  assert.deepStrictEqual(L.glyphs.map(g => [g.ch, g.pen]), [['n', 10], ['m', 12]]);
  assert.strictEqual(L.fails.length, 0);
  assert.strictEqual(L.residual, 0);
});

test('scanLine: TOL relaxes byte-exactness; 0 stays strict', () => {
  const set = abcSet(), page = makePage(60, 30);
  drawWord(page, set, 'ABC', [10, 16, 22], 20);
  page.gray[17 * 60 + 10]++;                           // one A ink byte off by +1
  const strict = E.scanLine(page, zeroMask(page), set, 0, 20, 0, 60);
  assert.ok(strict.fails.length > 0);
  const tol = E.scanLine(page, zeroMask(page), set, 0, 20, 0, 60,
    Infinity, Infinity, 1);
  assert.deepStrictEqual(tol.glyphs.map(g => g.ch), ['A', 'B', 'C']);
  assert.strictEqual(tol.fails.length, 0);
  assert.strictEqual(tol.residual, 0);
});

test('scanLine: palette-quantized page reads through QUANT, fails without', () => {
  const d = makeGlyph('d', ['+##+', '#..#', '+##+'], { dy: -3, adv: 6 });
  const set = makeSet('q', [d]);
  const page = makePage(40, 30);
  drawGlyph(page, d, 10, 20);
  for (let i = 0; i < page.gray.length; i++)           // producer palettizes to {0,255}
    page.gray[i] = page.gray[i] < 128 ? 0 : 255;
  const bare = E.scanLine(page, zeroMask(page), set, 0, 20, 0, 40);
  assert.ok(bare.fails.length > 0);                    // AA bytes ≠ law without the map
  const Q = E.quantMap(page);
  const q = E.scanLine(page, zeroMask(page), set, 0, 20, 0, 40,
    Infinity, Infinity, 0, Q);
  assert.deepStrictEqual(q.glyphs.map(g => g.ch), ['d']);
  assert.strictEqual(q.fails.length, 0);
  assert.strictEqual(q.residual, 0);
});

// ---- spaceCalib ----

test('spaceCalib: recovers the space width from clustered gaps', () => {
  const glyphs = [];
  let pen = 0;
  for (const gap of [0, 4, 4, 0, 4, 0]) {              // adv 6 + measured gaps
    glyphs.push({ pen, adv: 6 });
    pen += 6 + gap;
  }
  glyphs.push({ pen, adv: 6 });
  const sp = E.spaceCalib([{ glyphs }]);
  assert.ok(Math.abs(sp - 4) < 1e-9, `space ${sp}`);
  assert.strictEqual(E.spaceCalib([{ glyphs: glyphs.slice(0, 2) }]), null);
});

// ---- readPage ----

test('readPage: blind end-to-end — bands, baseline pinning, objects, clean lines', async () => {
  const set = abcSet(), page = makePage(80, 70);
  drawWord(page, set, 'ABC', [10, 16, 22], 20);        // band 15..20
  drawWord(page, set, 'CBA', [10, 16, 22], 40);        // band 35..40
  for (let x = 10; x < 60; x++) page.gray[50 * 80 + x] = 0;   // a rule object
  const { lines, objects } = await E.readPage(page, [set]);
  assert.strictEqual(objects.length, 1);
  assert.strictEqual(objects[0].type, 'rule');
  assert.strictEqual(lines.length, 2);
  assert.deepStrictEqual(lines.map(L => L.glyphs.map(g => g.ch).join('')),
    ['ABC', 'CBA']);
  assert.deepStrictEqual(lines.map(L => L.baseline), [20, 40]);
  for (const L of lines) {
    assert.strictEqual(L.clean, true);
    assert.strictEqual(L.font, 'synth');
  }
});

test('readPage: unreadable band is an honest □ line, not silence', async () => {
  const set = abcSet(), page = makePage(80, 40);
  for (let y = 15; y < 20; y++)
    for (let x = 30; x < 34; x++)
      if ((x + y) & 1) page.gray[y * 80 + x] = 0;
  const { lines } = await E.readPage(page, [set]);
  assert.strictEqual(lines.length, 1);
  assert.strictEqual(lines[0].set, null);
  assert.strictEqual(lines[0].fails.length, 1);
});

// ---- stacked bands (line pitch < maxAsc + maxDesc: rows interleave) ----

// tall/descender font: maxAsc 8 ('J'/'T'), maxDesc 4 ('q', unused on page,
// present so the scan window reaches a neighbour line's glued rows)
function tallSet() {
  return makeSet('tall', [
    makeGlyph('A', ['.##.', '#..#', '####', '#..#', '#..#'], { dy: -5, adv: 6 }),
    makeGlyph('y', ['#.#', '#.#', '#.#', '.##', '..#', '..#', '..#', '##.'], { dy: -5, adv: 6 }),
    makeGlyph('q', ['###', '#.#', '###', '..#', '..#', '..#', '..#', '..#', '..#'], { dy: -5, adv: 6 }),
    makeGlyph('J', ['###', '...', '.#.', '.#.', '.#.', '.#.', '#.#', '.#.'], { dy: -8, adv: 6 }),
    makeGlyph('T', ['###', '.#.', '.#.', '.#.', '.#.', '.#.', '.#.', '.#.'], { dy: -8, adv: 6 }),
  ]);
}

test('readPage: one band holding two stacked lines splits and reads both', async () => {
  // 'yy' baseline 50 (ink 45..52) touches 'TT' baseline 61 (ink 53..60):
  // ONE contiguous band; the picked bottom line cannot reach rows 45..52,
  // so the band must split and read the upper line first — and the upper
  // segment's judging must stop at the split boundary (T's top row 53).
  const set = tallSet(), page = makePage(60, 80);
  drawWord(page, set, 'yy', [5, 11], 50);
  drawWord(page, set, 'TT', [5, 11], 61);
  assert.strictEqual(E.findBands(page, zeroMask(page)).length, 1);
  const { lines } = await E.readPage(page, [set]);
  assert.strictEqual(lines.length, 2);
  assert.deepStrictEqual(lines.map(L => L.glyphs.map(g => g.ch).join('')), ['yy', 'TT']);
  assert.deepStrictEqual(lines.map(L => L.baseline), [50, 61]);
  for (const L of lines) {
    assert.strictEqual(L.clean, true);
    assert.deepStrictEqual(L.fails, []);
  }
});

test('readPage: packed band — bottom line indented past the probe window still pins', async () => {
  // PACKED LINES (printed-MIME dumps: ~12px pitch, 10-12px ink, so several
  // text lines land in ONE band). The baseline sweeps aim a 160px probe
  // window at the densest ink cluster of the WHOLE band — here the long 'y'
  // row at x5. The line the sweeps are actually trying to pin is the one at
  // the band BOTTOM, and it sits at x200, far outside that window: every
  // baseline reads blank page, scores 0, and the whole band (both lines) used
  // to be reported as one □. The bottom line must be re-probed with an anchor
  // measured from its OWN window rows.
  const set = tallSet(), page = makePage(240, 60);
  drawWord(page, set, 'yyyyyyyyyy', [5, 11, 17, 23, 29, 35, 41, 47, 53, 59], 20);
  drawWord(page, set, 'TT', [200, 206], 31);
  assert.deepStrictEqual(E.findBands(page, zeroMask(page)), [[15, 31]]);
  const { lines } = await E.readPage(page, [set]);
  assert.deepStrictEqual(lines.map(L => L.glyphs.map(g => g.ch).join('')), ['yyyyyyyyyy', 'TT']);
  assert.deepStrictEqual(lines.map(L => L.baseline), [20, 31]);
  for (const L of lines) {
    assert.strictEqual(L.clean, true);
    assert.deepStrictEqual(L.fails, []);
  }
});

test('readPage: packed band — bottom line unpinnable, an upper line breaks the deadlock', async () => {
  // Same packed geometry, second failure mode: at this pitch the scan window
  // (maxAsc+maxDesc = 12) is TALLER than the line pitch (11), so the 'q'
  // descenders on row 23 sit inside the bottom line's window — and the peel
  // runs bottom-first, so that ink is not in `explained` yet and counts as
  // unread. The bottom line cannot pin at any anchor. Pinning whichever line
  // in the band CAN be proven (the 'qqqq' row) breaks the deadlock: the
  // below-split queues the rest as its own band, and the page-end retro-check
  // retracts the 'T' tips the upper line failed on once the lower line reads
  // them.
  const set = tallSet(), page = makePage(100, 60);
  drawWord(page, set, 'qqqq', [48, 54, 60, 66], 20);
  drawWord(page, set, 'TT', [5, 11], 31);
  assert.deepStrictEqual(E.findBands(page, zeroMask(page)), [[15, 31]]);
  const { lines } = await E.readPage(page, [set]);
  assert.deepStrictEqual(lines.map(L => L.glyphs.map(g => g.ch).join('')), ['qqqq', 'TT']);
  assert.deepStrictEqual(lines.map(L => L.baseline), [20, 31]);
  for (const L of lines) {
    assert.strictEqual(L.clean, true);
    assert.deepStrictEqual(L.fails, []);
  }
});

test('readPage: neighbour ascender tip glued to the band above is retracted, not a □', async () => {
  // 'Ay' baseline 20 (ink 15..22); 'JA' baseline 31 below. J's detached top
  // row (row 23) is contiguous with the upper band while J's body (25..30,
  // row 24 blank) is its own band. The upper line's scan window (maxDesc 4)
  // judges row 23, fails on the tip — then the lower line explains it and
  // the page-end retro-check must retract the fail.
  const set = tallSet(), page = makePage(60, 60);
  drawWord(page, set, 'Ay', [5, 11], 20);
  drawWord(page, set, 'JA', [5, 11], 31);
  assert.deepStrictEqual(E.findBands(page, zeroMask(page)), [[15, 24], [25, 31]]);
  const { lines } = await E.readPage(page, [set]);
  assert.strictEqual(lines.length, 2);
  assert.deepStrictEqual(lines.map(L => L.glyphs.map(g => g.ch).join('')), ['Ay', 'JA']);
  for (const L of lines) {
    assert.strictEqual(L.clean, true);
    assert.deepStrictEqual(L.fails, []);
  }
});

// ---- bars: what detectObjects finds, what barShapes calls a redaction ----

const fillRect = (page, x0, y0, x1, y1, v) => {
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) page.gray[y * page.w + x] = v;
};
const boxesOf = objects => objects.filter(o => o.type === 'box').map(o => [o.x0, o.y0, o.x1, o.y1]);

// ---- the browser's icon for a missing picture (LAWS §16) ----
// A page of w × h with the icon at each of `at`, on white; `reduce` sends it through
// the palette step of a page that has grays and every second colour of the icon.
function iconPage(w, h, at, { reduce = false, touch = () => {} } = {}) {
  const ideal = new Int32Array(w * h).fill(0xffffff), I = E.MISSING_PICTURE;
  if (reduce) [...Array(180).keys()].map(v => v * 0x010101).concat([...new Set(I)].filter((_, k) => k % 2)).forEach((c, v) => { ideal[v % w + w * (h - 1 - (v / w | 0))] = c; });
  const bytes = px => { const rgb = new Uint8Array(3 * w * h); px.forEach((c, i) => rgb.set([c >> 16, c >> 8 & 255, c & 255], 3 * i)); return rgb; };
  const palette = reduce ? E.pagePalette({ w, h, gray: new Uint8Array(w * h), rgb: bytes(ideal) }) : null;
  for (const [x, y] of at) for (let k = 0; k < 256; k++) ideal[(y + (k >> 4)) * w + x + (k & 15)] = I[k];
  touch(ideal);
  const rgb = bytes(palette ? Int32Array.from(E.producerPalette(palette, ideal, w, 0), k => palette.colours[k]) : ideal), c = E.colourInk(w, h, rgb, 3);
  return { w, h, gray: c.gray, converted: c.convertedN ? c.converted : null, bandLo: c.bandLo, bandHi: c.bandHi, whitened: c.removed ? c.whitened : null, lost: c.lost, rgb, pens: c.pens, penAt: c.penAt };
}
const picturesOf = page => E.detectObjects(page).objects.filter(o => o.type === 'picture').map(o => [o.x0, o.y0, o.x1, o.y1].join());

test('missingPictures: the icon as it is, and as the page\'s palette step has it; one pixel off and it stays ink', () => {
  assert.deepStrictEqual(picturesOf(iconPage(120, 60, [[21, 10], [60, 27]])), ['21,10,37,26', '60,27,76,43']);
  const reduced = iconPage(120, 60, [[21, 10], [62, 13]], { reduce: true }), { rgb } = reduced;
  let moved = 0;
  for (let k = 0; k < 256; k++) { const i = 3 * ((10 + (k >> 4)) * 120 + 21 + (k & 15)); if ((rgb[i] << 16 | rgb[i + 1] << 8 | rgb[i + 2]) !== E.MISSING_PICTURE[k]) moved++; }
  assert.ok(moved > 100, `${moved} of 256 pixels are not the original's`);
  assert.deepStrictEqual(picturesOf(reduced), ['21,10,37,26', '62,13,78,29']);
  // one pixel of the sky a shade darker is no longer what the step makes of it
  const i = 3 * (16 * 120 + 21 + 8); rgb[i + 2] = Math.max(0, rgb[i + 2] - 3); delete reduced._palette;
  assert.deepStrictEqual(picturesOf({ ...reduced }), ['62,13,78,29']);
  // the app's page has them too
  assert.deepStrictEqual(picturesOf(asCanvas(iconPage(120, 60, [[21, 10]]))), ['21,10,37,26']);
  // a green dot of the same size is no hill
  assert.deepStrictEqual(picturesOf(iconPage(120, 60, [], { touch: px => { for (let y = 20; y < 26; y++) px.fill(0x58ae39, y * 120 + 30, y * 120 + 38); } })), []);
});

test('missingPictures: masked to the pixel — the frame and the text in it stay, and the reader says so', async () => {
  const W = 160, H = 60, set = abcSet(), glyphs = new Map(set.byPhy.get(0).map(g => [g.ch, g]));
  const page = iconPage(W, H, [[13, 12]], { touch: px => {
    for (let x = 10; x < 90; x++) { px[5 * W + x] = 0xbfbfbf; px[54 * W + x] = 0xbfbfbf; }
    for (let y = 5; y < 55; y++) { px[y * W + 10] = 0xbfbfbf; px[y * W + 89] = 0xbfbfbf; }
    [...'ABC'].forEach((ch, n) => { const g = glyphs.get(ch); for (let k = 0; k < g.inkC.length; k++) px[(26 + g.dy + g.inkR[k]) * W + 40 + 6 * n + g.inkC[k]] = 0; });
  } });
  const { objects, mask } = E.detectObjects(page), box = (x, y) => x >= 13 && x < 29 && y >= 12 && y < 28;
  for (let y = 12; y < 29; y++) for (let x = 13; x < 60; x++) if (box(x, y)) assert.ok(mask[y * W + x], `${x},${y}`); else if (x > 30) assert.ok(!mask[y * W + x], `${x},${y} is no icon`);
  assert.ok(objects.filter(o => o.type !== 'picture').every(o => !box(o.x0, o.y0)), 'no line or bar of its own');
  const { lines, objects: said } = await E.readPage(page, [set], { tol: 0 });
  assert.deepStrictEqual(lines.map(L => [L.glyphs.map(g => g.ch).join(''), L.fails.length, L.residual]), [['ABC', 0, 0]]);
  assert.deepStrictEqual(said.filter(o => o.type === 'picture').map(o => o.name), ['missing picture']);
});

test('missingPictures: a coloured letter that touches the icon is read, and wiped colour beside a line opens it', async () => {
  const { pageFromRecord } = await import('../tools/read-core.mjs');
  // EFTA00434221: `Build.com` in blue, its `B` against the icon, read `uild.com` and certified
  const W = 160, H = 60, set = abcSet(), glyphs = new Map(set.byPhy.get(0).map(g => [g.ch, g])), BLUE = 0x0000ee;
  const draw = first => px => [...'ABCABC'].forEach((ch, n) => { const g = glyphs.get(ch); for (let k = 0; k < g.inkC.length; k++) px[(26 + g.dy + g.inkR[k]) * W + first + 6 * n + g.inkC[k]] = BLUE; });
  const { rgb } = iconPage(W, H, [[13, 12]], { touch: draw(29) }), page = pageFromRecord(4, W, H, rgb, () => {});
  const { lines, objects } = await E.readPage(page, [set], { tol: 0 });
  assert.deepStrictEqual(lines.map(L => [L.glyphs.map(g => g.ch).join(''), L.clean]), [['ABCABC', true]]);
  assert.ok(objects.some(o => o.type === 'picture'));
  // the thin frame round a small one goes with it, a letter as near stays
  const FRAME = 0xbfbfbf, framed = pageFromRecord(4, W, H, iconPage(W, H, [[13, 12]], { touch: px => {
    for (let x = 11; x < 35; x++) px[10 * W + x] = px[33 * W + x] = FRAME;
    for (let y = 10; y < 34; y++) px[y * W + 11] = px[y * W + 34] = FRAME;
    draw(37)(px);
  } }).rgb, () => {}), { mask } = E.detectObjects(framed);
  for (const [x, y] of [[20, 10], [20, 33], [11, 20], [34, 20]]) assert.ok(mask[y * W + x], `the frame at ${x},${y}`);
  assert.deepStrictEqual((await E.readPage(framed, [set], { tol: 0 })).lines.map(L => [L.glyphs.map(g => g.ch).join(''), L.clean]), [['ABCABC', true]]);
  // colour nobody can explain: small beside the line it is the line's, tall it is a logo
  const paint = (x0, y0, x1, y1) => px => { draw(40)(px); for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) px[y * W + x] = (x + y) % 3 ? 0xd08020 : 0xa03060; };
  const lost = (...box) => pageFromRecord(4, W, H, iconPage(W, H, [], { touch: paint(...box) }).rgb, () => {});
  const clean = async pg => (await E.readPage(pg, [set], { tol: 0 })).lines.find(L => L.baseline === 26)?.clean;
  assert.strictEqual(await clean(lost(82, 20, 92, 27)), false, 'an emoji after the last word');
  assert.strictEqual(await clean(lost(84, 8, 100, 50)), true, 'a logo 42 px tall');
});

test('readPage: a row whose colour no pen explains is an open row, a thin rule and a bar\'s rest are not, and a logo is said', async () => {
  const { pageFromRecord } = await import('../tools/read-core.mjs');
  // EFTA00465885: `On Friday, … wrote:` in violet was taken off, and the page certified without it
  const W = 160, H = 120, set = abcSet(), glyphs = new Map(set.byPhy.get(0).map(g => [g.ch, g])), VIOLET = 0x705efa;
  const word = (text, x0, base, ink) => px => [...text].forEach((ch, n) => { const g = glyphs.get(ch); for (let k = 0; k < g.inkC.length; k++) px[(base + g.dy + g.inkR[k]) * W + x0 + 6 * n + g.inkC[k]] = ink; });
  const fill = (x0, y0, x1, y1, c) => px => { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) px[y * W + x] = typeof c === 'function' ? c(x, y) : c; };
  const read = async (...marks) => {
    const px = new Int32Array(W * H).fill(0xffffff); word('ABCABC', 20, 26, 0)(px); for (const m of marks) m(px);
    const rgb = Uint8Array.from({ length: 3 * W * H }, (_, i) => px[i / 3 | 0] >> 8 * (2 - i % 3) & 255);
    const { lines } = await E.readPage(pageFromRecord(4, W, H, rgb, () => {}), [set], { tol: 0 });
    return lines.map(L => (L.set ? L.glyphs.map(g => g.ch).join('') + (L.clean ? '' : ' open') : L.wiped ? `wiped ${L.top}-${L.bot}` : L.fragOnly ? 'rest of a bar' : 'unread'));
  };
  const emoji = (x, y) => ((x + y) % 3 ? 0xd08020 : 0xa03060);
  assert.deepStrictEqual(await read(word('ABC', 20, 60, VIOLET)), ['ABCABC', 'wiped 55-60']);
  assert.deepStrictEqual(await read(fill(20, 50, 34, 62, emoji)), ['ABCABC', 'wiped 50-62']);
  assert.deepStrictEqual(await read(fill(20, 50, 34, 62, emoji), word('BCA', 20, 80, 0)), ['ABCABC', 'wiped 50-62', 'BCA'], 'in its place among the lines');
  // on a line's own rows, too far from its letters for the line to count it: a full stop behind a bar (EFTA00472614)
  assert.deepStrictEqual(await read(fill(120, 20, 134, 26, emoji)), ['ABCABC', 'wiped 20-26']);
  assert.deepStrictEqual(await read(fill(70, 20, 80, 26, emoji)), ['ABCABC open'], 'near them it is the line that is open, once');
  // no text
  assert.deepStrictEqual(await read(fill(10, 60, 150, 61, 0x9080c0)), ['ABCABC'], 'a thin rule');
  assert.deepStrictEqual(await read(fill(20, 50, 60, 90, emoji)), ['ABCABC', 'unread'], 'a logo is no text, but nothing explains it (the account)');
  assert.deepStrictEqual(await read(fill(20, 50, 110, 64, 0), fill(40, 64, 44, 66, emoji)), ['ABCABC'], 'the tail of a letter under a bar');
  assert.deepStrictEqual(await read(fill(20, 50, 110, 64, 0), fill(111, 60, 117, 61, x => (x % 2 ? 0x0000ed : 0xd08020))), ['ABCABC'], 'the end of an underline out of a bar');
  assert.deepStrictEqual(await read(fill(20, 50, 110, 64, 0), fill(111, 56, 119, 62, emoji)), ['ABCABC', 'wiped 56-62'], 'a sign out of a bar');
});

test('colourInk: a coloured hyphen between two spaces is its text\'s, and one no pen explains is recorded as lost', () => {
  // `arrive - about` in blue read `arrive about`, certified (EFTA01141414)
  const W = 80, H = 30, BLUE = [0, 0, 238], ramp = e => BLUE.map(c => (65280 - (255 - c) * e) >> 8);
  const page = (dash, x0) => {
    const rgb = new Uint8Array(3 * W * H).fill(255), put = (x, y, c) => rgb.set(c, 3 * (y * W + x));
    for (let y = 8; y < 20; y++) { put(10, y, BLUE); put(11, y, ramp(90)); }        // an `l`, the pen
    dash.forEach((c, k) => { put(x0 + k, 14, c); put(x0 + k, 13, ramp(20)); });
    const c = E.colourInk(W, H, rgb, 3);
    return { read: c.gray[14 * W + x0 + 1] === 0 && !!c.converted[14 * W + x0 + 1], lost: c.lost ? c.lost.reduce((n, v) => n + (v > 0), 0) : 0 };
  };
  const dash = [ramp(66), BLUE, BLUE, BLUE, ramp(66)], red = dash.map(([r, g, b]) => [b, g, r]);
  assert.deepStrictEqual(page(dash, 20), { read: true, lost: 0 });                  // 9 px off
  assert.deepStrictEqual(page(dash, 40), { read: false, lost: 0 });                 // 29 px off: nobody's
  assert.deepStrictEqual(page(red, 20), { read: false, lost: 0 });                  // another colour, three dark pixels in a row
  // the upper dot of a `:` that a bar cuts: three dark pixels round a corner, one byte pattern off the pen
  const rgb = new Uint8Array(3 * W * H).fill(255), put = (x, y, c) => rgb.set(c, 3 * (y * W + x));
  for (let y = 8; y < 20; y++) put(10, y, BLUE);
  put(20, 12, [155, 155, 247]); put(19, 13, [89, 89, 244]); put(20, 13, [57, 57, 241]); put(21, 13, [249, 250, 252]);
  assert.strictEqual([...E.colourInk(W, H, rgb, 3).lost ?? []].filter(Boolean).length, 3);
});

// ---- short quote bars (LAWS §15): under 40 px a gray stroke is a rule only when it is all a bar is ----
const barsOf = page => E.detectObjects(page).objects.filter(o => o.type === 'vrule').map(o => [o.x0, o.y0, o.x1, o.y1].join());

test('detectObjects: a quote bar beside one or two lines is a rule — single, nested, and cut by a redaction', () => {
  const draw = bars => { const page = makePage(200, 120); for (const [x, y0, y1, v = 204] of bars) fillRect(page, x, y0, x + 1, y1, v); return page; };
  assert.deepStrictEqual(barsOf(draw([[50, 20, 38]])), ['50,20,51,38'], 'one line, 18 px');
  assert.deepStrictEqual(barsOf(draw([[50, 20, 56, 203]])), ['50,20,51,56'], 'two lines, 36 px');
  // a quote in a quote: the outer bar beside the inner one, 14 px and 19 px apart
  assert.deepStrictEqual(barsOf(draw([[51, 37, 73], [65, 37, 73], [84, 37, 55]])), ['51,37,52,73', '65,37,66,73', '84,37,85,55']);
  // EFTA00846727: a redaction over the margin leaves the bar of a long quote in pieces
  const cut = draw([[56, 10, 70]]);
  for (const [y0, y1] of [[25, 45], [62, 80]]) { fillRect(cut, 40, y0, 160, y1, 0); fillRect(cut, 40, y1, 160, y1 + 1, 170); }
  assert.deepStrictEqual(barsOf(cut), ['56,10,57,25', '56,46,57,62']);
  // EFTA01007504, EFTA00837128: the redaction begins at the bar, or a pixel before it
  for (const from of [50, 49]) { const page = draw([[50, 20, 54]]); fillRect(page, from, 54, from + 38, 72, 0); assert.deepStrictEqual(barsOf(page), ['50,20,51,54'], `from ${from}`); }
  // EFTA00967422: a redaction 6 px off, with a soft corner of its own
  const near = draw([[50, 20, 56]]); fillRect(near, 57, 20, 150, 37, 0); fillRect(near, 56, 36, 57, 37, 223);
  assert.deepStrictEqual(barsOf(near), ['50,20,51,56']);
  // its own rows are masked, the row above and below it stays open
  const page = draw([[50, 20, 38]]), { mask } = E.detectObjects(page);
  for (let y = 20; y < 38; y++) assert.ok(mask[y * 200 + 50], `row ${y}`);
  assert.ok(!mask[19 * 200 + 50] && !mask[38 * 200 + 50]);
});

test('an underlined blank has no crumbs: a dash in another column on its rows is a □', async () => {
  // no letter of the set is this flat stroke, and it lies on the row of a blank far to the right (a rule's own crumbs are
  // forgiven: an underline ends in pieces between two descenders)
  const set = abcSet(), W = 400, H = 60;
  for (const [what, x0, x1] of [['nothing', 0, 0], ['a blank', 300, 304]]) {
    const page = makePage(W, H); drawWord(page, set, 'ABCAB', [20, 26, 32, 60, 66], 30);
    for (let x = 44; x < 53; x++) page.gray[27 * W + x] = 40;
    for (let x = x0; x < x1; x++) page.gray[27 * W + x] = 0;
    const L = (await E.readPage(page, [set], { tol: 0 })).lines.find(q => q.baseline === 30);
    assert.ok(L && L.fails.some(c => c >= 44 && c < 53) && !L.clean, `${what}: □ ${L?.fails}`);
  }
});

test('detectObjects: a black stroke as long as one space of Times 12 pt, alone, is an underlined blank', async () => {
  const W = 200, H = 90, set = abcSet();
  const page = (bytes, ...more) => { const p = makePage(W, H); drawWord(p, set, 'ABC', [30, 36, 42], 26); bytes.forEach((v, k) => { p.gray[60 * W + 30 + k] = v; }); for (const [x, y, v] of more) p.gray[y * W + x] = v; return p; };
  const read = async p => (await E.readPage(p, [set], { tol: 0 })).lines.map(L => (L.set ? L.clean : 'open'));
  const named = p => E.detectObjects(p).objects.filter(o => o.name === 'underlined blank').map(o => [o.type, o.x0, o.x1, o.y0, o.y1]);
  for (const bytes of [[0, 0, 0, 0], [210, 0, 0, 0, 44], [195, 0, 0, 0, 59]]) {          // where it starts between two pixels does not matter
    assert.deepStrictEqual(named(page(bytes)), [['rule', 30, 30 + bytes.length, 60, 61]]);
    assert.deepStrictEqual(await read(page(bytes)), [true]);
  }
  // another length, a lighter stroke, two rows, or ink near it: nobody has shown what it is
  for (const bytes of [[210, 0, 0, 0, 165], [0, 0, 0, 0, 104], [9, 9, 9, 9], [0, 0, 0]]) assert.deepStrictEqual(await read(page(bytes)), [true, 'open'], String(bytes));
  for (const near of [[31, 61, 0], [48, 60, 90], [32, 50, 90]]) assert.deepStrictEqual(named(page([0, 0, 0, 0], near)), [], String(near));
});

test('detectObjects: what only looks like a short quote bar stays ink', () => {
  const none = (what, draw) => { const page = makePage(200, 120); draw((x0, y0, x1, y1, v) => fillRect(page, x0, y0, x1, y1, v)); assert.deepStrictEqual(barsOf(page), [], what); };
  none('14 px: a letter can be that tall', f => f(50, 20, 51, 34, 204));
  none('two bytes: a stroke with soft ends', f => { f(50, 20, 51, 37, 204); f(50, 37, 51, 38, 208); });
  none('a soft row above it', f => { f(50, 20, 51, 38, 204); f(50, 19, 51, 20, 100); });
  none('ink at its side: a serif, the edge of a picture', f => { f(50, 20, 51, 38, 204); f(51, 30, 52, 31, 230); });
  none('a letter 5 px before it: `a|`', f => { f(50, 20, 51, 38, 204); f(42, 26, 46, 34, 0); });
  none('a letter 4 px after it: `|a`', f => { f(50, 20, 51, 38, 204); f(55, 26, 59, 34, 0); });
  none('the stem of a gray `L`: its foot is no redaction', f => { f(50, 20, 51, 38, 204); f(50, 38, 62, 39, 204); });
  none('a letter as high as it: `|  k`', f => { f(50, 20, 51, 38, 204); f(62, 21, 64, 34, 0); });
});

test('readPage: a line beside a short quote bar is certified, and the bar is no letter of it', async () => {
  const I = makeGlyph('l', Array(18).fill('~'), { dy: -14, adv: 4 }), set = makeSet('synth', [...abcSet().byPhy.get(0), I]);
  const page = makePage(120, 60);
  fillRect(page, 20, 16, 21, 34, I.bytes[0]);            // the byte an `l` of this font has, and its height
  drawWord(page, set, 'ABC', [30, 36, 42], 30);
  const { lines } = await E.readPage(page, [set], { tol: 0 });
  assert.deepStrictEqual(lines.map(L => [L.glyphs.map(g => g.ch).join(''), L.fails.length, L.residual ?? 0]), [['ABC', 0, 0]]);
});

test('detectObjects: a run that reaches the right or bottom page edge is closed — a full-width separator is a rule', () => {
  // the sentinel column (row) is one blank, and a dark run closed only on
  // its second (EFTA01987274 y218: the separator under the first header)
  const page = makePage(100, 80);
  fillRect(page, 10, 20, 100, 21, 0);
  fillRect(page, 50, 30, 51, 80, 0);
  const { objects } = E.detectObjects(page);
  assert.ok(objects.some(o => o.type === 'rule' && o.y0 === 20 && o.x0 === 10 && o.x1 === 100), 'the rule to the right edge');
  assert.ok(objects.some(o => o.type === 'vrule' && o.x0 === 50 && o.y0 === 30 && o.y1 === 80), 'the vertical rule to the bottom');
});

test('detectObjects: a drawn bar over 8-pt text, 39 × 7, is a box; a block that size with ragged sides is not', () => {
  // EFTA01987274 y115 `From: ███`, transcribed: a 38-px black body on 6 rows,
  // its top row 101, its soft sides 135 (left) and 165 (right) — under the
  // 40-px run rule and under the 8-row stack floor, it had no object at all
  const page = makePage(120, 40);
  fillRect(page, 41, 15, 79, 16, 101);
  fillRect(page, 41, 16, 79, 22, 0);
  fillRect(page, 40, 15, 41, 16, 183); fillRect(page, 40, 16, 41, 22, 135);
  fillRect(page, 79, 15, 80, 16, 201); fillRect(page, 79, 16, 80, 22, 165);
  assert.deepStrictEqual(boxesOf(E.detectObjects(page).objects), [[40, 15, 79, 22]]);
  // the same block where the column beside it follows a shape (a big
  // letter's stroke, white letters on a plate, bold scanned text fused solid)
  const p2 = makePage(120, 40);
  fillRect(p2, 40, 15, 79, 22, 0);
  for (let y = 15; y < 22; y++) p2.gray[y * 120 + 39] = y % 2 ? 255 : 200;
  assert.deepStrictEqual(boxesOf(E.detectObjects(p2).objects), []);
});

test("detectObjects: a glyph's top peeking out of a long bar is no box of its own", () => {
  // EFTA01987274 y250: the top of a letter under `To: ███` makes a 9-px run on
  // the row over the bar, and the bar's own wide rows carried that stack down
  // — a 9 × 9 "box" inside the bar, around which a consumer cut the bar in three
  const page = makePage(300, 40);
  fillRect(page, 20, 11, 250, 19, 0);
  [158, 62, 82, 96, 46, 95, 78, 93, 33].forEach((v, k) => { page.gray[10 * 300 + 100 + k] = v; });   // the glyph's top, as it was
  assert.deepStrictEqual(boxesOf(E.detectObjects(page).objects), [[20, 11, 250, 19]]);
});

test('detectObjects: a short bar resting on a longer one keeps its box', () => {
  // EFTA00402844 p1: a 37-px bar on the `To:` line sits on a long bar of the
  // next line — the box it is must not go with the rows the long bar adds
  const page = makePage(300, 60);
  fillRect(page, 20, 10, 57, 27, 0);       // the short bar, 37 × 17
  fillRect(page, 10, 27, 250, 44, 0);      // the long bar under it
  const boxes = boxesOf(E.detectObjects(page).objects);
  assert.ok(boxes.some(b => b[0] === 20 && b[2] === 57 && b[1] === 10), JSON.stringify(boxes));
  assert.ok(boxes.some(b => b[0] === 10 && b[2] === 250), 'and the long bar its own');
});

test('detectObjects: a bar drawn a row above the bars it overlaps keeps its box', () => {
  // EFTA00162435 p1 y75: its top row, flat, is all that is its own; below it
  // fuses with two longer bars — and that box masks the dark row the `(`
  // of the line above sits on
  const page = makePage(300, 60);
  fillRect(page, 140, 10, 168, 11, 120);   // its soft top row, one byte
  fillRect(page, 140, 11, 168, 30, 0);
  fillRect(page, 90, 11, 182, 20, 0);      // the bars it overlaps
  fillRect(page, 73, 20, 177, 30, 0);
  assert.ok(boxesOf(E.detectObjects(page).objects).some(b => b[0] === 140 && b[2] === 168 && b[1] === 10));
});

test('detectObjects: a bar touching a taller block on its line keeps a box of its own', () => {
  // EFTA00360919 p1 y75: a one-line bar fused to a two-line block was taken
  // for a glyph kerned against the block and absorbed — no object at all
  const page = makePage(260, 60);
  fillRect(page, 20, 10, 120, 40, 0);      // the block
  fillRect(page, 120, 18, 200, 32, 0);     // the bar beside it
  const boxes = boxesOf(E.detectObjects(page).objects);
  assert.ok(boxes.some(b => b[0] === 20 && b[2] === 120), 'the block');
  assert.ok(boxes.some(b => b[0] === 120 && b[2] === 200 && b[1] === 18 && b[3] === 32), JSON.stringify(boxes));
});

test("detectObjects: a block's columns do not merge with a frame border into a page-wide rule", () => {
  // EFTA00403318 p1: one "vertical rule" 754 px wide masked 87 % of the page
  const page = makePage(160, 200);
  fillRect(page, 5, 5, 6, 195, 0);         // the frame's left border
  fillRect(page, 6, 60, 150, 100, 0);      // a block against it
  const { objects } = E.detectObjects(page);
  assert.ok(!objects.some(o => o.type === 'vrule' && o.x1 - o.x0 > 2), JSON.stringify(objects));
  assert.ok(objects.some(o => o.type === 'vrule' && o.x0 === 5 && o.y0 === 5 && o.y1 === 195), 'the border stays a rule');
});

test('barShapes: bars on paper are bars; slivers, page bands and lone thick rules are not', () => {
  const page = makePage(400, 200), set = abcSet();
  fillRect(page, 60, 20, 160, 38, 0);                   // a bar…
  drawWord(page, set, 'AB', [40, 46], 36);              // …with words before it
  fillRect(page, 60, 80, 63, 98, 0);                    // a 3-px sliver
  fillRect(page, 0, 0, 400, 6, 0);                      // a band along the top edge
  fillRect(page, 50, 140, 350, 146, 0);                 // a 6-row rule, nothing at it
  fillRect(page, 200, 170, 260, 177, 0);                // a 7-row bar…
  drawWord(page, set, 'C', [180], 176);                 // …a word 14 px to its left
  const objects = [[60, 20, 160, 38], [60, 80, 63, 98], [0, 0, 400, 6], [50, 140, 350, 146], [200, 170, 260, 177]]
    .map(([x0, y0, x1, y1]) => ({ type: 'box', x0, y0, x1, y1 }));
  assert.deepStrictEqual(E.barShapes(page, objects).map(v => v.why), [null, 'sliver', 'page edge', 'lone rule', null]);
});

test('barShapes: white letters on a black plate, a bullet and a big stroke are dark shapes', () => {
  const page = makePage(500, 200);
  // a plate 30 rows tall with a "word" of white letters across it — strokes
  // 2 px wide, letters 10 rows tall, as a banner's heading
  fillRect(page, 20, 20, 300, 50, 0);
  for (let k = 0; k < 8; k++) {
    const x = 60 + 18 * k;
    fillRect(page, x, 30, x + 2, 40, 255); fillRect(page, x, 30, x + 8, 32, 255);
    fillRect(page, x + 6, 32, x + 8, 40, 255); fillRect(page, x + 2, 38, x + 5, 40, 255);
  }
  // a filled disc, r 11, and a box on its middle rows
  for (let y = 100; y < 124; y++) for (let x = 340; x < 364; x++)
    if ((x - 351.5) ** 2 + (y - 111.5) ** 2 <= 121) page.gray[y * 500 + x] = 0;
  // a T: its bar a box, its stem 8 px thick and 40 tall, no object
  fillRect(page, 380, 140, 460, 150, 0); fillRect(page, 416, 150, 424, 190, 0);
  const objects = [[20, 20, 300, 26], [344, 106, 360, 118], [380, 140, 460, 150]]
    .map(([x0, y0, x1, y1]) => ({ type: 'box', x0, y0, x1, y1 }));
  assert.deepStrictEqual(E.barShapes(page, objects).map(v => v.why), ['dark shape', 'dark shape', 'dark shape']);
});

test('barShapes: a block of header bars is bars — separators are slots, line seams no lettering', () => {
  // three lines of bars that touch, their separators (`<`, `>,`) open on paper
  // between bars of a line and closed by the bars above and below
  const page = makePage(400, 120);
  fillRect(page, 40, 20, 180, 38, 0); fillRect(page, 196, 20, 330, 38, 0);
  fillRect(page, 30, 38, 150, 55, 0); fillRect(page, 168, 38, 300, 55, 0);
  fillRect(page, 60, 55, 320, 72, 0);
  for (let x = 30; x < 330; x++) page.gray[38 * 400 + x] = page.gray[38 * 400 + x] ? 255 : 170;   // a soft seam row
  const objects = [[40, 20, 180, 38], [196, 20, 330, 38], [30, 39, 150, 55], [168, 39, 300, 55], [60, 55, 320, 72]]
    .map(([x0, y0, x1, y1]) => ({ type: 'box', x0, y0, x1, y1 }));
  assert.deepStrictEqual(E.barShapes(page, objects).map(v => v.bar), [true, true, true, true, true]);
});

// ---- the account of a page's ink (LAWS §18) ----
// Everything on the page that no letter of the lines covers is asked for: what the cleanup masks as well.
const soloLine = (set, glyphs, baseline) => ({ set, phy: 0, baseline, glyphs, fails: [], frags: [], failPix: new Map(), residual: 0, clean: true, top: baseline - 5, bot: baseline });
const at = (ch, pen) => ({ ch, pen, adv: 6 });

test('account: letters, bars, lines and what hangs on a bar explain ink; a comma, a dash row and a colon do not', () => {
  const set = abcSet(), W = 240, H = 90, page = makePage(W, H);
  drawWord(page, set, 'ABCAB', [20, 26, 32, 38, 44], 30);
  fillRect(page, 80, 14, 130, 32, 0); fillRect(page, 80, 32, 130, 33, 118);           // a bar with a soft row under it
  fillRect(page, 95, 33, 98, 35, 60);                                                 // the tail of a letter under the bar
  for (let x = 18; x < 52; x++) if (x < 30 || x > 33) page.gray[33 * W + x] = 0;      // an underline, left out round a descender,
  page.gray[33 * W + 31] = 40; page.gray[33 * W + 52] = 140;                          // …its bit there, and its soft end
  for (let x = 20; x < 60; x += 2) page.gray[60 * W + x] = 153;                       // a dotted line
  const lines = [soloLine(set, [at('A', 20), at('B', 26), at('C', 32), at('A', 38), at('B', 44)], 30)];
  const places = () => E.account(page, lines, []).filter(q => !q.tip).map(q => [q.x0, q.x1, q.y0, q.y1]);
  assert.deepStrictEqual(places(), []);
  assert.deepStrictEqual(E.account(page, lines, []).map(q => [q.x0, q.tip]), [[95, true]], 'the tail is given as a tip');
  // a comma beside the letters, a colon 3 px from the bar, ten dashes that join: each is left, and only they
  fillRect(page, 52, 28, 54, 32, 0);
  for (const y of [22, 28]) fillRect(page, 134, y, 136, y + 2, 0);
  for (let x = 20; x < 70; x++) page.gray[75 * W + x] = [209, 0, 0, 0, 239][x % 5];
  const left = places();
  assert.deepStrictEqual(left.filter(p => p[2] < 40), [[134, 135, 22, 23], [52, 53, 28, 31], [134, 135, 28, 29]]);
  assert.strictEqual(left.filter(p => p[2] === 75).reduce((n, p) => n + p[1] - p[0] + 1, 0), 40, 'four pixels of each dash (the fifth is all but white)');
  // one letter less: its own pixels are left. And what the objects name is explained
  assert.deepStrictEqual(E.account(page, [soloLine(set, lines[0].glyphs.slice(0, 4), 30)], []).filter(q => q.x0 >= 44 && q.x1 < 50 && q.y1 < 32).length, 1);
  assert.ok(!E.account(page, lines, [{ type: 'rule', name: 'underlined blank', x0: 52, x1: 54, y0: 28, y1: 32 }]).some(q => q.x0 === 52 && q.y0 === 28));
  // coloured ink without its colours at hand: no account, and none is claimed
  assert.strictEqual(E.account({ ...page, converted: new Uint8Array(W * H) }, lines, []), null);
});

test('account: a slash in the narrow gap between two bars is left, the soft sides of the bars are not', () => {
  const set = abcSet(), W = 200, H = 60, page = makePage(W, H), lines = [soloLine(set, [at('A', 20)], 30)]; drawWord(page, set, 'A', [20], 30);
  fillRect(page, 40, 15, 80, 33, 0); fillRect(page, 86, 15, 130, 33, 0); fillRect(page, 80, 15, 81, 33, 150); fillRect(page, 85, 15, 86, 33, 200);
  assert.deepStrictEqual(E.account(page, lines, []), []);
  for (let k = 0; k < 12; k++) page.gray[(30 - k) * W + 81 + (k >> 2)] = 20;
  assert.strictEqual(E.account(page, lines, []).reduce((n, q) => n + q.px, 0), 12);
});

test('account: a bar explains its edge, a tinted panel no letter that stands on it', () => {
  const set = abcSet(), W = 200, H = 60, text = v => { const page = makePage(W, H); fillRect(page, 20, 10, 180, 50, v); drawWord(page, set, 'ABCAB', [60, 66, 72, 78, 84], 30); return page; };
  const page = text(225), L = soloLine(set, [60, 66, 72, 78, 84].map((p, k) => at('ABCAB'[k], p)), 30);
  assert.deepStrictEqual(E.account(page, [L], []).filter(q => !q.tip), []);
  assert.ok(E.account(page, [], []).filter(q => !q.tip).reduce((n, q) => n + q.ink, 0) > 30, 'nobody read them: they are left');
});

test('withAccount: a □ of the next row beside a letter of this one opens it too', () => {
  const set = { ...abcSet(), sizePx: 12 }, W = 200, H = 60, px = (x0, y0, w = 2, h = 3) => Array.from({ length: w * h }, (_, k) => (x0 + k % w) << 16 | (y0 + Math.floor(k / w)));
  const pair = (pens, ink = px(33, 28)) => { const page = makePage(W, H), x = ink[0] >> 16, L = soloLine(set, pens.map(p => at('A', p)), 30), M = { ...soloLine(set, [at('B', 120)], 36), fails: [x], failPix: new Map([[x, ink]]), clean: false };
    drawWord(page, set, 'A'.repeat(pens.length), pens, 30); drawWord(page, set, 'B', [120], 36); for (const k of ink) page.gray[(k & 0xffff) * W + (k >> 16)] = 0; E.withAccount(page, [L, M], []); return [L.unsaid ?? null, L.clean, M.fails]; };
  assert.deepStrictEqual(pair([20, 26, 38]), [[33], false, [33]], '`02, 2011`');
  assert.deepStrictEqual(pair([20, 26, 90], px(50, 28)), [null, true, [50]], 'in a wide gap it is the other column\'s');
  // cells whose rows overlap run into one □, wider than what this line lacks (drawn: `$0` for `$40`, `otal` for `Total`)
  assert.strictEqual(pair([20, 34], px(27, 24, 30, 14))[1], false, 'in the middle'); assert.strictEqual(pair([26, 32], px(23, 24, 2, 20))[1], false, 'its first letter');
  assert.strictEqual(pair([20, 26, 32], px(22, 33, 30, 10))[1], true, 'below it');
});

test('withAccount: a box taken over by a cell, white paper as a dotted line, a one-pixel full stop, a row nobody read', () => {
  const set = { ...abcSet(), sizePx: 12 }, H = 60, say = (ink, more = {}, rest = []) => { const page = makePage(200, H), L = { ...soloLine(set, [at('A', 20), at('B', 26), at('C', 60)], 30), ...more }; drawWord(page, set, 'ABC', [20, 26, 60], 30);
    for (const [x, y, v] of ink) page.gray[y * 200 + x] = v; const o = E.withAccount(page, [L, ...rest], []); return [L.clean, L.unsaid ?? null, o.length - 1 - rest.length]; };
  const px = [[34, 28, 0], [35, 28, 0], [34, 29, 0], [35, 29, 0]], key = px.map(([x, y]) => x << 16 | y);
  // `failPix` keeps a □ the line no longer has: another line took it over, and what that one forgives has to be said here
  assert.deepStrictEqual(say(px, { failPix: new Map([[34, key]]) }), [false, [34], 0], 'given up');
  // one black pixel alone was the start of a dotted line over white paper, `Article 1` for `Article 1.` (EFTA00684460)
  assert.deepStrictEqual(say([[34, 29, 0], [35, 29, 90], [34, 28, 200]]), [false, [34], 0], 'its full stop');
  // a full stop of one dark pixel, as in 63 sets of 551; under the line and far from it that is a crumb
  assert.deepStrictEqual(say([[34, 29, 0]]), [false, [34], 0], 'one pixel'); assert.deepStrictEqual(say([[34, 40, 0]]), [true, null, 0], 'a crumb');
  assert.deepStrictEqual(say(px, {}, [{ set: null, glyphs: [], top: 26, bot: 32, fails: [34], residual: 0, fragOnly: false }]), [false, [34], 0], 'an unread row says it, and the line round it lacks it');
});

test('crossed: a letter in the ink of another row is the one that gives every byte, or its line is open', () => {
  // `i` and `l` differ by the gap under the dot, and there the foot of the row above lies
  const bar = '##', i = makeGlyph('i', [bar, bar, '..', bar, bar, bar, bar, bar, bar], { dy: -9, adv: 4 }), l = makeGlyph('l', Array(9).fill(bar), { dy: -9, adv: 4 });
  const soft = makeGlyph('T', Array(9).fill('++++'), { dy: -9, adv: 6 }), solid = makeGlyph('M', Array(9).fill('####'), { dy: -9, adv: 6 }), dot = makeGlyph('.', ['++'], { dy: -1, adv: 4 });
  const set = { ...makeSet('synth', [i, l, soft, solid, dot]), sizePx: 12 }, of = new Map(set.byPhy.get(0).map(g => [g.ch, g]));
  // drawn: letters [character, pen, baseline]; read: the lower row's, and what the upper row has
  const say = (drawn, low, up, more = {}, gray = false) => {
    const page = makePage(80, 50); for (const [ch, pen, y] of drawn) drawGlyph(page, of.get(ch), pen, y);
    const L = soloLine(set, low.map(([ch, pen]) => ({ ...at(ch, pen), adv: of.get(ch).adv })), 30), M = up && { ...soloLine(set, up.map(([ch, pen]) => ({ ...at(ch, pen), adv: of.get(ch).adv })), 24), clean: false, residual: 3, ...more };
    if (gray) { L.moved = []; page.gray.forEach((v, n) => { if (v < 255) { L.moved.push([n % 80, Math.floor(n / 80), v, v]); page.gray[n] = 100 + (v >> 1); } }); }
    E.crossed(page, zeroMask(page), M ? [M, L] : [L], null);
    return [L.glyphs.map(g => g.ch).join(''), L.clean, L.ambiguous?.map(a => a.also.join('')) ?? null];
  };
  const page = (ch, over) => [[over, 19, 24], ['l', 12, 30], [ch, 20, 30]], low = ch => [['l', 12], [ch, 20]];
  assert.deepStrictEqual(say(page('l', 'T'), low('i'), [['T', 19]]), ['ll', true, null], 'an `l` under the other row\'s letter, read as `i`');
  assert.deepStrictEqual(say(page('i', 'T'), low('l'), [['T', 19]]), ['li', true, null], 'and the other way round');
  for (const ch of 'il') assert.deepStrictEqual(say(page(ch, 'T'), low(ch), [['T', 19]]), ['l' + ch, true, null], 'right ones stay');
  assert.deepStrictEqual(say(page('l', 'M'), low('i'), [['M', 19]]), ['li', false, ['l']], 'under a black letter nobody can say');
  assert.deepStrictEqual(say(page('l', 'T'), low('i'), [], { glyphs: [at('T', 60)], fails: [19], failPix: new Map([[19, [19 << 16 | 23, 22 << 16 | 15]]]) }), ['li', false, ['l']], 'nor where the other row is not read');
  // a full stop the other row does not have: without it all comes out, and the `i` is right
  assert.deepStrictEqual(say([['l', 12, 30], ['i', 20, 30]], low('i'), [['.', 20]]), ['li', true, null]);
  // read through another pen, the line's pixels stand for other bytes than the page's (`moved`)
  for (const ch of 'il') assert.deepStrictEqual(say(page('i', 'T'), low(ch), [['T', 19]], {}, true), ['li', true, null], 'of another pen');
  // a sign with no ink of its own, all of it in the stem of a letter of its line
  assert.deepStrictEqual(say([['T', 22, 24], ['M', 20, 30]], [['M', 20], ['.', 21]], [['T', 22]]), ['M.', false, ['']]);
  // rows that share no pixel are not asked
  assert.deepStrictEqual(say(page('i', 'T').slice(1), low('l'), null), ['ll', true, null]);
});

test('withAccount: a crumb beside a □ is no row of its own, further off it is', () => {
  const set = { ...abcSet(), sizePx: 12 }, block = Array.from({ length: 16 }, (_, k) => (60 + k % 4) << 16 | (26 + (k >> 2)));
  const rows = x => { const page = makePage(200, 60), L = { ...soloLine(set, [at('A', 110)], 30), fails: [60], failPix: new Map([[60, block]]), clean: false }, M = soloLine(set, [at('B', 20)], 55); drawWord(page, set, 'A', [110], 30); drawWord(page, set, 'B', [20], 55);
    for (const k of block) page.gray[(k & 0xffff) * 200 + (k >> 16)] = 0; for (let y = 27; y < 30; y++) page.gray[y * 200 + x] = 120; return E.withAccount(page, [L, M], []).filter(l => !l.set).map(l => l.fails[0]); };
  assert.deepStrictEqual([rows(56), rows(40)], [[], [40]]);
});

test('withAccount: a sign between two letters that leave it no room is another row\'s ink', () => {
  // `P'rice`, its quote from the foot of a letter above that nobody read
  const tick = makeGlyph("'", ['#', '#'], { dy: -5, adv: 3 }), set = { ...makeSet('synth', [...abcSet().byPhy.get(0), tick]), sizePx: 12 };
  const read = (at1, at2) => { const page = makePage(200, 60), L = soloLine(set, [at('A', 20), { ch: "'", pen: at1, adv: 3 }, at('B', at2)], 30); drawWord(page, set, "A'B", [20, at1, at2], 30); E.withAccount(page, [L], []); return L.clean; };
  assert.deepStrictEqual([read(23, 26), read(26, 29), read(25, 28)], [false, true, true], 'no room, its own, kerned');
});

test('withAccount: of two tight rows the one whose rows a sign stands on lacks it, whichever has the □', () => {
  // a sign behind the last letter of the upper row was the lower row's □, and the upper one was certified without it
  const set = { ...abcSet(), sizePx: 12 }, W = 200, H = 60, block = (x0, y0, w = 2, h = 2) => Array.from({ length: h * w }, (_, k) => (x0 + k % w) << 16 | (y0 + Math.floor(k / w)));
  const pair = (px, objects = []) => { const page = makePage(W, H), up = soloLine(set, [at('A', 20), at('B', 26)], 30), low = { ...soloLine(set, [at('A', 20), at('B', 26), at('C', 32), at('A', 38)], 41), fails: [px[0] >> 16], failPix: new Map([[px[0] >> 16, px]]), clean: false };
    drawWord(page, set, 'AB', [20, 26], 30); drawWord(page, set, 'ABCA', [20, 26, 32, 38], 41); for (const k of px) page.gray[(k & 0xffff) * W + (k >> 16)] = 0; E.withAccount(page, [up, low], objects); return [up.clean, up.unsaid ?? null]; };
  assert.deepStrictEqual(pair(block(34, 28)), [false, [34]], 'on the baseline of the upper row');
  assert.deepStrictEqual(pair(block(34, 28, 2, 4)), [false, [34]], 'a comma, which hangs below it');
  assert.deepStrictEqual(pair(block(34, 32, 2, 3)), [true, null], 'on the rows of the lower one');
  assert.deepStrictEqual(pair(block(34, 31, 8, 2)), [false, [34]], 'a blank, two rows under it: `Name: ______`');
  assert.deepStrictEqual(pair(block(21, 31, 9, 1)), [true, null], 'an underline of its own letters');
  assert.deepStrictEqual(pair(block(60, 28)), [true, null], 'far behind its end: another column\'s');
  assert.deepStrictEqual(pair(block(26, 25, 3, 5)), [true, null], 'ink its own letters cover');
  assert.deepStrictEqual(pair(block(36, 29, 4, 1), [{ type: 'box', x0: 35, x1: 90, y0: 30, y1: 50 }]), [true, null], 'the soft edge of a bar over the lower row');
});

test('withAccount: a small letter all of whose ink is a bigger letter\'s of another line is none', () => {
  // two full stops were read from the stems of `Departure` in the cell beside them (EFTA00562460), and the line was certified
  const dot = makeGlyph('.', ['##', '##'], { dy: -2, adv: 3 }), stem = makeGlyph('l', ['##', '##', '##', '##', '##'], { dy: -5, adv: 3 }), set = { ...makeSet('synth', [...abcSet().byPhy.get(0), dot, stem]), sizePx: 12 };
  const read = shift => { const page = makePage(200, 60), L = soloLine(set, [at('B', 20), at('B', 26), { ch: '.', pen: 60 + shift, adv: 3 }], 30), M = soloLine(set, [{ ch: 'l', pen: 60, adv: 3 }, at('B', 66)], 33);
    drawWord(page, set, 'BB.', [20, 26, 60 + shift], 30); drawWord(page, set, 'lB', [60, 66], 33); E.withAccount(page, [L, M], []); return [L.clean, L.unsaid ?? null, M.clean]; };
  assert.deepStrictEqual(read(0), [false, [60], true]); assert.deepStrictEqual(read(-4), [true, null, true], 'a full stop with ink of its own');
});

test('withAccount: what is left opens its line or is an open row; letters and marks stay, an unread row has said it', () => {
  const set = abcSet(), W = 240, H = 120, page = makePage(W, H), word = [at('A', 20), at('B', 26), at('C', 32)];
  drawWord(page, set, 'ABC', [20, 26, 32], 30);
  fillRect(page, 60, 27, 63, 30, 0);                                                  // on the line's rows
  fillRect(page, 100, 60, 104, 64, 0); fillRect(page, 140, 62, 143, 66, 0);           // on no line's rows, two pieces of one row
  fillRect(page, 30, 100, 34, 104, 0);                                                // on a row nobody read
  const line = soloLine(set, word, 30), unread = { set: null, fragOnly: false, top: 98, bot: 106, glyphs: [], fails: [30], residual: 0 };
  const out = E.withAccount(page, [line, unread], []);
  assert.deepStrictEqual([line.unsaid, line.residual, line.clean, line.fails, line.glyphs], [[60], 9, false, [], word]);
  assert.deepStrictEqual(out.map(L => [L.top, L.bot, !!L.unsaid]), [[25, 30, true], [60, 66, true], [98, 106, false]]);
  assert.deepStrictEqual([out[1].set, out[1].fails, out[1].fragOnly], [null, [100], false]);
  // asked twice it says the same, once
  assert.deepStrictEqual(E.withAccount(page, [line, unread], []).length, 3); assert.deepStrictEqual([line.unsaid, line.residual], [[60], 9]);
  // where no line is certified there is nothing to hold to account
  assert.deepStrictEqual(E.withAccount(page, [{ ...soloLine(set, word, 30), fails: [50], clean: false }], []).length, 1);
  // the tail of a hidden letter is named on its line, and costs nothing
  const p2 = makePage(W, H); drawWord(p2, set, 'ABC', [20, 26, 32], 30); fillRect(p2, 60, 20, 110, 31, 0); fillRect(p2, 70, 31, 73, 34, 90);
  const l2 = soloLine(set, word, 30); E.withAccount(p2, [l2], []); assert.deepStrictEqual([l2.frags, l2.residual, l2.clean], [[70], 0, true]);
});

test('detectObjects: a row of signs is no rule, a drawn, dotted or crossed line is one; a list of bullets is no dust', () => {
  const W = 300, H = 120, rules = draw => { const p = makePage(W, H); draw(p, (y, f, x0 = 40, x1 = 120) => { for (let x = x0; x < x1; x++) p.gray[y * W + x] = f(x - x0); }); const { objects, mask } = E.detectObjects(p); return [objects.map(o => o.type), mask.reduce((n, v, i) => n + (v && p.gray[i] < 255 ? 1 : 0), 0)]; };
  const dash = k => [209, 0, 0, 40, 239][k % 5], equals = k => (k % 9 === 8 ? 197 : 152), under = k => (k % 8 === 7 ? 145 : 119);
  assert.deepStrictEqual(rules((p, row) => row(50, dash)), [[], 0], 'dashes');
  assert.deepStrictEqual(rules((p, row) => { row(48, equals); row(51, equals); }), [[], 0], 'equals signs');
  assert.deepStrictEqual(rules((p, row) => row(50, under)), [[], 0], 'underscores');
  assert.deepStrictEqual(rules((p, row) => row(50, () => 0)), [['rule'], 80], 'a drawn line');
  assert.deepStrictEqual(rules((p, row) => row(50, k => (k % 2 ? 255 : 153))), [['rule'], 40], 'a dotted line');
  assert.deepStrictEqual(rules((p, row) => row(50, k => (k % 20 < 2 ? 60 : 0))), [['rule'], 80], 'letters cross it');
  // five dots one under the other, 13 px apart; the same dots as a cloud
  const dots = spots => rules(p => { for (const [x, y] of spots) fillRect(p, x, y, x + 3, y + 3, 0); fillRect(p, 200, 40, 204, 60, 0); })[1];
  assert.strictEqual(dots([0, 1, 2, 3, 4].map(k => [24, 30 + 13 * k])), 0, 'a list');
  assert.strictEqual(dots([[24, 30], [31, 38], [25, 47], [34, 55], [28, 64]]), 45, 'specks');
});

test('detectObjects: typed underscores that join are no rule, a drawn line whose bytes swing stays one', () => {
  const W = 420, H = 60, masked = (rows, x0 = 40, n = 160) => { const p = makePage(W, H); for (const [y, f] of rows) for (let k = 0; k < n; k++) p.gray[y * W + x0 + k] = f(k); const { objects, mask } = E.detectObjects(p); return [objects.map(o => o.type), mask.reduce((m, v, i) => m + (v && p.gray[i] < 243 ? 1 : 0), 0)]; };
  // Times 16 on a mail's left margin: a pale row over a dark one, two pixels of seam every eight (EFTA00653484 p1 y539). The pale row
  // was a rule, and its margin took the dark one with it
  const seam = (body, joint) => k => (k % 8 === 7 || k % 8 === 0 ? joint : body);
  assert.deepStrictEqual(masked([[30, seam(204, 198)], [31, seam(140, 131)]]), [[], 0], 'pale over dark');
  assert.deepStrictEqual(masked([[30, seam(204, 198)]]), [[], 0], 'the pale row alone');
  // 13.33 px: each third seam is one level deep, 114 beside 115 (EFTA00676772 p3 y330)
  const third = [115, 115, 115, 115, 115, 120, 115, 115, 115, 115, 115, 115, 114, 115, 115, 115, 115, 115, 92, 113];
  assert.deepStrictEqual(masked([[30, k => third[k % 20]]], 40, 320), [[], 0], 'faint seams');
  // the foot of a `/` over the end of the row (EFTA00211385 p1 y373)
  assert.deepStrictEqual(masked([[29, k => (k > 154 ? 60 : 255)], [30, k => (k > 154 ? 60 : seam(204, 198)(k))], [31, seam(140, 131)]]), [[], 0], 'with a slash');
  // a drawn separator, soft on three rows, its middle one swinging between 120 and 142 (EFTA01256069 p1 y189). And a plain pale line
  const swing = [[29, k => 249 + k % 2], [30, k => Math.round(131 + 11 * Math.cos(2 * Math.PI * k / 2.24))], [31, k => (k ? 255 : 210)]];
  const [types, ink] = masked(swing, 40, 320); assert.deepStrictEqual([types, ink >= 320], [['rule'], true], 'a line drawn soft');
  assert.deepStrictEqual(masked([[30, () => 204], [31, () => 140]])[0], ['rule'], 'a line of two rows');
});

test('readPage: the outer row of a bar that runs into the tops of letters is no rule', async () => {
  // an `l` was certified as an `i`: the first row of a bar just under 40 px, whose soft side a hidden letter darkens there, is 40 px long
  // and began no box, and it ran on over a gap of a pixel into the tops of the letters beside it. As a rule it hid five rows of them, and there an `i` has its gap
  const stem = Array(10).fill('#+'), dot = stem.map((r, k) => (k === 2 ? '..' : r));
  const set = { ...makeSet('synth', [...abcSet().byPhy.get(0), makeGlyph('i', dot, { dy: -10, adv: 3 }), makeGlyph('l', stem, { dy: -10, adv: 3 })]), maxAsc: 10 };
  for (const behind of [true, false]) {
    const page = makePage(200, 70), [x0, x1] = behind ? [19, 58] : [27, 66], pens = behind ? [60, 63] : [19, 22], side = behind ? x1 : x0 - 1;
    drawWord(page, set, 'llABC', [...pens, ...(behind ? [70, 76, 82] : [74, 80, 86])], 40); fillRect(page, x0, 30, x1, 43, 0); fillRect(page, side, 30, side + 1, 43, 170); fillRect(page, side, 30, side + 1, 31, 120);
    const { lines, objects } = await E.readPage(page, [set], { tol: 0 }), L = lines.find(l => l.baseline === 40);
    assert.deepStrictEqual([L.glyphs.filter(g => pens.includes(g.pen)).map(g => g.ch).join(''), L.clean], ['ll', true], JSON.stringify(objects));
    assert.ok(objects.every(o => o.x0 >= x0 - 1 && o.x1 <= x1 + 1), JSON.stringify(objects));
  }
});

test('detectObjects: a drawn line that goes on from the outer row of a bar stays a rule', () => {
  const W = 220, objects = (...lines) => { const page = makePage(W, 60); fillRect(page, 34, 20, 73, 34, 0); fillRect(page, 73, 20, 74, 21, 60); for (const l of lines) fillRect(page, ...l); return E.detectObjects(page).objects.filter(o => o.type === 'rule').map(o => [o.x0, o.x1]); };
  assert.deepStrictEqual(objects([74, 20, 84, 21, 60]), [[34, 73]], 'under 16 px it is none, the arm of a `T`');
  assert.deepStrictEqual(objects([24, 20, 34, 21, 60], [74, 20, 130, 21, 60]), [[24, 130]], 'but the end of a line that passes the bar is');
  const cell = makePage(W, 60); fillRect(cell, 34, 21, 150, 40, 218); fillRect(cell, 24, 20, 150, 21, 60);
  assert.deepStrictEqual(E.detectObjects(cell).objects.filter(o => o.type === 'rule').map(o => [o.x0, o.x1]), [[24, 150]], 'and the border on a gray cell');
  assert.deepStrictEqual(objects([74, 20, 130, 21, 80]), [[34, 130]], 'a long gray one');
  assert.deepStrictEqual(objects([75, 20, 76, 21, 0], [77, 20, 130, 21, 80]), [[34, 130]], 'with the top of a letter between them');
  assert.deepStrictEqual(objects([75, 20, 77, 21, 0], [78, 20, 80, 21, 0]), [[34, 73]], 'only the tops of letters');
});

test('detectObjects: typed underscores that run into a bar are no rule, whatever its edges are; a drawn line that does is', () => {
  // `Name: ____███` was certified without its underscores
  const W = 300, seam = k => (k % 8 === 7 ? 81 : k % 8 === 0 ? 84 : 78), hidden = (f, x0, x1, bar, soft = [0, 0]) => {
    const page = makePage(W, 60); for (let x = x0; x < x1; x++) { page.gray[33 * W + x] = f(x - x0); page.gray[34 * W + x] = f(x - x0) + 150; }
    fillRect(page, ...bar, 0); const [x, y, u, v] = bar; if (soft[0]) for (let r = y; r < v; r++) for (const c of [x - 1, u]) page.gray[r * W + c] = (page.gray[r * W + c] * soft[0]) >> 8; if (soft[1]) for (let c = x; c < u; c++) page.gray[v * W + c] = (page.gray[v * W + c] * soft[1]) >> 8;
    const { mask } = E.detectObjects(page); let n = 0; for (let c = x0; c < x1; c++) if ((c < x - 3 || c > u + 3) && mask[33 * W + c]) n++; return n; };
  const line = () => 78, all = [[[70, 20, 160, 37], 'over the last'], [[20, 20, 62, 37], 'over the first'], [[56, 20, 80, 37], 'over the middle'], [[70, 20, 160, 34], 'its foot on the row'], [[56, 20, 80, 33], 'right above']];
  for (const soft of [[0, 0], [153, 0], [0, 153], [91, 196]]) for (const [bar, name] of all) assert.strictEqual(hidden(seam, 40, 104, bar, soft), 0, `${name}, soft ${soft}`);
  assert.strictEqual(hidden(seam, 40, 64, [63, 20, 160, 37]), 0, 'three of them');
  for (const [bar, name] of all) assert.ok(hidden(line, 40, 104, bar) >= 20, `drawn, ${name}`);
  assert.ok(hidden(line, 40, 64, [63, 20, 160, 37]) >= 16, 'drawn, short');
});

test('account: typed underscores nobody read are left, beside a bar and under it as well; a drawn line is not', () => {
  const set = abcSet(), W = 300, H = 60, L = () => soloLine(set, [at('A', 20)], 30);
  const left = (f, bar) => { const page = makePage(W, H); drawWord(page, set, 'A', [20], 30); for (let k = 0; k < 160; k++) { page.gray[44 * W + 40 + k] = f(k)[0]; page.gray[45 * W + 40 + k] = f(k)[1]; }
    if (bar) fillRect(page, ...bar, 0); return E.account(page, [L()], []).reduce((n, q) => n + q.px, 0); };
  const typed = k => (k % 8 === 7 || k % 8 === 0 ? [198, 131] : [204, 140]), drawn = () => [204, 140];
  assert.ok(left(typed) >= 160, 'a row on its own');
  assert.ok(left(typed, [100, 34, 150, 46]) >= 80, 'a bar over its middle: what is in sight on both sides of it');
  assert.ok(left(typed, [30, 30, 60, 50]) >= 200, 'a bar over its start'); assert.ok(left(typed, [30, 30, 130, 50]) >= 100, 'over more than half of it');
  // what a bar hides is no seam that is missing, and the steps are counted on across it, whole pixels or not
  for (const step of [7.11, 8, 9.33]) for (const [x0, x1] of [[40, 160], [140, 370], [140, 640]]) {
    const w = 800, page = makePage(w, H), at = new Set(); for (let k = 1; k * step < 690; k++) at.add(Math.floor(40 + k * step)).add(Math.ceil(39.7 + k * step));
    for (let x = 40; x < 730; x++) { page.gray[44 * w + x] = at.has(x) ? 198 : 204; page.gray[45 * w + x] = at.has(x) ? 131 : 140; } fillRect(page, x0, 34, x1, 50, 0);
    assert.ok(E.account(page, [], []).reduce((n, q) => n + q.px, 0) >= 2 * (690 - x1 + x0) - 20, `${step} px, a bar from ${x0} to ${x1}`);
  }
  assert.deepStrictEqual([left(drawn), left(drawn, [100, 34, 150, 46])], [0, 0]);
  // three of them before a bar, one row high, at its foot: no end of a hidden link's underline, which has no seams
  const tips = f => { const page = makePage(W, H); drawWord(page, set, 'A', [20], 30); for (let k = 0; k < 24; k++) page.gray[45 * W + 40 + k] = f(k)[1]; fillRect(page, 63, 34, 130, 47, 0); return E.account(page, [L()], []).map(q => q.tip); };
  assert.deepStrictEqual([tips(typed), tips(drawn)], [[false], []]);
});

test('account: a coloured block explains nothing darker than itself in any of its three colours', () => {
  const set = abcSet(), W = 200, H = 60, L = soloLine(set, [at('A', 20)], 30);
  const left = (paper, pen) => { const page = makePage(W, H); drawWord(page, set, 'A', [20], 30); page.rgb = new Uint8Array(3 * W * H); for (let i = 0; i < W * H; i++) page.rgb.fill(page.gray[i], 3 * i, 3 * i + 3);
    const put = (x, y, c) => page.rgb.set(c, 3 * (y * W + x)); for (let y = 10; y < 46; y++) for (let x = 60; x < 160; x++) put(x, y, paper); for (let k = 0; k < 11; k++) put(104 - (k >> 2), 20 + k, pen);      // a stroke one pixel wide
    return E.account(page, [L], []).reduce((n, q) => n + q.px, 0); };
  // the darkest channel of pure yellow is 0, as black's is: a black `7` in a yellow cell counted as the cell's own edge
  for (const [name, paper] of [['yellow', [255, 255, 0]], ['orange', [255, 192, 0]], ['red', [255, 0, 0]]]) assert.strictEqual(left(paper, [0, 0, 0]), 11, `black on ${name}`);
  assert.strictEqual(left([255, 255, 0], [255, 250, 4]), 0, 'a shade of its own');
});

test('withAccount: of two cells on one row the nearer lacks the sign, and between them both do', () => {
  const set = { ...abcSet(), sizePx: 12 }, W = 200, H = 60;
  const open = x => { const page = makePage(W, H), left = soloLine(set, [at('A', 20), at('B', 26), at('C', 32), at('A', 38)], 30), right = soloLine(set, [at('B', 70), at('C', 76)], 30); drawWord(page, set, 'ABCA', [20, 26, 32, 38], 30); drawWord(page, set, 'BC', [70, 76], 30);
    fillRect(page, x, 27, x + 2, 30, 0); E.withAccount(page, [left, right], []); return [left.unsaid ?? null, right.unsaid ?? null]; };
  assert.deepStrictEqual(open(45), [[45], null], 'a full stop behind the first, whose start is further off than the second\'s');
  assert.deepStrictEqual(open(67), [null, [67]], 'a sign right before the second');
  assert.deepStrictEqual(open(55), [[55], [55]], '`$      300`: it may be either\'s');
});

test('wipedRows: wiped colour that the letters of a line cover is no open row', () => {
  // the tail of a `g`, under the rows of its line: the line of the second look has it back (EFTA01140206 p1 y257)
  const tail = makeGlyph('g', ['####', '#..#', '####', '...#', '...#', '...#', '####'], { dy: -3, adv: 6 }), set = { ...makeSet('synth', [...abcSet().byPhy.get(0), tail]), sizePx: 12 }, W = 120, H = 60;
  const rows = read => { const page = { ...makePage(W, H), lost: new Uint8Array(W * H), whitened: new Uint8Array(W * H) }; for (let y = 31; y < 34; y++) for (let x = 26; x < 30; x++) if (y === 33 || x === 29) page.lost[y * W + x] = page.whitened[y * W + x] = 1;
    return E.wipedRows(page, { mask: new Uint8Array(W * H), objects: [] }, [soloLine(set, [at('A', 20), ...(read ? [at('g', 26)] : [])], 30)]).length; };
  assert.deepStrictEqual([rows(true), rows(false)], [0, 1]);
});

test('readPage: a row of underscores is read, though it lies all below its baseline', async () => {
  const bar = makeGlyph('_', ['#######+', '+++++++~'], { dy: 2, adv: 8 }), set = makeSet('synth', [...abcSet().byPhy.get(0), bar]), page = makePage(160, 60);
  drawWord(page, set, 'ABC', [10, 16, 22], 30); for (let k = 0; k < 8; k++) drawGlyph(page, bar, 40 + 8 * k, 30);
  const { lines } = await E.readPage(page, [set], { tol: 0 });
  assert.deepStrictEqual(lines.map(L => [L.baseline, L.glyphs.map(g => g.ch).join(''), L.clean]), [[30, 'ABC', true], [30, '________', true]]);
});

test('readPage: struck out is what the stroke covers by half, at the height of a stroke, and it costs the certificate', async () => {
  const set = { ...abcSet(), sizePx: 10 }, W = 200, word = 'ABCABCABCABCABCABC', pens = [...word].map((_, i) => 10 + 6 * i);
  const read = async draw => { const page = makePage(W, 60); drawWord(page, set, word, pens, 40); draw(page); return (await E.readPage(page, [set], { tol: 0 })).lines.filter(L => L.set).map(L => [L.baseline, L.glyphs.map(g => g.ch).join(''), !!L.struck, L.clean]); };
  // the stroke begins two pixels into the eighth letter, of which it covers four of six, and ends one pixel into the last
  const [line] = await read(p => fillRect(p, 54, 37, 113, 38, 0));
  assert.deepStrictEqual(line, [40, 'ABCABCAC', true, false]);
  // the underline of the row above stands a whole em over the baseline of small print: no stroke, though ink is above and below it
  assert.deepStrictEqual(await read(p => { drawWord(p, set, word, pens, 27); fillRect(p, 8, 30, 120, 31, 0); }), [[27, word, false, true], [40, word, false, true]]);
});

test('readPage: a sign in the margin of a bar is not the rest of a hidden letter', async () => {
  // `From:` was certified as `From` (EFTA00828545): in the margin of the bar, where the colon shows as on white paper, its cells
  // counted as hidden. Two signs found by drawing some 3,500 at random; every pixel of them is in sight
  for (const [pat, y0, y1] of [[['##.', '~~.', '#+.', '...', '+.#', '.#~', '.+.'], 26, 33], [['+~#.', '+~##', '+~#+', '....', '#~.#', '.~.#', '...#'], 27, 31]]) {
    const w = pat[0].length, sign = makeGlyph(':', pat, { dy: -7, adv: w + 1 }), set = makeSet('synth', [...abcSet().byPhy.get(0), sign]), page = makePage(200, 70);
    drawWord(page, set, 'ABC:', [10, 16, 22, 28], 34); fillRect(page, 29 + w, y0, 120, y1, 0);
    for (let y = y0; y < y1; y++) page.gray[y * 200 + 28 + w] = (page.gray[y * 200 + 28 + w] * 200) >> 8;      // the bar's soft side
    for (let x = 29 + w; x < 120; x++) page.gray[y1 * 200 + x] = (page.gray[y1 * 200 + x] * 200) >> 8;
    const L = (await E.readPage(page, [set], { tol: 0 })).lines.find(l => l.baseline === 34), text = L.glyphs.map(g => g.ch).join('');
    assert.ok(text === 'ABC:' || !L.clean, `${text}, ${L.clean ? 'certified' : 'open'}`);
  }
});

test('readPage: ink left behind in the first column of a letter is judged like any other', async () => {
  // A letter is read from its first column on, and ink there that is not the letter's was counted against the line without a question
  const q = makeGlyph('q', ['.###', '#..#', '#..#', '.###', '...#', '...#'], { dy: -4, adv: 6 }), ang = makeGlyph('>', ['#...', '.##.', '...#', '.##.', '#...'], { dy: -5, adv: 6 });
  const set = makeSet('synth', [...abcSet().byPhy.get(0), q, ang]), W = 160;
  const read = async draw => { const page = makePage(W, 60); draw(page); return (await E.readPage(page, [set], { tol: 0 })).lines.filter(L => L.set); };
  const say = L => [L.glyphs.map(g => g.ch).join(''), L.clean, L.residual, L.fails.length, L.frags.length];
  // the end of the underline before the hook of a `q`, on the underline's own row (EFTA00408522). A row higher it is nobody's
  const link = y => read(p => { drawWord(p, set, 'ABqC', [10, 16, 60, 70], 30); fillRect(p, 6, 31, 58, 32, 0); fillRect(p, 66, 31, 140, 32, 0); p.gray[y * W + 60] = 180; });
  assert.deepStrictEqual(say((await link(31))[0]), ['ABqC', true, 0, 0, 0]);
  assert.deepStrictEqual(say((await link(29))[0]), ['ABqC', false, 1, 0, 0]);
  // what stands out of a bar beside a `>` is the bar's rest, and named so (EFTA00529841). With the bar 20 px off it is ink nobody explains
  const beside = x1 => read(p => { drawWord(p, set, 'AB', [10, 16], 40); fillRect(p, 30, 28, x1, 46, 0); drawWord(p, set, '>', [80], 40); drawWord(p, set, 'C', [90], 40); p.gray[37 * W + 80] = 246; });
  assert.deepStrictEqual(say((await beside(80))[0]), ['AB>C', true, 0, 0, 1]);
  assert.deepStrictEqual(say((await beside(60))[0]), ['AB>C', false, 1, 0, 0]);
  // the top of a letter of the next row, under the first column of one of this (EFTA00330275 p2)
  const two = async below => { const tall = makeSet('tall', [...tallSet().byPhy.get(0), makeGlyph('F', ['#..', '...', '#..', '#..', '#..', '#..', '#..', '#..'], { dy: -8, adv: 6 })]), page = makePage(60, 60);
    drawWord(page, tall, 'yT', [20, 5], 20); drawWord(page, tall, 'A', [11], 20); if (below) drawWord(page, tall, 'FA', [11, 20], 29); else page.gray[21 * 60 + 11] = 0; return (await E.readPage(page, [tall], { tol: 0 })).lines.filter(L => L.set).map(say); };
  assert.deepStrictEqual(await two(true), [['TAy', true, 0, 0, 0], ['FA', true, 0, 0, 0]]);
  assert.strictEqual((await two(false))[0][1], false);
});

test('withAccount: a lone speck far from a line is an open row of its own, and no □ of the line', () => {
  // a drawn point at the page's right edge (EFTA00880826): the line reads whole, the page does not
  const set = { ...abcSet(), sizePx: 12 }, W = 300, dot = (x, y, w = 2, h = 2) => Array.from({ length: w * h }, (_, k) => (x + k % w) << 16 | (y + Math.floor(k / w)));
  const say = (ink, { glyphs = [at('A', 20), at('B', 26)], v = 100, more = () => {} } = {}) => { const page = makePage(W, 90), x = ink[0] >> 16; for (const g of glyphs) drawWord(page, set, g.ch, [g.pen], 40);
    for (const k of ink) page.gray[(k & 0xffff) * W + (k >> 16)] = v; more(page);
    const L = { ...soloLine(set, glyphs, 40), fails: [x], failPix: new Map([[x, ink.slice(0, 4)]]), clean: false }, out = () => E.withAccount(page, [L, soloLine(set, [], 80)].filter(l => l.glyphs.length), []).map(l => (l.set ? [l.clean, l.fails] : [l.top, l.bot, l.fails]));
    const once = out(); assert.deepStrictEqual(out(), once, 'asked again it says the same'); return once; };
  assert.deepStrictEqual(say(dot(250, 38)), [[true, []], [38, 40, [250]]].sort((a, b) => (a.length === 3 ? a[0] : 35) - (b.length === 3 ? b[0] : 35)));
  assert.strictEqual(say(dot(250, 38, 3, 3)).length, 2, 'its last row lies under what the line judged');
  const stays = [[false, [250]]];
  assert.deepStrictEqual(say(dot(60, 38)), [[false, [60]]], 'two ems behind the last letter it can be the line\'s full stop');
  assert.deepStrictEqual(say(dot(250, 38, 2, 2), { glyphs: [at('A', 20), at('B', 280)] }), stays, 'between its letters');
  assert.deepStrictEqual(say(dot(20, 38), { glyphs: [at('A', 120), at('B', 126)] }), [[false, [20]]], 'before its first letter it can be the bullet of a list');
  assert.deepStrictEqual(say(dot(250, 36, 4, 4)), stays, 'bigger than a full stop');
  assert.deepStrictEqual(say(dot(250, 38), { v: 240 }), stays, 'so pale that no row would say it');
  assert.deepStrictEqual(say(dot(250, 38), { more: p => { p.gray[39 * W + 225] = 90; } }), stays, 'not alone: a row of dots, or a word before it');
  assert.deepStrictEqual(say(dot(250, 38), { more: p => fillRect(p, 150, 30, 240, 45, 0) }), stays, 'behind a bar the line goes on');
  assert.deepStrictEqual(say(dot(250, 38), { more: p => { p.converted = new Uint8Array(W * 90); } }), stays, 'where the page has no account, nobody else would say it');
});

// ---- what the two reviews of 2026-12-30 found ----
const seamSet = () => ({ ...makeSet('synth', [...abcSet().byPhy.get(0), makeGlyph('_', ['*++++++*'], { dy: 2, adv: 8 })]), sizePx: 12, maxDesc: 4 });

test('underscores that go on over the next line\'s bar are read to the end, or their line is open', async () => {
  // Forty of them stood right over a bar that begins under the middle: the row was a rule, and a line was certified with the twenty before it (EFTA00338580 p1)
  const W = 300, set = seamSet(), N = 20, page = (soft, line) => { const p = makePage(W, 80); drawWord(p, set, 'AB', [20, 26], 30); drawWord(p, set, 'ABC', [20, 26, 32], 70);
    if (line) fillRect(p, 40, 32, 40 + 8 * N, 33, 127); else for (let k = 0; k < N; k++) drawGlyph(p, set.byPhy.get(0).find(g => g.ch === '_'), 40 + 8 * k, 30);
    fillRect(p, 118, 33, 260, 48, 0); for (let x = 118; x < 260; x++) p.gray[32 * W + x] = (p.gray[32 * W + x] * soft) >> 8; return p; };
  for (const soft of [256, 187]) {
    const upper = (await E.readPage(page(soft), [set], { tol: 0 })).lines.filter(l => (l.baseline ?? l.bot) < 45), n = upper.filter(l => l.set).flatMap(l => l.glyphs).filter(g => g.ch === '_').length;
    assert.ok(n === N || upper.some(l => !l.set || !l.clean), `${n} of ${N} certified, soft row ${soft}`);
  }
  // asked of the line alone: eight of them read, and the ninth shows in the bar's soft row. A bar whose soft row has one byte shows nothing
  const eight = Array.from({ length: 8 }, (_, k) => ({ ...at('_', 40 + 8 * k), adv: 8 })), say = p => { const L = soloLine(set, [at('A', 20), at('B', 26), ...eight], 30); E.withAccount(p, [L], E.detectObjects(p).objects); return L.clean; };
  assert.strictEqual(say(page(187)), false);
  const ends = page(187); for (let x = 104; x < 260; x++) ends.gray[32 * W + x] = x < 118 ? 255 : 187;
  assert.strictEqual(say(ends), true, 'the row ends before the bar');
  // one of them is enough: `No _` before a bar over which five more stand
  const one = many => { const p = makePage(W, 80), L = soloLine(set, [at('A', 98), at('B', 104), { ...at('_', 110), adv: 8 }], 30); drawWord(p, set, 'AB', [98, 104], 30); for (let k = 0; k < many; k++) drawGlyph(p, set.byPhy.get(0).find(g => g.ch === '_'), 110 + 8 * k, 30);
    fillRect(p, 118, 33, 260, 48, 0); for (let x = 118; x < 260; x++) p.gray[32 * W + x] = (p.gray[32 * W + x] * 187) >> 8; E.withAccount(p, [L], E.detectObjects(p).objects); return L.clean; };
  assert.deepStrictEqual([one(6), one(1)], [false, true]);
  // the end of a short bar whose soft row happens to have the byte of a pale `_` is no end of a sign (drawn)
  const pale = { ...makeSet('synth', [...abcSet().byPhy.get(0), makeGlyph('_', ['~~~~~~~~'], { dy: 2, adv: 8 })]), sizePx: 12 }, ends2 = end => { const p = makePage(W, 80), L = soloLine(pale, [at('A', 98), at('B', 104), { ...at('_', 110), adv: 8 }], 30);
    drawWord(p, pale, 'AB', [98, 104], 30); fillRect(p, 110, 32, end, 33, gbOf(ALPHA['~'])); fillRect(p, 118, 33, end, 48, 0); E.withAccount(p, [L], E.detectObjects(p).objects); return L.clean; };
  assert.deepStrictEqual([133, 134, 135, 142, 143, 150].map(ends2), Array(6).fill(true));
});

test('ink beside a sign that is itself hardly in sight is not laid aside as the bar\'s rest', async () => {
  // A `^` read from two pixels beside a bar left two others over, the foot of what is really hidden there, and its line was certified (EFTA01080648 p1)
  // (the two are 254 on a page whose palette has no 254: any white pixel there is right)
  const cap = makeGlyph('^', [',.####', ',.####', '..####', '..####', '..####'], { dy: -5, adv: 7 }), q = makeGlyph('q', ['..####', '..####', '..####', '~.####', '+.####'], { dy: -5, adv: 7 });
  const { page, det, halos } = boxPage(60), set = makeSet('synth', [cap, q, ...abcSet().byPhy.get(0)]), quant = Uint8Array.from({ length: 256 }, (_, v) => (v === 254 ? 255 : v));
  for (let y = 15; y < 20; y++) { page.gray[y * 120 + 38] = y === 18 ? 180 : y === 19 ? 100 : 255; page.gray[y * 120 + 39] = 187; }
  const L = E.scanLine(page, det.mask, set, 0, 20, 0, 120, Infinity, Infinity, 0, quant, halos);
  assert.deepStrictEqual(L.glyphs.map(g => [g.ch, g.unproven]), [['^', true]]);
  assert.ok(L.residual > 0 || L.fails.length, JSON.stringify(L.frags));
});

test('detectObjects: an underline that ends a few pixels past a bar keeps its end, the arm of a letter is none', () => {
  // the bar of the next line right under the underline of an address, which goes on for 14 px (EFTA00699885 p1)
  const W = 260, rule = draw => { const p = makePage(W, 60); draw(p); return E.detectObjects(p).objects.filter(o => o.type === 'rule').map(o => o.x1).sort((a, b) => b - a)[0]; };
  const link = (p, n, word) => { const from = 120; fillRect(p, from, 30, 170 + n, 31, 0); p.gray[30 * W + 170 + n] = 200; fillRect(p, 40, 31, 170, 32, 153); fillRect(p, 40, 32, 170, 47, 0); if (word) for (let x = from; x < 170 + n; x += 4) fillRect(p, x, 22, x + 2, 29, 0); };
  assert.ok(rule(p => link(p, 14, true)) >= 184);
  assert.ok(rule(p => link(p, 14, false)) <= 171, 'with no letters over it');
  // (the same row with a stem under it is the arm of a letter)
  assert.ok(rule(p => { link(p, 14, true); fillRect(p, 176, 31, 178, 40, 0); }) <= 171, 'a stem hangs on it');
  const under = makePage(W, 60); fillRect(under, 37, 30, 88, 31, 113); fillRect(under, 50, 18, 127, 29, 0); fillRect(under, 50, 29, 127, 30, 75);
  assert.deepStrictEqual(E.detectObjects(under).objects.filter(o => o.type === 'rule').map(o => [o.x0, o.x1]), [[37, 88]], 'a gray line that passes under a bar, 13 px of it in sight');
  // a `_` typed on each side of a bar, on the row of its soft foot: nothing stands over them, and they are no line (EFTA00632112 p1)
  const p = makePage(W, 60); fillRect(p, 100, 20, 131, 37, 0); fillRect(p, 99, 20, 100, 36, 240); fillRect(p, 131, 20, 132, 36, 165); fillRect(p, 100, 36, 131, 37, 4); fillRect(p, 100, 37, 131, 38, 153);
  for (const [x, v, q] of [[91, 248, 238], [99, 191, 136], [131, 143, 140], [139, 222, 180]]) { p.gray[36 * W + x] = v; p.gray[37 * W + x] = q; }
  for (const x of [92, 132]) { fillRect(p, x, 36, x + 7, 37, 203); fillRect(p, x, 37, x + 7, 38, 140); }
  const { objects, mask } = E.detectObjects(p); assert.ok(!mask[37 * W + 93] && !mask[37 * W + 136], JSON.stringify(objects));
});

test('a lone speck of single pixels is an open row too, whatever the account makes of it', () => {
  const set = { ...abcSet(), sizePx: 12 }, W = 300, page = makePage(W, 60), px = [250 << 16 | 38, 252 << 16 | 39]; drawWord(page, set, 'AB', [20, 26], 40); for (const k of px) page.gray[(k & 0xffff) * W + (k >> 16)] = 0;
  const L = { ...soloLine(set, [at('A', 20), at('B', 26)], 40), fails: [250], failPix: new Map([[250, px]]), clean: false }, say = lines => lines.map(l => (l.set ? l.clean : [l.top, l.bot, ...l.fails]));
  const once = E.withAccount(page, [L], []); assert.deepStrictEqual(say(once).sort(), [[38, 40, 250], true].sort());
  assert.deepStrictEqual(say(E.withAccount(page, once, [])).sort(), [[38, 40, 250], true].sort(), 'asked again it says the same');
});

test('a typed stroke in a link or right behind it, on the underline\'s rows, is read, or the line is open', () => {
  // `www.example.com__`: 43 on the row of an underline of 0. The account took the two for one line
  const set = { ...makeSet('synth', [...abcSet().byPhy.get(0), makeGlyph('_', ['++++++++', '########', '++++++++'], { dy: 1, adv: 8 })]), sizePx: 12 }, W = 200, say = draw => { const page = makePage(W, 60), L = soloLine(set, [at('A', 20), at('B', 26), at('C', 32)], 30); drawWord(page, set, 'ABC', [20, 26, 32], 30); draw(page); E.withAccount(page, [L], []); return L.clean; };
  assert.strictEqual(say(p => { fillRect(p, 20, 32, 38, 33, 0); fillRect(p, 38, 32, 56, 33, 12); }), false, 'another byte');
  assert.strictEqual(say(p => { fillRect(p, 20, 32, 38, 33, 0); fillRect(p, 38, 32, 56, 34, 0); }), false, 'one row more');
  assert.strictEqual(say(p => { fillRect(p, 2, 32, 20, 33, 12); fillRect(p, 20, 32, 38, 33, 0); }), false, 'before it');
  assert.strictEqual(say(p => fillRect(p, 20, 32, 60, 33, 0)), true, 'the underline itself goes on');
  assert.strictEqual(say(p => { fillRect(p, 20, 32, 38, 33, 0); fillRect(p, 38, 24, 90, 40, 0); }), true, 'a bar is no stroke');
  // …and in the middle, in a gap of the underline: `a_b` in a link was certified as `a b`
  const mid = draw => { const page = makePage(W, 60), L = soloLine(set, [at('A', 20), at('B', 26), at('A', 42), at('B', 48)], 30); drawWord(page, set, 'ABAB', [20, 26, 42, 48], 30); draw(page); E.withAccount(page, [L], []); return L.clean; };
  assert.strictEqual(mid(p => { fillRect(p, 20, 31, 31, 32, 0); fillRect(p, 32, 31, 41, 32, 60); fillRect(p, 42, 31, 54, 32, 0); }), false);
  assert.strictEqual(mid(p => fillRect(p, 20, 31, 54, 32, 0)), true, 'an underlined blank');
  assert.strictEqual(mid(p => { fillRect(p, 20, 31, 38, 32, 60); fillRect(p, 38, 31, 54, 32, 0); }), true, 'two underlines of two colours that meet in a blank');
  assert.strictEqual(mid(p => { for (const [x0, x1, v] of [[20, 31, 0], [32, 41, 60], [42, 54, 0]]) fillRect(p, x0, 34, x1, 35, v); }), true, 'the tops of the next line, under the rows of a `_`');
});

test('the foot of a line between two cells is no ink of the pad, whatever the rule\'s own rows show of it', () => {
  // a coloured separator is read as black, but not where a rule covers it: 9 above and below, 132 in between (EFTA00428720 p1)
  const set = linkSet(), W = 200, page = makePage(W, 44); drawWord(page, set, 'ABC', [20, 26, 32], 26); underline(page, 28, 6, 180, 100);
  for (const x of [60, 100]) { for (let y = 12; y < 30; y++) page.gray[y * W + x] = 9; page.gray[28 * W + x] = 132; }
  for (let y = 11; y < 28; y++) page.gray.fill(0, y * W + 140, y * W + 178);
  assert.deepStrictEqual([readLine(page, set, 26).text, readLine(page, set, 26).L.residual], ['ABC', 0]);
});

test('otherInks: a piece of an underline on the row of a gray word does not make the row a panel', () => {
  // 57 px of the underline of a blank stood on a link's rows, and the link was not looked at (EFTA01141310 p1)
  const set = abcSet(), W = 200, page = makePage(W, 40); drawWord(page, set, 'ABCAB', [20, 26, 32, 38, 44], 20); for (let i = 0; i < page.gray.length; i++) page.gray[i] = page.gray[i] < 255 ? 100 + ((page.gray[i] * 155) >> 8) : 255;
  fillRect(page, 56, 11, 58, 20, 100); fillRect(page, 90, 19, 147, 20, 100);
  const look = E.otherInks(page, { mask: zeroMask(page), objects: [] }, null, [[11, 20]], [{ top: 11, bot: 20, set: null, glyphs: [] }]);
  assert.ok(look && look.groups.length, 'the gray word is looked at');
});

test('detectObjects: the pale row of typed underscores over a bar, and ink on the bar\'s far side, make no rule of them', () => {
  const W = 220, seam = k => (k % 6 === 5 ? 76 : 27), masked = draw => { const p = makePage(W, 60); draw(p); const { mask } = E.detectObjects(p); let n = 0; for (let x = 30; x < 90; x++) if (mask[33 * W + x]) n++; return n; };
  const typed = (p, x1) => { for (let x = 28; x < x1; x++) { p.gray[33 * W + x] = seam(x - 28); p.gray[32 * W + x] = 252; } };
  assert.strictEqual(masked(p => { typed(p, 130); fillRect(p, 99, 34, 151, 46, 0); }), 0, 'the soft row goes on over the bar');
  assert.strictEqual(masked(p => { typed(p, 110); p.gray.fill(255, 32 * W, 33 * W); fillRect(p, 100, 26, 114, 37, 0); fillRect(p, 114, 26, 115, 37, 178); fillRect(p, 115, 31, 118, 35, 200); }), 0, 'a `;` touches the bar behind them');
});
