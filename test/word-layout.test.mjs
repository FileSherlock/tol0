import test from 'node:test';
import assert from 'node:assert/strict';
import { layoutUnits, justifyUnits, pdfPens, plainLine, unitsPerPoint, wrapWords } from '../engine/word-layout.mjs';

test('a correction changes the advance before the displaced glyph', () => {
  const g = Array(5).fill({ a: 49.5, b: 50 });
  assert.deepEqual(layoutUnits(g, { scale: 1 }).s, [50, 50, 49, 50, 49]);
  assert.deepEqual(layoutUnits(g, { limit: 100, scale: 1 }).cuts, [2, 4, 5]);
  assert.deepEqual(layoutUnits([{ ...g[0], cut: true }, ...g]).cuts, [1, 6]);
  assert.deepEqual(layoutUnits([]).s, []);
});
test('cut when rounded reference first needs eleven bits', () => {
  assert.equal(unitsPerPoint, 4267 / 512);
  const run = a => layoutUnits([{ a: 990, b: 990 }, { a, b: 33 }], { scale: 1 }).cuts;
  assert.deepEqual(run(33.49), [2]);
  assert.deepEqual(run(33.5), [1, 2]);
});
test('PDF pen lags after a negative adjustment and last glyph has no TJ', () => {
  const p = pdfPens([444, 500], [45, 50], 100, 72.024);
  assert.deepEqual(p.tj, [-5]);
  assert.equal(p.x[1], 72.024 + 449 * 0.012);
  assert.throws(() => pdfPens([], [4], 100, 0));
});
test('no prediction on an unmeasured character', () => {
  const metric = c => c === 'a' && { em: 0.5, device: 50 };
  assert.deepEqual(plainLine('ab', 12, metric, 0), { status: 'unsupported', missing: [1] });
  assert.deepEqual(plainLine('aaa', 12, metric, 0).x, [0, 6, 12]);
});
test('stretch and shrink the internal space, excluding a trailing blank', () => {
  const glyphs = [...'a b '].map(c => ({ c, a: 10, b: 10 }));
  assert.deepEqual(justifyUnits(glyphs, 35).s, [10, 15, 10]);
  assert.deepEqual(justifyUnits(glyphs, 28).s, [10, 8, 10]);
  assert.throws(() => justifyUnits(glyphs.slice(0, 2), 20));
  assert.throws(() => justifyUnits(glyphs, 10));
});

test('mode 15 distributes the remainder cumulatively, earlier modes give it to the first blanks', () => {
  const line = [...'a a a a '].map(c => ({ c, a: c === ' ' ? 25 : 50, b: c === ' ' ? 25 : 50 }));
  for (const mode of [11, 12, 14])
    assert.deepEqual(justifyUnits(line, 282.5, { mode }).s, [50, 28, 50, 28, 50, 27, 49]);
  assert.deepEqual(justifyUnits(line, 282.5).s, [50, 27, 50, 28, 50, 28, 49]);
  assert.equal(line[1].b, 25);
});

test('a three-unit residual changes the final three advances separately', () => {
  const g = [...'aa aa aaa'].map(c => ({ c, a: 49.6, b: 50 }));
  const { s, delta } = justifyUnits(g, 439, { limit: 55 });
  assert.equal(delta, -3);
  assert.deepEqual(s, [50, 50, 46, 50, 50, 46, 49, 49, 49]);
});

test('the shrink limit and cost of leaving a word out both affect mode 15 breaks', () => {
  const line = (width, mode) => wrapWords([40, 40, 40, 4], 12, width, { mode }).lines[0];
  assert.deepEqual(line(151, 15), { start: 0, end: 3, compressed: false });
  assert.deepEqual(line(154, 15), { start: 0, end: 4, compressed: true });
  assert.equal(line(154, 14).end, 3);
  assert.equal(wrapWords([40, 40, 40, 40], 12, 186).lines[0].end, 3);
  assert.equal(wrapWords([40, 40, 40, 40], 12, 187).lines[0].end, 4);
  assert.equal(wrapWords([50, 99], 12, 60).status, 'unsupported');
  assert.throws(() => wrapWords([NaN], 4, 20));
});

