// Test Word source reconstruction using two generated documents with invented
// words. Compare letter positions against Word 365 PDF exports. See
// tools/word-source-fixture.mjs and probes/word/SOURCE.md in recto-eval for the
// fixture and further measurements.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gridOf, joinLetters, layParagraph, letter, projector, statedWidth, stretchPens, thingUnits, WRITERS } from '../engine/word-line.mjs';
import { layoutUnits } from '../engine/word-layout.mjs';
import { EIGHTH, explainRow, findEdits, recount, recountBar, rowsOfRead, stretchesOf, tryTexts } from '../engine/word-rows.mjs';
import { cutRuns, facesFrom, lineEnds, placesBehind, qualifies, recoverDocument, recoverPage, textPlaces, toDocx, tryBar, whoWrote } from '../engine/word-source.mjs';
import { distillPens, predictLine } from '../engine/distiller-line.mjs';
import { docx } from '../engine/word-docx.mjs';

const { documents } = JSON.parse(readFileSync(new URL('word-source-pages.json', import.meta.url), 'utf8'));
const seen = x => Math.floor(x * 4 / 3 * 4 + .5) / 4 * .75;            // a pen as a page at 96 dpi shows it
const near = (a, b, tolerance, what) => assert.ok(Math.abs(a - b) <= tolerance, `${what}: ${a} for ${b}`);

// The lines of a fixture page as a perfect reader hands them over.
const styles = new Map();
const styleOf = key => { if (!styles.has(key)) { const [family, size, style] = key.split('|'); styles.set(key, { family, sizePt: +size, bold: style.includes('b'), italic: style.includes('i') }); } return styles.get(key); };
const rowOf = ({ y, text, at, x, runs, bars = [] }) => ({ y, text, bars, glyphs: at.map((i, n) => ({ c: text[i], i, x: seen(x[n]), run: styleOf(runs.findLast(([from]) => from <= n)[1]) })) });
const pagesOf = doc => doc.pages.map(rows => ({ w: 816, h: 1056, rows: rows.map(rowOf) }));
// The settings a document was typed with, as the engine takes them.
const paragraphOf = p => ({ align: p.align, left: (p.left || 0) / 20, right: (p.right || 0) / 20, first: (p.first || 0) / 20, tabs: (p.tabs || []).map(t => ({ at: t.at / 20, align: t.kind, leader: t.leader })),
  runs: p.runs.map(r => (r.bar != null ? { text: '\u00a0', gap: r.bar, family: 'Times New Roman', sizePt: r.size } : { ...r, sizePt: r.size })) });
const columnOf = ({ page }) => ({ origin: page.left / 20, width: (page.edge - page.left) / 20 });
const plain = t => t.replace(/[\s\u00a0]+/g, '');

test('every letter of two Word documents is laid where Word saved it, bars, tabs and seams included', () => {
  let letters = 0;
  for (const doc of documents) {
    const lines = doc.pages.flat();
    let k = 0;
    for (const p of doc.paragraphs) {
      const laid = layParagraph(paragraphOf(p), columnOf(doc)), text = p.runs.map(r => (r.bar != null ? '\u00a0' : r.text)).join('');
      assert.equal(laid.status, 'predicted');
      for (const line of laid.lines) {
        // the dots of a leader are the tab's
        const file = lines[k++], leader = p.tabs?.some(t => t.leader), own = file.at.map((i, n) => [file.text[i], file.x[n]]).filter(([c], n, all) => !(leader && c === '.' && (all[n + 1]?.[0] === '.' || all[n - 1]?.[0] === '.')));
        const mine = [...text.slice(line.from, line.to)].map((c, i) => [c, line.pens[i]]).filter(([c]) => !/[\s\u00a0]/.test(c));
        assert.equal(mine.map(m => m[0]).join(''), own.map(m => m[0]).join(''), 'the same letters on the line');
        mine.forEach(([c, x], n) => { near(x, own[n][1], .0007, `${doc.name} line ${k} ${c}`); letters++; });
      }
    }
    assert.equal(k, lines.length);
  }
  assert.equal(letters, 3827);
});

test('from quarter-pixel positions alone the settings come back, and every letter', () => {
  for (const doc of documents) {
    const d = recoverDocument(pagesOf(doc));
    assert.equal(d.source, 'word');
    assert.equal(d.writer, 'word');
    near(d.margins.left * 20, doc.page.left, 1, 'left margin');
    near(d.margins.edge * 20, doc.page.edge, 1, 'right margin');
    const found = d.pages.flatMap(p => p.paragraphs);
    for (const p of doc.paragraphs) {
      const text = plain(p.runs.map(r => r.text ?? '').join('')), q = found.find(f => plain(f.runs.map(r => (r.gap != null ? '' : r.text)).join('')) === text);
      assert.ok(q, `paragraph "${text.slice(0, 20)}"`);
      if (!(p.align === 'justify' && q.rows.length === 1)) assert.equal(q.align, p.align || 'left');
      if (p.align !== 'center' && p.align !== 'right') { near(q.left * 20, p.left || 0, 1.5, 'indent'); near(q.first * 20, p.first || 0, 1.5, 'first line'); }
      assert.deepEqual(q.tabs.map(t => [Math.round(t.at), t.align, t.leader]), (p.tabs || []).map(t => [Math.round(t.at / 20), t.kind || 'left', t.leader]));
      const bars = p.runs.filter(r => r.bar), back = q.runs.filter(r => r.gap != null);
      assert.equal(back.length, bars.length);
      bars.forEach((b, i) => near(back[i].gap, b.bar, .8, 'bar'));
      assert.ok(q.breaks, 'breaks where Word broke it');
      for (const r of q.rows) assert.ok(r.exact, r.row.text);
    }
  }
});

test('a page some program else laid is not said to be Word\'s', () => {
  // the same words one per cent narrower, and the same words set by plain widths from places no ruler has
  const squeezed = pagesOf(documents[0]).map(p => ({ ...p, rows: p.rows.map(r => ({ ...r, glyphs: r.glyphs.map(g => ({ ...g, x: seen(72 + (g.x - 72) * .99) })) })) }));
  assert.equal(recoverDocument(squeezed).source, null);
  const row = pagesOf(documents[0])[0].rows.find(r => r.text.length > 70 && !r.bars.length);
  assert.ok(explainRow(recount(row), 'word').exact);
  for (const writer of ['classic', 'word-1200', 'exact']) assert.ok(!explainRow(recount(row), writer)?.exact, writer);
  assert.equal(whoWrote([]).writer, null);
});

test('only letter-size pages that do not open like an e-mail are asked', () => {
  const page = (lines, size = {}) => qualifies({ w: 816, h: 1056, ...size, lines: lines.map((text, k) => ({ text, y: 60 + 14 * k })) });
  assert.deepEqual(page(['MEMORANDUM', 'To: the file', 'From: J. Doe']), { ok: true });            // a letterhead first
  assert.equal(page(['From: J. Doe', 'Sent: Monday', 'To: R. Roe']).why, 'mail');
  assert.equal(page(['\u25a1', 'To: R. Roe', 'From: J. Doe', 'Subject: lunch']).why, 'mail');
  assert.equal(page(['Received: by mail.example.com; Mon, 1 Jan']).why, 'mail');
  assert.equal(page(['A letter'], { h: 1073 }).why, 'size');
  assert.equal(page(['From: here on, things change.', 'And more text.']).ok, true);                 // one label is a sentence
});

// Text laid by the engine, seen at a quarter pixel, and asked back. A page
// shows a letter's face, not which run it was typed in.
const faceOf = ({ family, sizePt, bold, italic }) => styleOf(`${family}|${sizePt}|${bold ? 'b' : ''}${italic ? 'i' : ''}`);
function seenBack(paragraphs, column, writer, { from = 84, pitch = 13.8, gap = 12 } = {}) {
  const rows = [];
  let y = from;
  for (const p of paragraphs) {
    const laid = layParagraph(p, column, writer), glyphs = p.runs.flatMap(run => [...run.text].map(c => ({ c, run: faceOf(run) })));
    assert.equal(laid.status, 'predicted', laid.reason);
    for (const line of laid.lines) {
      const row = { y: Math.round(y / .75) * .75, text: '', glyphs: [], bars: [] };
      let end = null;
      for (let i = line.from; i < line.to; i++) {
        const { c, run } = glyphs[i], x = line.pens[i - line.from];
        if (/\s/.test(c)) continue;
        if (end != null && x - end > .5) row.text += ' '.repeat(Math.max(1, Math.round((x - end) / 3)));
        row.glyphs.push({ c, i: row.text.length, x: seen(x), run });
        row.text += c;
        end = (line.pens[i + 1 - line.from] ?? line.right);
      }
      if (row.glyphs.length) rows.push(row);
      y += pitch;
    }
    y += gap;
  }
  return [{ w: 816, h: 1056, rows }];
}
const words = 'the quick brown fox jumps over a lazy dog, and every good boy does fine while nobody minds the small print of an old contract; it was signed on Monday. '.repeat(3).trim();

