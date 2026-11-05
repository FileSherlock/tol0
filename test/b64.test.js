// b64.test.js — attachments printed as base64 (tools/b64/): the CCITT G4
// decoder against an independent encoder, the body finder's pen evidence (a
// wide glyph, a lost character's gap), the repair that lets a file's own
// checks choose among candidates — zlib in a PDF stream, the CRC-32 of a
// stored ZIP member (solved by elimination), a G4 page — and what a line is
// to a body: markers, a printer's soft hyphens and spaces, prose; what a body
// may be called. Everything here is synthetic: no corpus text in the repo.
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

// ---------------------------------------------------------------- what a line is to a body
// synthetic: random base64 of the sizes and shapes printers leave. No corpus text.
const ALPHA64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const seeded = seed => () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
const randomB64 = (n, r) => { let s = ''; while (s.length < n) s += ALPHA64[Math.floor(r() * 64)]; return s; };
const randomBytes = (n, r) => Buffer.from(Array.from({ length: n }, () => Math.floor(r() * 256)));
const plain = (text, pno = 1) => ({ pno, text, fails: 0 });
const wrapAt = (s, w) => s.match(new RegExp(`.{1,${w}}`, 'g'));

test('pieceOf: the base64 of a line, the marker and the printer\'s marks taken off', async () => {
  const { pieceOf } = await import('../tools/b64/blocks.mjs');
  const r = seeded(11), a = randomB64(76, r), s = randomB64(30, r);
  assert.deepStrictEqual([pieceOf(a).t, pieceOf(a).soft, pieceOf(a).head, pieceOf(a).tail], [a, false, null, null]);
  assert.strictEqual(pieceOf(`> > ${a}`).t, a, 'quote marks');
  // the printer's soft hyphen, at the full width and after the '/' it also breaks at
  assert.deepStrictEqual([pieceOf(`${a}-`).t, pieceOf(`${a}-`).soft], [a, true]);
  assert.deepStrictEqual([pieceOf(`${s}/-`).t, pieceOf(`${s}/-`).soft], [`${s}/`, true]);
  // a body after a tag, and before one
  let q = pieceOf(`<my:field1>${a}-`);
  assert.deepStrictEqual([q.t, q.soft, q.head.kind, q.head.name, q.off], [a, true, 'xml', 'my:field1', 11]);
  q = pieceOf('o=</my:field1>');
  assert.deepStrictEqual([q.t, q.tail], ['o=', 'close-tag']);
  q = pieceOf('Zz=</-');
  assert.deepStrictEqual([q.t, q.tail], ['Zz=', 'close-tag'], 'a closing tag wrapped by the printer');
  // armor, with the first and last characters on the marker's own lines
  q = pieceOf(`-----BEGIN SOME BLOCK V3----- ${a}`);
  assert.deepStrictEqual([q.t, q.head.kind, q.head.name], [a, 'armor', 'SOME BLOCK V3']);
  q = pieceOf('dGVzdA== -----END SOME BLOCK V3-----');
  assert.deepStrictEqual([q.t, q.tail], ['dGVzdA==', 'armor']);
  // an HTML attribute, closed further on, or on the line
  q = pieceOf('<INPUT TYPE="hidden" NAME="__VIEWSTATE" VALUE="/-');
  assert.deepStrictEqual([q.t, q.soft, q.head.kind, q.head.name, q.head.form], ['/', true, 'attr', 'VALUE', 'VIEWSTATE']);
  q = pieceOf(`${s}">after`);
  assert.deepStrictEqual([q.t, q.tail], [s, 'quote']);
  q = pieceOf(`<input type="hidden" name="other" value="${a}" />`);
  assert.deepStrictEqual([q.t, q.tail, q.head.form], [a, 'quote', 'other']);
  q = pieceOf(`<img src="data:image/png;base64,${a}">`);
  assert.deepStrictEqual([q.t, q.tail, q.head.kind, q.head.type], [a, 'quote', 'data-uri', 'image/png']);
  // the end of a tag the printer wrapped, the body right after it
  q = pieceOf(`example.org/2001/XMLSchema-instance">${a}`);
  assert.deepStrictEqual([q.t, q.head.kind, q.off], [a, 'xml', 37]);
  assert.ok(pieceOf('example.org/2001/XMLSchema-instance">Some words, then more.').prose);
  // a stamp on the page is not in the file
  assert.ok(pieceOf('EFTA00000001').blank);
  assert.ok(pieceOf('  ').blank);
});

