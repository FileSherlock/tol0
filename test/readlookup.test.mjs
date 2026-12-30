// Most cases draw pages with free sets. The Arial test needs arial16 and ariali16 in the
// local bundle and skips if either is missing.
import test from 'node:test';
import assert from 'node:assert';
import { existsSync, readFileSync } from 'node:fs';
import vm from 'node:vm';
import Blind from '../engine/blindocr.js';
import Engine from '../engine/ocr-engine.js';
import Library from '../engine/library.js';
import Lookup from '../engine/lookup.js';
import ReadLookup from '../engine/readlookup.js';
import Render from '../engine/render.js';
import { BUNDLE_PATH, readBundle } from '../tools/glyph-bundle.mjs';
import { bundleFrom, memoryIndex } from '../tools/lookup-index.mjs';
import { closeRows, draw, evenGrays, freeSet, runs, twoInks } from '../tools/lookup/cases.mjs';
import { loadSet } from '../tools/read-core.mjs';

const ROMAN = 'nimbusrom1024', BOLD = 'nimbusrombd1024', MONO = 'nimbus791', SERIF = 'dejavuserif786', SANS = 'nimbussanslin1023';
const libraryOf = names => { const bundle = bundleFrom(names); return Library.make(bundle, memoryIndex(bundle)); };
let kept = null; const library = () => (kept ??= libraryOf([ROMAN, BOLD, 'nimbusromi1024', MONO, SERIF, SANS]));
// Keep the tests independent of machine speed.
const read = (page, opts = {}, lib = library()) => ReadLookup.readPageAuto(page, lib, { sampleMs: Infinity, ...opts });

const PROSE = ['The quick brown fox jumps over the lazy dog', 'while five wizards box and judge my vow', 'Quoted prices exclude tax, postage and packing',
  'see page 17 for the list of 2,358 items sold', 'and the minutes of the meeting on Tuesday', 'were sent to everyone who asked for them'];
const rows = (font, texts, y = 40) => texts.map((text, i) => ({ font, text, x: 30, y: y + 30 * i }));
/** Simulate a different build by lightening edge pixels by `by` gray levels between y0 and
 * y1. */
function nearMiss(page, by, y0 = 0, y1 = page.h) {
  for (let i = y0 * page.w; i < y1 * page.w; i++) if (page.gray[i] > 0 && page.gray[i] < 250) page.gray[i] += by;
  return page;
}
/** Each line supplies [font, text, x, y, levels lighter]. */
function apart(lines, w = 460, h = 160) {
  const [page, ...others] = lines.map(([font, text, x, y, by = 0]) => nearMiss(draw([{ font, text, x, y }], { w, h }).page, by));
  for (const p of others) for (let i = 0; i < page.gray.length; i++) page.gray[i] = Math.min(page.gray[i], p.gray[i]);
  return page;
}
const words = L => L.text.replace(/ +/g, ' ');
const letters = res => res.lines.reduce((n, L) => n + L.glyphs.length, 0);
/** Return glyphs whose advances overlap by more than 1 px on baselines less than 8 px apart. */
const doubles = lines => lines.flatMap(L => lines.flatMap(M => L.glyphs.flatMap(g => M.glyphs.filter(q => q !== g && Math.abs(L.baseline - M.baseline) < 8 && Math.min(g.pen + g.adv, q.pen + q.adv) - Math.max(g.pen, q.pen) > 1))));
const plain = r => JSON.stringify(r.res, (k, v) => (k === 'set' ? v?.name : k === 'canvas' ? undefined : v instanceof Map || v instanceof Set ? [...v] : v));

const over = (C, e) => C.map(c => (65280 - (255 - c) * e) >> 8), pack = c => c[0] << 16 | c[1] << 8 | c[2];
/** Build a page as whitenColored returns it from lines of { text, x, y, pen, font }. A photo
 * patch forces more than 256 colours. Otherwise use alternate grays and each coloured pen
 * with three-sample averages along its ramp. Gray pens need no extra entries. */
function appPage(lines, { w = 640, h = 220, photo = false } = {}) {
  const n = w * h; let px = new Int32Array(n).fill(0xffffff);
  for (const { pen = [0, 0, 0], font = ROMAN, ...l } of lines) {
    const { page } = draw([{ font, ...l }], { w, h });
    for (let i = 0; i < n; i++) if (page.gray[i] < 255) px[i] = pack(over(pen, page.gray[i] ? 256 - Math.ceil(page.gray[i] * 256 / 255) : 256));
  }
  if (photo) for (let y = 0; y < 24; y++) for (let x = 0; x < 24; x++) px[(h - 30 + y) * w + w - 30 + x] = pack([60 + 5 * x, 40 + 6 * y, 90 + 3 * x + 2 * y]);
  else {
    const entries = new Set([0xffffff]); for (let e = 256; e > 0; e -= 2) entries.add(pack(over([0, 0, 0], e)));
    for (const { pen } of lines) if (pen && pen[0] !== pen[2]) for (let e = (entries.add(pack(pen)), 255); e > 2; e -= 3) entries.add(pack([0, 1, 2].map(c => Math.round((over(pen, e)[c] + over(pen, e - 1)[c] + over(pen, e - 2)[c]) / 3))));
    const list = [...entries], P = Engine.pagePalette({ w: list.length, h: 1, gray: new Uint8Array(list.length), rgb: Uint8Array.from(list.flatMap(c => [c >> 16, c >> 8 & 255, c & 255])) });
    px = Int32Array.from(Engine.producerPalette(P, px, w, 0), k => P.colours[k]);
  }
  const rgba = Uint8ClampedArray.from({ length: 4 * n }, (_, i) => (i % 4 === 3 ? 255 : px[i >> 2] >> 8 * (2 - i % 4) & 255));
  return Blind.whitenColored({ w, h, gray: Float32Array.from({ length: n }, (_, i) => (rgba[4 * i] + rgba[4 * i + 1] + rgba[4 * i + 2]) / 3) }, rgba);
}