test('an older Word and text without a printer grid are told apart and come back', () => {
  const run = { family: 'Times New Roman', sizePt: 12 }, item = { left: 36, first: -18, tabs: [] };
  const typed = [{ runs: [{ ...run, text: words }] }, { ...item, runs: [{ ...run, text: '1.\t' + words }] }, { ...item, runs: [{ ...run, text: '2.\t' + words }] },
    { align: 'center', runs: [{ ...run, bold: true, text: 'A heading of its own' }] }, { runs: [{ ...run, text: 'Lead: ', bold: true }, { ...run, text: words }] }];
  for (const writer of ['classic', 'exact']) {
    const d = recoverDocument(seenBack(typed, { origin: 72, width: 468 }, writer));
    assert.equal(d.writer, writer);
    const back = d.pages[0].paragraphs;
    assert.deepEqual(back.map(p => [p.align, p.left, p.first, p.label]), [['left', 0, 0, null], ['left', 36, -18, '1.'], ['left', 36, -18, '2.'], ['center', 0, 0, null], ['left', 0, 0, null]]);
    assert.deepEqual(back.map(p => p.runs.map(r => r.text).join('')), typed.map(p => p.runs.map(r => r.text).join('')));
    assert.ok(back.every(p => p.rows.every(r => r.exact)));
  }
});

test('a seam is found where text was edited, and nowhere else', () => {
  const run = { family: 'Times New Roman', sizePt: 12 }, whole = { runs: [{ ...run, text: words }] };
  const at = words.indexOf('while'), edited = { runs: [{ ...run, text: words.slice(0, at) }, { ...run, text: words.slice(at), edit: 1 }] };
  const typed = seenBack([whole, whole], { origin: 72, width: 468 }, 'word'), seam = seenBack([whole, edited, whole], { origin: 72, width: 468 }, 'word');
  assert.equal(recoverDocument(typed).pages[0].paragraphs.flatMap(p => p.runs).filter(r => r.edit).length, 0);
  const d = recoverDocument(seam), [first, middle, last] = d.pages[0].paragraphs;
  assert.ok([first, middle, last].every(p => p.rows.every(r => r.exact)));
  assert.deepEqual([first, middle, last].map(p => p.runs.length), [1, 2, 1]);
  near(middle.runs[0].text.length, at, 12, 'the seam');                        // to the word: nothing on the page says more
  assert.deepEqual(cutRuns([{ text: 'abcd' }], [2]), [{ text: 'ab' }, { text: 'cd', edit: 1 }]);
});

test('open blanks after small capitals take their measured count and size before a bar', () => {
  const run = { family: 'Times New Roman', sizePt: 12 };
  // The same two pens surround the ordinary 12 pt blank and the
  // stretched 9½ pt blank at 353 pt in mode 15. The other gaps distinguish them.
  let ordinary;
  // At 359.7 pt in mode 14 the design estimate misses by .219 pt.
  // The measured printer advances distinguish a double from a tab.
  for (const width of [468, 353, 359.6, 359.7, 375]) for (const mode of [14, 15]) for (const spaces of [' ', '  ']) for (const next of [true, false]) {
    const column = { origin: 72, width, mode }, filled = width !== 468;
    const p = { align: filled ? 'justify' : 'left', filled, runs: [{ ...run, text: 'C' }, { ...run, sizePt: 9.5, text: next ? 'HAPTER' : 'HAPTER' + spaces },
      { ...run, text: (next ? spaces : '') + 'one begins before the quick brown fox jumps over a lazy dog.' }] };
    const [row] = seenBack([p], column, 'word')[0].rows;
    const gap = row.glyphs[7].x - row.glyphs[6].x;
    if (!filled && next && spaces.length === 1) ordinary = gap;
    if (width === 353 && mode === 15 && !next && spaces.length === 1) assert.equal(gap, ordinary);
    const start = row.text.indexOf('quick'), at = row.glyphs.findIndex(g => g.i === start);
    assert.ok(at > 0);
    const glyphs = row.glyphs.filter(g => g.i < start || g.i >= start + 5);
    const masked = { ...row, text: row.text.replace('quick', '     '), glyphs, bars: [[row.glyphs[at].x - .5, glyphs[at].x - 2]] };
    const placed = recountBar(masked, at, 'word');
    assert.equal(placed.glyphs[7].i - placed.glyphs[6].i - 1, spaces.length);
    assert.deepEqual(placed.glyphs.map(g => [g.was ?? g.i, g.x]), masked.glyphs.map(g => [g.i, g.x]));
    if (width === 359.7 && mode === 14 && next && spaces.length === 2) {
      assert.ok(stretchesOf(recount(masked)).some(s => s[2] === 'tab'));
      assert.ok(!stretchesOf(placed).some(s => s[2] === 'tab'));
      const known = { ...masked, tabAt: glyphs[7].i };
      assert.deepEqual(recountBar(known, at, 'word'), recount(known));
      assert.deepEqual(recountBar(masked, at, 'word-printed'), recount(masked));
      assert.deepEqual(recountBar(masked, at, 'exact'), recount(masked));
    }
    const ask = glyphs => tryBar({ ...masked, glyphs }, at, [' quick ', ' quicks ', ' quic '], { writer: 'word', margins: { left: 72, edge: 72 + width, mode } }, { run, justified: filled });
    const got = ask(glyphs);
    assert.equal(got?.slack, .10125);
    assert.ok(Number.isFinite(got.offs[0]) && Math.abs(got.offs[0]) <= got.slack);
    assert.ok(got.offs[1] > got.slack && got.offs[2] < -got.slack);
    // A false tab would discard the capitals, so prove they still constrain the answer.
    const bad = ask(glyphs.with(2, { ...glyphs[2], x: glyphs[2].x + .375 }));
    assert.ok(!Number.isFinite(bad?.offs?.[0]) || Math.abs(bad.offs[0]) > EIGHTH);
  }
});

test('a PDF piece can restart inside a covered span without changing the printer advances', () => {
  const run = { family: 'Times New Roman', sizePt: 12 }, column = { origin: 72, width: 468, mode: 15 };
  const text = 'the quick brown fox jumps over a lazy dog and every good boy does fine while nobody minds';
  const p = { runs: [{ ...run, text: 'the ' }, { ...run, text: text.slice(4), edit: 1 }] };
  for (const writer of ['word', 'word-1200', 'classic']) {
    const [row] = seenBack([p], column, writer)[0].rows;
    const glyphs = row.glyphs.filter(g => g.i < 4 || g.i >= 9);
    const masked = { ...row, text: row.text.replace('quick', '     '), glyphs, bars: [[row.glyphs[3].x - .5, glyphs[3].x - 2]] };
    const ask = (texts, seams = true) => tryBar(masked, 3, texts, { writer, margins: { left: 72, edge: 540, mode: 15, seams } }, { run });
    const texts = [' quick ', ' quicks ', ' quic '], got = ask(texts);
    assert.ok(got?.offs && Math.abs(got.offs[0]) <= got.slack, writer);
    assert.ok(got.offs[1] > got.slack && got.offs[2] < -got.slack);
    assert.deepEqual(got.offs, texts.map(t => ask([t]).offs[0]));
    // a document that shows no seam gets none under a bar (this one moves a
    // single letter of Word's, by a single step of the reader: no more than a
    // letter read a little aside, which holds nothing against a text)
    const strict = ask(texts, false), [whole] = seenBack([{ runs: [{ ...run, text }] }], column, writer)[0].rows;
    const moved = row.glyphs.filter((g, i) => g.x !== whole.glyphs[i].x).length;
    assert.equal(moved > 1, writer === 'word-1200');
    assert.equal(!strict?.offs || Math.abs(strict.offs[0]) > strict.slack, moved > 1, writer);
  }
});

test('a second look at edited lines keeps the minimum share of fully explained rows', () => {
  const run = { family: 'Times New Roman', sizePt: 12 }, column = { origin: 72, width: 468 }, text = words.slice(0, 86);
  const rows = seenBack([{ runs: [{ ...run, text: words }] }], column, 'word')[0].rows.slice(0, 4);
  for (const at of [5, 6, 9, 10, 11, 12, 5, 6]) {
    const runs = [{ ...run, text: text.slice(0, at) }, { ...run, text: text.slice(at, 56), edit: 1 }, { ...run, text: text.slice(56), edit: 2 }];
    const [row] = seenBack([{ runs }], column, 'word')[0].rows;
    assert.equal(explainRow(row, 'word', { most: 1 }).exact, false);
    rows.push(row);
  }
  const read = rows => whoWrote(rows, { writers: ['word'] });
  assert.equal(read(rows).share, 1);
  const page = { w: 816, h: 1056, rows: rows.map((row, i) => ({ ...row, y: 84 + i * 30 })) };
  assert.equal(recoverDocument([page]).margins.edited, true);
  assert.ok(!recoverDocument([{ ...page, rows: page.rows.slice(0, 5) }]).margins.edited);
  const broken = rows.map((r, k) => k < 4 ? r : { ...r, glyphs: r.glyphs.map((g, i) => ({ ...g, x: g.x + i % 2 })) });
  assert.equal(read(broken).writer, null);
});