test('pieceOf: prose is not base64 because its words join up into the alphabet; a printer\'s spaces do not stop base64', async () => {
  const { pieceOf } = await import('../tools/b64/blocks.mjs');
  for (const line of ['previously noted to the Board on 03/17/2003 Several newspaper articles',
    'Numerous reports detailing the 24 charges brought against them and 7 others',
    'dated 6/23/2005 detailing how the funds moved through the accounts 1/2/3',
    'THE RECORDS OF BOTH THE DEPARTMENTS 2009 AND THE CORPORATION RECORDS',
    'Page 3', 'Best regards', 'Tel 2125551234', 'Confidential 2009',
    'internal.example.org/some/path/Forms/-',            // the form's own text, wrapped the same way
    '<my:Title>Some case, some matter</-', 'New York, New York on the day of arrest. </-'])
    assert.ok(pieceOf(line).prose || !pieceOf(line).t || pieceOf(line).t.length < 40 && pieceOf(line).head, JSON.stringify([line, pieceOf(line)]));
  const r = seeded(12);
  // a space every 64 characters of a re-flowed body
  const body = randomB64(64 * 3, r);
  const spaced = `${body.slice(0, 20)} ${body.slice(20, 84)} ${body.slice(84, 100)}`;
  assert.strictEqual(pieceOf(spaced).t, body.slice(0, 100));
  assert.ok(!pieceOf(spaced).weak);
  // the reader's own gaps, where a wide glyph was taken for an 'I'
  const a = randomB64(76, r);
  assert.strictEqual(pieceOf(`${a.slice(0, 30)}I I ZI ${a.slice(30, 69)}`).t, `${a.slice(0, 30)}IIZI${a.slice(30, 69)}`);
  // a damaged line: the gaps are where clusters went unexplained, and it stays body
  assert.strictEqual(pieceOf(`${a.slice(0, 10)}  ${a.slice(10, 15)}  ${a.slice(15, 70)}`, 2).t, a.slice(0, 70));
  assert.ok(pieceOf('some   words of   prose with gaps   where a   few clusters   were lost', 5).prose);
});

test('findBodies: a soft-wrapped body has no width — short lines after a slash are not lost characters — and the prose around it stays prose', async () => {
  const { findBodies, decodeBody } = await import('../tools/b64/blocks.mjs');
  const r = seeded(13);
  const body = randomB64(2000, r).replace(/.{300}/g, m => m.slice(0, 299) + '/') + 'QUJD';   // somewhere to break
  // the printer's own rule: 76 characters, or sooner after a '/'
  const wrapped = [];
  for (let i = 0; i < body.length;) {
    let n = Math.min(76, body.length - i);
    const slash = body.slice(i, i + n).indexOf('/');
    if (slash >= 0 && r() < 0.8) n = slash + 1;
    wrapped.push(body.slice(i, i + n)); i += n;
  }
  assert.ok(wrapped.some(w => w.length < 40), 'short lines in the middle');
  const lines = [
    plain('<?xml version="1.0" encoding="UTF-8"?><?mso-infoPathSolution'),
    plain('href="https://internal.example.org/-'), plain('forms/template.xsn"'),
    plain('<my:title>A title that wraps</-'), plain('my:title>'),
    plain(`<my:annex>${wrapped[0]}-`),
    ...wrapped.slice(1, -1).map(w => plain(`${w}-`)),
    plain(`${wrapped.at(-1)}</my:annex>`),
    plain('<my:other>short</my:other>'), plain('</my:group>'),
  ];
  const [b, more] = findBodies(lines);
  assert.ok(b && !more, 'one body');
  assert.strictEqual(b.chars, body);
  assert.deepStrictEqual(b.damage, []);
  assert.strictEqual(b.width, 0);
  assert.ok(b.softWrapped);
  assert.deepStrictEqual([b.opened, b.closed, b.declared.element], ['marker: xml', 'marker: close-tag', 'my:annex']);
  assert.strictEqual(decodeBody(b).bytes.length, Buffer.from(body, 'base64').length);
  // a line lost in the middle of one: damage, and its length a guess
  const gap = [...lines.slice(0, 20), { pno: 1, unread: true, top: 0 }, ...lines.slice(20)];
  const [d] = findBodies(gap);
  assert.ok(d.damage.some(x => /unread band, its length a guess/.test(x[2])));
});