test('every line has text, entries, a space and says how it was read; only the sets it needs are unpacked', async () => {
  const lib = libraryOf([ROMAN, BOLD, MONO, SERIF, SANS]), asked = new Set(), setOf = lib.setOf;
  lib.setOf = name => { asked.add(name); return setOf(name); }; lib.all = () => assert.fail('all sets were unpacked');
  const { page } = draw([...rows(ROMAN, PROSE.slice(0, 3)), ...rows(MONO, ['a fixed-width body', 'of two lines'], 150)]);
  const { res, pass, report } = await read(page, {}, lib);
  assert.deepStrictEqual(res.lines.map(words), [...PROSE.slice(0, 3), 'a fixed-width body', 'of two lines']);
  for (const L of res.lines) {
    assert.deepStrictEqual([L.tol, L.quant, L.union, L.clean], [0, false, false, true]);
    assert.deepStrictEqual(L.entries.map(e => [e.ch, e.pen, e.adv]), L.glyphs.map(g => [g.ch, g.pen, g.adv]));
    assert.ok(L.spaceAdv > 0 && L.entries.every(e => !('ink' in e) && !('unproven' in e)));
  }
  assert.ok(res.spaceAdvBySet[MONO] > res.spaceAdvBySet[ROMAN], 'each font has its own space');
  assert.deepStrictEqual(pass, { tol: 0, quant: false, union: false, lookup: true });
  assert.ok(Array.isArray(res.objects) && report.fonts.length === 2);
  assert.deepStrictEqual([...asked].sort(), [MONO, ROMAN]);
});

test('a row whose letters all touch shows no font, and is read with those of the page', async () => {
  // Base64 zeros produce touching A's. Three such rows in big.pdf need the certified fonts.
  const { page } = draw(rows(MONO, ['AACmAAAAoQAAAKIAAACjAAAAkwAAAI8AAACs', 'A'.repeat(56), 'A'.repeat(16), 'AKAAAAClAAAAowAAAKUAAACYAAAAoAAAAJ0A']));
  const { res, pass } = await read(page, { rest: [] });
  assert.deepStrictEqual(res.lines.map(L => [L.glyphs.length, L.clean, L.tol]), [[36, true, 0], [56, true, 0], [16, true, 0], [36, true, 0]]);
  assert.strictEqual(pass.tol, 0);
});

// Last unread sign on a line

const GOTHIC = 'nimbussansg118_1024';          // At phase ¾ the period has four ink pixels, too few to nominate a font.
test('a full stop from a sister face, too small to name its font, is read; a speck in its place is not', async () => {
  const lib = libraryOf([ROMAN, BOLD, GOTHIC]), make = x => draw([...rows(ROMAN, PROSE.slice(4, 6)), { font: GOTHIC, text: '.', x, y: 40 }]).page;
  const { res, report } = await read(make(308.75), { rest: [] }, lib), [L, M] = res.lines;
  assert.deepStrictEqual([words(L), L.clean, L.tol, L.union, M.clean], [PROSE[4] + ' .', true, 0, true, true]);
  assert.strictEqual(L.entries.at(-1).src ?? L.glyphs.at(-1).src, GOTHIC);
  assert.ok(report.fonts.some(f => f.set === GOTHIC && f.mark), 'the report names the font');
  // An error of three gray levels in one pixel rules out every exact full stop.
  const page = make(308.75), at = 39 * page.w; let i = at + 308; while (page.gray[i] === 255 || page.gray[i] === 0) i++;
  page.gray[i] += 3;
  const odd = (await read(page, { rest: [] }, lib)).res.lines[0];
  assert.deepStrictEqual([words(odd).replace('□', '').trim(), odd.clean, Blind.unreadIn([odd]) > 0], [PROSE[4], false, true]);
  // Keep the line open with another □ too.
  const two = make(308.75); for (let y = 30; y < 40; y++) for (let x = 330; x < 338; x++) two.gray[y * two.w + x] = (x * 37 + y * 91) % 200;
  assert.strictEqual((await read(two, { rest: [] }, lib)).res.lines[0].clean, false);
});

test('the italic full stop at the end of an upright Arial line is read, at 16 px too', { skip: ['arial16', 'ariali16'].some(n => !(existsSync(BUNDLE_PATH) && readBundle().dir.has(n))) ? 'needs arial16 and ariali16' : false }, async () => {
  // Test the 16 px italic period from EFTA00326726 p2. It needs a separate italic set.
  const bundle = readBundle(), lib = Library.make(bundle, memoryIndex(bundle, ['arial16', 'arialbd16', 'ariali16'])), sets = loadSet;
  const { page } = draw([...rows('arial16', PROSE.slice(4, 6)), { font: 'ariali16', text: '.', x: 331.75, y: 40 }], { sets }), L = (await read(page, { rest: [] }, lib)).res.lines[0];
  assert.deepStrictEqual([L.clean, L.glyphs.at(-1).ch, L.glyphs.at(-1).src], [true, '.', 'ariali16']);
});