test('a justified paragraph may stop a few twips before the shared edge', () => {
  const run = { family: 'Times New Roman', sizePt: 12 };
  for (const writer of ['classic', 'word']) {
    const typed = [0, .15, .3].map(right => ({ align: 'justify', right, runs: [{ ...run, text: words }] }));
    const [page] = seenBack(typed, { origin: 72, width: 468 }, writer);
    const margins = { left: 72, edge: 540, mode: WRITERS[writer].mode, pitch: 13.8 };
    const { paragraphs } = recoverPage(page.rows, { writer, margins });
    assert.deepEqual(paragraphs.map(p => p.right), [0, .15, .3]);
    assert.ok(paragraphs.every(p => p.align === 'justify' && p.rows.every(r => r.exact)));
  }
});

test('classic pair spacing preserves printer widths and requires support in the same paragraph', () => {
  const writer = 'classic', run = { family: 'Times New Roman', sizePt: 12 };
  const kern = (a, b) => a === 'f' && b === 'f' ? -37 / 2048 : 0, faces = () => ({ kern });
  const glyphs = [...'yffy'].map(c => letter(c, { ...run, kern }, writer));
  assert.deepEqual(joinLetters(glyphs, writer).map(g => g.b), glyphs.map((g, i) => g.b - (i === 1 ? 2 : 0)));
  const text = 'The office offered fresh coffee and waffles on Friday for the visiting staff. '.repeat(6);
  const [page] = seenBack([{ runs: [{ ...run, text }] }, { runs: [{ ...run, kern, text }] }], { origin: 72, width: 468 }, writer);
  const margins = { left: 72, edge: 540, mode: 14, pitch: 13.8 };
  const [plain, spaced] = recoverPage(page.rows, { writer, margins, faces }).paragraphs;
  assert.ok(!plain.kern && spaced.kern);
  assert.ok([plain, spaced].every(p => p.rows.every(r => r.exact)));
  const alone = recoverPage([page.rows[plain.rows.length]], { writer, margins, faces });
  assert.ok(!alone.paragraphs[0].kern);
});

test('the independent room check allows two visible piece breaks and rejects displaced letters', () => {
  const run = { family: 'Times New Roman', sizePt: 12 }, text = words.slice(0, 86);
  const runs = [{ ...run, text: text.slice(0, 5) }, { ...run, text: text.slice(5, 56), edit: 1 }, { ...run, text: text.slice(56), edit: 2 }];
  for (const writer of ['word', 'classic']) {
    const [row] = seenBack([{ runs }], { origin: 72, width: 468 }, writer)[0].rows;
    const start = row.text.indexOf('brown'), end = start + 5, glyphs = row.glyphs.filter(g => g.i < start || g.i >= end);
    const at = glyphs.findIndex(g => g.i >= end), bars = [[row.glyphs.find(g => g.i === start).x, glyphs[at].x - 3]];
    const ask = (list, texts, edited = true) => tryBar({ ...row, glyphs: list, bars, text: row.text.replace('brown', '     ') },
      at, texts, { writer, margins: { left: 72, edge: 540, seams: true, edited } }, { run });
    const texts = [' brown ', ' browns ', ' brow '], result = ask(glyphs, texts);
    assert.equal(ask(glyphs, texts, false), null);
    assert.equal(result.slack, .10125);
    assert.ok(Math.abs(result.offs[0]) <= result.slack && result.offs[1] > result.slack && result.offs[2] < -result.slack);
    assert.deepEqual(ask(glyphs, texts.slice(1)).offs, result.offs.slice(1));
    assert.equal(ask(glyphs.map((g, i) => i === 4 ? { ...g, x: g.x + .75 } : g), texts), null);
  }
});

test('a mark of unknown width cannot supply a space next to a bar', () => {
  const mark = { c: '•', i: 0, x: 72, run: { family: 'Unknown', sizePt: 12 } };
  const row = { text: mark.c, glyphs: [mark], bars: [] };
  assert.ok(explainRow(row, 'word').exact);
  for (const bar of [[45, 70], [80, 120]]) assert.equal(explainRow({ ...row, bars: [bar] }, 'word'), null);
  const partial = { family: 'Partial', sizePt: 12, advance: c => c === ' ' ? null : .5 };
  const missing = { text: 'M.W', whole: false, bars: [], glyphs: [
    { c: 'M', i: 0, x: 72, run: partial }, { c: 'W', i: 2, x: 100, run: partial },
  ] };
  assert.equal(explainRow(missing, 'classic').exact, false);
});

test('blanks are counted by the letters around them, not by the reader', () => {
  const run = { family: 'Times New Roman', sizePt: 12 }, [{ rows: [row] }] = seenBack([{ runs: [{ ...run, text: 'one two  three four five' }] }], { origin: 72, width: 468 }, 'word');
  // a reader that saw one blank for two, and two for one
  const wrong = { ...row, text: 'one  two three four five', glyphs: row.glyphs.map(g => ({ ...g, i: g.i + (g.i > 3 ? 1 : 0) - (g.i > 8 ? 1 : 0) })) };
  assert.equal(recount(wrong).text, 'one two  three four five');
  assert.deepEqual(stretchesOf({ text: 'a    b', glyphs: [{ i: 0, x: 0 }, { i: 5, x: 40 }] }), [[0, 1, null], [5, 6, 'tab']]);
});

test('a bar in the line takes whole printer units and leaves the text around it alone', () => {
  assert.equal(thingUnits(111.3, 600), 927);                                                      // 927.5
  const run = { family: 'Calibri', sizePt: 11 }, bar = { ...run, text: '\u00a0', gap: 40.1 };
  const [one] = layParagraph({ runs: [{ ...run, text: 'Seen by ' }, bar, { ...run, text: ' on that day.' }] }, { origin: 72, width: 468 }).lines;
  const [without] = layParagraph({ runs: [{ ...run, text: 'Seen by ' }, { ...run, text: ' on that day.', edit: 1 }] }, { origin: 72, width: 468 }).lines;
  const project = projector(600), shift = one.pens.at(-1) - without.pens.at(-1);
  near(shift, project(1000 + 334) - project(1000), .02, 'moved by 334 units');
});

test('a read page becomes rows: unread letters leave a gap, a ligature is an f', () => {
  const faces = { times16: { family: 'Times New Roman' } };
  const [row, ...rest] = rowsOfRead([{ text: 'of\u25a1fi x', baseline: 100, font: 'times16', set: { sizePx: 14.6667 },
    entries: [{ ch: 'o', i: 0, pen: 96 }, { ch: 'f', i: 1, pen: 103.25 }, { ch: '\u25a1', i: 2, pen: 108 }, { ch: '\ufb01', i: 3, pen: 116 }, { ch: 'x', i: 6, pen: 130, src: 'bullet16' }] },
  { text: '', baseline: 120 }], [{ type: 'box', x0: 140, x1: 200, y0: 88, y1: 103 }, { type: 'rule', x0: 1, x1: 2, y0: 95, y1: 96 }], name => faces[name] ?? null);
  assert.equal(rest.length, 0);
  assert.deepEqual([row.y, row.whole, row.glyphs.map(g => g.c).join(''), row.glyphs[1].x, row.glyphs[0].run.sizePt, row.glyphs[3].run.family], [75, false, 'offx', 77.4375, 11, 'Symbol']);
  assert.deepEqual(row.bars, [[105, 150]]);
});

test('the Word file says what was recovered, and is a sound archive', () => {
  const d = recoverDocument(pagesOf(documents[1])), bytes = docx(toDocx(d.pages, { title: 'A <page>' })), read = new TextDecoder(), view = new DataView(bytes.buffer);
  // stored, not compressed: walk the local headers
  const files = new Map();
  for (let at = 0; view.getUint32(at, true) === 0x04034b50;) {
    const size = view.getUint32(at + 18, true), name = view.getUint16(at + 26, true), body = at + 30 + name;
    files.set(read.decode(bytes.subarray(at + 30, body)), bytes.subarray(body, body + size));
    at = body + size;
  }
  assert.ok([...files.keys()].includes('[Content_Types].xml'));
  const body = read.decode(files.get('word/document.xml')), settings = read.decode(files.get('word/settings.xml'));
  assert.equal((body.match(/<w:p>/g) || []).length, d.pages.flatMap(p => p.paragraphs).length);
  assert.equal((body.match(/<w:drawing>/g) || []).length, 3);
  assert.equal((body.match(/w:leader="dot"/g) || []).length, 2);
  assert.ok(body.includes('<w:jc w:val="both"/>') && body.includes('w:hanging=') && files.get('word/media/bar.png').length === 67);
  assert.ok(settings.includes('w:val="15"'));
  assert.ok(read.decode(files.get('docProps/core.xml')).includes('A &lt;page&gt;'));
  assert.equal(Buffer.compare(Buffer.from(bytes), Buffer.from(docx(toDocx(d.pages, { title: 'A <page>' })))), 0, 'the same pages give the same bytes');
});