test('findBodies: first and last characters on a marker\'s own line belong to the body; the marker proves both of its ends; a short first line is no lost line', async () => {
  const { findBodies } = await import('../tools/b64/blocks.mjs');
  const r = seeded(14);
  const data = randomBytes(1500, r), chars = data.toString('base64');
  // an armor line, spaces every 64 characters, re-flowed to 100
  const spaced = chars.match(/.{1,64}/g).join(' ');
  const flowed = spaced.match(/.{1,100}/g);
  const [v] = findBodies([plain('some prose above it, with punctuation'), plain(`-----BEGIN A BLOCK----- ${flowed[0]}`), ...flowed.slice(1, -1).map(x => plain(x)),
    plain(`${flowed.at(-1)} -----END A BLOCK-----`), plain('<after.html>')]);
  assert.strictEqual(v.chars, chars);
  assert.deepStrictEqual(v.damage, []);
  assert.deepStrictEqual([v.opened, v.declared.armor], ['marker: armor', 'A BLOCK']);
  assert.ok(v.closed);
  // a MIME-width body opened on a marker line: its first line is not 76 wide and nothing is filled in
  const w = chars.match(/.{1,76}/g);
  const [x] = findBodies([plain(`<data>${w[0].slice(0, 40)}`), plain(w[0].slice(40) + w[1].slice(0, 40)), ...w.slice(2).map(l => plain(l)), plain('</data>')]);
  assert.ok(x, 'found');
  assert.strictEqual(x.closed, 'marker: close-tag');
  // a form's hidden field is form data, its marker gone or not
  const state = randomB64(240, r);
  const [f] = findBodies([plain('<INPUT TYPE="hidden" NAME="__VIEWSTATE" VALUE="/-'), { pno: 1, unread: true, top: 0 }, ...wrapAt(state, 76).map((l, i, all) => plain(i === all.length - 1 ? `${l}">Name` : `${l}-`))]);
  assert.strictEqual(f.declared.form, 'VIEWSTATE');
  assert.strictEqual(f.chars, `/${state}`, 'a form field\'s bytes keep no place: the band adds nothing');
  const [g] = findBodies(wrapAt(`/wEPDw${randomB64(234, r)}`, 76).map(l => plain(l)));
  assert.strictEqual(g.declared.form, 'ASP.NET state');
  // padding wrapped onto a line of its own is the body's end, not prose after it
  const whole = Buffer.from('Some text for a body that wraps and wraps and goes on for a while, then stops: ' + 'x'.repeat(73)).toString('base64');
  assert.ok(whole.endsWith('='), 'it needs padding');
  const pad = wrapAt(whole.replace(/=+$/, ''), 76);
  const [e] = findBodies([...pad.map(l => plain(l)), plain('='), plain('Some prose, with commas.')]);
  assert.deepStrictEqual([e.chars, e.padded, e.end, e.closed], [whole, true, 'padding', 'padding']);
  // quoted-printable: every line ends in '=', and 75 characters and one '=' look like one padded line of base64
  const qp = () => `${randomB64(75, r)}=`;
  assert.deepStrictEqual(findBodies([plain('Some words, then more.'), plain(qp()), plain(qp()), plain(qp()), plain('<a href=3D"x">words</a>=')]), []);
  assert.deepStrictEqual(findBodies([plain('Content-Transfer-Encoding: quoted-printable'), plain(''), ...wrapAt(randomB64(300, r), 76).map(l => plain(l))]), []);
  // the name of a header in a DKIM signature's list declares nothing
  const [k] = findBodies([plain('h=mime-version:content-transfer-encoding:message-id:subject;'), plain(`b=${randomB64(70, r)}`), ...wrapAt(randomB64(280, r), 70).map(l => plain(l))]);
  assert.strictEqual(k.declared.encoding, undefined);
  // no marker, no base64: prose with digits and slashes, long enough to have made a "header value"
  assert.deepStrictEqual(findBodies([plain('previously noted to the Board on 03/17/2003 Several newspaper articles'), plain('Numerous reports detailing 24 charges brought against them and others'),
    plain('dated 6/23/2005 detailing how the funds moved through the accounts')]), []);
});