test('a bold comma or full stop close between two letters is read, with every letter round it', async () => {
  const [A, B] = ['nimbusromlin849', 'nimbusrombdlin849'], lib = libraryOf([A, 'nimbusromilin849', B]);
  for (const sign of ',.') {
    const { page } = draw([...runs([[A, 'the bank of Virgin'], [B, sign], [A, 'Islands and others']], 30, 40), { font: A, text: 'were sent to everyone', x: 30, y: 80 }]);
    const { res } = await read(page, { rest: [] }, lib), L = res.lines[0];
    assert.deepStrictEqual([words(L), L.clean, L.glyphs.find(g => g.ch === sign).src], [`the bank of Virgin${sign}Islands and others`, true, B]);
  }
});

test('fontsAt: the fonts with a sign for the ink of a □, and none where a pixel in sight is against it', () => {
  // Each index entry pairs a set with its 2 × 2 image just above the baseline. The first set
  // drew the line.
  const dot = [183, 182, 39, 111], sets = ['line', 'sister', 'other'], tier = glyphs => ({ sets, sizeOf: [16, 16, 18], buf: Uint8Array.from(glyphs.flatMap(g => g[1])), rAt: glyphs.map((_, k) => 4 * k), rW: glyphs.map(() => 2), rH: glyphs.map(() => 2),
    oFrom: [...glyphs.keys(), glyphs.length], oSet: glyphs.map(g => g[0]), oCp: glyphs.map(() => 46), oPh: glyphs.map(() => 0), oDx: glyphs.map(() => 0), oDy: glyphs.map(() => -2) });
  const w = 20, h = 20, L = { font: 'line', baseline: 12, phy: 0, glyphs: [] }, px = [[8, 10], [9, 10], [8, 11], [9, 11]];
  const ask = (glyphs, { hide = [], without = null } = {}) => {
    const gray = new Uint8Array(w * h).fill(255), mask = new Uint8Array(w * h); px.forEach(([x, y], k) => { gray[y * w + x] = dot[k]; });
    for (const k of hide) { const [x, y] = px[k]; gray[y * w + x] = 0; mask[y * w + x] = 2; }
    return [...Lookup.fontsAt([tier(glyphs)], { w, h, gray }, mask, (i, p) => gray[i] === p, L, px.map(([x, y]) => x << 16 | y), without)].sort();
  };
  assert.deepStrictEqual(ask([[1, dot]]), ['sister']);
  assert.deepStrictEqual(ask([[0, dot], [1, dot], [2, dot]]), ['line', 'sister'], 'every font that has it, of the size of the line');
  assert.deepStrictEqual(ask([[0, dot], [1, dot]], { without: new Set(['sister']) }), ['line']);
  assert.deepStrictEqual(ask([[1, [183, 182, 39, 112]]]), [], 'one level off');
  assert.deepStrictEqual(ask([[1, [183, 182, 39, 112]]], { hide: [3] }), ['sister'], 'a bar over that pixel');
  assert.deepStrictEqual(ask([[1, dot]], { hide: [0, 1, 2, 3] }), [], 'nothing in sight');
  // Testing a drawing of 843 pixels one pixel at a time took 22 s for one row (EFTA00649311
  // p2).
  const blot = Array.from({ length: 257 }, (_, k) => (k % 18) << 16 | (10 + Math.floor(k / 18)) % h), flat = new Uint8Array(w * h).fill(100);
  assert.strictEqual(Lookup.fontsAt([tier([[1, [100, 100, 100, 100]]])], { w, h, gray: flat }, new Uint8Array(w * h), () => true, L, blot).size, 0, 'more ink than a letter has is no sign');
  assert.strictEqual(Lookup.fontsAt([tier([[1, [100, 100, 100, 100]]])], { w, h, gray: flat }, new Uint8Array(w * h), () => true, L, blot.slice(0, 256)).size, 1);
});

const stock = existsSync(BUNDLE_PATH) ? readBundle() : null, TIMES = ['times16', 'tnr8_16', 'timesbd16'];
test('of two versions of Times the sign beside a bar is only the other one’s: the row is read with both', { skip: TIMES.some(n => !stock?.dir.has(n)) ? 'two versions of Times are not in the bundle' : false }, async () => {
  const { page } = draw([{ font: 'timesbd16', text: 'From:', x: 60, y: 68 }, { font: 'times16', text: 'Karyna Shuliak', x: 105, y: 68 }, { font: 'tnr8_16', text: '<', x: 210, y: 68 }, { font: 'times16', text: 'm>', x: 260, y: 68 }], { sets: loadSet });
  for (let y = 54; y < 73; y++) page.gray.fill(0, y * page.w + 214, y * page.w + 258);
  const { res } = await read(page, { rest: [] }, Library.make(stock, memoryIndex(stock, TIMES)));
  assert.deepStrictEqual(res.lines.map(L => [L.text.replace(/ /g, ''), L.clean, L.tol]), [['From:KarynaShuliak<m>', true, 0]]);
});

