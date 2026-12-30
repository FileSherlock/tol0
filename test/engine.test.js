// Run node test/engine.test.js for fast checks of ../engine/ocr-engine.js. Synthetic pages
// use the scanner's blend law, dst = (dst·(256−e))>>8 with e = cov+(cov>>7). Glyphs follow
// tools/glyph-bundle.mjs materializeSet ({ ch, adv, phx, w, h, dx, dy, bytes, alpha, ink,
// inkC/R/B/A, inkLeft }). Run npm run gate and the app test for broader checks.
const test = require('node:test');
const assert = require('node:assert');
const E = require('../engine/ocr-engine.js');
const Blind = require('../engine/blindocr.js');

// Synthetic glyphs and pages

// Patterns use alpha values. gb is the page byte over white.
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
  // Match the loader's column order because order affects ties.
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

// Over white this must reproduce the glyph bytes exactly.
function drawGlyph(page, g, pen, baseline) {
  for (let k = 0; k < g.inkC.length; k++) {
    const x = pen + g.dx + g.inkC[k], y = baseline + g.dy + g.inkR[k];
    const a = g.inkA[k], e = a + (a >> 7);
    page.gray[y * page.w + x] = (page.gray[y * page.w + x] * (256 - e)) >> 8;
  }
}

// Three letters, five rows above baseline (dy −5), advance 6 px.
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

// Solid boxes near letters and other boxes

test('detectObjects: small box survives one glyph-bridged ≥40px row', () => {
  // A 1 px gap can extend one row past 40 px. Keep the full 12-row box.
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
  // Contact creates a contiguous run ≥40 px. Keep the stack intact.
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
  // Shared soft edges change shade in the overlap. Check the lower box's unshared span too.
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

// Times 16 px quotes touch a bar on one row and bridge ≤1 px elsewhere (EFTA00434905 p1
// y90). Splitting off 1–2 row rules could hide both quotes under ±2 rows of padding.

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
  // Test both edges together. The opening quote at phx 0 meets the dark edge and the closing
  // quote at ¼ meets the light edge.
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

// Calibri 12 pt on the recto-eval seams page. A parenthesis ends one column before edge gray
// 119. Two columns are dark on nine of 19 rows, exceeding the eight-row bar threshold.
// Preserve the parenthesis in `The clerk (████) kept`.

test('detectObjects: a parenthesis glued to a bar keeps its pixels', () => {
  const W = 300, page = makePage(W, 190);
  const put = (y0, y1, x0, x1, v) => { for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++) page.gray[y * W + x] = v; };
  put(149, 167, 164, 260, 0);                         // the bar body
  put(149, 167, 163, 164, 119);                       // its AA edge column
  put(148, 149, 164, 260, 118); page.gray[148 * W + 163] = 183;   // top AA row
  put(167, 168, 164, 260, 170); page.gray[167 * W + 163] = 210;   // bottom AA row
  // Parenthesis at columns 159–162 and rows 151–165.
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

// In Times 12 pt, `not` has a 20 px underline at grays 153 and 170, below the 40 px rule
// threshold. Keep similar strokes without a word above, such as `=`.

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
  // Without a word above, this could be a dash or equals stroke.
  const bare = makePage(W, 40);
  not.slice(11).forEach((row, r) => row.forEach((v, c) => { bare.gray[(21 + r) * W + 16 + c] = v; }));
  assert.strictEqual(E.detectObjects(bare).objects.length, 0);
});

test('detectObjects: a glyph tip fused to a bar edge does not cost the edge its padding', () => {
  // Vote over all 19 rows of the right bar. A `<` tip changes two of seven rows in a short
  // slice and can leave six edge pixels unexplained.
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
  // Clip short attachments below eight dark rows but keep the full width of a stacked box.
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
  // A descender gap at x27–31 leaves a 17 px piece. Include a descender in the set so the
  // window reaches the underline.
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
  // Without palette entry 0, copying the page byte cannot retire the stroke. Include pixels
  // past col+2 or the probe can loop forever (EFTA00039989 p4). Returning is part of the
  // test.
  const set = makeSet('synth', [...abcSet().byPhy.get(0), makeGlyph('p', ['#..', '#..', '##.', '#..', '#..', '#..'], { dy: -3, adv: 4 })]);
  const page = makePage(140, 30);
  for (let x = 10; x < 27; x++) page.gray[22 * 140 + x] = 0;
  for (let x = 32; x < 120; x++) page.gray[22 * 140 + x] = 0;
  const det = E.detectObjects(page);
  const rules = det.objects.filter(o => o.type === 'rule');
  const Q = new Uint8Array(256).map((_, v) => (v < 8 ? 8 : v));          // The lowest palette entry is 8, so 0 cannot map to itself.
  const L = E.scanLine(page, det.mask, set, 0, 20, 0, 140, Infinity, Infinity, 0, Q, null, null, null, null, { rules });
  assert.strictEqual(L.glyphs.length, 0);
  assert.strictEqual(L.fails.length, 0, "the piece is the rule's own: absorbed, no □");
});

test("scanLine: a dot resting on an underline is read — a byte that sits in the rule's pad as on white paper is evidence", () => {
  // The rule at row 20 pads rows 18–19 and 21–22. Letters on 15–19 retain three open rows.
  // The dot on 17–19 retains only two of six pixels, like two of nine in `gmail.com`
  // (EFTA01039843). Matching pad pixels matter.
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
  // A mismatched padding byte may be a composite and gives no positive evidence.
  const off = draw();
  for (const y of [18, 19]) for (const x of [22, 23]) off.gray[y * 140 + x] -= 3;      // Shift all dot pixels in padding to simulate overlap.
  const L2 = read(off);
  assert.ok(!L2.glyphs.some(g => g.ch === '.'), 'too little evidence again: refused, as before');
  assert.deepStrictEqual(L2.glyphs.map(g => g.ch), ['A', 'B', 'C']);
});

// A rule has one shade. Check lighter gaps and soft ends through detectObjects and scanLine.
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
  // The comma foot (gray 126 on row 21) sits 1 px past the link and can join its run.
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
  // A merged underline and bars below can hide the comma tail in a gap and leave a period
  // (EFTA00880826 p1).
  const set = linkSet(), page = makePage(160, 60), at = (x, y) => y * 160 + x;
  drawWord(page, set, 'AB', [50, 56], 20); drawGlyph(page, set.byPhy.get(0).find(g => g.ch === ','), 63, 20); drawWord(page, set, 'C', [70], 20);
  underline(page, 21, 6, 61); underline(page, 21, 67, 130);
  for (let y = 22; y < 40; y++) page.gray.fill(0, at(74, y), at(140, y));
  for (let y = 40; y < 56; y++) page.gray.fill(0, at(40, y), at(140, y));
  const { text, certified, det } = readLine(page, set, 20);
  assert.ok(det.objects.some(o => o.y0 === 21 && o.x0 < 63 && o.x1 > 70), 'one object lies across the gap');
  assert.deepStrictEqual([text, certified], ['AB,C', true]);
  // An unmatched tail must keep the line open.
  page.gray[at(64, 20)] = 60;
  assert.strictEqual(readLine(page, set, 20).certified, false);
});

test('the line between two cells of a table that stands on a rule is no ink the rule hides', () => {
  // A table divider can end in padding away from a bar (EFTA00173953 p25). Count a stub
  // starting there without a divider above.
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
  // One mismatched pixel in the second sign must keep the line open.
  const off = draw(p => { p.gray[23 * 160 + 33] = 20; });
  assert.strictEqual(off.certified, false);
});

test('a piece of an underline between two descenders costs no sign over it, and its soft end no certificate', () => {
  // A 33 px underline between j and g can swallow the next period (EFTA00711323). A soft end
  // in a letter's first column can also look unexplained (EFTA00649311 p3).
  const tail = makeGlyph('j', ['.#', '.#', '.#', '.#', '.#', '.#', '+#', '#.'], { dy: -5, adv: 4 }), set = makeSet('synth', [...linkSet().byPhy.get(0), tail]);
  const draw = change => {
    const page = makePage(200, 34), j = [60, 96];
    drawWord(page, set, 'AB', [40, 46], 20); for (const x of j) drawGlyph(page, tail, x, 20);
    drawWord(page, set, 'ABAB', [66, 72, 80, 86], 20); drawGlyph(page, set.byPhy.get(0).find(g => g.ch === '.'), 77, 20); drawWord(page, set, 'C', [102], 20);
    underline(page, 20, 6, 58); underline(page, 20, 64, 94); underline(page, 20, 100, 150);
    page.gray[20 * 200 + 96] = 180;                                      // The next piece begins in the second j's tail column.
    change?.(page);
    return readLine(page, set, 20);
  };
  const { text, certified, det } = draw();
  assert.strictEqual(det.objects.length, 2, 'the piece is no rule of its own');
  assert.deepStrictEqual([text, certified], ['ABjAB.ABjC', true]);
  assert.strictEqual(draw(p => { p.gray[16 * 200 + 96] = 180; }).certified, false, 'the same pixel off the rule\'s row is ink');
});

test("scanLine: a sliver of underline left against a descender is the rule's own once the descender is read", () => {
  // A 3% pixel between @ and g touches the g. Only after the g reads can the remaining pixel
  // be checked against the underline.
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
  // Without a rule the pixel stays unexplained.
  const bare = E.scanLine(page, det.mask, set, 0, B, 0, W, Infinity, Infinity, 0, null, new Uint8Array(W * 30), null, null, null, { rules: [] });
  assert.strictEqual(bare.fails.length, 1);
});