import { readFileSync } from 'node:fs';
import { wordParagraph, directUnits } from '../engine/word-text.mjs';
import { layParagraph, letter, statedWidth } from '../engine/word-line.mjs';
import { chars, directWrite, classic } from '../engine/word-tables.mjs';
import { predictLine } from '../engine/distiller-line.mjs';

const times = directWrite['Times New Roman'].regular;
const paragraph = options => wordParagraph({
  text: 'mA', mode: 'word', family: 'Times New Roman', sizePt: 12,
  origin: 72, advance: c => times[0][chars.indexOf(c)] / times.em, ...options,
});

test('Word saves at the written size and Distiller uses classic widths', () => {
  // 0.024 pt right of the origin; two glyphs that owe the same carry it as
  // letter spacing, so the step is the device's 78 units and not 778/1000 em
  assert.deepEqual(paragraph({}).lines[0].pens, [72.024, 81.384]);
  assert.ok(Math.abs(paragraph({ sizePt: 10 }).lines[0].sizePt - 83 * .12) < 1e-9);
  const old = paragraph({ mode: 'distiller' });
  assert.equal(old.uncalibrated, false);
  assert.equal(paragraph({ mode: 'distiller', origin: 180 }).uncalibrated, true);
  assert.ok(Math.abs(old.lines[0].pens[1] - 81.306) < .00001);
  assert.equal(paragraph({ mode: 'distiller', advance: () => .7 }).status, 'unsupported');
  assert.equal(paragraph({ advance: () => .7 }).estimated, true);
  assert.equal(paragraph({ text: 'a\tb' }).status, 'unsupported');
});

test('9½ pt uses the measured 79-pixel advances only when the design width matches', () => {
  const run = { family: 'Calibri', sizePt: 9.5 };
  const glyph = letter('T', run, 'word');
  assert.equal(glyph.ppem, 79);
  assert.equal(Math.round(glyph.em * glyph.ppem), 38);
  assert.equal(glyph.b, 39);
  assert.ok(!glyph.estimated);
  const other = letter('T', { ...run, advance: () => .6 }, 'word');
  assert.equal(other.b, 47);
  assert.ok(other.estimated);
});

test('the old mode takes the generated faces and sizes, and calls them approximate', () => {
  const of = (family, style, sizePt, more) => {
    const f = directWrite[family][style];
    return paragraph({ mode: 'distiller', family, sizePt, bold: style.startsWith('bold'), italic: style.endsWith('italic'),
      advance: c => f[0][chars.indexOf(c)] / f.em, ...more });
  };
  for (const family of ['Times New Roman', 'Arial', 'Courier New']) for (const style of Object.keys(classic[family])) for (const sizePt of [8, 9, 10, 10.5, 11, 12, 13, 14]) {
    const r = of(family, style, sizePt);
    assert.equal(r.status, 'predicted', `${family} ${style} ${sizePt}`);
    assert.equal(r.uncalibrated, family !== 'Times New Roman' || style !== 'regular' || sizePt !== 12);
  }
  // The printer's m is narrow at 8 pt too, and the layout gives only part of it back.
  const { pens } = of('Times New Roman', 'regular', 8, { text: 'mmm' }).lines[0];
  assert.ok((pens[1] - pens[0]) / .06 < 8 / .06 * 1593 / 2048 - .5);
  assert.equal(of('Arial', 'regular', 8.5).status, 'unsupported');
  assert.equal(of('Calibri', 'regular', 12).status, 'unsupported');
  const direct = { align: 'justify-left', printerJustification: true };
  assert.equal(of('Arial', 'regular', 10, { ...direct, width: 200 }).status, 'unsupported');
  assert.equal(of('Arial', 'regular', 10, direct).status, 'predicted');   // nothing to fill
});

test('Distiller takes a show 127 glyphs at a time', () => {
  const line = n => predictLine({ text: 'n'.repeat(n - 1) + ' ', a: Array(n).fill(66.5), units: Array(n - 1).fill(67), ppem: 133 }, { tc: 2, tw: 9 }).pieces;
  assert.deepEqual(line(127).map(p => p.n), [127]);
  const [long, blank] = line(128);
  assert.equal(long.n, 127);
  assert.deepEqual(blank, { n: 1, tc: 0, tw: 0, numbers: [0] });   // not the spacing before it
  assert.equal(line(300).reduce((s, p) => s + p.n, 0), 300);
});