test('verdict: exact only when a reader accepted it or both ends are proven; a cut body is never exact, and an unknown one says so', async () => {
  const { verdict } = await import('../tools/b64/blocks.mjs');
  const body = over => ({ chars: 'QUJD'.repeat(25), padded: false, opened: null, closed: null, ...over });
  const bin = { ext: 'bin' }, txt = { ext: 'txt' }, pdf = { ext: 'pdf' }, jpg = { ext: 'jpg' };
  const none = { ok: null, tool: null, note: '' }, text = { ok: true, tool: 'text', note: '' }, gs = { ok: true, tool: 'gs', note: '2 pages' };
  const st = a => verdict({ bytes: 75, ...a }).status;
  // the false exact: nothing fails, nothing can, and nothing proves it
  assert.strictEqual(st({ b: body(), kind: bin, c: none }), 'unproven');
  assert.strictEqual(st({ b: body(), kind: txt, c: text }), 'unproven', 'the text "check" looks at nothing');
  assert.strictEqual(st({ b: body({ opened: 'mime header' }), kind: txt, c: text }), 'unproven', 'one end');
  assert.strictEqual(st({ b: body({ closed: 'padding' }), kind: bin, c: none }), 'unproven', 'the other end');
  assert.strictEqual(st({ b: body({ opened: 'mime header', closed: 'mime boundary' }), kind: txt, c: text }), 'exact');
  assert.strictEqual(st({ b: body(), kind: pdf, c: gs }), 'exact', 'a reader covers it');
  // cut short, however it shows
  assert.strictEqual(st({ b: body(), kind: jpg, c: { ok: false, tool: 'jpeg', note: 'no end marker' } }), 'incomplete');
  assert.strictEqual(st({ b: body({ chars: 'QUJDQQ' }), kind: txt, c: text }), 'incomplete', 'the last group not whole');
  assert.strictEqual(st({ b: body({ opened: 'marker: xml', closed: 'marker: close-tag' }), kind: { ext: 'jpgpart' }, c: none }), 'incomplete', 'a fragment says so itself');
  assert.strictEqual(st({ b: body({ opened: 'marker: xml' }), kind: { ext: 'xml' }, c: text, bytes: 75, wrap: { size: 2000 } }), 'incomplete', 'shorter than declared, never exact');
  assert.strictEqual(st({ b: body({ opened: 'marker: xml' }), kind: pdf, c: gs, bytes: 75, wrap: { size: 2000 } }), 'incomplete', 'whatever a reader made of what it got');
  // a declared size that is met closes it
  assert.strictEqual(st({ b: body({ opened: 'marker: xml' }), kind: txt, c: text, bytes: 75, wrap: { size: 75 } }), 'exact');
  assert.strictEqual(st({ b: body({ opened: 'marker: xml' }), kind: txt, c: text, bytes: 75, wrap: { size: 75 }, surplus: 12 }), 'unproven', 'more than it declared');
  assert.strictEqual(st({ b: body(), kind: bin, c: none, damaged: true }), 'damaged');
});

test('sniff: CMS by its OID and outer length, encrypted when it says so; every inner length must nest', async () => {
  const { sniff, check, derInfo } = await import('../tools/b64/sniff.mjs');
  const { writeFileSync, mkdtempSync, rmSync } = require('node:fs');
  const { tmpdir } = require('node:os'), { join } = require('node:path');
  const len = n => n < 128 ? [n] : n < 256 ? [0x81, n] : [0x82, n >> 8, n & 255];
  const tl = (tag, ...v) => { const b = Buffer.concat(v); return Buffer.concat([Buffer.from([tag, ...len(b.length)]), b]); };
  const r = seeded(15);
  const cms = n => tl(0x30, Buffer.from([0x06, 0x09, 0x2A, 0x86, 0x48, 0x86, 0xF7, 0x0D, 0x01, 0x07, n]), tl(0xA0, tl(0x30, tl(0x02, Buffer.from([0])), tl(0x04, randomBytes(900, r)))));
  const env = cms(3);
  assert.deepStrictEqual([sniff(env).ext, sniff(env).label, sniff(env).encrypted], ['p7m', 'CMS EnvelopedData, encrypted', true]);
  assert.strictEqual(sniff(cms(2)).label, 'CMS SignedData');
  assert.strictEqual(derInfo(env).total, env.length);
  assert.strictEqual(derInfo(Buffer.from('0 is how this text starts, and it goes on for a while.')), null, 'text that starts with 0x30');
  const dir = mkdtempSync(join(tmpdir(), 'tol0-b64-')), f = join(dir, 'x.p7m');
  writeFileSync(f, env);
  assert.strictEqual(check(f, sniff(env)).ok, true);
  writeFileSync(f, env.subarray(0, 400));
  assert.strictEqual(check(f, sniff(env)).ok, false, 'cut short');
  const hurt = Buffer.from(env); hurt[hurt.indexOf(0xA0) + 3] = 0xFF;      // an inner length that runs past its parent
  writeFileSync(f, hurt);
  assert.strictEqual(check(f, sniff(env)).ok, false, 'lengths that do not nest');
  rmSync(dir, { recursive: true });
});