test("detectObjects: the neutral residue of a whitened emblem is a graphic's, not a □", () => {
  // A seal caused 2,700 of 5,598 □ across 69 pages. Mask large components with ≥15% removed
  // colour in their padded bounds. Keep adjacent black text on paper.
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
  // Without the removed-colour map, the eagle stays unread.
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
  // Keep the full range for (253,254,254) beside neutral (254,254,254). One lost edge pixel
  // can rule out a letter.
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
  // In this seal palette (39,45,42) represents gray 42.
  const w = 60, h = 30, at = (x, y) => y * w + x;
  const rgba = new Uint8Array(w * h * 4).fill(255);
  for (let y = 8; y < 20; y++) { rgba.set([0, 0, 0], 4 * at(40, y)); rgba.set([39, 45, 42], 4 * at(41, y)); }   // a stem and its soft side
  for (let y = 5; y < 25; y++) for (let x = 5; x < 25; x++) rgba.set([200, 30 + 4 * (x % 9), 90 + 5 * (y % 7)], 4 * at(x, y));
  const c = E.colourInk(w, h, rgba, 4, true);
  for (let y = 8; y < 20; y++) { assert.equal(c.gray[at(41, y)], 42); assert.equal(c.whitened[at(41, y)], 0); }
  assert.equal(c.gray[at(15, 15)], 255);
  // Without a palette the same tint is independent colour.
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

// Draw black and blue ABC using page_c = (65280−(255−C_c)·e)>>8 per channel. No single pen
// explains the three-colour blob.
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
  // Include the full pen ramp because colourInk infers the palette from observed colours
  // (LAWS §9). Three synthetic levels alone give little evidence.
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
  // Exclude converted bytes from the palette and map them once with snapConverted.
  const page = { w: W, h: H, gray: Uint8Array.from(c.gray), converted: c.converted };
  page.gray[12 * W + 4] = 7;                                // A recovered byte absent from neutral pixels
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

// A short blue word can supply only 18 solid pixels. Require 12 for a candidate pen. Track
// removed text-like cores in page.lost so missing words block certification.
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

// Round channels to multiples of 16 after composition. Several coverages can produce one
// colour, so test the interval.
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
    // Require the original byte in the interval.
    if (a.gray[i] >= b.bandLo[i] && a.gray[i] <= b.bandHi[i]) holds++;
  }
  assert.ok(ink >= 20, 'ink ' + ink);
  assert.strictEqual(holds, ink, 'every true byte is inside its band');
  assert.ok(widened >= ink / 2, 'quantization widens most bands: ' + widened + '/' + ink);
  // A complete ramp should narrow this example to a single byte.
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
  // Three widely separated ink levels cannot expose every palette error. On the real email
  // gate, intervals reduced unread link clusters from 37 to 14 and recovered 137 glyphs
  // (fixtures/gate-ref/README.md).
});

test('colourInk: a dot beside converted text is that text, not noise', () => {
  // An i dot with 1–2 dark pixels falls below the core minimum. Losing dots breaks
  // visacentral.com in the email gate.
  const { W, H, rgb } = colourPage();
  const C = [31, 73, 124], pen = e => (65280 - (255 - C[0]) * e) >> 8;
  const put = (x, y, e) => { const o = (y * W + x) * 3;
    rgb[o] = (65280 - (255 - C[0]) * e) >> 8; rgb[o + 1] = (65280 - (255 - C[1]) * e) >> 8; rgb[o + 2] = (65280 - (255 - C[2]) * e) >> 8; };
  put(8, 8, 256); put(9, 8, 200); put(8, 9, 190);      // a dot two rows above the word
  const c = E.colourInk(W, H, rgb, 3);
  assert.strictEqual(c.converted[8 * W + 8], 1, 'the dot is read as ink');
  assert.strictEqual(c.gray[8 * W + 8], 0, 'at its own coverage');
  assert.ok(c.bandLo[8 * W + 8] <= 0 && c.bandHi[8 * W + 8] >= 0);
  // Keep an unexplained colour speck white.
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

// Splitting text at boxes

test('boxBetween: a bar between two pens splits, whatever the advances do; a bar elsewhere does not', () => {
  const B = E.boxBetween;
  // Recto startup quotes touch both ends. The opening advance overlaps by ½ px.
  const openQ = { pen: 124, adv: 6.53 }, closeQ = { pen: 272.25, adv: 6.53 }, bar = [[128, 274]];
  assert.ok(B(bar, openQ, closeQ), 'quotes on both sides of the bar');
  assert.ok(!B(bar, { pen: 114.75, adv: 4.44 }, openQ), 'the colon and the opening quote are both left of it');
  // The clipped advance enters the bar.
  assert.ok(B([[233, 359]], { pen: 232.5, adv: 8.9 }, { pen: 357, adv: 7 }));
  // The pen lies under the far end.
  assert.ok(B([[318, 446]], { pen: 307.5, adv: 8 }, { pen: 440, adv: 12 }));
  // Both pens precede the bar.
  assert.ok(!B([[108, 160]], { pen: 100, adv: 6 }, { pen: 106, adv: 6 }));
  assert.ok(!B([], openQ, closeQ));
  // Split after J even within 2 px of the bar (EFTA00754474 y595).
  const I = { pen: 475.5, adv: 7.4 }, J = { pen: 482.25, adv: 7.4 }, lt = { pen: 700, adv: 7.4 };
  assert.ok(!B([[482, 678]], I, J));
  assert.ok(B([[482, 678]], J, lt));
});

// Palette mapping (LAWS §4, libimagequant). Synthetic rasters use observed entries and
// outcomes from 601 footer prints.
const blueInk = e => [(65280 - 255 * e) >> 8, (65280 - 255 * e) >> 8, (65280 - 18 * e) >> 8];   // through the pen 0,0,237
const pack = c => c[0] << 16 | c[1] << 8 | c[2];
const eOf = v => { for (let e = 0; e <= 256; e++) if ((65280 - 255 * e) >> 8 === v) return e; };
// keep selects blues 205, 208, 213 and 216 from EFTA00420798.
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
  // Mapping 211 to 213 sends a two-level error left.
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
  // Alternate grays miss by one level. Expect the nearest entry with darker ties.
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
  // Missing colours leave an incomplete palette.
  const grays = { w: 4, h: 1, gray: Uint8Array.of(0, 9, 200, 255) };
  assert.ok(E.pagePalette({ ...grays }));
  assert.strictEqual(E.pagePalette({ ...grays, whitened: Uint8Array.of(0, 0, 0, 1) }), null);
});

// The foot of | at ideal 211 shifts its left neighbour to 254.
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

// Use browser canvas colour layout.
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
  // Check the observed pixel and its possible source bytes.
  assert.strictEqual(L.moved.length, L.dithered);
  const [[x, y, lo, hi]] = L.moved;
  assert.deepStrictEqual([x, y, hi], [99, 17, 255]);
  assert.ok(lo <= 254);
  // Remove the source colours.
  assert.ok(!(await read({ ...asCanvas(page), rgb: null, pens: null, penAt: null })).clean, 'it stays open');
  // Do not infer a palette above 256 colours.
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
  // Without source colours the strict reading stays open.
  const plain = await read({ ...page, rgb: null, pens: null, penAt: null, gray: page.gray });
  assert.ok(!plain.clean);
  // The same pale pixel elsewhere needs an explanation.
  for (const where of [[99, 15], [105, 16], [111, 17]]) {
    const other = palettePage(where);
    const M = (await E.readPage(other.page, [other.set], { tol: 0 })).lines.find(q => q.baseline === 18);
    assert.ok(!M || !M.clean, `a stray pixel at ${where} certified`);
  }
});

test('scanLine: the prefilter asks a coloured pixel for its range, not for the byte in its middle', () => {
  // The stem needs 95 in the range 94–101 despite a recovered value of 98.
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
  // Clear the removed-colour flag on recovery. Otherwise cleanup masks the 13-pixel comma in
  // `Jeffrey,` as picture residue (EFTA00777891 p1).
  const { mask } = E.detectObjects({ w: W, h: H, gray: c.gray, rgb, converted: c.converted, whitened: c.whitened, lost: c.lost });
  for (let x = 14; x < 23; x++) for (const y of [12, 13]) assert.deepStrictEqual([c.whitened[y * W + x], mask[y * W + x]], [0, 0], `${x},${y}`);
});

// Bar over a link (LAWS §8). Draw the bar last. Its right edge covers 35% (165 on paper),
// its bottom 40% (153) and the row above 98%. Blue strokes still show.
function barOverLink({ stray = null } = {}) {
  const W = 120, H = 40, set = abcSet(), rgb = new Uint8Array(W * H * 3).fill(255), page = makePage(W, H), y0 = 10, y1 = 27, x0 = 40, x1 = 80;
  drawWord(page, set, 'AB', [8, 14], 24); drawWord(page, set, 'C', [90], 24);
  for (let i = 0; i < W * H; i++) rgb.fill(page.gray[i], 3 * i, 3 * i + 3);
  const blue = (x, y) => rgb.set([0, 0, 237], 3 * (y * W + x));
  for (let x = 44; x <= x1; x++) blue(x, 20);                                       // Hidden underline and letter arm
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
  // Report the exposed letter tip as a fragment separate from the bar edge.
  for (const stray of [[[81, 21], [82, 21]], [[81, 21]], [[81, 19], [81, 20], [81, 21], [81, 22], [81, 23]]]) {
    const M = await read({ stray });
    assert.ok(!M || !M.clean || M.frags.length, `ink at ${JSON.stringify(stray)} went without a word`);
  }
  // A separate stroke stays unread.
  const M = await read({ stray: [19, 20, 21, 22, 23].map(y => [85, y]) });
  assert.ok(!M || !M.clean);
});