test('a line ended by hand goes on below, also when nothing is typed there yet', () => {
  const run = { family: 'Times New Roman', sizePt: 12 }, column = { origin: 72, width: 468 }, lay = text => layParagraph({ left: 18, first: -18, runs: [{ ...run, text }] }, column).lines;
  const [a, b, c] = lay('one two\u2028three\u2028');
  assert.deepEqual([a, b, c].map(l => [l.from, l.to, l.wrapped, !!l.hard]), [[0, 8, true, true], [8, 14, false, true], [14, 14, false, false]]);
  assert.deepEqual([a.pens.length, a.pens[0], b.pens[0], c.pens[0]], [8, 72.024, 90.024, 90.024]);
  assert.equal(a.pens.at(-1), a.right);
  assert.deepEqual(lay('\u2028x').map(l => [l.from, l.to, l.pens.length]), [[0, 1, 1], [1, 2, 1]]);
});

test('what the engine cannot lay it refuses', () => {
  const run = { family: 'Times New Roman', sizePt: 12 }, column = { origin: 72, width: 468 };
  assert.equal(layParagraph({ runs: [{ ...run, text: '\u4e2d and more' }] }, column).status, 'unsupported');
  assert.equal(layParagraph({ runs: [{ ...run, text: 'x' }], left: 500 }, column).reason, 'This paragraph needs more room.');
  assert.equal(layParagraph({ runs: [{ ...run, text: 'x' }] }, column, 'nobody').reason, 'Unknown writer.');
  assert.equal(statedWidth(.2294921875, 'i', { family: 'Calibri' }), 230);
  assert.ok(Object.keys(WRITERS).includes('exact'));
});

// ── files that were printed, not saved by Word ──

const report = () => { const run = { family: 'Times New Roman', sizePt: 12 }, body = { align: 'justify', runs: [{ ...run, text: words + words }] };
  return [body, { ...body, first: 36 }, body, { runs: [{ ...run, text: words }] }, body]; };

test('a page printed through a driver or Distiller names its writer, and every letter comes back', () => {
  for (const writer of ['classic-distiller', 'word-printed', 'classic-printed', 'word-printed-300']) {
    const d = recoverDocument(seenBack(report(), { origin: 72, width: 468 }, writer));
    assert.equal(d.writer, writer);
    assert.deepEqual([d.margins.left, d.margins.edge, d.margins.place], [72, 540, undefined]);
    const rows = d.pages[0].paragraphs.flatMap(p => p.rows);
    assert.ok(rows.length > 15 && rows.every(r => r.exact), `${writer}: ${rows.filter(r => !r.exact).length} of ${rows.length} lost`);
  }
});

test('a text alone on a printer\'s grid: one of its ways is how the line has it, where the font\'s widths are a unit off', () => {
  // the words of whole printed lines, each laid again without its line
  for (const writer of ['word-printed', 'classic-printed', 'word-printed-1200', 'word-printed-300']) {
    let n = 0, hit = 0, first = 0, most = 0;
    for (const align of ['left', 'justify']) for (const sizePt of [11, 12]) {
      const run = { family: 'Times New Roman', sizePt }, text = words.trim();
      for (const line of layParagraph({ align, runs: [{ ...run, text }] }, { origin: 72, width: 451.3 }, writer).lines) for (const m of text.slice(line.from, line.to).matchAll(/\S{3,}/g)) {
        const { ways, step } = textPlaces(m[0], { writer, margins: {} }, run), at = [...m[0]].map((_, k) => line.pens[m.index + k] - line.pens[m.index]), same = way => at.every((x, k) => Math.abs(x - way[k]) < step / 9);
        n++; hit += ways.some(same); first += same(ways[0]); most = Math.max(most, ways.length); assert.ok(ways.every(way => way.length === m[0].length + 1));
      }
    }
    assert.ok(n > 60 && hit >= .8 * n && hit > first, `${writer}: ${hit} of ${n}, by the first way ${first}`); assert.ok(most < 25, `${most} ways`);
  }
  // a stretched blank counts as the line has it; nothing is said of other writers, of kerned text or of a letter the tables lack
  const run = { family: 'Times New Roman', sizePt: 12 }, printed = { writer: 'word-printed', margins: {} }, plain = textPlaces('Ann Lee', printed, run).ways[0], wide = textPlaces('Ann Lee', printed, run, 5).ways[0];
  assert.equal(plain.length, 7); near(wide[3] - plain[3], 2, .13, 'two points more'); near(wide[2], plain[2], 1e-9, 'the word before it');
  for (const [text, found] of [['Ann', { writer: 'word', margins: {} }], ['Ann', { writer: 'exact', margins: {} }], ['Ann', { writer: 'word-printed', margins: { look: { kern: true } } }], ['A\u4e00', printed], ['', printed]]) assert.equal(textPlaces(text, found, run), null);
});

test('the letters before a bar say where the hidden ones stand, in a stretched line too', () => {
  const run = { family: 'Times New Roman', sizePt: 12 }, text = words.trim();
  for (const writer of ['word-printed', 'classic-printed', 'word-printed-1200', 'word-printed-300']) for (const [align, least, place] of [['left', .94, null], ['left', .94, { scale: 10201 / 10200, shift: -.13 }], ['justify', .8, null]]) {
    const to = x => (place ? x * place.scale + place.shift : x), margins = place ? { place } : {}; let n = 0, hit = 0, most = 0;
    for (const line of layParagraph({ align, runs: [{ ...run, text }] }, { origin: 72, width: 451.3 }, writer).lines) {
      const own = text.slice(line.from, line.to).trimEnd(), glyphs = [...own].flatMap((c, i) => (c === ' ' ? [] : [{ c, i, x: seen(to(line.pens[i])), run }]));
      for (const m of own.matchAll(/\S+ \S+/g)) {
        const at = glyphs.findIndex(g => g.i === m.index); if (at < 3) continue;
        const row = { text: own.slice(0, m.index + m[0].length), y: 100, glyphs: glyphs.slice(0, at), bars: [[glyphs[at].x - .3, glyphs[at].x + 60]] }, all = placesBehind(row, at, ` ${m[0]}`, { writer, margins }, run);
        const letters = [...m[0]].flatMap((c, i) => (c === ' ' ? [] : [to(line.pens[m.index + i])])); n++; most = Math.max(most, all.length);
        hit += all.some(pens => pens.length === letters.length + 1 && letters.every((x, k) => Math.abs(x - pens[k]) < .02));
        if (n === 1) { const off = { ...row, glyphs: row.glyphs.map((g, k) => (k === 1 ? { ...g, x: g.x + .6 } : g)) }; assert.deepEqual(placesBehind(off, at, ' Ann', { writer, margins }, run), [], 'letters no layout explains'); }
      }
    }
    assert.ok(n > 20 && hit >= least * n, `${writer} ${align}: ${hit} of ${n}`); assert.ok(most > 1 && most <= 6, `${most} places`);
  }
  const row = { text: 'by Ann', y: 100, glyphs: [{ c: 'b', i: 0, x: 72, run }, { c: 'y', i: 1, x: 78, run }], bars: [[81, 100]] };
  assert.equal(placesBehind(row, 2, ' Ann', { writer: 'word', margins: {} }, run), null); assert.equal(placesBehind(row, 0, 'Ann', { writer: 'word-printed', margins: {} }, run), null, 'nothing before the bar');
  assert.equal(placesBehind(row, 2, ' \u4e00', { writer: 'word-printed', margins: {} }, run), null);
});