test('a comma over the bar of the next row is read or said, never passed over', async () => {
  const fonts = [ROMAN, 'nimbusromi1024', SERIF, SANS, 'nimbusromlin768']; let whole = 0;
  for (const font of fonts) for (const sign of ',.') for (const x of [60, 60.25, 60.5, 60.75]) for (const top of [60, 61]) {
    const { page } = draw([{ font, text: `New York${sign} NY 10154`, x, y: 60 }]);
    for (let y = top; y < top + 14; y++) page.gray.fill(0, y * page.w + 40, y * page.w + 260);
    const { lines, objects } = await Engine.readPage(page, [freeSet(font)], { tol: 0 }), [L] = Engine.withAccount(page, lines, objects).filter(l => l.set);
    const text = L?.glyphs.map(g => g.ch).join(''); if (L?.clean) whole++;
    if (L?.clean) assert.strictEqual(text, `NewYork${sign}NY10154`, `${font} at ${x}, bar from row ${top}`);
  }
  assert.ok(whole > 30, `only ${whole} of 80 are read`);
  // Test the ink check independently by omitting a comma.
  const { page } = draw([{ font: ROMAN, text: 'New York, NY 10154', x: 60, y: 60 }]), [L] = (await Engine.readPage(page, [freeSet(ROMAN)], { tol: 0 })).lines;
  for (let y = 61; y < 74; y++) page.gray.fill(0, y * page.w + 40, y * page.w + 260);
  page._det = null;
  const { objects } = Engine.detectObjects(page), less = { ...L, glyphs: L.glyphs.filter(g => g.ch !== ',') };
  assert.ok(!Engine.withAccount(page, [less], objects)[0].clean);
});

// A table value lies between overlapping rows.
const table = (dy, x = 266.5) => draw([{ font: ROMAN, text: 'Oral history for beginners', x: 30, y: 40 }, { font: BOLD, text: 'Description:', x: 30, y: 56 }, { font: ROMAN, text: '1', x, y: 40 + dy }, { font: ROMAN, text: '$75.00', x: 320, y: 40 + dy }]).page;
test('a sign that two rows overlap is one □, on the row it can belong to', async () => {
  const at = (res, y) => res.lines.find(L => L.baseline === y);
  for (const dy of [7, 8, 9]) {
    const { res } = await read(table(dy), { rest: [] });
    assert.deepStrictEqual([words(at(res, 56)), at(res, 56).clean], ['Description:', true]);
    assert.ok(!at(res, 40).clean && at(res, 40).fails.length === 1, 'it is said on the row above');
    assert.ok(at(res, 40 + dy).clean);
  }
  // If no other line explains it, keep the lower row's □.
  const low = (await read(table(10), { rest: [] })).res;
  assert.ok(at(low, 40).clean && !at(low, 56).clean && at(low, 56).fails.length === 1);
});

// Composite each glyph over existing pixels. At row crossings `draw` differs by one gray
// level.
const drawOver = lines => {
  const page = { w: 720, h: 420, gray: new Uint8Array(720 * 420).fill(255) };
  for (const { font, text, x, y } of lines) for (const g of Render.layoutLine(freeSet(font), text, x, { spaceAdv: freeSet(font).sizePx / 4 }).glyphs) {
    const s = freeSet(font).byPhy.get(0).find(s => s.ch === g.ch && s.phx === g.pen - Math.floor(g.pen));
    for (let k = 0; s && k < s.inkC.length; k++) { const i = (y + s.dy + s.inkR[k]) * page.w + Math.floor(g.pen) + s.dx + s.inkC[k], a = s.inkA[k]; page.gray[i] = (page.gray[i] * (256 - a - (a >> 7))) >> 8; }
  }
  return page;
};
test('cells 6 to 9 px apart: ink of the row above makes no `i` an `í`', async () => {
  const text = [{ font: ROMAN, text: 'Oral history for beginners', x: 30, y: 60 }, { font: ROMAN, text: 'see page 17 for the list', x: 30, y: 160 }];
  for (const [up, low, dy, dx] of [['quickly', 'it is', 6, 13.75], ['quickly', 'it is', 8, 15], ['type', 'with', 9, 10], ['my yard', 'it is', 6, 26.25]]) {
    const { res } = await read(drawOver([text[0], { font: ROMAN, text: up, x: 60, y: 100 }, { font: ROMAN, text: low, x: 60 + dx, y: 100 + dy }, text[1]]), { rest: [] }), L = res.lines.find(L => L.baseline === 100 + dy);
    assert.deepStrictEqual([words(L), L.clean], [low, true]);
  }
});

test('onceSaid: a mark goes only if its ink cannot be the line’s and another line has it', () => {
  const w = 300, h = 80, stroke = (x, y0, y1) => Array.from({ length: y1 - y0 }, (_, k) => [x, y0 + k]);
  const said = ({ x = 200, y0 = 30, y1 = 41, other = true, foot = 0, own = [35, y1] }) => {
    const gray = new Uint8Array(w * h).fill(255), ink = stroke(x, y0, y1 + foot); for (const [a, b] of ink) gray[b * w + a] = 0;
    const cut = (from, to) => ink.filter(([, b]) => b >= from && b < to).map(([a, b]) => a << 16 | b), of = (baseline, px) => ({ set: { maxAsc: 15 }, baseline, glyphs: [{ ch: 'a', pen: 30, adv: 60 }], fails: px.length ? [x] : [], failPix: new Map([[x, px]]), residual: 0, clean: !px.length });
    const up = of(32, other ? cut(y0, own[0]) : []), low = of(50, cut(own[0], own[1] + foot));
    Lookup.onceSaid({ w, h, gray }, new Uint8Array(w * h), [up, low]);
    return [up.fails.length, low.fails.length, low.clean];
  };
  assert.deepStrictEqual(said({}), [1, 0, true]);
  assert.deepStrictEqual(said({ other: false }), [0, 1, false], 'said nowhere else');
  assert.deepStrictEqual(said({ x: 110 }), [1, 1, false], 'near the letters of the line');
  assert.deepStrictEqual(said({ foot: 9 }), [1, 1, false], 'it comes down to the baseline of the line');
  assert.deepStrictEqual(said({ y0: 36, own: [38, 41] }), [1, 1, false], 'no higher than a letter of the line');
});