test('scanLine: a glyph under the soft edge of a bar on a palette page is held to the edge the palette hides', () => {
  // The palette shows 194 for edge 195. Require one k for all affected glyph pixels.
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
  // Later ink may darken a prediction but cannot lighten it, even on a page containing
  // colour.
  const colour = o => { Object.assign(o.page, { converted: new Uint8Array(W * 30), bandLo: new Uint8Array(W * 30), bandHi: new Uint8Array(W * 30) }); return o; };
  for (const page of [build(-60), colour(build(-60))]) assert.deepStrictEqual(read(page).glyphs.map(g => g.ch), ['>']);
  for (const page of [build(9), colour(build(9))]) assert.deepStrictEqual(read(page).glyphs, []);
});

test('readPage: the underline of a link that ends at a bar stays an underline, and its last letter is read at the soft edge', async () => {
  // Blue underlined ABCABCE. The last column of E lies under the bar's soft edge.
  const W = 160, H = 44, set = abcSet(), rgb = new Uint8Array(W * H * 3).fill(255), base = 24;
  set.byPhy.get(0).push(makeGlyph('E', ['#####', '#....', '####.', '#....', '#####'], { dy: -5, adv: 7 }));
  const put = (x, y, e) => { for (let c = 0; c < 3; c++) { const i = 3 * (y * W + x) + c; rgb[i] = (rgb[i] * 256 - (rgb[i] - [0, 0, 237][c]) * e) >> 8; } };
  for (let e = 1; e <= 256; e++) put(2 + e % 128, 38 + 2 * (e >> 7), e);               // Include the pen ramp (LAWS §9).
  const word = [['A', 20], ['B', 26], ['C', 32], ['A', 38], ['B', 44], ['C', 50], ['E', 56]];
  for (const [ch, pen] of word) { const g = set.byPhy.get(0).find(q => q.ch === ch); for (let k = 0; k < g.inkC.length; k++) put(pen + g.inkC[k], base + g.dy + g.inkR[k], g.inkA[k] + (g.inkA[k] >> 7)); }
  const edge = 60;                                       // The bar overlaps the last column of the last glyph.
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
  // Three bars separated by letters above a wider bar.
  const W = 300, H = 60, set = abcSet(), page = makePage(W, H), fill = (x0, x1, y0, y1) => { for (let y = y0; y < y1; y++) page.gray.fill(0, y * W + x0, y * W + x1); };
  drawWord(page, set, 'AB', [8, 14], 24); drawWord(page, set, 'CA', [100, 166], 24);
  fill(30, 94, 12, 30); fill(110, 162, 12, 30); fill(174, 280, 12, 30); fill(70, 200, 30, 48);
  const { mask, objects } = E.detectObjects(page);
  for (let y = 19; y < 24; y++) for (const x of [96, 97, 98, 99, 100, 104, 164, 165, 168, 171]) assert.strictEqual(mask[y * W + x], 0, `paper at ${x},${y} under a mask: ${JSON.stringify(objects)}`);
  for (const [x, y] of [[31, 20], [92, 20], [111, 20], [160, 20], [175, 20], [278, 20], [72, 40], [198, 40], [100, 40]]) assert.ok(mask[y * W + x], `bar at ${x},${y}`);
  const L = (await E.readPage(page, [set], { tol: 0 })).lines.find(q => q.baseline === 24);
  assert.deepStrictEqual(L.glyphs.map(g => g.ch), ['A', 'B', 'C', 'A']);
  // Keep each bar intact despite a seven-row bridge. Runs reaching in from below belong to
  // another bar.
  const bridged = makePage(W, H), fill2 = (x0, x1, y0, y1) => { for (let y = y0; y < y1; y++) bridged.gray.fill(0, y * W + x0, y * W + x1); };
  fill2(30, 94, 12, 30); fill2(100, 162, 12, 30); fill2(200, 280, 12, 30); fill2(93, 101, 17, 24); fill2(30, 80, 30, 48); fill2(90, 210, 30, 48);
  const bars = E.detectObjects(bridged).objects.filter(q => q.type === 'box').map(q => [q.x0, q.x1, q.y0, q.y1].join()).sort();
  for (const want of ['30,94,12,30', '100,162,12,30', '200,280,12,30', '30,80,30,48', '90,210,30,48']) assert.ok(bars.includes(want), `${want} in ${bars.join(' ')}`);
  assert.ok(L.clean);
});

test('detectObjects: white lettering on a dark band is no paper between bars — the band stays whole', () => {
  // Full-width footer with white block lettering.
  const W = 300, H = 60, page = makePage(W, H);
  page.gray.fill(0, 28 * W, 56 * W);
  for (let x = 110; x < 190; x += 8) for (let y = 36; y < 48; y++) for (let k = 0; k < 6; k++)
    if (k < 2 || (k < 5 && (y === 36 || y === 41 || y === 47))) page.gray[y * W + x + k] = 255;
  const { objects } = E.detectObjects(page);
  assert.ok(objects.some(o => o.type === 'box' && o.x0 === 0 && o.x1 === W && o.y0 === 28 && o.y1 === 56), JSON.stringify(objects));
});

// Each bar uses [y0, y1, 'x0-x1 x0-x1g']. g marks a soft row at gray 100.
function barPage(W, H, rows, dx = 20, dy = 10) {
  const page = makePage(W, H);
  for (const [y0, y1, runs] of rows) for (const run of runs.split(' ')) {
    const [, a, b, g] = /^(\d+)-(\d+)(g?)$/.exec(run);
    for (let y = y0; y < y1; y++) page.gray.fill(g ? 100 : 0, (y + dy) * W + +a + dx, (y + dy) * W + +b + dx);
  }
  return page;
}

test('detectObjects: rows of a cut go to the bars they belong to — a word under a wide bar stays open, the next bar\'s first rows stay covered', () => {
  // Quotes beside Mary share four rows with the bars. Keep them separate from the wider bar
  // above (EFTA00410043).
  const W = 520, H = 60, page = makePage(W, H), ink = [];
  for (const [x0, x1, y0, y1] of [[165, 414, 3, 22], [170, 209, 22, 40], [251, 307, 22, 40], [327, 502, 22, 40]]) for (let y = y0; y < y1; y++) page.gray.fill(0, y * W + x0, y * W + x1);
  for (let y = 25; y < 36; y++) { for (const x of [215, 216, 227, 228]) ink.push([x, y]); if (y > 28) for (const x of [232, 238, 243, 247]) ink.push([x, y]); }
  for (let y = 25; y < 29; y++) for (const x of [165, 166, 168, 169, 307, 308, 311, 312]) ink.push([x, y]);
  for (const [x, y] of ink) page.gray[y * W + x] = 0;
  const { mask } = E.detectObjects(page);
  assert.deepStrictEqual(ink.filter(([x, y]) => mask[y * W + x]), []);
  // The next bar spans 71–196 beneath a gap at 169–182. Keep the lower bar masked across the
  // gap (EFTA00324374).
  const W2 = 260, rows = [[0, 1, '10-185 202-220'], [1, 2, '27-57g 61-128g 141-185g 202-220g'], [2, 19, '0-10 27-57 61-128 141-220'],
    [19, 20, '0-10g 27-49g 66-115g 119-128g 141-169g 182-220g'], [20, 32, '0-49 66-115 119-168 168-169g 182-220'], [32, 37, '0-61 61-62g 66-115 119-168 168-169g 182-220'],
    [37, 38, '7-61 61-62g 71-115g 119-168g 182-196g'], [38, 42, '7-61 61-62g 71-196'], [42, 53, '7-61 61-62g 63-209 209-210g'], [53, 55, '13-58 63-209 209-210g'], [55, 57, '63-209 209-210g'], [57, 58, '63-209g']];
  const next = E.detectObjects(barPage(W2, 80, rows)).mask, left = [];
  for (let y = 38; y < 42; y++) for (let x = 71; x < 196; x++) if (!next[(y + 10) * W2 + x + 20]) left.push([x, y]);
  assert.deepStrictEqual(left, []);
});

test('detectObjects: a sign that reaches from one bar to the next is no bar — both keep their last rows', () => {
  // A 4 px gap contains `<` with its lower arm beside the left bar's last rows
  // (EFTA00685197).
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

// Signs at bars (LAWS §8). Account for visible signs separately from hidden remnants. `>`
// spans 7 px. D spans 8 px and shares its start with 0.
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
  const two = signSet('D', '0'), draw = page => drawWord(page, two, 'D', [37], 30);  // Two of eight columns plus the edge cannot distinguish D from 0.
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
  // (61,61,70) is a bar over a link. Adjacent (248,248,249) represents gray 248 at a `<` tip
  // (EFTA00670498).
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

// Soft top edges and corners below descenders (LAWS §8). cover gives bar coverage, 256 for
// full coverage.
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
  page.gray[32 * W + 191] = 25;                           // Some body cells are lighter than black (EFTA00400658).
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
  // A taller cell's window contains a shorter cell on another baseline. Retry the shorter
  // cell independently. Two-line agency cells beside centred dates contributed to about 900
  // □ (EFTA00173953 pp20–26).
  const T = makeGlyph('T', ['####', '.##.', '.##.', '.##.', '.##.', '.##.', '.##.', '.##.'], { dy: -8, adv: 6 });
  const set = makeSet('synth', [...abcSet().byPhy.get(0), T]), page = makePage(400, 40);
  drawWord(page, set, 'TAT', [10, 16, 22], 20);        // rows 12–19: the window is rows 12–19
  drawWord(page, set, 'CBA', [300, 306, 312], 17);     // Rows 12–16 sit 3 px higher, outside the ±2 px phase allowance.
  const { lines } = await E.readPage(page, [set], {});
  const read = lines.filter(l => l.set).sort((a, b) => a.baseline - b.baseline);
  assert.deepStrictEqual(read.map(l => [l.baseline, l.glyphs.map(g => g.ch).join(''), l.fails.length, !!l.side]),
    [[17, 'CBA', 0, true], [20, 'TAT', 0, false]]);
  assert.ok(read.every(l => l.clean), "both clean: the run's fails left the line they failed on");
  assert.strictEqual(lines.filter(l => !l.set).length, 0, 'no unread band');
});