test('infoPath: the header of an attachment in a form gives the name and the size', async () => {
  const { infoPath } = await import('../tools/b64/sniff.mjs');
  const name = Buffer.from('note.txt\0', 'utf16le'), head = Buffer.alloc(24);
  head.writeUInt32LE(0x414649C7, 0); head.writeUInt32LE(20, 4); head.writeUInt32LE(1, 8); head.writeUInt32LE(5, 16); head.writeUInt32LE(9, 20);
  assert.deepStrictEqual(infoPath(Buffer.concat([head, name, Buffer.from('hello')])), { offset: 42, size: 5, name: 'note.txt' });
  assert.strictEqual(infoPath(Buffer.from('hello, not an attachment, not at all')), null);
});

// a synthetic read run: decode.mjs from its command line, on lines nothing but this test wrote
function decodeRun(docs) {
  const { mkdtempSync, writeFileSync, readFileSync, rmSync, mkdirSync, existsSync } = require('node:fs');
  const { tmpdir } = require('node:os'), { join } = require('node:path'), { execFileSync } = require('node:child_process');
  const dir = mkdtempSync(join(tmpdir(), 'tol0-b64-')), run = join(dir, 'run'), out = join(dir, 'out');
  mkdirSync(run);
  writeFileSync(join(run, 'part-0000.jsonl'), Object.entries(docs).map(([id, lines]) =>
    JSON.stringify({ name: `${id}:1-1`, id, spec: { pool: 'test' }, p: [{ pno: 1, lines: lines.map(l => (typeof l === 'string' ? { text: l } : l)) }] })).join('\n') + '\n');
  const log = execFileSync(process.execPath, [join(__dirname, '..', 'tools', 'b64', 'decode.mjs'), '--run', run, '--out', out], { encoding: 'utf8' });
  const m = JSON.parse(readFileSync(join(out, 'manifest.json'), 'utf8'));
  const rows = {};
  for (const f of m.files) (rows[f.source] ??= []).push(f.file ? { ...f, content: readFileSync(join(out, f.file)) } : f);
  const seen = new Set(Object.keys(docs).filter(id => existsSync(join(out, id))));
  rmSync(dir, { recursive: true });
  return { rows, log, folders: seen };
}

test('decode: a form with attachments — named and sized by their headers, a short one incomplete, more base64 inside found and judged the same way', () => {
  const r = seeded(16);
  const attach = (name, declared, body) => {
    const n = Buffer.from(`${name}\0`, 'utf16le'), head = Buffer.alloc(24);
    head.writeUInt32LE(0x414649C7, 0); head.writeUInt32LE(20, 4); head.writeUInt32LE(1, 8); head.writeUInt32LE(declared, 16); head.writeUInt32LE(name.length + 1, 20);
    return Buffer.concat([head, n, body]);
  };
  // the inner file: an XML form holding a JPEG's beginning in an element, cut off with the form
  const jpeg = Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF, 0xE0]), randomBytes(1200, r).map(x => (x === 0xFF ? 0 : x))]);
  const xml = Buffer.from(`<?xml version="1.0" encoding="UTF-8"?><?mso-infoPathSolution name="urn:not-a-file-name" ?><my:form xmlns:my="urn:example"><my:title>A title</my:title><my:photo>${jpeg.toString('base64')}`);
  const textFile = Buffer.from('A whole little file, every byte of it, line after line.\n'.repeat(12));
  const soft = (tag, data, tail) => {
    const lines = wrapAt(data.toString('base64'), 76);
    return lines.map((l, i) => `${i ? '' : `<${tag}>`}${l}${i === lines.length - 1 ? tail : '-'}`);
  };
  const { rows } = decodeRun({ FORM0001: [
    '<?xml version="1.0"?><?mso-infoPathSolution solutionVersion="1.0" href="https://-', 'internal.example.org/x.xsn"?>',
    ...soft('my:field1', attach('form.xml', 500000, xml), '-'), { unread: true, top: 0 }, '<my:next>value</my:next>',
    ...soft('my:field2', attach('note.txt', textFile.length, textFile), '</my:field2>'), '</my:form>',
  ] });
  const [x, j, t] = rows.FORM0001;
  assert.deepStrictEqual([x.file, x.status, x.bytes, x.declared.bytes], ['FORM0001/01-form.xml', 'incomplete', xml.length, 500000]);
  assert.ok(x.content.equals(xml));
  assert.strictEqual(j.parent, 'FORM0001/01-form.xml');
  assert.strictEqual(j.status, 'incomplete');
  assert.strictEqual(j.check.note, 'no end marker');
  assert.strictEqual(j.kind, 'JPEG image');
  assert.strictEqual(j.declared.element, 'my:photo');
  assert.ok(j.file.endsWith('01.1-my-photo.jpg'), j.file);
  assert.ok(j.content.subarray(0, 1200).equals(jpeg.subarray(0, 1200)));
  assert.deepStrictEqual([t.file, t.status, t.proof.end], ['FORM0001/02-note.txt', 'exact', 'declared size']);
  assert.ok(t.content.equals(textFile));
});