test('a printed page that was moved and scaled afterwards is still found, and its letters are given where they are seen', () => {
  // 10,201 printer units shown on a page of 10,200, as the archive's affidavit; and a page a little to the left
  for (const [writer, scale, shift] of [['classic-distiller', 10201 / 10200, 0], ['word-printed-300', 1, -.13]]) {
    const typed = report(), column = { origin: 72, width: 468 }, clean = seenBack(typed, column, writer)[0].rows, moved = [], truth = [];
    typed.forEach(p => layParagraph(p, column, writer).lines.forEach(line => {
      const text = p.runs.map(r => r.text).join('').slice(line.from, line.to), pens = [...text].flatMap((c, i) => (/\s/.test(c) ? [] : [shift + scale * line.pens[i]])), row = clean[moved.length];
      truth.push(pens);
      moved.push({ ...row, glyphs: row.glyphs.map((g, i) => ({ ...g, x: seen(pens[i]) })) });
    }));
    const d = recoverDocument([{ w: 816, h: 1056, rows: moved }]), { place } = d.margins;
    assert.equal(d.writer, writer);
    near(place.scale, scale, 3e-5, 'scale');
    near(place.shift + 306 * (place.scale - scale), shift, .03, 'shift');
    const rows = d.pages[0].paragraphs.flatMap(p => p.rows);
    assert.ok(rows.filter(r => r.exact).length >= .95 * rows.length);
    for (const r of rows) if (r.exact) r.row.glyphs.forEach((g, i) => near(r.pens.get(g.i), truth[moved.findIndex(m => m.y === r.row.y)][i], .06, 'a letter on the page'));
  }
});

test('Distiller\'s two-byte form: 63 letters at a time, and a blank is a letter like any other', () => {
  const text = 'every good man has seen the sun rise over the old grey sea and then gone home again to rest ', n = text.length;
  const a = [...text].map(c => (c === ' ' ? 50 : 88.77)), units = [...text].slice(0, -1).map((c, i) => (c === ' ' ? 58 : 88 + (i % 2)));
  const one = predictLine({ text, a, units }).pieces, two = predictLine({ text, a, units, twoByte: true }).pieces;
  for (const pieces of [one, two]) assert.equal(pieces.reduce((s, p) => s + p.n, 0), n);
  assert.ok(n > 63 && two.every(p => p.n <= 63) && [63].every(at => { let k = 0; return two.some(p => (k += p.n) === at); }), 'cut behind the 63rd letter');
  assert.ok(one.some(p => p.tw !== 0) && two.every(p => p.tw === 0), 'word spacing only where it works');
  // 8 units more than a blank is 40 thousandths: no word spacing can say it, so each gets a number
  let k = 0;
  for (const p of two) { p.numbers.forEach((v, i) => { if (text[k + i] === ' ' && k + i < n - 1 && k + i !== 62) assert.ok(v < -30, `blank at ${k + i}: ${v}`); }); k += p.n; }   // (62: the next letter has a place of its own)
  const glyphs = [...text].map((c, i) => ({ c, em: a[i] / 200, w: Math.round(a[i] * 5) })), laid = distillPens(glyphs, units, 72, { twoByte: true });
  let u = 0;
  laid.pens.forEach((x, i) => { near(x, 72 + u * .06, .25, 'near the printer\'s place'); u += units[i] ?? 0; });
});

test('text a browser laid is no printer\'s, and a line of dots is no crash', () => {
  // exact advances inside a word, every word begun on a whole 1/64 pixel after its rounded width
  const run = styleOf('Times New Roman|12|'), em = layParagraph({ runs: [{ ...run, text: words }] }, { origin: 0, width: 1e9 }, 'exact').lines[0], rows = [];
  const width = [...words].map((c, i) => (em.pens[i + 1] ?? em.right) - em.pens[i]), list = words.split(' ').filter(Boolean);
  for (let r = 0, w = 0; r < 24; r++) {
    const row = { y: 84 + 14.25 * r, text: '', glyphs: [], bars: [] };
    let x = 34.5;
    for (let n = 0; n < 13; n++, w++) {
      const word = list[(w * 7) % list.length];
      let own = 0;
      for (const c of word) { row.glyphs.push({ c, i: row.text.length, x: seen(x + own), run }); row.text += c; own += width[words.indexOf(c)]; }
      x += Math.ceil(own * 256 / 3) * 3 / 256 + 3;
      row.text += ' ';
    }
    row.text = row.text.trimEnd();
    rows.push(row);
  }
  const d = recoverDocument([{ w: 816, h: 1056, rows }]);
  assert.ok(!d.writer || d.writer === 'exact', d.writer);
  const dots = { y: 700, text: '. . . . . . . . . .', bars: [], glyphs: Array.from({ length: 10 }, (_, i) => ({ c: '.', i: 2 * i, x: 72 + 6 * i, run })) };
  assert.deepEqual(stretchesOf(dots), [[0, 19, null]]);
  assert.doesNotThrow(() => recoverDocument([{ w: 816, h: 1056, rows: [dots, ...rows.slice(0, 5)] }]));
});

test('a text under a bar is tried by laying its line again: the hidden words fit, others as wide do not', () => {
  const others = ['quite brown', 'quiet blown', 'quick brawn', 'gusty brawl', 'plain green', 'white crane', 'black horse', 'early train', 'other words', 'silver spoon'];
  for (const writer of ['word', 'classic', 'classic-distiller', 'classic-printed', 'word-printed-300']) {
    const d = recoverDocument(seenBack(report(), { origin: 72, width: 468 }, writer)), rows = d.pages[0].paragraphs.flatMap(p => p.rows).filter(r => r.row.text.includes('quick brown'));
    let asked = 0, fitted = 0, wrong = 0, tried = 0;
    for (const { row } of rows) {
      const from = row.text.indexOf('quick brown'), hidden = { ...row, glyphs: row.glyphs.filter(g => g.i < from || g.i >= from + 11) }, at = hidden.glyphs.findIndex(g => g.i > from);
      const run = row.glyphs[0].run, start = at ? null : row.glyphs[0].x, got = at < 0 ? null : tryTexts(hidden, at, ['quick brown', ...others, '\u4e2d'].map(t => (at ? ' ' : '') + t + ' '), d.writer, { run, edge: d.margins.edge, start, mode: d.margins.mode });
      if (!got) continue;
      asked++;
      fitted += Math.abs(got.offs[0]) <= got.slack;
      for (const off of got.offs.slice(1, -1)) { tried++; wrong += Math.abs(off) <= got.slack; }
      assert.equal(got.offs.at(-1), null, 'a letter the face lacks');
      assert.ok(got.offs[others.indexOf('silver spoon') + 1] * (got.offs[others.indexOf('early train') + 1]) < 0 || Math.abs(got.offs[1]) >= 0);
    }
    assert.ok(asked >= 4, `${writer}: ${asked} of ${rows.length} asked`);
    assert.ok(fitted >= .9 * asked, `${writer}: fits ${fitted} of ${asked}`);
    assert.ok(wrong <= .1 * tried, `${writer}: ${wrong} of ${tried} others fit`);
  }
  // a line this writer did not lay is not asked at all
  const [{ rows }] = seenBack(report(), { origin: 72, width: 468 }, 'classic'), row = rows[2], at = Math.floor(row.glyphs.length / 2);
  const broken = { ...row, glyphs: row.glyphs.map((g, i) => ({ ...g, x: g.x + (i % 5 === 0 ? .4 : 0) })).filter((g, i) => i < at || i > at + 6) };
  assert.equal(tryTexts(broken, at, [' abc '], 'classic', { run: row.glyphs[0].run, edge: 540 }), null);
});

test('where a document was edited, the seam may lie under the bar: the hidden words fit all the same', () => {
  // the same paragraph, each time edited inside another pair of its words, and once in sight
  const run = { family: 'Times New Roman', sizePt: 12 }, whole = { runs: [{ ...run, text: words }] }, pairs = [...words.matchAll(/\b[a-z]{4,}(?= ([a-z]{4,}) )/g)].map(m => [m.index, m[0].length + 1 + m[1].length]);
  const others = ['quite brown', 'plain green', 'early train', 'other words', 'garden walls', 'paper boats', 'small rooms', 'seven doors'];
  const count = { before: 0, now: 0, asked: 0, wrong: 0, tried: 0, aside: 0, far: 0 };
  for (const writer of ['word', 'word-1200', 'classic']) for (const [from, long] of pairs) for (const into of [2, 5]) {
    const cut = from + into, edited = { runs: [{ ...run, text: words.slice(0, cut) }, { ...run, text: words.slice(cut), edit: 1 }] }, d = recoverDocument(seenBack([whole, edited, whole], { origin: 72, width: 468 }, writer));
    if (d.writer !== writer) continue;
    const truth = words.slice(from, from + long), row = d.pages[0].paragraphs[1]?.rows.map(r => r.row).find(r => r.text.includes(truth)), start = row?.text.indexOf(truth);
    if (!(start > 0) || start + long >= row.text.length) continue;
    const under = row.glyphs.filter(g => g.i >= start && g.i < start + long), hidden = { ...row, glyphs: row.glyphs.filter(g => !under.includes(g)), bars: [[under[0].x, under.at(-1).x + 5]] }, at = hidden.glyphs.findIndex(g => g.i > start);
    const ask = margins => tryBar(hidden, at, [truth, ...others].map(t => ` ${t} `), { writer, margins }, { run: row.glyphs[0].run });
    const { seams, ...unedited } = d.margins, strict = ask(unedited), got = ask({ ...unedited, seams: true });
    assert.equal(!strict?.offs, !got?.offs, 'which lines are asked is the same');
    if (!got?.offs) continue;
    const fits = ({ offs, slack }) => offs.map(v => Math.abs(v) <= slack);
    count.asked++;
    count.before += fits(strict)[0];
    count.now += fits(got)[0];
    for (const [i, fit] of fits(got).slice(1).entries()) if (others[i] !== truth) { count.tried++; count.wrong += fit; }
    // the letters behind the bar read a little to one side: off by no more than that, not by the whole seam
    for (const by of [-.12, -.06, .06, .12]) {
      const aside = { ...hidden, glyphs: hidden.glyphs.map((g, i) => (i < at ? g : { ...g, x: g.x + by })) };
      const off = tryBar(aside, at, [` ${truth} `], { writer, margins: { ...unedited, seams: true } }, { run: row.glyphs[0].run });
      if (!off?.offs) continue;
      count.aside++;
      if (Math.abs(off.offs[0]) > off.slack + Math.abs(by)) count.far++;
    }
  }
  assert.ok(count.asked >= 20 && count.before < count.asked, `a seam matters: ${JSON.stringify(count)}`);
  assert.equal(count.now, count.asked, JSON.stringify(count));
  assert.ok(count.wrong <= .06 * count.tried, JSON.stringify(count));
  assert.ok(count.aside >= 40 && !count.far, JSON.stringify(count));
  // and a document knows whether it was edited
  const at = words.indexOf('while'), cut = { runs: [{ ...run, text: words.slice(0, at) }, { ...run, text: words.slice(at), edit: 1 }] };
  assert.equal(recoverDocument(seenBack([whole, whole], { origin: 72, width: 468 }, 'word')).margins.seams, undefined);
  assert.equal(recoverDocument(seenBack([whole, cut, whole], { origin: 72, width: 468 }, 'word')).margins.seams, true);
});