test('readPage: a table cell that begins right at a bar is read on its own baseline (EFTA01219078)', async () => {
  // The first sign beside Email touches a bar on another row (EFTA01219078).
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
  // Seven T tops form a 42 px false rule. Test LAWS §14 at the start where it can prevent
  // baseline detection and in the middle where it can erase text.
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
  // Two baselines share a band. The right border is two white rows below its text but level
  // with letters on the left (EFTA00173953 p25).
  const W = 200, page = makePage(W, 60), set = abcSet();
  drawWord(page, set, 'ABCAB', [8, 14, 20, 26, 32], 29);
  drawWord(page, set, 'CABAC', [80, 86, 92, 98, 104], 24);
  for (let x = 60; x < 140; x++) page.gray[26 * W + x] = 0;
  const { lines } = await E.readPage(page, [set], { tol: 0 });
  assert.deepStrictEqual(lines.map(L => [L.baseline, L.glyphs.map(g => g.ch).join(''), !!L.struck, L.clean]), [[24, 'CABAC', false, true], [29, 'ABCAB', false, true]]);
});

test('readPage: letter tops that join to a dark run are no strike-through', async () => {
  // A seam interrupts 47 px of joined bold tops despite a crossing ascender (`transaction`,
  // EFTA01252255).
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
  // LAWS §14 protects only capital tops. Check a two-row stroke at baseline−3 and −2.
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
  // A crossing table border needs its own mask beyond the redacted column (EFTA00173953
  // p24).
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
  // A line beginning where the box ends must exclude that box.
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

// A missing comma in underlined `Tuesday, May 8` can hide in ±2 padding rows. Count
// unexplained dark ink there as residual.

test('scanLine: dark ink in an underline\'s pad that no glyph explains blocks the certificate', () => {
  const set = abcSet();
  const underlined = blob => {
    const page = makePage(60, 30), mask = zeroMask(page);
    drawWord(page, set, 'AC', [10, 22], 20);
    for (let x = 8; x < 30; x++) {
      page.gray[21 * 60 + x] = 100; mask[21 * 60 + x] = 1;              // the rule, baseline + 1
      for (const y of [19, 20, 22, 23]) if (!mask[y * 60 + x]) mask[y * 60 + x] = 4;   // its pad
    }
    // Place the comma head at the letters' feet. This font's window ends at the baseline.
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
  const corner = (x, y) => [[x, y], [x + 1, y], [x + 1, y + 1]];              // Three pixels count for a dot but may be a tail below the line.
  assert.strictEqual(read(corner(68, 16), 3).residual, 3);
  assert.strictEqual(read(corner(46, 16), 3).residual, 3);
  assert.strictEqual(read(corner(46, 20), 3).residual, 0);
  assert.strictEqual(read([[68, 16], [69, 16], [70, 16]]).residual, 3, 'the arm of a `+` that a bar hides');
  assert.strictEqual(read([[68, 16], [69, 16]]).residual, 0);
  assert.strictEqual(read(core(68).map(([a, y]) => [a, y - 9])).residual, 0, 'over the letters');
});

// Draw the box last (LAWS §8). Black hides ink but a soft edge leaves (gb·k)>>8, where
// (255·k)>>8 gives the edge on paper. Move a 6 px A with 16 ink pixels against edge 187.
const A6 = ['.####.', '#....#', '######', '#....#', '#....#'];
function boxPage(pen, extra = [], drawCh = 'A') {
  const set = makeSet('synth', [makeGlyph('A', A6, { dy: -5, adv: 8 }),
    ...['B', 'C'].map(ch => makeGlyph(ch, PAT[ch], { dy: -5, adv: 6 })), ...extra]);
  const page = makePage(120, 40), W = 120;
  drawGlyph(page, set.byPhy.get(0).find(g => g.ch === drawCh), pen, 20);
  for (let y = 9; y < 29; y++)                          // Black body on rows 10–27
    for (let x = 39; x < 100; x++) {                    // Soft rows at gray 187 above and below
      const i = y * W + x;                              // Left edge at 187 over paper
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
  // Each shape reaches under the next one's first column on another row.
  const set = abcSet(), page = makePage(120, 40), W = 120, drawn = [], put = (x, y) => { page.gray[y * W + x] = 0; drawn.push(x << 16 | y); };
  for (const x of [40, 47, 54]) for (let y = 15; y < 18; y++) for (let k = 0; k < 5; k++) if ((k + y) % 3) put(x + k, y);
  for (const x of [44, 51]) for (let k = 0; k < 4; k++) put(x + k, 19);
  const { mask } = E.detectObjects(page), L = E.scanLine(page, mask, set, 0, 20, 0, W, Infinity, Infinity, 0);
  const said = new Set(L.fails.flatMap(c => L.failPix.get(c)));
  assert.deepStrictEqual(drawn.filter(k => !said.has(k)).map(k => (k >> 16) + ',' + (k & 0xffff)), [], `fails ${L.fails}`);
});

test('edge model: coloured cells under the edge are no evidence, too dark ones neither: a letter in a pen is read from its open column', () => {
  // Blue ink under the bar darkens `$` beyond the black prediction. A clipped match cannot
  // wait for another letter (EFTA00842046).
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
    // Five more edge matches cannot meet the visible minimum.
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
  // D differs from A only behind the bar after two identical columns.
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
  // A 2 px glyph has one pixel in the column under the edge.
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
  // Overlap one column to test blending during matching and acceptance. Alphas 55 and 128
  // give bytes 200 and 126. The composite 200·127>>8 is 99 and can expose a one-step error
  // that two identical half-ink strokes miss.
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

// Stacked bands when pitch is below maxAsc + maxDesc

// J and T set maxAsc to 8. q sets maxDesc to 4, also on pages without a q, so neighbouring
// rows enter the window.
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
  // yy at baseline 50 occupies rows 45–52. TT at 61 occupies 53–60. Split the touching band
  // and stop the upper check before row 53.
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
  // At about 12 px pitch, 10–12 px of ink can join lines. The densest row at x5 puts the
  // lower line at x200 beyond a 160 px probe. Anchor again within the lower window.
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
  // At pitch 11 the 12 px window includes q descenders on row 23. Read qqqq first, then let
  // the lower reading clear failures on T tips.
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
  // Ay at baseline 20 covers rows 15–22. With maxDesc 4 its window also sees the J tip on
  // row 23. Row 24 separates the body on 25–30. Retract the failure when JA reads at
  // baseline 31.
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

// Compare detected boxes with likely redactions.

const fillRect = (page, x0, y0, x1, y1, v) => {
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) page.gray[y * page.w + x] = v;
};
const boxesOf = objects => objects.filter(o => o.type === 'box').map(o => [o.x0, o.y0, o.x1, o.y1]);

// Missing pictures (LAWS §16). Place icons at each position in at on white paper w × h.
// reduce applies a palette with grays and alternate icon colours.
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
  // Darken one sky pixel beyond the palette prediction.
  const i = 3 * (16 * 120 + 21 + 8); rgb[i + 2] = Math.max(0, rgb[i + 2] - 3); delete reduced._palette;
  assert.deepStrictEqual(picturesOf({ ...reduced }), ['62,13,78,29']);
  // Check the browser page too.
  assert.deepStrictEqual(picturesOf(asCanvas(iconPage(120, 60, [[21, 10]]))), ['21,10,37,26']);
  // A green dot alone cannot identify the icon.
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
  // Preserve the blue B touching the icon in Build.com (EFTA00434221).
  const W = 160, H = 60, set = abcSet(), glyphs = new Map(set.byPhy.get(0).map(g => [g.ch, g])), BLUE = 0x0000ee;
  const draw = first => px => [...'ABCABC'].forEach((ch, n) => { const g = glyphs.get(ch); for (let k = 0; k < g.inkC.length; k++) px[(26 + g.dy + g.inkR[k]) * W + first + 6 * n + g.inkC[k]] = BLUE; });
  const { rgb } = iconPage(W, H, [[13, 12]], { touch: draw(29) }), page = pageFromRecord(4, W, H, rgb, () => {});
  const { lines, objects } = await E.readPage(page, [set], { tol: 0 });
  assert.deepStrictEqual(lines.map(L => [L.glyphs.map(g => g.ch).join(''), L.clean]), [['ABCABC', true]]);
  assert.ok(objects.some(o => o.type === 'picture'));
  // Include a thin frame but keep an equally close letter.
  const FRAME = 0xbfbfbf, framed = pageFromRecord(4, W, H, iconPage(W, H, [[13, 12]], { touch: px => {
    for (let x = 11; x < 35; x++) px[10 * W + x] = px[33 * W + x] = FRAME;
    for (let y = 10; y < 34; y++) px[y * W + 11] = px[y * W + 34] = FRAME;
    draw(37)(px);
  } }).rgb, () => {}), { mask } = E.detectObjects(framed);
  for (const [x, y] of [[20, 10], [20, 33], [11, 20], [34, 20]]) assert.ok(mask[y * W + x], `the frame at ${x},${y}`);
  assert.deepStrictEqual((await E.readPage(framed, [set], { tol: 0 })).lines.map(L => [L.glyphs.map(g => g.ch).join(''), L.clean]), [['ABCABC', true]]);
  // Check how height separates possible lost text from logos.
  const paint = (x0, y0, x1, y1) => px => { draw(40)(px); for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) px[y * W + x] = (x + y) % 3 ? 0xd08020 : 0xa03060; };
  const lost = (...box) => pageFromRecord(4, W, H, iconPage(W, H, [], { touch: paint(...box) }).rgb, () => {});
  const clean = async pg => (await E.readPage(pg, [set], { tol: 0 })).lines.find(L => L.baseline === 26)?.clean;
  assert.strictEqual(await clean(lost(82, 20, 92, 27)), false, 'an emoji after the last word');
  assert.strictEqual(await clean(lost(84, 8, 100, 50)), true, 'a logo 42 px tall');
});

test('readPage: a row whose colour no pen explains is an open row, a thin rule and a bar\'s rest are not, and a logo is said', async () => {
  const { pageFromRecord } = await import('../tools/read-core.mjs');
  // Keep the page open for removed violet `On Friday, … wrote:` (EFTA00465885).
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
  // A period beyond a bar is too far from the line's letters for the local check
  // (EFTA00472614).
  assert.deepStrictEqual(await read(fill(120, 20, 134, 26, emoji)), ['ABCABC', 'wiped 20-26']);
  assert.deepStrictEqual(await read(fill(70, 20, 80, 26, emoji)), ['ABCABC open'], 'near them it is the line that is open, once');
  assert.deepStrictEqual(await read(fill(10, 60, 150, 61, 0x9080c0)), ['ABCABC'], 'a thin rule');
  assert.deepStrictEqual(await read(fill(20, 50, 60, 90, emoji)), ['ABCABC', 'unread'], 'a logo is no text, but nothing explains it (the account)');
  assert.deepStrictEqual(await read(fill(20, 50, 110, 64, 0), fill(40, 64, 44, 66, emoji)), ['ABCABC'], 'the tail of a letter under a bar');
  assert.deepStrictEqual(await read(fill(20, 50, 110, 64, 0), fill(111, 60, 117, 61, x => (x % 2 ? 0x0000ed : 0xd08020))), ['ABCABC'], 'the end of an underline out of a bar');
  assert.deepStrictEqual(await read(fill(20, 50, 110, 64, 0), fill(111, 56, 119, 62, emoji)), ['ABCABC', 'wiped 56-62'], 'a sign out of a bar');
});

test('colourInk: a coloured hyphen between two spaces is its text\'s, and one no pen explains is recorded as lost', () => {
  // Preserve the spaced hyphen in blue `arrive - about` (EFTA01141414).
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
  assert.deepStrictEqual(page(dash, 40), { read: false, lost: 0 });                 // 29 px away, beyond the search
  assert.deepStrictEqual(page(red, 20), { read: false, lost: 0 });                  // another colour, three dark pixels in a row
  // The upper colon dot beside a bar has three dark pixels around a corner and a shade
  // outside the pen ramp.
  const rgb = new Uint8Array(3 * W * H).fill(255), put = (x, y, c) => rgb.set(c, 3 * (y * W + x));
  for (let y = 8; y < 20; y++) put(10, y, BLUE);
  put(20, 12, [155, 155, 247]); put(19, 13, [89, 89, 244]); put(20, 13, [57, 57, 241]); put(21, 13, [249, 250, 252]);
  assert.strictEqual([...E.colourInk(W, H, rgb, 3).lost ?? []].filter(Boolean).length, 3);
});

// Short quote bars need more evidence than length below 40 px (LAWS §15).
const barsOf = page => E.detectObjects(page).objects.filter(o => o.type === 'vrule').map(o => [o.x0, o.y0, o.x1, o.y1].join());

test('detectObjects: a quote bar beside one or two lines is a rule — single, nested, and cut by a redaction', () => {
  const draw = bars => { const page = makePage(200, 120); for (const [x, y0, y1, v = 204] of bars) fillRect(page, x, y0, x + 1, y1, v); return page; };
  assert.deepStrictEqual(barsOf(draw([[50, 20, 38]])), ['50,20,51,38'], 'one line, 18 px');
  assert.deepStrictEqual(barsOf(draw([[50, 20, 56, 203]])), ['50,20,51,56'], 'two lines, 36 px');
  // Nested bars stand 14 and 19 px apart.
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
  // Mask only its own rows.
  const page = draw([[50, 20, 38]]), { mask } = E.detectObjects(page);
  for (let y = 20; y < 38; y++) assert.ok(mask[y * 200 + 50], `row ${y}`);
  assert.ok(!mask[19 * 200 + 50] && !mask[38 * 200 + 50]);
});

test('an underlined blank has no crumbs: a dash in another column on its rows is a □', async () => {
  // No glyph in this set matches the flat stroke. Check an isolated blank away from
  // descender gaps in underlines.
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
  for (const bytes of [[0, 0, 0, 0], [210, 0, 0, 0, 44], [195, 0, 0, 0, 59]]) {          // Vary the fractional start.
    assert.deepStrictEqual(named(page(bytes)), [['rule', 30, 30 + bytes.length, 60, 61]]);
    assert.deepStrictEqual(await read(page(bytes)), [true]);
  }
  // Other lengths, shades, thicknesses or nearby ink leave the stroke uncertain.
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
  // A sentinel gives one blank where dark runs normally need two (EFTA01987274 y218).
  const page = makePage(100, 80);
  fillRect(page, 10, 20, 100, 21, 0);
  fillRect(page, 50, 30, 51, 80, 0);
  const { objects } = E.detectObjects(page);
  assert.ok(objects.some(o => o.type === 'rule' && o.y0 === 20 && o.x0 === 10 && o.x1 === 100), 'the rule to the right edge');
  assert.ok(objects.some(o => o.type === 'vrule' && o.x0 === 50 && o.y0 === 30 && o.y1 === 80), 'the vertical rule to the bottom');
});

test('detectObjects: a drawn bar over 8-pt text, 39 × 7, is a box; a block that size with ragged sides is not', () => {
  // The From bar has six black rows 38 px wide and a top at 101. Sides are 135 and 165. It
  // misses both the 40 px and eight-row thresholds (EFTA01987274 y115).
  const page = makePage(120, 40);
  fillRect(page, 41, 15, 79, 16, 101);
  fillRect(page, 41, 16, 79, 22, 0);
  fillRect(page, 40, 15, 41, 16, 183); fillRect(page, 40, 16, 41, 22, 135);
  fillRect(page, 79, 15, 80, 16, 201); fillRect(page, 79, 16, 80, 22, 165);
  assert.deepStrictEqual(boxesOf(E.detectObjects(page).objects), [[40, 15, 79, 22]]);
  // An uneven side suggests a letter, plate or fused scan.
  const p2 = makePage(120, 40);
  fillRect(p2, 40, 15, 79, 22, 0);
  for (let y = 15; y < 22; y++) p2.gray[y * 120 + 39] = y % 2 ? 255 : 200;
  assert.deepStrictEqual(boxesOf(E.detectObjects(p2).objects), []);
});

test("detectObjects: a glyph's top peeking out of a long bar is no box of its own", () => {
  // A 9 px letter tip above the To bar can create a false 9×9 box and split the bar in three
  // (EFTA01987274 y250).
  const page = makePage(300, 40);
  fillRect(page, 20, 11, 250, 19, 0);
  [158, 62, 82, 96, 46, 95, 78, 93, 33].forEach((v, k) => { page.gray[10 * 300 + 100 + k] = v; });   // the glyph's top, as it was
  assert.deepStrictEqual(boxesOf(E.detectObjects(page).objects), [[20, 11, 250, 19]]);
});

test('detectObjects: a short bar resting on a longer one keeps its box', () => {
  // Preserve the 37 px To bar above a longer bar (EFTA00402844 p1).
  const page = makePage(300, 60);
  fillRect(page, 20, 10, 57, 27, 0);       // the short bar, 37 × 17
  fillRect(page, 10, 27, 250, 44, 0);      // the long bar under it
  const boxes = boxesOf(E.detectObjects(page).objects);
  assert.ok(boxes.some(b => b[0] === 20 && b[2] === 57 && b[1] === 10), JSON.stringify(boxes));
  assert.ok(boxes.some(b => b[0] === 10 && b[2] === 250), 'and the long bar its own');
});

test('detectObjects: a bar drawn a row above the bars it overlaps keeps its box', () => {
  // Only a flat top remains distinct over two longer bars. It meets a parenthesis above
  // (EFTA00162435 p1 y75).
  const page = makePage(300, 60);
  fillRect(page, 140, 10, 168, 11, 120);   // its soft top row, one byte
  fillRect(page, 140, 11, 168, 30, 0);
  fillRect(page, 90, 11, 182, 20, 0);      // the bars it overlaps
  fillRect(page, 73, 20, 177, 30, 0);
  assert.ok(boxesOf(E.detectObjects(page).objects).some(b => b[0] === 140 && b[2] === 168 && b[1] === 10));
});

test('detectObjects: a bar touching a taller block on its line keeps a box of its own', () => {
  // A one-line bar touching a two-line block can look like a letter extension (EFTA00360919
  // p1 y75).
  const page = makePage(260, 60);
  fillRect(page, 20, 10, 120, 40, 0);      // the block
  fillRect(page, 120, 18, 200, 32, 0);     // the bar beside it
  const boxes = boxesOf(E.detectObjects(page).objects);
  assert.ok(boxes.some(b => b[0] === 20 && b[2] === 120), 'the block');
  assert.ok(boxes.some(b => b[0] === 120 && b[2] === 200 && b[1] === 18 && b[3] === 32), JSON.stringify(boxes));
});

test("detectObjects: a block's columns do not merge with a frame border into a page-wide rule", () => {
  // A false 754 px vertical rule masked 87% of EFTA00403318 p1.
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
  // Model a 30-row banner with 10-row white letters and 2 px strokes.
  fillRect(page, 20, 20, 300, 50, 0);
  for (let k = 0; k < 8; k++) {
    const x = 60 + 18 * k;
    fillRect(page, x, 30, x + 2, 40, 255); fillRect(page, x, 30, x + 8, 32, 255);
    fillRect(page, x + 6, 32, x + 8, 40, 255); fillRect(page, x + 2, 38, x + 5, 40, 255);
  }
  // a filled disc, r 11, and a box on its middle rows
  for (let y = 100; y < 124; y++) for (let x = 340; x < 364; x++)
    if ((x - 351.5) ** 2 + (y - 111.5) ** 2 <= 121) page.gray[y * 500 + x] = 0;
  // Only the T top forms a box. The stem measures 8×40 px.
  fillRect(page, 380, 140, 460, 150, 0); fillRect(page, 416, 150, 424, 190, 0);
  const objects = [[20, 20, 300, 26], [344, 106, 360, 118], [380, 140, 460, 150]]
    .map(([x0, y0, x1, y1]) => ({ type: 'box', x0, y0, x1, y1 }));
  assert.deepStrictEqual(E.barShapes(page, objects).map(v => v.why), ['dark shape', 'dark shape', 'dark shape']);
});

test('barShapes: a block of header bars is bars — separators are slots, line seams no lettering', () => {
  // Bars above and below close the slots around separators such as `<`.
  const page = makePage(400, 120);
  fillRect(page, 40, 20, 180, 38, 0); fillRect(page, 196, 20, 330, 38, 0);
  fillRect(page, 30, 38, 150, 55, 0); fillRect(page, 168, 38, 300, 55, 0);
  fillRect(page, 60, 55, 320, 72, 0);
  for (let x = 30; x < 330; x++) page.gray[38 * 400 + x] = page.gray[38 * 400 + x] ? 255 : 170;   // a soft seam row
  const objects = [[40, 20, 180, 38], [196, 20, 330, 38], [30, 39, 150, 55], [168, 39, 300, 55], [60, 55, 320, 72]]
    .map(([x0, y0, x1, y1]) => ({ type: 'box', x0, y0, x1, y1 }));
  assert.deepStrictEqual(E.barShapes(page, objects).map(v => v.bar), [true, true, true, true, true]);
});

// Check all ink, including masked pixels (LAWS §18).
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
  // Leave only a comma, a colon 3 px from a bar and ten joined dashes.
  fillRect(page, 52, 28, 54, 32, 0);
  for (const y of [22, 28]) fillRect(page, 134, y, 136, y + 2, 0);
  for (let x = 20; x < 70; x++) page.gray[75 * W + x] = [209, 0, 0, 0, 239][x % 5];
  const left = places();
  assert.deepStrictEqual(left.filter(p => p[2] < 40), [[134, 135, 22, 23], [52, 53, 28, 31], [134, 135, 28, 29]]);
  assert.strictEqual(left.filter(p => p[2] === 75).reduce((n, p) => n + p[1] - p[0] + 1, 0), 40, 'four pixels of each dash (the fifth is all but white)');
  // Removing one letter should expose its pixels. Named objects still count.
  assert.deepStrictEqual(E.account(page, [soloLine(set, lines[0].glyphs.slice(0, 4), 30)], []).filter(q => q.x0 >= 44 && q.x1 < 50 && q.y1 < 32).length, 1);
  assert.ok(!E.account(page, lines, [{ type: 'rule', name: 'underlined blank', x0: 52, x1: 54, y0: 28, y1: 32 }]).some(q => q.x0 === 52 && q.y0 === 28));
  // Coloured ink without its source colours gives no account at all (null).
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
  // A merged □ can exceed the width of one missing letter (`$0` for `$40`).
  assert.strictEqual(pair([20, 34], px(27, 24, 30, 14))[1], false, 'in the middle'); assert.strictEqual(pair([26, 32], px(23, 24, 2, 20))[1], false, 'its first letter');
  assert.strictEqual(pair([20, 26, 32], px(22, 33, 30, 10))[1], true, 'below it');
});

