// b64.test.js — attachments printed as base64 (tools/b64/): the CCITT G4
// decoder against an independent encoder, the body finder's pen evidence (a
// wide glyph, a lost character's gap), and the repair that lets a file's own
// checks choose among candidates — zlib in a PDF stream, the CRC-32 of a
// stored ZIP member (solved by elimination), a G4 page.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { crc32, deflateSync } = require('node:zlib');

// a 96×40 bilevel image (text, a box, a disc, a slanted line) compressed by
// libtiff (Pillow, compression='group4', photometric min-is-black): the strip
const G4 = 'JqB4NX/yY5EHNBKCQ5BuNfoIp0CO6yOGb0zx06ToIof9pAgQL/H///88Jf//+HQv//tWR+THyHz7atioZQ/p+IiIiOn+n//////tYL2gg/aL44/kF8/IXPyffPAX5AozyCnhY/kFXvyDZkeQ08HINGZAv2Qz5kHzIvZsg4KACACA';
// the image's black runs per row as change positions, drawn black = 1
const ROWS_6_TO_8 = [[5, 6, 15, 16, 19, 22, 28, 31, 37, 38, 60, 91], [5, 6, 15, 16, 18, 20, 21, 23, 27, 28, 30, 32, 36, 38, 60, 61, 90, 91],
  [4, 7, 9, 12, 15, 16, 18, 19, 22, 23, 26, 27, 31, 32, 35, 36, 37, 38, 60, 61, 90, 91]];
const ALPHA = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

test('ccitt: a libtiff G4 strip decodes row for row and ends on its end-of-block code, at the last byte', async () => {
  const { g4 } = await import('../tools/b64/ccitt.mjs');
  const rows = [];
  const r = g4(Buffer.from(G4, 'base64'), 96, 40, (y, ch) => rows.push(ch));
  assert.deepStrictEqual([r.ok, r.rows, r.eofb, r.end], [true, 40, true, 129]);
  // min-is-black: the coder's first (white) run is the image's black — every row starts with a change at 0
  const invert = ch => ch[0] === 0 ? ch.slice(1) : [0, ...ch];
  assert.deepStrictEqual(rows.slice(6, 9).map(invert), ROWS_6_TO_8);
  assert.deepStrictEqual(rows.slice(0, 6).map(invert), [[], [], [], [], [], []]);
  // a prefix is not an error, only short; a changed character derails it
  assert.strictEqual(g4(Buffer.from(G4, 'base64').subarray(0, 40), 96, 40).why, 'data ends');
  const bad = G4.slice(0, 30) + (G4[30] === 'A' ? 'B' : 'A') + G4.slice(31);
  const rb = g4(Buffer.from(bad, 'base64'), 96, 40);
  assert.ok(!rb.ok || !rb.eofb || rb.end !== 129, 'one wrong character and the strip no longer decodes whole');
});

// synthetic certified lines: pens on the ¼-px lattice, each step the advance
// of the glyph before it (the advances below are lattice values, so exact)
const ADV = { I: 5, L: 8.25, T: 8.25, P: 8.25, a: 7.25, e: 7.25, o: 7.25, k: 7.25, b: 8, '1': 8, Q: 10, '+': 10.5, '/': 4.25, x: 7 };
const KEYS = Object.keys(ADV);
const rand = (seed => () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648)(7);
const line = (text, steps = null) => {
  const p = [];
  let prev = 0, pen = 10;
  for (let k = 0; k < text.length; k++) { p.push(Math.round(pen * 4) - prev); prev = Math.round(pen * 4); pen += steps?.[k] ?? ADV[text[k]]; }
  return { pno: 1, text, fails: 0, g: text, p };
};
const randomText = n => { let s = ''; while (s.length < n) s += KEYS[Math.floor(rand() * KEYS.length)]; return s; };

test('blocks: a glyph whose pen step is wider than its own advance is a WIDE glyph — candidates are the characters of that width', async () => {
  const { wideGlyphs } = await import('../tools/b64/blocks.mjs');
  const lines = Array.from({ length: 40 }, () => line(randomText(76)));
  // an 'L' read as 'I': the text says I, the next pen is an L's advance away
  const t = randomText(30) + 'I' + randomText(45);
  lines.push(line(t, { 30: ADV.L }));
  const wide = wideGlyphs(lines);
  assert.deepStrictEqual([...wide.keys()], [40], 'only the line with the wide step');
  const [[k, st, cands]] = wide.get(40);
  assert.strictEqual(k, 30);
  assert.strictEqual(st, 8.25);
  assert.deepStrictEqual([...cands].sort(), ['L', 'P', 'T'], 'the characters 8.25 px wide, not the one read');
});