test('decode: an armored CMS body comes out whole and labelled; a body with nothing to prove it is unproven, one cut mid-group incomplete, form data no file', () => {
  const r = seeded(17);
  const len = n => n < 128 ? [n] : n < 256 ? [0x81, n] : [0x82, n >> 8, n & 255];
  const tl = (tag, ...v) => { const b = Buffer.concat(v); return Buffer.concat([Buffer.from([tag, ...len(b.length)]), b]); };
  const env = tl(0x30, Buffer.from([0x06, 0x09, 0x2A, 0x86, 0x48, 0x86, 0xF7, 0x0D, 0x01, 0x07, 3]), tl(0xA0, tl(0x30, tl(0x02, Buffer.from([0])), tl(0x04, randomBytes(1400, r)))));
  const flowed = env.toString('base64').match(/.{1,64}/g).join(' ').match(/.{1,100}/g);
  const bin = wrapAt(randomBytes(1500, r).map(x => (x === 0xFF || x === 0x30 ? 1 : x)).toString('base64'), 76);
  const cut = wrapAt(randomBytes(1500, r).map(x => (x === 0xFF || x === 0x30 ? 1 : x)).toString('base64'), 76);
  const { rows, folders } = decodeRun({
    ARMOR001: ['Subject: something', `-----BEGIN A SECURE BLOCK V3----- ${flowed[0]}`, ...flowed.slice(1, -1), `${flowed.at(-1)} -----END A SECURE BLOCK V3-----`, '<message.html>'],
    NOPROOF1: ['Some prose, with commas.', ...bin, 'Some prose, with commas.'],
    CUTSHORT: ['Some prose, with commas.', ...cut.slice(0, -2), cut.at(-2).slice(0, 37)],
    WEBFORM1: ['A paragraph of prose on this page, 12/03/2009.', 'previously noted on 03/17/2003 Several newspaper articles and 7 others', 'Numerous reports detailing 24 charges brought against them and others',
      '<INPUT TYPE="hidden" NAME="__VIEWSTATE" VALUE="/-', ...wrapAt(randomB64(300, r), 76).map((l, i, all) => (i === all.length - 1 ? `${l}">` : `${l}-`))],
  });
  const [a] = rows.ARMOR001;
  assert.ok(a.content.equals(env), 'first and last characters kept');
  assert.deepStrictEqual([a.status, a.kind, a.encrypted, a.ext, a.check.tool], ['exact', 'CMS EnvelopedData, encrypted', true, 'p7m', 'der']);
  const [n] = rows.NOPROOF1;
  assert.deepStrictEqual([n.status, n.kind], ['unproven', 'unknown bytes']);
  assert.match(n.why, /nothing shows where it starts/);
  const [c] = rows.CUTSHORT;
  assert.strictEqual(c.status, 'incomplete');
  assert.match(c.why, /last base64 group is not whole/);
  assert.deepStrictEqual(rows.WEBFORM1.map(f => [f.file, f.status, f.field]), [[null, 'form-data', 'VIEWSTATE']]);
  assert.ok(!folders.has('WEBFORM1') && folders.has('ARMOR001'), 'no folder for a document with no file');
});