test('a line of two fonts is said to be read with a pool', async () => {
  const { page } = draw([{ font: BOLD, text: 'Subject:', x: 30, y: 40 }, { font: ROMAN, text: 'the minutes of Tuesday', x: 100, y: 40 }, ...rows(ROMAN, PROSE.slice(0, 2), 80)]);
  const { res, pass } = await read(page);
  assert.deepStrictEqual(res.lines.map(L => [words(L), L.union]), [['Subject: the minutes of Tuesday', true], [PROSE[0], false], [PROSE[1], false]]);
  assert.strictEqual(pass.union, true);
});

for (const by of [1, 2]) test(`a face in another build, ${by} off: read at ±${by}, and said so; the exact lines beside it stay exact`, async () => {
  const make = () => nearMiss(draw([...rows(ROMAN, PROSE.slice(0, 2)), ...rows(MONO, PROSE.slice(2, 6), 120)]).page, by, 100);
  const alone = await read(make(), { rest: [] });
  assert.ok(alone.res.lines.some(L => !L.clean), 'the lookup alone leaves them open');
  const { res, pass } = await read(make());
  assert.deepStrictEqual(res.lines.map(words), PROSE);
  assert.deepStrictEqual(res.lines.map(L => [L.tol, L.clean]), PROSE.map((_, i) => [i < 2 ? 0 : by, true]));
  assert.deepStrictEqual(res.lines.map(L => L.baseline), [...res.lines.map(L => L.baseline)].sort((a, b) => a - b));
  assert.strictEqual(pass.tol, by);
  assert.deepStrictEqual(doubles(res.lines), []);
});

test('a few open rows among many whole ones are not read at a tolerance: they stay open', async () => {
  const { res, pass } = await read(nearMiss(draw([...rows(ROMAN, PROSE), ...rows(MONO, ['one other row'], 240)]).page, 2, 220));
  assert.deepStrictEqual(res.lines.slice(0, 6).map(words), PROSE);
  assert.strictEqual(pass.tol, 0);
  assert.ok(res.lines.some(L => L.bot > 225 && !L.fragOnly && !L.clean));
});

test('a row that nothing reads stays said, beside rows read exactly and at a tolerance', async () => {
  const { page } = draw([...rows(ROMAN, [PROSE[0]]), ...rows(MONO, PROSE.slice(1, 4), 80)]); nearMiss(page, 2, 60);
  let seed = 7; for (let y = 200; y < 214; y++) for (let x = 30; x < 300; x++) if ((seed = seed * 48271 % 2147483647) % 5 === 0) page.gray[y * page.w + x] = 40 + seed % 150;       // Specks outside any glyph
  const { res } = await read(page);
  assert.deepStrictEqual(res.lines.filter(L => L.clean && L.set).map(L => [words(L), L.tol]), [[PROSE[0], 0], ...PROSE.slice(1, 4).map(t => [t, 2])]);
  const open = res.lines.filter(L => L.top < 214 && L.bot > 200);
  assert.ok(open.length && open.every(L => !L.clean) && Blind.unreadIn(open) > 0);
  assert.ok(open.every(L => [0, 1, 2].includes(L.tol) && typeof L.quant === 'boolean' && typeof L.union === 'boolean'));
});

test('a font the library lacks: its rows are open, nothing is made up', async () => {
  const { res } = await read(draw([...rows(ROMAN, PROSE.slice(0, 1)), ...rows(SERIF, PROSE.slice(1, 4), 100)]).page, {}, libraryOf([ROMAN, BOLD, MONO]));
  assert.strictEqual(words(res.lines[0]), PROSE[0]);
  assert.ok(res.lines[0].clean && !res.lines.slice(1).some(L => L.set && L.clean));
  for (const y of [100, 130, 160]) assert.ok(res.lines.some(L => L.top < y && L.bot > y - 8 && Blind.unreadIn([L]) > 0), `row ${y}`);
});

// Merge readings

const line = (text, x, tol, { fails = [], baseline = 40, set = { sizePx: 16 } } = {}) => ({ top: baseline - 12, bot: baseline + 4, baseline: set ? baseline : null, set, tol, fails, residual: fails.length,
  clean: !!set && !fails.length, glyphs: [...text].map((ch, i) => ({ ch, pen: x + 8 * i, adv: 8 })) });
const texts = lines => lines.map(L => L.glyphs.map(g => g.ch).join('') + '□'.repeat(L.fails.length));
const merged = (lines, tolerant, band = [28, 44]) => ReadLookup.merge(lines, new Map([[band, { lines: tolerant }]]));