test('blocks: a character lost at a cluster is narrowed to those whose advance fills its gap; a wide glyph in the same line is still found', async () => {
  const { findBodies } = await import('../tools/b64/blocks.mjs');
  const lines = Array.from({ length: 40 }, () => line(randomText(76)));
  // the damaged line: 'e' lost after an 'x' (the cluster sits in the gap), an 'L' read as 'I' further on
  const truth = randomText(20) + 'xe' + randomText(20) + 'L' + randomText(33);
  const read = truth.slice(0, 21) + truth.slice(22, 42) + 'I' + truth.slice(43);
  const glyphs = [];
  let pen = 10;
  for (let k = 0; k < truth.length; k++) { if (k !== 21) glyphs.push([k === 42 ? 'I' : truth[k], pen]); pen += ADV[truth[k]]; }
  const gapX = glyphs[20][1] + 9;                       // inside the gap left by the lost 'e'
  lines.splice(20, 0, { pno: 1, text: read, fails: 1, failCols: [gapX], glyphs });
  const [b] = findBodies(lines);
  assert.strictEqual(b.width, 76);
  const d = b.damage.find(x => x[2] === 'unexplained cluster');
  assert.ok(d, 'the cluster is damage');
  assert.strictEqual(d[0], 20 * 76 + 21, 'FILL where the e was');
  // the gap is within ¼ px of x + the lost glyph: the 7.25-px characters (and
  // x itself, 7 px — a quarter pixel is the lattice's own slack)
  assert.ok(d[4].includes('e') && d[4].length <= 6 && !d[4].includes('Q') && !d[4].includes('I'), JSON.stringify(d[4]));
  assert.deepStrictEqual(d[5].prev, ['x', glyphs[20][1]], 'where the lost glyph sits, for the exact re-read');
  const s = b.suspects.find(x => x[0] === 20 * 76 + 42);
  assert.ok(s && s[1].includes('L'), 'the wide I in the damaged line is a suspect');
});

// a body whose base64 holds `file`, with damage and suspects put where `pick` says
const b64Of = buf => buf.toString('base64');

test('repair: wide glyphs and a lost character in a PDF FlateDecode stream come back exact — zlib picks', async () => {
  const { repairStreams, streamsOf } = await import('../tools/b64/repair.mjs');
  const content = Buffer.from(Array.from({ length: 400 }, (_, i) => `BT /F1 12 Tf ${i * 7 % 500} ${700 - i} Td (Line ${i} of the LM record) Tj ET\n`).join(''));
  const z = deflateSync(content);
  const pdf = Buffer.concat([Buffer.from(`%PDF-1.4\n1 0 obj\n<</Length ${z.length}/Filter/FlateDecode>>stream\n`), z, Buffer.from('\nendstream\nendobj\ntrailer\n<<>>\n%%EOF\n')]);
  const truth = b64Of(pdf);
  const s0 = Math.ceil(pdf.indexOf('stream\n') / 3 + 3) * 4, s1 = Math.floor((pdf.indexOf('\nendstream')) / 3 - 2) * 4;
  const Ls = [];
  for (let c = s0; c < s1 && Ls.length < 3; c++) if (truth[c] === 'L') Ls.push(c);
  assert.ok(Ls.length >= 2, 'the stream has L characters to misread');
  const chars = truth.split('');
  for (const c of Ls) chars[c] = 'I';                    // read as a subset of themselves
  let lostAt = s0 + 401;
  while (!'aeok'.includes(truth[lostAt])) lostAt++;
  chars[lostAt] = 'A';                                   // FILL
  const r = repairStreams(chars.join(''), [[lostAt, 1, 'unexplained cluster', null, ['a', 'e', 'o', 'k']]], streamsOf('pdf', Buffer.from(chars.join(''), 'base64')),
    Ls.map(c => [c, ['L', 'T', 'P', 'Y', 'S'], 'wide']));
  assert.strictEqual(r.chars, truth);
  assert.deepStrictEqual(r.open, []);
  assert.strictEqual(r.fixed.length, Ls.length + 1);
  assert.deepStrictEqual(r.chose, { I: { L: Ls.length } });
});