// ---------------------------------------------------------------- the scan's rule, on a misread layer's lines
test('scan: isB64Line takes what a misread layer leaves of a body line — and not prose, links or keys', async () => {
  const { isB64Line } = await import('../tools/bulk/job-b64scan.mjs');
  const r = seeded(21), a = randomB64(76, r);
  assert.strictEqual(isB64Line(a), 76);
  assert.strictEqual(isB64Line(`> > ${a}`), 76, 'quote marks');
  assert.strictEqual(isB64Line(`${a}-`), 76, 'a soft hyphen is no character of it');
  assert.strictEqual(isB64Line(`${a.slice(0, 20)}.J${a.slice(20, 40)}.J${a.slice(40, 74)}-`), 76, 'the layer reads J as .J');
  assert.strictEqual(isB64Line(`${a.slice(0, 30)} ${a.slice(30, 50)} ${a.slice(50)}`), 76, 'a few spaces');
  assert.strictEqual(isB64Line(`<my:field1>${a}-`), 76, 'after a tag');
  assert.strictEqual(isB64Line(`${a.slice(0, 50)}</my:field1>`), 50, 'before one');
  assert.strictEqual(isB64Line(`<INPUT TYPE="hidden" NAME="__VIEWSTATE" VALUE="${a}`), 76, 'an attribute running off the line');
  assert.strictEqual(isB64Line(`example.org/2001/XMLSchema-instance">${a}`), 76, 'after a tag the printer wrapped');
  for (const no of ['Dear Sir, the 24 reports of 03/17/2003 are attached to this message as agreed.',
    'https://www.example.org/some/long/path/that/goes/on/index.html?with=query',
    'xmlnsdfshttpschemasmicrosoftcomofficeinfopath2003',
    a.slice(0, 30)]) assert.strictEqual(isB64Line(no), 0, no);
});

test('scan: b64Lines counts runs — three lines of one width, soft-wrapped bodies of any width, a fill inside a run', async () => {
  const { b64Lines, b64Runs } = await import('../tools/bulk/job-b64scan.mjs');
  const r = seeded(22), L = n => randomB64(n, r);
  assert.strictEqual(b64Lines([L(76), L(76), L(76)]), 3);
  assert.strictEqual(b64Lines([L(76), L(76)]), 0, 'two lines are no run');
  assert.strictEqual(b64Lines([L(76), '', L(76), '  ', L(76)]), 3, 'blank lines are neutral');
  assert.strictEqual(b64Lines([L(76), L(76), 'Some words, then more.', L(76), L(76)]), 0, 'prose breaks a run');
  assert.strictEqual(b64Lines([L(44), L(60), L(52), L(70), L(48)]), 0, 'no one width: a list of keys');
  // the printer's hyphen: any width, short lines ending in /- inside
  const soft = [`<my:f>${L(76)}-`, `${L(76)}-`, `${L(15)}/-`, `${L(76)}-`, `${L(40)}/-`, `${L(76)}-`, `${L(9)}/-`, `${L(58)}/-`, `${L(76)}-`, 'o=</my:f>'];
  assert.strictEqual(b64Lines(soft), soft.length, 'every line of a soft-wrapped body');
  // a fill whose class hardly changes, and what ends a run
  const fill = 'KCgoKCgo'.repeat(9).slice(0, 72);
  assert.strictEqual(b64Lines([L(72), L(72), fill, fill, L(72), L(30) + '==']), 6);
  assert.strictEqual(b64Lines([L(76), L(76), L(76), 'Thanks', 'Some words, then more.']), 3, 'a short word after a run is not counted');
  // the first lines of a body, too plain to start the run, are its own
  const [run] = b64Runs(['Some words, then more.', fill, L(72), L(72), L(72)]);
  assert.deepStrictEqual([run.from, run.n], [1, 4]);
});