test('withAccount: a box taken over by a cell, white paper as a dotted line, a one-pixel full stop, a row nobody read', () => {
  const set = { ...abcSet(), sizePx: 12 }, H = 60, say = (ink, more = {}, rest = []) => { const page = makePage(200, H), L = { ...soloLine(set, [at('A', 20), at('B', 26), at('C', 60)], 30), ...more }; drawWord(page, set, 'ABC', [20, 26, 60], 30);
    for (const [x, y, v] of ink) page.gray[y * 200 + x] = v; const o = E.withAccount(page, [L, ...rest], []); return [L.clean, L.unsaid ?? null, o.length - 1 - rest.length]; };
  const px = [[34, 28, 0], [35, 28, 0], [34, 29, 0], [35, 29, 0]], key = px.map(([x, y]) => x << 16 | y);
  // A transferred □ can remain in failPix. Recheck anything the receiving line ignores.
  assert.deepStrictEqual(say(px, { failPix: new Map([[34, key]]) }), [false, [34], 0], 'given up');
  // One black pixel can be a period in `Article 1.` instead of a dotted line (EFTA00684460).
  assert.deepStrictEqual(say([[34, 29, 0], [35, 29, 90], [34, 28, 200]]), [false, [34], 0], 'its full stop');
  // A single dark pixel can be a period in 63 of 551 sets. Check its distance from the line.
  assert.deepStrictEqual(say([[34, 29, 0]]), [false, [34], 0], 'one pixel'); assert.deepStrictEqual(say([[34, 40, 0]]), [true, null, 0], 'a crumb');
  assert.deepStrictEqual(say(px, {}, [{ set: null, glyphs: [], top: 26, bot: 32, fails: [34], residual: 0, fragOnly: false }]), [false, [34], 0], 'an unread row says it, and the line round it lacks it');
});