test('merge: a certified line stays, and no letter comes twice', () => {
  const sure = line('Total', 30, 0), open = line('ab', 200, 0, { fails: [220] });
  // Two tolerant lines cover the same row.
  const out = merged([sure, open], [line('Totol', 30, 2), line('abcd', 200, 2)]);
  assert.deepStrictEqual(texts(out), ['Total', 'abcd']);
  assert.ok(out.includes(sure) && !out.includes(open));
  assert.deepStrictEqual(doubles(out), []);
  // A single replacement would repeat certified letters. Keep both original lines.
  assert.deepStrictEqual(texts(merged([sure, open], [line('Total                abcd', 30, 2)])), ['Total', 'ab□']);
  // Also protect certified letters from the band above.
  const above = line('Total', 30, 0, { baseline: 34 }); above.top = 14; above.bot = 27;
  assert.deepStrictEqual(texts(merged([above], [line('Totol', 30, 2)])), ['Total']);
});

test('merge: an open exact line gives way only to as many letters and fewer □; an unread row to any letters', () => {
  const open = line('abcd', 30, 0, { fails: [70] }), nobody = line('', 0, 0, { set: null, fails: [30] });
  assert.deepStrictEqual(texts(merged([open], [line('abc', 30, 2)])), ['abcd□']);
  assert.deepStrictEqual(texts(merged([open], [line('abcde', 30, 2, { fails: [90] })])), ['abcd□']);
  assert.deepStrictEqual(texts(merged([open], [line('abcde', 30, 2)])), ['abcde']);
  assert.deepStrictEqual(texts(merged([nobody], [line('abc', 30, 2, { fails: [60] })])), ['abc□']);
  assert.deepStrictEqual(texts(merged([nobody], [line('', 0, 2, { set: null, fails: [30] })])), ['□'], 'nothing read: the row stays unread');
});

test('merge: a row of colour that was taken off stays said, and lines stay in order', () => {
  const wiped = { ...line('', 0, 0, { set: null }), wiped: true }, over = line('up', 30, 0, { baseline: 20 }), under = line('down', 30, 0, { baseline: 70 }); over.top = 8; over.bot = 24;
  const out = merged([over, wiped, line('ab', 200, 0, { fails: [220] }), under], [line('abc', 200, 2)]);
  assert.ok(out.includes(wiped));
  assert.deepStrictEqual(texts(out).filter(Boolean), ['up', 'abc', 'down']);
});

test('a certified line of the lookup is never lost to the tolerant rungs', async () => {
  const pages = [() => closeRows().page, () => twoInks().page, () => nearMiss(draw([...rows(ROMAN, PROSE.slice(0, 2)), ...rows(SANS, PROSE.slice(2, 5), 120)]).page, 1, 100)];
  for (const page of pages) {
    const sure = r => r.res.lines.filter(L => L.set && L.clean && L.tol === 0).map(L => [L.baseline, L.text]);
    const alone = sure(await read(page(), { rest: [] })), both = await read(page(), { sample: 0 });
    for (const [y, text] of alone) assert.ok(sure(both).some(l => l[0] === y && l[1] === text), text);
    assert.deepStrictEqual(doubles(both.res.lines), []);
  }
});

test('two close columns: a tolerant reading that leaves ink to a certified line beside it is not taken', async () => {
  const page = () => apart([['nimbusromi1024', 'To. please York,', 20.25, 60, 2], [SERIF, '8:45 for', 226.25, 66], ['nimbusromi1024', 'From:', 23.5, 73], ['nimbusromi1024', 'in', 226, 79, 1], ['nimbusromi1024', 'call contact To.', 23.75, 85]]);
  for (const rest of [[], undefined]) {
    const { res } = await read(page(), rest ? { rest } : {}), L = res.lines.find(l => l.baseline === 66);
    assert.deepStrictEqual([L.text.replace(/ /g, ''), L.clean, L.tol, L.residual], ['8:45for', true, 0, 0], rest ? 'the lookup alone' : 'with the tolerant rungs');
  }
});

test('a row without a □ that has ink left over goes on to the next rung, and is certified there', async () => {
  const { res } = await read(apart([['nimbusromi1024', '8:45', 23.5, 44, 2], ['nimbusromi1024', 'a/b To: quickly', 230, 48, 2], ['nimbusromi1024', "that with Tom's", 226.75, 62, 1]]));
  assert.deepStrictEqual(res.lines.map(L => [words(L), L.clean, L.tol]), [['8:45', true, 2], ['a/b To: quickly', true, 2], ["that with Tom's", true, 2]]);
});

test('scans are told from typeset text by the paper beside the ink and by letters that repeat', () => {
  const drawn = appPage([...PROSE, ...PROSE, ...PROSE].map((text, i) => ({ text, x: 30, y: 40 + 40 * i })), { h: 80 + 120 * PROSE.length }), mask = p => Engine.detectObjects(p).mask;
  assert.ok(ReadLookup.typeset(drawn, mask(drawn)));
  let seed = 7; const noise = n => (seed = Math.imul(seed, 1103515245) + 12345 >>> 0) / 2 ** 32 * n | 0;
  const change = f => { const p = { ...drawn, gray: drawn.gray.map(f) }; delete p._det; return p; };
  const dirty = change(v => (v === 255 ? 255 - noise(4) : v)), worn = change(v => (v < 200 ? Math.max(0, v - noise(20)) : v));      // (paper that is not white; letters of which no two are alike)
  assert.ok(!ReadLookup.typeset(dirty, mask(drawn)));
  assert.ok(!ReadLookup.typeset(worn, mask(drawn)));
  const few = appPage([{ text: 'Tom', x: 30, y: 40 }]);
  assert.ok(ReadLookup.typeset(few, mask(few)), 'too little text to tell');
});