test('a fourth restart needs repeated evidence on uncovered Word lines', () => {
  // A continuous, unedited line and an unrelated near-width string.
  // Only the latter needs four additional pieces to fit the same pens.
  const letters = seed => {
    const abc = 'aabccdeeeffghhiijkllmnnopqrsttuvwyz';
    return n => Array.from({ length: n }, () => abc[(seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) % abc.length]).join('');
  };
  const part = letters(14), other = letters(2714747207);
  const before = [part(7), part(5), part(8)].join(' '), original = [part(6), part(6)].join(' '), after = [part(7), part(9), part(7)].join(' ');
  const text = [before, original, after].join(' '), run = { family: 'Calibri', sizePt: 11 };
  const [row] = seenBack([{ runs: [{ ...run, text }] }], { origin: 72, width: 468 }, 'word')[0].rows;
  const start = before.length + 1, end = start + original.length;
  const glyphs = row.glyphs.filter(g => g.i < start || g.i >= end), at = glyphs.findIndex(g => g.i >= end);
  const bars = [[row.glyphs[at].x - .75, glyphs[at].x - 2]];
  const masked = { ...row, glyphs, bars, text: row.text.replace(original, ' '.repeat(original.length)) };
  const texts = [' ' + original + ' ', ' ' + other(6) + ' ' + other(6) + ' '];
  const ask = (edited, list = texts) => tryBar(masked, at, list, { writer: 'word', margins: { left: 72, edge: 540, mode: 15, seams: true, edited } }, { run });
  const weak = ask(false), strong = ask(true);
  assert.equal(weak.slack, .10125);
  assert.equal(strong.slack, weak.slack);
  assert.ok(Math.abs(weak.offs[0]) <= EIGHTH && Math.abs(strong.offs[0]) <= EIGHTH);
  assert.ok(Math.abs(strong.offs[1]) <= EIGHTH);
  assert.ok(Math.abs(weak.offs[1]) > EIGHTH);
  assert.deepEqual(ask(false, texts.slice(1)).offs, weak.offs.slice(1));
});

test('short PDF pieces are measured with their own spacing, including when choosing edits', () => {
  // Two known edits one to four letters apart. The recovered edits can
  // differ, but the actual pieces they make must explain every letter.
  let seed = 132312;
  const pick = n => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) >>> 2) % n;
  const alphabet = 'aaaeeeffiillllmmopqtuxyw', run = { family: 'Times New Roman', sizePt: 12 };
  for (const writer of ['classic', 'word', 'word-1200']) {
    const { dpi } = WRITERS[writer], project = projector(dpi);
    for (let trial = 0; trial < 2000; trial++) {
      const u = Math.round((72 + pick(25)) * dpi / 72);
      const glyphs = Array.from({ length: 26 }, () => letter(alphabet[pick(alphabet.length)], run, writer));
      const units = layoutUnits(glyphs, gridOf(dpi)).s;
      const lay = cuts => stretchPens(glyphs.map((g, i) => cuts.includes(i) ? { ...g, block: true } : g), units, u, dpi, project);
      const first = pick(20) + 1, pens = lay([first, first + 1 + pick(4)]).map(seen);
      const edits = findEdits(glyphs, units, pens, u, dpi, 2);
      assert.ok(edits && edits.length <= 2, `${writer} missed trial ${trial}`);
      assert.ok(lay(edits).every((x, i) => Math.abs(x - pens[i]) <= EIGHTH), `${writer} misplaced trial ${trial}`);
    }
  }
});

test('a second spelling cannot supply the spaces beside a Word bar for the first', () => {
  const run = { family: 'Times New Roman', sizePt: 12 };
  const [{ rows: [row] }] = seenBack([{ runs: [{ ...run, text: 'Many words before the brown fox and several after it.' }] }], { origin: 72, width: 468 }, 'word');
  const start = row.text.indexOf('brown'), at = row.glyphs.findIndex(g => g.i === start);
  const black = [row.glyphs[at].x, row.glyphs[at + 5].x - 3];
  const hidden = { ...row, bars: [black], glyphs: row.glyphs.filter(g => g.i < start || g.i >= start + 5) };
  const ask = texts => tryTexts(hidden, at, texts, 'word', { run, black, seams: 4 });
  assert.equal(ask(['brown  ']).side, 'left');
  assert.equal(ask(['  brown']).side, 'right');
  const both = ask(['brown  ', ' brown ', '  brown']);
  assert.ok(Math.abs(both.offs[1]) <= both.slack);
  assert.deepEqual(both.offs, [null, ask([' brown ']).offs[0], null]);
});

test('the limit of a bar doubles only where most open lines do not come back, and no rounding comes on top', () => {
  const run = { family: 'Times New Roman', sizePt: 12 }, one = { runs: [{ ...run, text: words }] };
  const read = off => {
    const pages = seenBack([one, one, one, one], { origin: 72, width: 468 }, 'word');
    // in every second line one letter in three stands .4 pt aside: no seam explains that
    pages[0].rows = pages[0].rows.map((row, k) => (k % 2 < off ? { ...row, glyphs: row.glyphs.map((g, i) => (i % 3 ? g : { ...g, x: g.x + .4 })) } : row));
    return recoverDocument(pages);
  };
  const good = read(0), poor = read(1);
  assert.equal(poor.writer, 'word');
  const open = poor.pages[0].paragraphs.flatMap(p => p.rows).filter(r => r.row.glyphs.length >= 12);
  assert.ok(open.filter(r => r.exact).length < .6 * open.length);
  const row = good.pages[0].paragraphs[0].rows[0].row, start = row.text.indexOf(' ', 20) + 1, end = row.text.indexOf(' ', start), under = row.glyphs.filter(g => g.i >= start && g.i < end);
  const hidden = { ...row, glyphs: row.glyphs.filter(g => !under.includes(g)), bars: [[under[0].x, under.at(-1).x + 5]] }, at = hidden.glyphs.findIndex(g => g.i > start);
  const ask = margins => tryBar(hidden, at, [` ${row.text.slice(start, end)} `], { writer: 'word', margins }, { run }), strict = ask(good.margins);
  assert.ok(Math.abs(strict.offs[0]) <= strict.slack);
  assert.equal(strict.strict, true);
  assert.equal(strict.slack, .10125);
  assert.equal(good.margins.loose, undefined);
  assert.equal(poor.margins.loose, true);
  const wide = ask({ ...good.margins, loose: true });
  assert.deepEqual(wide, { ...strict, loose: true, slack: 2 * strict.slack });
});