test('crossed: a letter in the ink of another row is the one that gives every byte, or its line is open', () => {
  // The upper letter fills the gap distinguishing i from l.
  const bar = '##', i = makeGlyph('i', [bar, bar, '..', bar, bar, bar, bar, bar, bar], { dy: -9, adv: 4 }), l = makeGlyph('l', Array(9).fill(bar), { dy: -9, adv: 4 });
  const soft = makeGlyph('T', Array(9).fill('++++'), { dy: -9, adv: 6 }), solid = makeGlyph('M', Array(9).fill('####'), { dy: -9, adv: 6 }), dot = makeGlyph('.', ['++'], { dy: -1, adv: 4 });
  const set = { ...makeSet('synth', [i, l, soft, solid, dot]), sizePx: 12 }, of = new Map(set.byPhy.get(0).map(g => [g.ch, g]));
  // drawn contains [character, pen, baseline] entries. read describes the lower and upper
  // readings.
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
  // Removing a spurious period above explains all pixels and keeps i.
  assert.deepStrictEqual(say([['l', 12, 30], ['i', 20, 30]], low('i'), [['.', 20]]), ['li', true, null]);
  // moved records bytes used for another pen.
  for (const ch of 'il') assert.deepStrictEqual(say(page('i', 'T'), low(ch), [['T', 19]], {}, true), ['li', true, null], 'of another pen');
  // The entire sign lies inside another stem on this line.
  assert.deepStrictEqual(say([['T', 22, 24], ['M', 20, 30]], [['M', 20], ['.', 21]], [['T', 22]]), ['M.', false, ['']]);
  // Skip rows without shared pixels.
  assert.deepStrictEqual(say(page('i', 'T').slice(1), low('l'), null), ['ll', true, null]);
});

test('withAccount: a crumb beside a □ is no row of its own, further off it is', () => {
  const set = { ...abcSet(), sizePx: 12 }, block = Array.from({ length: 16 }, (_, k) => (60 + k % 4) << 16 | (26 + (k >> 2)));
  const rows = x => { const page = makePage(200, 60), L = { ...soloLine(set, [at('A', 110)], 30), fails: [60], failPix: new Map([[60, block]]), clean: false }, M = soloLine(set, [at('B', 20)], 55); drawWord(page, set, 'A', [110], 30); drawWord(page, set, 'B', [20], 55);
    for (const k of block) page.gray[(k & 0xffff) * 200 + (k >> 16)] = 0; for (let y = 27; y < 30; y++) page.gray[y * 200 + x] = 120; return E.withAccount(page, [L, M], []).filter(l => !l.set).map(l => l.fails[0]); };
  assert.deepStrictEqual([rows(56), rows(40)], [[], [40]]);
});

test('withAccount: a sign between two letters that leave it no room is another row\'s ink', () => {
  // The quote in `P'rice` comes from an unread letter above.
  const tick = makeGlyph("'", ['#', '#'], { dy: -5, adv: 3 }), set = { ...makeSet('synth', [...abcSet().byPhy.get(0), tick]), sizePx: 12 };
  const read = (at1, at2) => { const page = makePage(200, 60), L = soloLine(set, [at('A', 20), { ch: "'", pen: at1, adv: 3 }, at('B', at2)], 30); drawWord(page, set, "A'B", [20, at1, at2], 30); E.withAccount(page, [L], []); return L.clean; };
  assert.deepStrictEqual([read(23, 26), read(26, 29), read(25, 28)], [false, true, true], 'no room, its own, kerned');
});

test('withAccount: of two tight rows the one whose rows a sign stands on lacks it, whichever has the □', () => {
  // A final sign on the upper row can belong to a □ below. Check both rows.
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
  // Two periods came from neighbouring stems in Departure (EFTA00562460).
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
  // Rechecking must not double the count.
  assert.deepStrictEqual(E.withAccount(page, [line, unread], []).length, 3); assert.deepStrictEqual([line.unsaid, line.residual], [[60], 9]);
  // Check the early return when no line is certified.
  assert.deepStrictEqual(E.withAccount(page, [{ ...soloLine(set, word, 30), fails: [50], clean: false }], []).length, 1);
  // A recorded hidden tail needs no extra penalty.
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
  // Compare five aligned dots 13 px apart with a scattered group.
  const dots = spots => rules(p => { for (const [x, y] of spots) fillRect(p, x, y, x + 3, y + 3, 0); fillRect(p, 200, 40, 204, 60, 0); })[1];
  assert.strictEqual(dots([0, 1, 2, 3, 4].map(k => [24, 30 + 13 * k])), 0, 'a list');
  assert.strictEqual(dots([[24, 30], [31, 38], [25, 47], [34, 55], [28, 64]]), 45, 'specks');
});