test('indented wrapping and justification preserve every text offset', () => {
  const text = 'Some words appear in a paragraph with a first line indent.';
  for (const mode of ['word', 'distiller']) {
    const { lines } = paragraph({ text, mode, width: 126, firstIndent: 36, align: 'justify-left' });
    assert.deepEqual(lines.map(l => l.text), ['Some words ', 'appear in a paragraph with ', 'a first line indent.']);
    // Word writes a start with five significant digits, 0.024 pt in
    assert.deepEqual(lines.map(l => l.pens[0]), mode === 'word' ? [108.02, 72.024, 72.024] : [108, 72, 72]);
    for (const l of lines) {
      assert.equal(l.text.length, l.pens.length);
      assert.equal(text.slice(l.offset, l.offset + l.text.length), l.text);
    }
    for (const sample of [' lead', 'a  b ', '  ', '']) {
      const result = paragraph({ text: sample, mode, width: 100 });
      assert.equal(result.lines.map(l => l.text).join(''), sample);
    }
    // a word longer than the line: Word breaks it letter by letter. The old mode does not lay it
    const narrow = paragraph({ text: 'oversize', mode, width: 1 });
    assert.deepEqual(narrow.lines?.map(l => l.text).join('|'), mode === 'word' ? 'o|v|e|r|s|i|z|e' : undefined);
  }
});

test('old printer justification puts the remainder first, then compresses from the end', () => {
  const glyphs = [...'a b c '].map(c => ({ c, b: 50 }));
  assert.deepEqual(directUnits(glyphs, 253), [50, 52, 50, 51, 50]);
  assert.deepEqual(directUnits(glyphs, 224), [50, 38, 50, 37, 49]);
  const options = { text: 'minimum in summer', mode: 'distiller', width: 126, align: 'justify-all' };
  const reference = paragraph(options), direct = paragraph({ ...options, printerJustification: true });
  assert.equal(direct.status, 'predicted');
  assert.notDeepEqual(direct.lines[0].pens, reference.lines[0].pens);
});

// Positions read from Word 365's own exports of probe texts (the hyphen
// line, a row of one letter, Courier New, Calibri's i and l, justified
// paragraphs over two lines). Sixteen paragraphs the model lays exactly.
test('the Word mode puts every letter where Word saved it', () => {
  const { paragraphs } = JSON.parse(readFileSync(new URL('./word-save-lines.json', import.meta.url), 'utf8'));
  let pens = 0;
  for (const p of paragraphs) {
    const face = directWrite[p.family].regular;
    const result = wordParagraph({ mode: 'word', text: p.text, family: p.family, sizePt: p.sizePt, origin: p.originPt,
      width: p.widthPt, align: p.align, advance: c => face[0][chars.indexOf(c)] / face.em });
    assert.equal(result.status, 'predicted');
    assert.equal(result.estimated, false);
    assert.deepEqual(result.lines.map(l => l.text.trimEnd()), p.lines.map(l => l.text), p.probe + ' breaks');
    for (const [i, line] of p.lines.entries()) for (const [k, x] of line.pens.entries()) {
      assert.ok(Math.abs(result.lines[i].pens[k] - x) < .0006, `${p.probe} ${p.sizePt} pt, line ${i + 1}, glyph ${k}: ${result.lines[i].pens[k]} against ${x}`);
      pens++;
    }
  }
  assert.equal(paragraphs.length, 15);
  assert.equal(pens, 1313);
});

test('a PDF states the width Windows gives, and a piece starts on five digits', () => {
  assert.equal(statedWidth(470 / 2048, 'i', { family: 'Calibri' }), 230);   // 229.49 in the font, 230 in Word's files
  assert.equal(statedWidth(503 / 2048, 'i', { family: 'Calibri', bold: true }), 246);
  assert.equal(statedWidth(941 / 2048, 'F', { family: 'Calibri' }), 459);
  // the hyphen starts its own array: 30 glyphs of the probe line, then '-' at 241.61 (241.56 + 0.048, past one chunk)
  const line = paragraph({ text: "0123456789 .,;:!?()[]<>@&%$#*+-=/'\" 0123456789" }).lines[0];
  assert.equal(line.pens[30], 241.61);
  assert.equal(line.pens[31], 245.57);
});