test('a letter read one step aside does not refuse a text, a line moved behind the bar does', () => {
  const run = { family: 'Times New Roman', sizePt: 12 }, text = words.slice(0, 86), STEP = .1875;
  for (const writer of ['word', 'classic', 'word-1200']) {
    const [row] = seenBack([{ runs: [{ ...run, text }] }], { origin: 72, width: 468 }, writer)[0].rows, [start, end] = [text.indexOf('brown'), text.indexOf('brown') + 5];
    const [line] = layParagraph({ runs: [{ ...run, text }] }, { origin: 72, width: 468 }, writer).lines, at = row.glyphs.findIndex(g => g.i === start);
    // the pen lies between two of the reader's places: the letter goes to the other one
    const other = g => { const d = g.x - line.pens[g.i]; return { ...g, x: g.x - Math.sign(d) * STEP }; };
    const could = row.glyphs.filter(g => g.i > end && Math.abs(other(g).x - line.pens[g.i]) > EIGHTH + .003 && Math.abs(other(g).x - line.pens[g.i]) < EIGHTH + .034).map(g => g.i);
    assert.ok(could.length >= 8, `${writer}: ${could.length}`);
    const ask = change => tryBar({ ...row, bars: [[row.glyphs[at].x, row.glyphs[at + 4].x + 5]], glyphs: row.glyphs.filter(g => g.i < start || g.i >= end).map(change) }, at, [' brown '], { writer, margins: { left: 72, edge: 540, mode: WRITERS[writer].mode } }, { run });
    const fits = got => !!got?.offs && Math.abs(got.offs[0]) <= got.slack, aside = list => g => (list.includes(g.i) ? other(g) : g);
    assert.ok(fits(ask(g => g)), writer);
    assert.ok(fits(ask(aside(could.slice(0, 1)))), `${writer}: one letter`);
    assert.ok(!fits(ask(aside(could.slice(0, 8)))), `${writer}: eight`);
    assert.ok(!fits(ask(g => (g.i > end ? { ...g, x: g.x + STEP } : g))), `${writer}: every one`);
  }
});

test('plain widths are not taken for a fine printer grid, and off Word’s rulers they name no writer', () => {
  const run = { family: 'Times New Roman', sizePt: 12 }, one = { runs: [{ ...run, text: words }] };
  const read = (writer, origin) => recoverDocument(seenBack([one, one, one, one], { origin, width: 468 }, writer));
  const word = read('exact', 72);
  assert.equal(word.source, 'word');
  assert.equal(word.writer, 'exact');
  const plain = read('exact', 65);
  assert.equal(plain.source, null);
  assert.equal(plain.why, 'plain');
  assert.equal(plain.writer, null);
  // its lines are known all the same: a bar in one can be asked
  assert.equal(plain.plain, 'exact');
  const row = plain.pages[0].paragraphs[0].rows[0].row, start = row.text.indexOf('brown'), at = row.glyphs.findIndex(g => g.i === start);
  const hidden = { ...row, bars: [[row.glyphs[at].x, row.glyphs[at + 4].x + 5]], glyphs: row.glyphs.filter(g => g.i < start || g.i >= start + 5) };
  const got = tryBar(hidden, at, [' brown ', ' browns '], { writer: plain.plain, margins: plain.margins }, { run });
  assert.ok(Math.abs(got.offs[0]) <= got.slack && Math.abs(got.offs[1]) > got.slack);
  // and a real grid stays one, wherever its lines start
  for (const origin of [72, 65]) for (const writer of ['word', 'word-1200', 'classic']) assert.equal(read(writer, origin).writer, writer, `${writer} at ${origin}`);
});

test('kerned plain widths are found by the pairs their font has, and the hidden text is kerned too', () => {
  const run = { family: 'Times New Roman', sizePt: 12 }, pairs = { 'b|r': -.06, 'T|o': -.07, 'o|v': -.05, 'n|e': -.05, 'v|e': -.05, 'i|t': -.04 }, kern = (a, b) => pairs[`${a}|${b}`] || 0;
  const pages = seenBack([0, 1, 2, 3].map(() => ({ runs: [{ ...run, text: words, kern }] })), { origin: 65, width: 468 }, 'exact');
  for (const row of pages[0].rows) for (const g of row.glyphs) g.run = run;                       // a page does not say it
  const tables = { [['Times New Roman', '', ''].join('|')]: { kern: pairs, openKern: pairs, ligatures: {}, widths: {} } }, faces = facesFrom(tables);
  const d = recoverDocument(pages, { faces });
  assert.deepEqual([d.source, d.why, d.plain, d.margins.look?.kern], [null, 'plain', 'exact', true]);
  const rows = d.pages[0].paragraphs.flatMap(p => p.rows);
  assert.ok(rows.every(r => r.exact && !r.found.edits));
  const row = pages[0].rows[0], start = row.text.indexOf('brown'), at = row.glyphs.findIndex(g => g.i === start);
  const hidden = { ...row, bars: [[row.glyphs[at].x, row.glyphs[at + 4].x + 5]], glyphs: row.glyphs.filter(g => g.i < start || g.i >= start + 5) };
  const ask = (margins, faces) => { const got = tryBar(hidden, at, [' brown '], { writer: d.plain, margins, faces }, { run }); return !!got?.offs && Math.abs(got.offs[0]) <= got.slack; };
  assert.ok(ask(d.margins, faces));
  assert.ok(!ask({ ...d.margins, look: null }, null), 'by the plain widths the right text is too wide');
});

test('without a printer grid filled lines come back too, and one odd line takes no other with it', () => {
  const pages = seenBack(report(), { origin: 72, width: 468 }, 'exact'), all = recoverDocument(pages);
  assert.equal(all.writer, 'exact');
  const lines = d => d.pages[0].paragraphs.flatMap(p => p.rows);
  assert.ok(lines(all).every(r => r.exact));
  // a letter misread wider or narrower: the paragraph breaks elsewhere for it, the lines stay where they are
  const rows = pages[0].rows.map((row, k) => (k % 5 === 2 ? { ...row, text: row.text.replace(/[a-z]/, 'W'), glyphs: row.glyphs.map(g => (g.i === row.text.search(/[a-z]/) ? { ...g, c: 'W' } : g)) } : row));
  const some = lines(recoverDocument([{ w: 816, h: 1056, rows }]));
  assert.equal(some.length, rows.length);
  assert.ok(some.filter(r => r.exact).length >= rows.length - Math.ceil(rows.length / 5), `${some.filter(r => !r.exact).length} of ${rows.length} lost`);
});

test('a bar at the end of a filled line, or at the start of one, is asked of its paragraph', () => {
  const others = ['quite brown', 'gusty brawl', 'plain green', 'white crane', 'black horse', 'early train', 'other words', 'silver spoon', 'old man', 'a'];
  const barred = (row, side) => {
    // the bar covers the last or the first word, and is the only thing the page has there
    const g = row.glyphs, words = [...row.text.matchAll(/\S+/g)], [text] = side === 'end' ? words.at(-1) : words[0], from = side === 'end' ? words.at(-1).index : 0, end = i => g[i].x + 6.5;
    if (words.length < 5) return null;
    return { text, row: { ...row, text: side === 'end' ? row.text.slice(0, from).trimEnd() : row.text, glyphs: g.filter(q => (side === 'end' ? q.i < from : q.i > text.length)),
      bars: [side === 'end' ? [g.find(q => q.i === from).x - 1, end(g.length - 1)] : [g[0].x - 1, end(text.length - 1)]] } };
  };
  for (const writer of ['word', 'classic-distiller', 'word-printed-300', 'exact']) {
    const [page] = seenBack(report(), { origin: 72, width: 468 }, writer), n = { end: 0, start: 0, last: 0, first: 0 }, right = { end: 0, start: 0 };
    let wrong = 0, tried = 0;
    for (const side of ['end', 'start']) for (const part of [0, 1]) {
      const bars = new Map(page.rows.flatMap((row, k) => (k % 4 === 2 * part + 1 ? [[row.y, barred(row, side)]] : [])).filter(([, b]) => b));
      const d = recoverDocument([{ ...page, rows: page.rows.map(r => bars.get(r.y)?.row ?? r) }]), list = d.pages[0].paragraphs;
      assert.equal(d.writer, writer);
      for (const p of list) for (const [i, r] of p.rows.entries()) {
        const { text, row } = bars.get(r.row.y) ?? {};
        if (!row) continue;
        const ends = lineEnds(list, p, i, d.margins.left);
        // the last line of a paragraph is not filled; no bar opens a line that has one at its end
        if (i === p.rows.length - 1) { assert.equal(ends.edge, false); n.last++; }
        if (i === 0 && side === 'end') { assert.equal(ends.start, null); n.first++; }
        if (side === 'end' ? !ends.edge : ends.start == null) continue;
        const got = tryBar(row, side === 'end' ? row.glyphs.length : 0, [text, ...others].map(t => (side === 'end' ? ` ${t}` : `${t} `)), d, { run: row.glyphs[0].run, right: p.right, start: side === 'end' ? null : ends.start, blanks: r.blanks });
        if (!got) continue;
        n[side]++;
        right[side] += Math.abs(got.offs[0]) <= got.slack + .04;
        others.forEach((t, j) => { if (t !== text) { tried++; wrong += Math.abs(got.offs[j + 1]) <= got.slack + .04; } });
        // + is too wide at either end
        assert.ok(got.offs[1 + others.indexOf('a')] < got.offs[1 + others.indexOf('silver spoon')], `${writer}: ${side}`);
        if (text.length > 2 && text.length < 9) assert.ok(got.offs[1 + others.indexOf('a')] < 0 && got.offs[1 + others.indexOf('silver spoon')] > 0, `${writer}: ${side}`);
      }
    }
    assert.ok(n.end >= 4 && n.start >= 4 && n.last && n.first, `${writer}: asked ${JSON.stringify(n)}`);
    assert.ok(right.end >= .9 * n.end && right.start >= .9 * n.start, `${writer}: right ${JSON.stringify(right)} of ${JSON.stringify(n)}`);
    assert.ok(wrong <= .08 * tried, `${writer}: ${wrong} of ${tried} others fit`);
  }
});