// Pen colours

// Use 237 because a PDF web colour can produce that byte. See penByte.
const GRAY = [135, 135, 135], BLUE = [0, 0, 237], hexOf = C => '#' + C.map(v => v.toString(16).padStart(2, '0')).join('');
const inksOf = L => { const out = []; for (const e of L.entries) { const ink = e.ink ?? 'black', last = out[out.length - 1]; if (last?.[1] === ink) last[0] += e.ch; else out.push([e.ch, ink]); } return out; };
for (const photo of [false, true]) test(`gray, blue and black words on one line: every letter has its pen (${photo ? 'more than 256 colours' : 'a page of few colours'})`, async () => {
  const mixed = [{ text: 'On Tuesday', x: 30, y: 40, pen: GRAY }, { text: 'the library', x: 130, y: 40, pen: BLUE }, { text: 'was closed', x: 230, y: 40 }];
  const page = appPage([...mixed, { text: 'Unauthorized copying of this mail', x: 30, y: 80, pen: GRAY }, { text: PROSE[0], x: 30, y: 120 }, { text: 'www.example.org/library', x: 30, y: 160, pen: BLUE }], { photo });
  assert.strictEqual(!!page.shown, photo);
  const { res } = await read(page), at = y => res.lines.find(L => L.baseline === y);
  assert.deepStrictEqual(inksOf(at(40)), [['OnTuesday', hexOf(GRAY)], ['thelibrary', hexOf(BLUE)], ['wasclosed', 'black']]);
  assert.deepStrictEqual(inksOf(at(80)), [['Unauthorizedcopyingofthismail', hexOf(GRAY)]]);
  assert.deepStrictEqual(inksOf(at(120)), [[PROSE[0].replace(/ /g, ''), 'black']]);
  assert.deepStrictEqual(inksOf(at(160)), [['www.example.org/library', hexOf(BLUE)]]);
  assert.ok([40, 80, 120, 160].every(y => at(y).clean && at(y).tol === 0));
  assert.deepStrictEqual(at(80).inks, [GRAY.join()]);
  assert.ok(!('inks' in at(120)), 'black is no other pen');
  assert.ok(res.lines.every(L => !L.inks?.includes('0,0,0')));
});

// Letters beside a bar

test('beside a bar: a letter that another one fits as well is marked unproven, the others are not', async () => {
  const { page } = draw([{ font: ROMAN, text: 'Alone', x: 60, y: 68 }, ...rows(ROMAN, PROSE.slice(0, 2), 110)]);
  for (let y = 40; y < 59; y++) page.gray.fill(0, y * page.w + 20, y * page.w + 72);          // Allow room for an accent above A.
  const { res } = await read(page), L = res.lines.find(l => l.baseline === 68);
  assert.deepStrictEqual(L.entries.map(e => [e.ch, !!e.unproven]), [...'Alone'].map(ch => [ch, ch === 'A']));
  assert.ok(L.ambiguous.some(a => a.ch === 'A' && a.also.includes('Á')));
  assert.ok(res.lines.every(l => l === L || l.entries.every(e => !e.unproven)));
});

// Pages with few grays

test('a page reduced to a few grays is read through the map of the grays it has, and says so', async () => {
  const page = () => draw(rows(ROMAN, PROSE.slice(0, 4)), { Q: evenGrays(16) }).page, looks = [];
  const { res, pass } = await read(page(), { onPass: p => looks.push(p.quant) });
  assert.deepStrictEqual(res.lines.map(words), PROSE.slice(0, 4));
  assert.ok(res.lines.every(L => L.clean && L.tol === 0 && L.quant));
  assert.deepStrictEqual([pass.tol, pass.quant], [0, true]);
  assert.deepStrictEqual(looks, [false, true]);
  // An unreduced page needs one pass without a map.
  looks.length = 0;
  const whole = await read(draw(rows(ROMAN, PROSE.slice(0, 4))).page, { onPass: p => looks.push(p.quant) });
  assert.deepStrictEqual(looks, [false]);
  assert.ok(whole.res.lines.every(L => !L.quant) && !whole.pass.quant);
});

test('a page of nearly all grays that lacks 127 and 128: letters with 129 for their 128 are read through the map, and say so', async () => {
  // Model Recto's resaved startup page with linear rows and a different face.
  const gap = Uint8Array.from({ length: 256 }, (_, v) => (v === 127 ? 126 : v === 128 ? 129 : v)), looks = [];
  const make = specks => {
    const { page } = draw([...rows(ROMAN, PROSE), ...rows(SERIF, PROSE.slice(0, 4), 240)], { Q: gap });
    for (let v = 0; v < 256; v++) page.gray[(page.h - 3) * page.w + 2 * v + 20] = specks[v];          // Add specks to raise the gray count.
    return page;
  };
  const { res } = await read(make(gap), { rest: [], onPass: p => looks.push(p.quant) });
  assert.deepStrictEqual(looks, [false, true]);
  assert.deepStrictEqual(res.lines.filter(L => L.set && L.clean).map(L => [words(L), L.tol, L.quant]), [...PROSE, ...PROSE.slice(0, 4)].map(t => [t, 0, true]));
  // With both 127 and 128 present, the map cannot help these rows.
  looks.length = 0;
  const whole = await read(make(gap.map((_, v) => v)), { rest: [], onPass: p => looks.push(p.quant) });
  assert.deepStrictEqual(looks, [false]);
  assert.ok(Blind.unreadIn(whole.res.lines) > 0 && whole.res.lines.every(L => !L.quant));
});

