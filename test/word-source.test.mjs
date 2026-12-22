// The way back from a page to the Word document behind it. The fixture holds
// two generated documents (made-up words) and where the PDFs Word 365 saved
// of them have every letter; recto-eval makes it (tools/word-source-fixture.mjs)
// and measures the same on many more (probes/word/SOURCE.md).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { layParagraph, projector, statedWidth, thingUnits, WRITERS } from '../engine/word-line.mjs';
import { explainRow, recount, rowsOfRead, stretchesOf } from '../engine/word-rows.mjs';
import { cutRuns, qualifies, recoverDocument, toDocx, whoWrote } from '../engine/word-source.mjs';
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
  assert.equal(layParagraph({ runs: [{ ...run, text: 'x'.repeat(200) }] }, column).reason, 'A word is wider than the column.');
  assert.equal(layParagraph({ runs: [{ ...run, text: 'x' }] }, column, 'nobody').reason, 'Unknown writer.');
  assert.equal(statedWidth(.2294921875, 'i', { family: 'Calibri' }), 230);
  assert.ok(Object.keys(WRITERS).includes('exact'));
});