test('repair: lost characters in a stored ZIP member are solved by elimination over GF(2) — no candidate list needed', async () => {
  const { repairStreams, streamsOf } = await import('../tools/b64/repair.mjs');
  const data = Buffer.from(Array.from({ length: 3000 }, (_, i) => (i * 2654435761 >>> 13) & 255));
  const name = Buffer.from('media/image1.bin');
  const crc = crc32(data) >>> 0;
  const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt32LE(crc, 14);
  local.writeUInt32LE(data.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(name.length, 26);
  const central = Buffer.alloc(46); central.writeUInt32LE(0x02014b50, 0); central.writeUInt32LE(crc, 16);
  central.writeUInt32LE(data.length, 20); central.writeUInt32LE(data.length, 24); central.writeUInt16LE(name.length, 28);
  const cdOff = local.length + name.length + data.length;
  const eocd = Buffer.alloc(22); eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(1, 8); eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(central.length + name.length, 12); eocd.writeUInt32LE(cdOff, 16);
  const zip = Buffer.concat([local, name, data, central, name, eocd]);
  const truth = b64Of(zip);
  const chars = truth.split('');
  const lost = [400, 2203, 3001].map(c => (chars[c] = 'A', [c, 1, 'unexplained cluster']));
  const r = repairStreams(chars.join(''), lost, streamsOf('zip', Buffer.from(chars.join(''), 'base64')), []);
  assert.strictEqual(r.chars, truth, 'three lost characters: 18 unknown bits, 32 equations, one solution');
  assert.deepStrictEqual(r.open, []);
});

test('repair: a G4 page settles what only one value can make decode whole, and lists what several can', async () => {
  const { repairStreams, streamsOf } = await import('../tools/b64/repair.mjs');
  const { g4 } = await import('../tools/b64/ccitt.mjs');
  const strip = Buffer.from(G4, 'base64');
  const pdf = Buffer.concat([Buffer.from(`%PDF-1.4\n1 0 obj\n<</Type/XObject/Subtype/Image/Width 96/Height 40/BitsPerComponent 1/Filter/CCITTFaxDecode/DecodeParms<</K -1/Columns 96/Rows 40>>/Length ${strip.length}>>stream\n`),
    strip, Buffer.from('\nendstream\nendobj\n%%EOF\n')]);
  const truth = b64Of(pdf);
  const s0 = Math.ceil(pdf.indexOf('stream\n') / 3 + 3) * 4;
  const outcomes = [];
  for (const at of [s0 + 8, s0 + 40, s0 + 90, s0 + 120]) {
    const chars = truth.split('');
    chars[at] = 'A';
    const r = repairStreams(chars.join(''), [[at, 1, 'unexplained cluster']], streamsOf('pdf', Buffer.from(chars.join(''), 'base64')), []);
    // whatever the verdict, the page in the result decodes whole
    const out = Buffer.from(r.chars, 'base64'), st = out.indexOf('stream\n') + 7;
    const d = g4(out.subarray(st, st + strip.length), 96, 40);
    assert.ok(d.ok && d.eofb && d.end === strip.length, `page decodes with the repair at ${at}`);
    if (r.open.length) assert.match(r.open[0][3], /several values pass the check|several combinations verify/);
    else assert.strictEqual(r.chars, truth, `a settled repair at ${at} is the sender's`);
    outcomes.push(r.open.length ? 'listed' : 'settled');
  }
  assert.ok(outcomes.includes('settled'), JSON.stringify(outcomes));
});

test('glyphcheck: on the page, the glyph an exact read took a subset of matches exactly — the subset does not, nor does a wrong candidate', async () => {
  const { glyphCheckPages } = await import('../tools/b64/glyphcheck.mjs');
  const { materializeSet } = await import('../tools/glyph-bundle.mjs');
  const npz = require('node:path').join(__dirname, '..', 'assets', 'fonts', 'dejavuserif_786.npz');
  const set = materializeSet(npz);
  const recOf = (ch, pen) => set.byPhy.get(0).find(r => r.ch === ch && r.phx === pen - Math.floor(pen));
  const W = 260, H = 40, base = 30;
  const body = new Uint8Array(W * H).fill(255);
  // pens on the ¼-px lattice, each the previous plus its advance; glyphs far enough apart not to blend
  const text = 'mL9oIQa+', pens = [];
  let pen = 12;
  for (const ch of text) { pens.push(pen); pen = Math.round((pen + recOf(ch, 0).adv + 6) * 4) / 4; }
  text.split('').forEach((ch, i) => {
    const r = recOf(ch, pens[i]), x0 = Math.floor(pens[i]) + r.dx, y0 = base + r.dy;
    for (let y = 0; y < r.h; y++) for (let x = 0; x < r.w; x++) body[(y0 + y) * W + x0 + x] = Math.min(body[(y0 + y) * W + x0 + x], r.bytes[y * r.w + x]);
  });
  const at = (i, ch, cands) => ({ pno: 1, baseline: base, phy: 0, font: npz, pen: pens[i], ch, cands, prev: i ? [text[i - 1], pens[i - 1]] : null, next: [text[i + 1], pens[i + 1]] });
  const res = glyphCheckPages(() => ({ w: W, h: H, mode: 1, body }), [
    at(1, 'I', ['L', 'T', 'P']),            // an L read as I: only L explains the foot
    at(4, 'I', ['L', 'T', 'P']),            // a true I: the read stands, no candidate fits
    at(6, null, ['e', 'a', 'o', 'k']),      // a lost character: only its own raster matches
  ]);
  assert.deepStrictEqual(res, [['L'], ['I'], ['a']]);
});