test('detectObjects: typed underscores that join are no rule, a drawn line whose bytes swing stays one', () => {
  const W = 420, H = 60, masked = (rows, x0 = 40, n = 160) => { const p = makePage(W, H); for (const [y, f] of rows) for (let k = 0; k < n; k++) p.gray[y * W + x0 + k] = f(k); const { objects, mask } = E.detectObjects(p); return [objects.map(o => o.type), mask.reduce((m, v, i) => m + (v && p.gray[i] < 243 ? 1 : 0), 0)]; };
  // Repeated Times 16 seams span two pixels every eight. Masking the pale row as a rule can
  // hide the dark row too (EFTA00653484 p1 y539).
  const seam = (body, joint) => k => (k % 8 === 7 || k % 8 === 0 ? joint : body);
  assert.deepStrictEqual(masked([[30, seam(204, 198)], [31, seam(140, 131)]]), [[], 0], 'pale over dark');
  assert.deepStrictEqual(masked([[30, seam(204, 198)]]), [[], 0], 'the pale row alone');
  // At 13.33 px every third seam differs by one level, 114 versus 115 (EFTA00676772 p3
  // y330).
  const third = [115, 115, 115, 115, 115, 120, 115, 115, 115, 115, 115, 115, 114, 115, 115, 115, 115, 115, 92, 113];
  assert.deepStrictEqual(masked([[30, k => third[k % 20]]], 40, 320), [[], 0], 'faint seams');
  // A slash overlaps the end (EFTA00211385 p1 y373).
  assert.deepStrictEqual(masked([[29, k => (k > 154 ? 60 : 255)], [30, k => (k > 154 ? 60 : seam(204, 198)(k))], [31, seam(140, 131)]]), [[], 0], 'with a slash');
  // Compare a three-row separator with middle grays 120–142 and a flat pale line
  // (EFTA01256069 p1 y189).
  const swing = [[29, k => 249 + k % 2], [30, k => Math.round(131 + 11 * Math.cos(2 * Math.PI * k / 2.24))], [31, k => (k ? 255 : 210)]];
  const [types, ink] = masked(swing, 40, 320); assert.deepStrictEqual([types, ink >= 320], [['rule'], true], 'a line drawn soft');
  assert.deepStrictEqual(masked([[30, () => 204], [31, () => 140]])[0], ['rule'], 'a line of two rows');
});

test('readPage: the outer row of a bar that runs into the tops of letters is no rule', async () => {
  // A narrow bar reaches 40 px on one row and bridges a 1 px gap to letter tops. Rule
  // padding can hide five rows and turn l into i (EFTA00880826).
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
  // Preserve the underscores in `Name: ____███`.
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
  // Continue the spacing pattern across hidden seams even with fractional advances.
  for (const step of [7.11, 8, 9.33]) for (const [x0, x1] of [[40, 160], [140, 370], [140, 640]]) {
    const w = 800, page = makePage(w, H), at = new Set(); for (let k = 1; k * step < 690; k++) at.add(Math.floor(40 + k * step)).add(Math.ceil(39.7 + k * step));
    for (let x = 40; x < 730; x++) { page.gray[44 * w + x] = at.has(x) ? 198 : 204; page.gray[45 * w + x] = at.has(x) ? 131 : 140; } fillRect(page, x0, 34, x1, 50, 0);
    assert.ok(E.account(page, [], []).reduce((n, q) => n + q.px, 0) >= 2 * (690 - x1 + x0) - 20, `${step} px, a bar from ${x0} to ${x1}`);
  }
  assert.deepStrictEqual([left(drawn), left(drawn, [100, 34, 150, 46])], [0, 0]);
  // Three typed signs at a bar's foot have seams. A link underline does not.
  const tips = f => { const page = makePage(W, H); drawWord(page, set, 'A', [20], 30); for (let k = 0; k < 24; k++) page.gray[45 * W + 40 + k] = f(k)[1]; fillRect(page, 63, 34, 130, 47, 0); return E.account(page, [L()], []).map(q => q.tip); };
  assert.deepStrictEqual([tips(typed), tips(drawn)], [[false], []]);
});

test('account: a coloured block explains nothing darker than itself in any of its three colours', () => {
  const set = abcSet(), W = 200, H = 60, L = soloLine(set, [at('A', 20)], 30);
  const left = (paper, pen) => { const page = makePage(W, H); drawWord(page, set, 'A', [20], 30); page.rgb = new Uint8Array(3 * W * H); for (let i = 0; i < W * H; i++) page.rgb.fill(page.gray[i], 3 * i, 3 * i + 3);
    const put = (x, y, c) => page.rgb.set(c, 3 * (y * W + x)); for (let y = 10; y < 46; y++) for (let x = 60; x < 160; x++) put(x, y, paper); for (let k = 0; k < 11; k++) put(104 - (k >> 2), 20 + k, pen);      // a stroke one pixel wide
    return E.account(page, [L], []).reduce((n, q) => n + q.px, 0); };
  // Both yellow and black have a minimum channel of zero. Check that a black 7 survives on
  // yellow.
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
  // A second pen recovers the g tail below the line (EFTA01140206 p1 y257).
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
  // The stroke covers four of six pixels of letter eight and one pixel of the last.
  const [line] = await read(p => fillRect(p, 54, 37, 113, 38, 0));
  assert.deepStrictEqual(line, [40, 'ABCABCAC', true, false]);
  // The previous underline sits one em above small print despite ink on both sides.
  assert.deepStrictEqual(await read(p => { drawWord(p, set, word, pens, 27); fillRect(p, 8, 30, 120, 31, 0); }), [[27, word, false, true], [40, word, false, true]]);
});

test('readPage: a sign in the margin of a bar is not the rest of a hidden letter', async () => {
  // A bar margin leaves the colon visible in From (EFTA00828545). Test two fully visible
  // signs from about 3,500 random drawings.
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
  // Check unclaimed ink in the first column after accepting the letter.
  const q = makeGlyph('q', ['.###', '#..#', '#..#', '.###', '...#', '...#'], { dy: -4, adv: 6 }), ang = makeGlyph('>', ['#...', '.##.', '...#', '.##.', '#...'], { dy: -5, adv: 6 });
  const set = makeSet('synth', [...abcSet().byPhy.get(0), q, ang]), W = 160;
  const read = async draw => { const page = makePage(W, 60); draw(page); return (await E.readPage(page, [set], { tol: 0 })).lines.filter(L => L.set); };
  const say = L => [L.glyphs.map(g => g.ch).join(''), L.clean, L.residual, L.fails.length, L.frags.length];
  // An underline can end before the q hook on its own row (EFTA00408522). One row higher it
  // remains unexplained.
  const link = y => read(p => { drawWord(p, set, 'ABqC', [10, 16, 60, 70], 30); fillRect(p, 6, 31, 58, 32, 0); fillRect(p, 66, 31, 140, 32, 0); p.gray[y * W + 60] = 180; });
  assert.deepStrictEqual(say((await link(31))[0]), ['ABqC', true, 0, 0, 0]);
  assert.deepStrictEqual(say((await link(29))[0]), ['ABqC', false, 1, 0, 0]);
  // Record residue beside `>` at the bar (EFTA00529841). A bar 20 px away cannot explain it.
  const beside = x1 => read(p => { drawWord(p, set, 'AB', [10, 16], 40); fillRect(p, 30, 28, x1, 46, 0); drawWord(p, set, '>', [80], 40); drawWord(p, set, 'C', [90], 40); p.gray[37 * W + 80] = 246; });
  assert.deepStrictEqual(say((await beside(80))[0]), ['AB>C', true, 0, 0, 1]);
  assert.deepStrictEqual(say((await beside(60))[0]), ['AB>C', false, 1, 0, 0]);
  // The next row reaches the first column of a letter above (EFTA00330275 p2).
  const two = async below => { const tall = makeSet('tall', [...tallSet().byPhy.get(0), makeGlyph('F', ['#..', '...', '#..', '#..', '#..', '#..', '#..', '#..'], { dy: -8, adv: 6 })]), page = makePage(60, 60);
    drawWord(page, tall, 'yT', [20, 5], 20); drawWord(page, tall, 'A', [11], 20); if (below) drawWord(page, tall, 'FA', [11, 20], 29); else page.gray[21 * 60 + 11] = 0; return (await E.readPage(page, [tall], { tol: 0 })).lines.filter(L => L.set).map(say); };
  assert.deepStrictEqual(await two(true), [['TAy', true, 0, 0, 0], ['FA', true, 0, 0, 0]]);
  assert.strictEqual((await two(false))[0][1], false);
});