test('an end nothing bears out is not one: a ragged paragraph, a lone filled line, blanks as the font has them', () => {
  const run = { family: 'Times New Roman', sizePt: 12 }, column = { origin: 72, width: 468 };
  // ragged throughout: starts are known, ends never
  const ragged = recoverDocument(seenBack([{ runs: [{ ...run, text: words + words }] }, { runs: [{ ...run, text: words }] }], column, 'word'));
  const list = ragged.pages[0].paragraphs;
  for (const p of list) p.rows.forEach((r, i) => { const e = lineEnds(list, p, i, ragged.margins.left); assert.equal(e.edge, false); assert.equal(e.start != null, i > 0); });
  // one filled line has only itself to say so
  const body = report()[0], many = recoverDocument(seenBack(report(), column, 'word')), [p] = many.pages[0].paragraphs.filter(q => q.align === 'justify' && q.rows.length > 3);
  assert.equal(body.align, 'justify');
  assert.equal(lineEnds([p], p, 1, 72).edge, true);
  assert.equal(lineEnds([{ ...p, rows: [p.rows[0], p.rows.at(-1)] }], { ...p, rows: [p.rows[0], p.rows.at(-1)] }, 0, 72).edge, false);
  // and a line that is not stretched is not filled, whatever its paragraph says
  const { row } = list[0].rows[0], g = row.glyphs;
  assert.equal(tryTexts({ ...row, glyphs: g.slice(0, -5) }, g.length - 5, [' abc'], 'word', { run, edge: 540 }), null);
});

// "He asked us.  Then" wrapped before "us." begins a line like a list's number, and
// in a stretched line its two blanks are as wide as the number's tab.
test('a short word that ends a sentence at the start of a filled line is no list mark', () => {
  const run = { family: 'Times New Roman', sizePt: 12 }, said = ['We saw what they had done for us', 'Nobody in the old office could say who asked for it', 'The second page of the contract is number 12', 'You may ask why he did so', 'It was signed on the last day by all of them but me'];
  const text = Array.from({ length: 12 }, (_, k) => said[(k * 3) % 5] + '.').join('  '), item = { align: 'justify', left: 36, first: -18, tabs: [] };
  let starts = 0, wide = 0;
  for (const mode of [14, 15]) for (const width of [300, 333, 366, 399, 432, 465]) {
    const typed = [{ align: 'justify', runs: [{ ...run, text }] }, ...[1, 2].map(n => ({ ...item, runs: [{ ...run, text: `${n}.\t${text.slice(0, 260)}` }] })), { align: 'justify', runs: [{ ...run, text: text.slice(40) }] }];
    const d = recoverDocument(seenBack(typed, { origin: 72, width, mode }, 'word')), back = d.pages[0].paragraphs, what = `mode ${mode}, ${width} pt`;
    assert.deepEqual(back.map(p => p.label), [null, '1.', '2.', null], what);
    assert.deepEqual(back.map(p => p.runs.map(r => r.text).join('')), typed.map(p => p.runs.map(r => r.text).join('')), what);
    for (const p of back) for (const { row } of p.rows.slice(1)) {
      const [, word] = /^(\S{1,3}\.) /.exec(row.text) ?? [], k = word && row.glyphs.findIndex(g => g.i > word.length);
      if (!word) continue;
      starts++;
      wide += row.glyphs[k].x - row.glyphs[k - 1].x - 3 > 2.5 * 3;      // (a full stop and a blank are 3 pt each)
    }
  }
  assert.ok(starts >= 20 && wide >= 8, `${starts} lines start so, ${wide} with a gap as wide as a tab`);
});

// Found by Astra: an item can end in a full line too, and the number below it is one.
test('a real number, letter or bullet below a full line stays one', () => {
  const run = { family: 'Times New Roman', sizePt: 12 }, hang = { align: 'justify', left: 36, first: -18, tabs: [] }, item = (label, text, more = {}) => ({ ...hang, ...more, runs: [{ ...run, text: `${label}\t${text}` }] });
  const full = 'Choose a table near the window and bring enough pencils and paper for all of your group.', long = 'Only use paper from the top drawer for the final copy of the poster and bring the rest downstairs.', short = 'Keep the desk by the window clear.';
  const rest = ['The art class will meet at noon.', 'Choose a table and collect the paper.', 'There is space by the window.', 'Return the pencils to the box.', 'Keep the frames for next week.'].map(text => ({ runs: [{ ...run, text }] }));
  const lists = [[item('1.', full), item('2.', long)], [item('9.', full.replace('all of', 'each of')), item('10.', short)], [item('1.', full), item('(a)', long)], [item('1.', full), item('\u2022', long)],
    [item('10.', 'Prepare the following supplies.', { align: 'left', left: 18 }), item('(a)', 'Paper and scissors.', { align: 'left' }), item('(b)', 'Washable paint.', { align: 'left' })]];
  for (const list of lists) {
    const want = list.map(p => p.runs[0].text.split('\t')[0]), back = recoverDocument(seenBack([...list, ...rest], { origin: 72, width: 468, mode: 15 }, 'word', { gap: 8 })).pages[0].paragraphs;
    // (an item of one line does not show where its text hangs: where it starts is asked)
    assert.deepEqual(back.slice(0, list.length).map(p => [p.label, p.left + p.first]), list.map((p, n) => [want[n], p.left + p.first]), want.join(' '));
  }
});

// A court filing: every paragraph numbered, the number indented, the lines
// after it back at the margin, everything justified and double spaced. Only the
// last lines of its paragraphs come back before the edge is known, and none of
// them stands above another.
test('numbered justified paragraphs come back, and a bar at the end of a first line is measured from the tab', () => {
  const run = { family: 'Times New Roman', sizePt: 12 }, said = [words.slice(0, 236), words.slice(10, 260), words.slice(4, 251), words.slice(20, 262), words.slice(16, 249)].map(t => t.trim());
  const filing = said.map((t, n) => ({ align: 'justify', first: 36, tabs: [{ at: 72, align: 'left' }], runs: [{ ...run, text: `${20 + n}.\t${t}` }] }));
  const others = ['quite brown', 'gusty brawl', 'plain green', 'white crane', 'old man', 'a', 'silver spoon'];
  for (const writer of ['exact', 'word']) {
    const [page] = seenBack(filing, { origin: 72, width: 468 }, writer, { pitch: 27.6, gap: 0 }), d = recoverDocument([page]), list = d.pages[0].paragraphs;
    assert.deepEqual([d.writer, d.margins.left, Math.round(d.margins.edge)], [writer, 72, 540]);
    assert.deepEqual(list.map(p => [p.align, p.left, p.first, p.label, p.tabs.map(t => t.at)]), filing.map((_, n) => ['justify', 0, 36, `${20 + n}.`, [72]]));
    assert.ok(list.every(p => p.rows.every(r => r.exact)), `${writer}: every line`);
    // the last word of the first line of the second paragraph under a bar
    const k = page.rows.findIndex(r => r.text.startsWith('21.')), row = page.rows[k], text = row.text.match(/\S+$/)[0], from = row.text.length - text.length, own = row.glyphs.filter(g => g.i >= from);
    const hidden = { ...row, text: row.text.slice(0, from).trimEnd(), glyphs: row.glyphs.filter(g => g.i < from), bars: [[own[0].x - .5, 540.5]] };
    const b = recoverDocument([{ ...page, rows: page.rows.with(k, hidden) }]), ps = b.pages[0].paragraphs, p = ps.find(q => q.label === '21.');
    const ends = lineEnds(ps, p, 0, b.margins.left);
    assert.equal(ends.edge, true);
    const got = tryBar(p.rows[0].row, hidden.glyphs.length, [text, ...others].map(t => ` ${t}`), b, { run, right: p.right });
    assert.ok(got && Math.abs(got.offs[0]) <= got.slack + .04, `${writer}: "${text}" fits`);
    const wrong = others.filter((t, i) => t !== text && Math.abs(got.offs[i + 1]) <= got.slack + .04);
    assert.ok(wrong.length <= 1, `${writer}: ${wrong}`);
  }
});