test('the look through the map of the grays costs no line that the first look certified', async () => {
  const page = apart([[ROMAN, 'WAVE U.S.', 24.75, 30], [MONO, 'to to', 227, 26], [MONO, 'call WAVE', 23.25, 44], [ROMAN, 'U.S. to Mr.', 229.25, 38]]), looks = [];
  for (let i = 0; i < page.gray.length; i++) if (page.gray[i] === 127) page.gray[i] = 126; else if (page.gray[i] === 128) page.gray[i] = 129;
  for (let v = 0; v < 256; v++) page.gray[(page.h - 3) * page.w + v + 20] = v === 127 ? 126 : v === 128 ? 129 : v;
  const { res } = await read(page, { rest: [], onPass: (pass, { lines }) => looks.push(lines.filter(L => L.set && L.clean).map(L => L.baseline)) });
  assert.ok(looks.length > 1 && looks[0].includes(26) && !looks[1].includes(26), 'only the first look has the line');
  const L = res.lines.find(l => l.baseline === 26);
  assert.deepStrictEqual([words(L), L.clean, L.quant], ['to to', true, false]);
});

// Caller behaviour

test('Stop: what progress throws ends the read, in the lookup, in the sample and in the rungs after it', async () => {
  const page = () => nearMiss(draw(rows(MONO, PROSE)).page, 2), seen = [];
  await read(page(), { progress: (pass, done, total) => { assert.ok(done <= total); seen.push(pass); } });
  const kinds = [seen.findIndex(p => p.lookup), seen.findIndex(p => p.tol === 2 && !p.union), seen.findIndex(p => p.tol === 1)];
  assert.ok(kinds.every(k => k >= 0), 'each is heard of');
  for (const k of kinds) {
    let n = 0;
    await assert.rejects(read(page(), { progress: () => { if (n++ === k) throw new Error('cancelled'); } }), /^Error: cancelled$/);
    assert.strictEqual(n, k + 1, 'nothing goes on after it');
  }
  // Reuse the library after cancellation.
  assert.strictEqual(letters((await read(page())).res), PROSE.join('').replace(/ /g, '').length);
});

test('without the clock the answer is the same twice, with a fresh library and a used one', async () => {
  const page = () => nearMiss(draw([...rows(ROMAN, PROSE.slice(0, 2)), ...rows(MONO, PROSE.slice(2, 6), 120)]).page, 2, 100);
  const fresh = plain(await read(page(), {}, libraryOf([ROMAN, BOLD, 'nimbusromi1024', MONO, SERIF, SANS])));
  assert.strictEqual(plain(await read(page())), fresh);
  assert.strictEqual(plain(await read(page())), fresh);
});

test('the time limit ends the sample only: the exact lines are the same, the others stay open', async () => {
  const page = () => nearMiss(draw([...rows(ROMAN, PROSE.slice(0, 2)), ...rows(MONO, PROSE.slice(2, 6), 120)]).page, 2, 100);
  const { res, pass } = await read(page(), { sampleMs: -1 });
  assert.deepStrictEqual(res.lines.filter(L => L.clean).map(words), PROSE.slice(0, 2));
  assert.strictEqual(pass.tol, 0);
  assert.ok(Blind.unreadIn(res.lines) > 0);
});

test('one document: the sizes that read a page are asked first on the next, and a document that does not read is asked less', async () => {
  const carry = {}, near = () => nearMiss(draw(rows(MONO, PROSE.slice(0, 3))).page, 2);
  const first = await read(near(), { carry });
  assert.deepStrictEqual([[...carry.lookup.sizes], carry.lookup.misses], [[library().setOf(MONO).sizePx], 0]);
  assert.strictEqual(plain(await read(near(), { carry })), plain(first));
  const lacks = libraryOf([ROMAN, BOLD]), other = {}, asked = [];
  for (let k = 0; k < 3; k++) { let n = 0; await read(draw(rows(MONO, PROSE)).page, { carry: other, onPass: p => { if (p.tol) n++; } }, lacks); asked.push(n); }
  assert.deepStrictEqual([asked, other.lookup.misses], [[4, 4, 1], 3]);
});

test('loaded as plain scripts, as the app loads them, it gives the same answer', async () => {
  const app = vm.createContext({ TextDecoder, TextEncoder, performance, setTimeout });
  for (const f of ['ocr-engine', 'blindocr', 'lookup', 'library', 'readlookup']) vm.runInContext(readFileSync(new URL(`../engine/${f}.js`, import.meta.url), 'utf8'), app, f);
  const page = () => nearMiss(draw([...rows(ROMAN, PROSE.slice(0, 2)), ...rows(MONO, PROSE.slice(2, 4), 120)]).page, 2, 100), { bundle, index } = library();
  const r = await app.OCRReadLookup.readPageAuto(page(), app.OCRLibrary.make(bundle, index), { sampleMs: Infinity });
  const told = r => JSON.stringify([r.pass, r.res.objects, r.res.spaceAdvBySet, r.res.lines.map(L => [L.text, L.tol, L.clean, L.entries])]);
  assert.strictEqual(told(r), told(await read(page())));
});