test('scan: a run has a kind, from the lines around it', async () => {
  const { b64Runs, kindOfRun, textShareOf } = await import('../tools/bulk/job-b64scan.mjs');
  const r = seeded(23), L = n => randomB64(n, r);
  const kind = lines => { const [run] = b64Runs(lines); assert.ok(run, JSON.stringify(lines)); return kindOfRun(lines, run)[0]; };
  const body = n => Array.from({ length: n }, () => L(76));
  const text = wrapAt(Buffer.from('Plain words of a message, and more of them, line after line, as a message goes. '.repeat(6)).toString('base64'), 76);
  assert.ok(textShareOf(text.join('')) > 0.95 && textShareOf(L(400)) < 0.7);
  assert.strictEqual(kind(['Content-Type: application/pdf; name="x.pdf"', 'Content-Transfer-Encoding: base64', '', ...body(4)]), 'attachment');
  assert.strictEqual(kind(['Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: base64', '', ...body(4)]), 'message part');
  assert.strictEqual(kind(['Some words, then more.', `JVBERi0xLjQN${L(64)}`, ...body(4)]), 'attachment', 'a PDF by its first bytes');
  assert.strictEqual(kind(['Some words, then more.', `/9j/4AAQSkZJ${L(64)}`, ...body(4)]), 'attachment', 'a JPEG by its first bytes');
  assert.strictEqual(kind(['Some words, then more.', ...text]), 'message part', 'decodes to text');
  assert.strictEqual(kind(['<INPUT TYPE="hidden" NAME="__VIEWSTATE" VALUE="/-', ...body(4).map(l => `${l}-`)]), 'form data');
  assert.strictEqual(kind(['Some words, then more.', `/wEPDwUJMzMx${L(64)}`, ...body(4)]), 'form data', 'a form\'s state by its first bytes');
  assert.strictEqual(kind(['h=mime-version:date:message-id:subject:from:to;', 'bh=abcDEF0123456789abcDEF0123456789abcDEF012345=;', `b=${L(68)}`, ...body(4).map(l => l.slice(0, 70)), 'MIME-Version: 1.0']), 'header value');
  assert.strictEqual(kind(['https://sign.example.com/Resp?sqs=EAHlrohMeHKdCVwt9HnIrcON', ...body(4), 'TITLE SERVICE']), 'link text', 'a URL running on: a signing link');
  assert.strictEqual(kind(['national&utm source=alert&utm medium=email&location=alert&token', ...body(5)]), 'link text');
  assert.strictEqual(kind(['<anyType xmlns:q1="http://www.w3.org/2001/XMLSchema" p4:type="q1:string" xmlns:p4="http://www.', `w3.org/2001/XMLSchema-instance">${text[0]}`, ...text.slice(1)]), 'message part', 'an XML namespace is no link');
  const eq = () => { const s = L(76); return `${s.slice(0, 30)}=${s.slice(31)}`; };
  assert.strictEqual(kind(['Some words, then more.', eq(), eq(), eq(), eq()]), 'link text', 'a printed quoted-printable link');
  assert.strictEqual(kind(['Some words, then more.', `${L(76)}=`, `${L(76)}=`, `${L(76)}=`, 'Some words, then more.']), 'link text', 'each line ends in a soft break');
  // a printer's wrap leaves the run out of step with the groups: text all the same
  assert.strictEqual(kind(['Some words, then more.', ...wrapAt(text.join('').slice(3), 76)]), 'message part');
  // a garbled line between a signature's b= and the rest of it
  assert.strictEqual(kind([`b=${L(68)}`, 'A garbled, line (of the layer).', ...body(3).map(l => l.slice(0, 70)), 'MIME-Version: 1.0']), 'header value');
  assert.strictEqual(kind(['-----BEGIN PGP SIGNATURE-----', ...body(4), '=Dzlt', '-----END PGP SIGNATURE-----']), 'other', 'a signature');
  assert.strictEqual(kind(['Some words, then more.', ...body(35), 'Some words, then more.']), 'attachment', 'a long run, not text');
  assert.strictEqual(kind(['Some words, then more.', ...body(4), 'Some words, then more.']), 'other');
});

test('plan: a pool shows for itself the full base64 lines it certified on a page', async () => {
  const { certifiedBodyLines } = await import('../tools/b64/blocks.mjs');
  const r = seeded(24), L = n => randomB64(n, r);
  assert.strictEqual(certifiedBodyLines([plain(L(76)), plain(`${L(76)}-`), plain('Some words, then more.'), plain(L(12)), { pno: 1, unread: true }, { pno: 1, text: L(76), fails: 2 }, plain('previously noted on 03/17/2003 Several newspaper articles and 7 others')]), 2);
});