test('withAccount: a lone speck far from a line is an open row of its own, and no □ of the line', () => {
  // A dot at the right edge leaves the page open despite a complete line (EFTA00880826).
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

const seamSet = () => ({ ...makeSet('synth', [...abcSet().byPhy.get(0), makeGlyph('_', ['*++++++*'], { dy: 2, adv: 8 })]), sizePx: 12, maxDesc: 4 });

test('underscores that go on over the next line\'s bar are read to the end, or their line is open', async () => {
  // Read all 20 underscores or leave the line open. The next bar starts under the tenth. On
  // EFTA00338580 p1 a line was certified with only 20 of its 40.
  const W = 300, set = seamSet(), N = 20, page = (soft, line) => { const p = makePage(W, 80); drawWord(p, set, 'AB', [20, 26], 30); drawWord(p, set, 'ABC', [20, 26, 32], 70);
    if (line) fillRect(p, 40, 32, 40 + 8 * N, 33, 127); else for (let k = 0; k < N; k++) drawGlyph(p, set.byPhy.get(0).find(g => g.ch === '_'), 40 + 8 * k, 30);
    fillRect(p, 118, 33, 260, 48, 0); for (let x = 118; x < 260; x++) p.gray[32 * W + x] = (p.gray[32 * W + x] * soft) >> 8; return p; };
  for (const soft of [256, 187]) {
    const upper = (await E.readPage(page(soft), [set], { tol: 0 })).lines.filter(l => (l.baseline ?? l.bot) < 45), n = upper.filter(l => l.set).flatMap(l => l.glyphs).filter(g => g.ch === '_').length;
    assert.ok(n === N || upper.some(l => !l.set || !l.clean), `${n} of ${N} certified, soft row ${soft}`);
  }
  // After eight signs the ninth can show through the edge. A uniform edge gives no evidence.
  const eight = Array.from({ length: 8 }, (_, k) => ({ ...at('_', 40 + 8 * k), adv: 8 })), say = p => { const L = soloLine(set, [at('A', 20), at('B', 26), ...eight], 30); E.withAccount(p, [L], E.detectObjects(p).objects); return L.clean; };
  assert.strictEqual(say(page(187)), false);
  const ends = page(187); for (let x = 104; x < 260; x++) ends.gray[32 * W + x] = x < 118 ? 255 : 187;
  assert.strictEqual(say(ends), true, 'the row ends before the bar');
  // One visible underscore in `No _` can precede five over a bar.
  const one = many => { const p = makePage(W, 80), L = soloLine(set, [at('A', 98), at('B', 104), { ...at('_', 110), adv: 8 }], 30); drawWord(p, set, 'AB', [98, 104], 30); for (let k = 0; k < many; k++) drawGlyph(p, set.byPhy.get(0).find(g => g.ch === '_'), 110 + 8 * k, 30);
    fillRect(p, 118, 33, 260, 48, 0); for (let x = 118; x < 260; x++) p.gray[32 * W + x] = (p.gray[32 * W + x] * 187) >> 8; E.withAccount(p, [L], E.detectObjects(p).objects); return L.clean; };
  assert.deepStrictEqual([one(6), one(1)], [false, true]);
  // The same shade as a pale underscore can occur at a bar end by chance.
  const pale = { ...makeSet('synth', [...abcSet().byPhy.get(0), makeGlyph('_', ['~~~~~~~~'], { dy: 2, adv: 8 })]), sizePx: 12 }, ends2 = end => { const p = makePage(W, 80), L = soloLine(pale, [at('A', 98), at('B', 104), { ...at('_', 110), adv: 8 }], 30);
    drawWord(p, pale, 'AB', [98, 104], 30); fillRect(p, 110, 32, end, 33, gbOf(ALPHA['~'])); fillRect(p, 118, 33, end, 48, 0); E.withAccount(p, [L], E.detectObjects(p).objects); return L.clean; };
  assert.deepStrictEqual([133, 134, 135, 142, 143, 150].map(ends2), Array(6).fill(true));
});

test('ink beside a sign that is itself hardly in sight is not laid aside as the bar\'s rest', async () => {
  // Two pixels suggested a caret beside a bar (EFTA01080648 p1). The remaining pair at 254
  // can represent white when the palette lacks 254.
  const cap = makeGlyph('^', [',.####', ',.####', '..####', '..####', '..####'], { dy: -5, adv: 7 }), q = makeGlyph('q', ['..####', '..####', '..####', '~.####', '+.####'], { dy: -5, adv: 7 });
  const { page, det, halos } = boxPage(60), set = makeSet('synth', [cap, q, ...abcSet().byPhy.get(0)]), quant = Uint8Array.from({ length: 256 }, (_, v) => (v === 254 ? 255 : v));
  for (let y = 15; y < 20; y++) { page.gray[y * 120 + 38] = y === 18 ? 180 : y === 19 ? 100 : 255; page.gray[y * 120 + 39] = 187; }
  const L = E.scanLine(page, det.mask, set, 0, 20, 0, 120, Infinity, Infinity, 0, quant, halos);
  assert.deepStrictEqual(L.glyphs.map(g => [g.ch, g.unproven]), [['^', true]]);
  assert.ok(L.residual > 0 || L.fails.length, JSON.stringify(L.frags));
});

test('detectObjects: an underline that ends a few pixels past a bar keeps its end, the arm of a letter is none', () => {
  // A link underline lies right above the next line's bar and runs 14 px past the bar's right
  // end (EFTA00699885 p1).
  const W = 260, rule = draw => { const p = makePage(W, 60); draw(p); return E.detectObjects(p).objects.filter(o => o.type === 'rule').map(o => o.x1).sort((a, b) => b - a)[0]; };
  const link = (p, n, word) => { const from = 120; fillRect(p, from, 30, 170 + n, 31, 0); p.gray[30 * W + 170 + n] = 200; fillRect(p, 40, 31, 170, 32, 153); fillRect(p, 40, 32, 170, 47, 0); if (word) for (let x = from; x < 170 + n; x += 4) fillRect(p, x, 22, x + 2, 29, 0); };
  assert.ok(rule(p => link(p, 14, true)) >= 184);
  assert.ok(rule(p => link(p, 14, false)) <= 171, 'with no letters over it');
  // A stem below suggests a letter arm.
  assert.ok(rule(p => { link(p, 14, true); fillRect(p, 176, 31, 178, 40, 0); }) <= 171, 'a stem hangs on it');
  const under = makePage(W, 60); fillRect(under, 37, 30, 88, 31, 113); fillRect(under, 50, 18, 127, 29, 0); fillRect(under, 50, 29, 127, 30, 75);
  assert.deepStrictEqual(E.detectObjects(under).objects.filter(o => o.type === 'rule').map(o => [o.x0, o.x1]), [[37, 88]], 'a gray line that passes under a bar, 13 px of it in sight');
  // Typed underscores flank the bar's foot without letters above (EFTA00632112 p1).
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
  // Gray 43 after black distinguishes the underscores in `www.example.com__` from its
  // underline.
  const set = { ...makeSet('synth', [...abcSet().byPhy.get(0), makeGlyph('_', ['++++++++', '########', '++++++++'], { dy: 1, adv: 8 })]), sizePx: 12 }, W = 200, say = draw => { const page = makePage(W, 60), L = soloLine(set, [at('A', 20), at('B', 26), at('C', 32)], 30); drawWord(page, set, 'ABC', [20, 26, 32], 30); draw(page); E.withAccount(page, [L], []); return L.clean; };
  assert.strictEqual(say(p => { fillRect(p, 20, 32, 38, 33, 0); fillRect(p, 38, 32, 56, 33, 12); }), false, 'another byte');
  assert.strictEqual(say(p => { fillRect(p, 20, 32, 38, 33, 0); fillRect(p, 38, 32, 56, 34, 0); }), false, 'one row more');
  assert.strictEqual(say(p => { fillRect(p, 2, 32, 20, 33, 12); fillRect(p, 20, 32, 38, 33, 0); }), false, 'before it');
  assert.strictEqual(say(p => fillRect(p, 20, 32, 60, 33, 0)), true, 'the underline itself goes on');
  assert.strictEqual(say(p => { fillRect(p, 20, 32, 38, 33, 0); fillRect(p, 38, 24, 90, 40, 0); }), true, 'a bar is no stroke');
  // Preserve the underscore in an underline gap (`a_b`).
  const mid = draw => { const page = makePage(W, 60), L = soloLine(set, [at('A', 20), at('B', 26), at('A', 42), at('B', 48)], 30); drawWord(page, set, 'ABAB', [20, 26, 42, 48], 30); draw(page); E.withAccount(page, [L], []); return L.clean; };
  assert.strictEqual(mid(p => { fillRect(p, 20, 31, 31, 32, 0); fillRect(p, 32, 31, 41, 32, 60); fillRect(p, 42, 31, 54, 32, 0); }), false);
  assert.strictEqual(mid(p => fillRect(p, 20, 31, 54, 32, 0)), true, 'an underlined blank');
  assert.strictEqual(mid(p => { fillRect(p, 20, 31, 38, 32, 60); fillRect(p, 38, 31, 54, 32, 0); }), true, 'two underlines of two colours that meet in a blank');
  assert.strictEqual(mid(p => { for (const [x0, x1, v] of [[20, 31, 0], [32, 41, 60], [42, 54, 0]]) fillRect(p, x0, 34, x1, 35, v); }), true, 'the tops of the next line, under the rows of a `_`');
});

test('the foot of a line between two cells is no ink of the pad, whatever the rule\'s own rows show of it', () => {
  // A coloured separator reads as gray 9 above and below a rule but 132 within it
  // (EFTA00428720 p1).
  const set = linkSet(), W = 200, page = makePage(W, 44); drawWord(page, set, 'ABC', [20, 26, 32], 26); underline(page, 28, 6, 180, 100);
  for (const x of [60, 100]) { for (let y = 12; y < 30; y++) page.gray[y * W + x] = 9; page.gray[28 * W + x] = 132; }
  for (let y = 11; y < 28; y++) page.gray.fill(0, y * W + 140, y * W + 178);
  assert.deepStrictEqual([readLine(page, set, 26).text, readLine(page, set, 26).L.residual], ['ABC', 0]);
});

test('otherInks: a piece of an underline on the row of a gray word does not make the row a panel', () => {
  // A 57 px blank underline shares rows with a link. Still retry the link (EFTA01141310 p1).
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
