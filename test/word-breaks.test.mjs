// Where Word breaks a justified line. The fixture is made-up text and what
// Word 365 made of it: 220 columns set by a twip around the width at which one
// word more is taken, 62 paragraphs with a feature each, and a document of two
// pages in Word's own look since 2023, kerned and with ligatures. recto-eval
// makes it (tools/word-justified.mjs) and measures the same on many more
// (probes/word/BREAKS.md).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { takesWord } from '../engine/word-layout.mjs';
import { designWidth, layParagraph, placeUnits, projector } from '../engine/word-line.mjs';
import { dressed, facesFrom, lineEnds, recoverDocument, toDocx, tryBar } from '../engine/word-source.mjs';
import { docx } from '../engine/word-docx.mjs';

const { decisions, faces: tables, paragraphs, document } = JSON.parse(readFileSync(new URL('word-breaks.json', import.meta.url), 'utf8'));
const faces = facesFrom(tables), LOOK = { off: null, kern: { kern: true }, word: { kern: true, ligatures: true } };
const seen = x => Math.floor(x * 4 / 3 * 4 + .5) / 4 * .75;            // a pen as a page at 96 dpi shows it
const solid = t => t.replace(/[\s\u00a0\u2028]+/g, '');

test('one word more or not: Word\'s answer at every tipping point, which plainer readings of the rule miss', () => {
  const widths = blanks => blanks.flatMap(([w, n]) => Array(n).fill(w)), sum = list => list.reduce((a, b) => a + b, 0);
  let exact = 0, counted = 0, taken = 0;
  for (const [need, spare, inner, takes, runs] of decisions) {
    const blanks = widths(runs), all = sum(blanks), own = sum(blanks.slice(0, inner));
    assert.equal(takesWord(need, spare, blanks, inner), !!takes, JSON.stringify([need, spare, inner, runs]));
    exact += (4 * need <= all && 2 * need * own < spare * all) !== !!takes;
    counted += (4 * need <= all && 2 * need * inner < spare * blanks.length) !== !!takes;
    taken += takes;
  }
  assert.ok(taken > 60 && decisions.length - taken > 60, 'both answers are asked for');
  assert.ok(exact >= 5 && counted >= 20, `the points are fine enough to tell: ${exact}, ${counted}`);
  // with no blank left in the line without it, only the quarter counts
  assert.equal(takesWord(250, 9000, [1000], 0), true);
  assert.equal(takesWord(251, 9000, [1000], 0), false);
  assert.equal(takesWord(0, 0, [], 0), false);
});

const laid = p => {
  const run = r => ({ ...dressed({ glyphs: [{ run: r }] }, LOOK[p.look], faces).glyphs[0].run, sizePt: r.size, text: r.text.replace(/\n/g, '\u2028') }), q = { align: 'justify', left: p.left, right: p.right, first: p.first, tabs: p.tabs.map(at => ({ at })), runs: p.runs.map(run) };
  return { text: q.runs.map(r => r.text).join(''), ...layParagraph(q, { origin: p.column[0], width: p.column[1], mode: p.mode }, 'word') };
};
test('62 paragraphs break where Word broke them: dashes, tabs, sizes, double blanks, long words, kerned text, an older mode', () => {
  let whole = 0;
  const probes = new Set();
  for (const p of paragraphs) {
    const { status, reason, text, lines } = laid(p), what = `${p.probe}, mode ${p.mode}, ${p.runs[0].family}`;
    assert.equal(status, 'predicted', `${what}: ${reason}`);
    assert.deepEqual(lines.map(l => solid(text.slice(l.from, l.to)).length).filter(Boolean), p.letters, what);
    // and the letters of one line of each stand where the file has them
    const line = lines.filter(l => solid(text.slice(l.from, l.to)))[p.line], pens = [...text.slice(line.from, line.to)].flatMap((c, i) => (solid(c) ? [line.pens[i]] : []));
    assert.equal(pens.length, p.x.length, what);
    whole += pens.every((x, i) => Math.abs(x - p.x[i]) < .0007);
    probes.add(p.probe);
  }
  assert.equal(probes.size, 24);
  assert.ok(whole >= 53, `${whole} of ${paragraphs.length} lines letter for letter`);
});

const styles = new Map();
const styleOf = key => { if (!styles.has(key)) { const [family, size, style] = key.split('|'); styles.set(key, { family, sizePt: +size, bold: style.includes('b'), italic: style.includes('i') }); } return styles.get(key); };
const pages = () => document.pages.map(({ w, h, rows }) => ({ w, h, rows: rows.map(({ y, text, at, x, runs }) => ({ y, text, bars: [], glyphs: at.map((i, n) => ({ c: text[i], i, x: seen(x[n]), run: styleOf(runs.findLast(([from]) => from <= n)[1]) })) })) }));

test('a kerned document with ligatures and centimetre margins comes back with its look, its margins and its line breaks', () => {
  const plain = recoverDocument(pages());
  assert.ok(!(plain.share >= .9), 'without the font\'s pairs its lines do not come back');
  const d = recoverDocument(pages(), { faces });
  assert.equal(d.writer, 'word');
  assert.deepEqual(d.margins.look, { kern: true, ligatures: true });
  assert.equal(d.margins.mode, 15);
  assert.ok(Math.abs(d.margins.left * 20 - 1417) < 1 && Math.abs(d.margins.edge * 20 - (12240 - 1134)) < 1, `${d.margins.left * 20}, ${d.margins.edge * 20}`);
  const list = d.pages.flatMap(p => p.paragraphs), just = list.filter(p => p.align === 'justify');
  assert.equal(just.length, 15);
  for (const p of just) assert.ok(p.breaks, p.rows[0].row.text);
  for (const r of list.flatMap(p => p.rows)) assert.ok(r.exact, r.row.text);
  // and the file says so
  const file = toDocx(d.pages), xml = Buffer.from(docx(file)).toString('latin1');
  assert.deepEqual([file.page.left, file.page.right, file.mode], [1417, 1134, 15]);
  assert.match(xml, /<w:kern w:val="\d+"\/>/);
  assert.match(xml, /<w14:ligatures w14:val="standardContextual"\/>/);
  // without this Word lays a file of mode 14 with its old kerning and no ligatures
  assert.match(xml, /<w:compatSetting w:name="enableOpenTypeFeatures" [^>]*w:val="1"\/>/);
});

test('a word hidden anywhere in that document\'s filled lines fits wherever an answer is given, few others of the page do', () => {
  const d = recoverDocument(pages(), { faces }), list = d.pages.flatMap(p => p.paragraphs), wide = (t, run) => [...t].reduce((s, c) => s + designWidth(c, run) * run.sizePt, 0), blanks = t => ' '.repeat(t.length);
  const every = [...new Set(list.flatMap(p => p.rows.flatMap(r => r.row.text.match(/[A-Za-z]{3,}/g) ?? [])))], n = { end: 0, start: 0, middle: 0 };
  let tried = 0, wrong = 0;
  for (const p of list.filter(q => q.align === 'justify')) for (const [i, r] of p.rows.slice(0, -1).entries()) {
    const { row } = r, words = [...row.text.trimEnd().matchAll(/\S+/g)], ends = lineEnds(list, p, i, d.margins.left);
    for (const [at, w] of [['end', words.at(-1)], ['start', words[0]], ['middle', words[words.length >> 1]]]) {
      const text = w[0], inside = g => g.i >= w.index && g.i < w.index + text.length, hidden = row.glyphs.filter(inside), rest = row.glyphs.filter(g => !inside(g)), { run } = hidden[0];
      if (!/^[A-Za-z]{3,}$/.test(text) || (at === 'end' && !ends.edge) || (at === 'start' && (!i || ends.start == null))) continue;
      const lead = at === 'start' ? '' : blanks(/ *$/.exec(row.text.slice(0, w.index))[0]), trail = at === 'end' ? '' : blanks(/^ */.exec(row.text.slice(w.index + text.length))[0]);
      const others = every.filter(t => t !== text && Math.abs(wide(t, run) - wide(text, run)) < 10).slice(0, 5), bars = [[hidden[0].x - .75, hidden.at(-1).x + 7]];
      const got = tryBar({ ...row, glyphs: rest, bars }, rest.filter(g => g.i < w.index).length, [text, ...others].map(t => lead + t + trail), d, { run, right: p.right, start: at === 'start' ? ends.start : null, blanks: r.blanks }), fits = off => off != null && Math.abs(off) <= got.slack + .04;
      if (!got) continue;                                          // one of Word's own cuts in the line, every 256 characters
      assert.ok(fits(got.offs[0]), `${at}: ${text} in "${row.text}", off ${got.offs[0]}`);
      n[at]++;
      tried += others.length;
      wrong += got.offs.slice(1).filter(fits).length;
    }
  }
  assert.ok(n.end >= 11 && n.start >= 13 && n.middle >= 9, JSON.stringify(n));
  assert.ok(wrong <= .04 * tried, `${wrong} of ${tried} others`);
});

// ── the same, laid by the engine ──

const words = 'the quick brown fox jumps over a lazy dog, and every good boy does fine while nobody minds the small print of an old contract; it was signed on Monday. '.repeat(3).trim(), run = { family: 'Times New Roman', sizePt: 12 };
const column = { origin: 72, width: 468 }, textOf = p => p.runs.map(r => r.text).join('');
// lines of a paragraph as a page shows them: letters, and gaps counted in blanks
function shown(list, { writer, mode, column: at = column, gap = 12 }) {
  const rows = [];
  let y = 84;
  for (const p of list) {
    const { status, lines, reason } = layParagraph(p, { ...at, mode }, writer), text = textOf(p), gapAt = p.runs.flatMap(r => [...r.text].map(() => r.gap ?? null));
    assert.equal(status, 'predicted', reason);
    for (const l of lines) {
      const row = { y: Math.round(y / .75) * .75, text: '', glyphs: [], bars: [] };
      let end = null;
      for (let i = l.from; i < l.to; i++) {
        const x = l.pens[i - l.from];
        if (gapAt[i] != null) { row.bars.push([Math.round((x - .75) / .75) * .75, Math.round((x + gapAt[i] + .75) / .75) * .75]); continue; }
        if (/\s/.test(text[i])) continue;
        if (end != null && x - end > .5) row.text += ' '.repeat(Math.max(1, Math.round((x - end) / 3)));
        row.glyphs.push({ c: text[i], i: row.text.length, x: seen(x), run });
        row.text += text[i];
        end = l.pens[i + 1 - l.from] ?? l.right;
      }
      if (row.glyphs.length) rows.push(row);
      y += 13.8;
    }
    y += gap;
  }
  return [{ w: 816, h: 1056, rows }];
}
const lineTexts = (p, mode, writer = 'word') => layParagraph(p, { ...column, mode }, writer).lines.map(l => textOf(p).slice(l.from, l.to));

test('whether lines shrink to take a word is read off where they break, also where no printer grid tells the mode', () => {
  const body = k => ({ align: 'justify', runs: [{ ...run, text: words.slice(17 * k) + ' ' + words.slice(0, 40 + 23 * k) + '.' }] }), list = [0, 1, 2, 3, 4, 5].map(body);
  assert.ok(list.some(p => lineTexts(p, 14).join('|') !== lineTexts(p, 15).join('|')), 'the two modes differ on this text');
  for (const writer of ['exact', 'word', 'classic']) for (const mode of [14, 15]) {
    const d = recoverDocument(shown(list, { writer, mode }));
    assert.deepEqual([d.writer, d.margins.mode], [writer, mode]);
    const back = d.pages[0].paragraphs;
    assert.equal(back.length, list.length);
    back.forEach((p, k) => { assert.equal(p.align, 'justify'); assert.ok(p.breaks && !p.known, `${writer}, mode ${mode}, paragraph ${k + 1}`); });
    assert.equal(toDocx(d.pages).mode, mode);
  }
});

test('margin and indent go on the printer grid each by itself, and come back in the twips they were typed in', () => {
  // margin, left, first (twips): the unit Word's line stands on; their sum would be a unit off in the first five
  for (const [margin, left, first, unit] of [[1134, 567, 0, 708], [1417, 567, 0, 826], [1134, 567, 360, 858], [1417, 720, 567, 1126], [1417, 567, 360, 976], [1134, 0, 0, 472], [1701, 0, 0, 709], [1253, 567, 567, 995], [1000, 720, 0, 717], [1110, 1134, 0, 935], [1110, 150, 0, 526], [1701, 720, -540, 784]])
    assert.equal(placeUnits(600, margin / 20, left / 20, first / 20), unit, [margin, left, first].join(' + '));
  const column = { origin: 1417 / 20, width: (12240 - 1417 - 1134) / 20 }, project = projector(600), body = k => ({ ...run, text: words.slice(17 * k) + ' ' + words.slice(0, 40 + 23 * k) + '.' });
  const list = [{ align: 'justify', runs: [body(0)] }, { align: 'justify', left: 567 / 20, first: 360 / 20, runs: [body(1)] }, { align: 'justify', left: 709 / 20, first: -709 / 20, runs: [{ ...run, text: '1.\t' + body(2).text }] }, { align: 'justify', first: 709 / 20, runs: [body(3)] }, { align: 'justify', runs: [body(4)] }];
  const { lines } = layParagraph(list[1], column, 'word');
  assert.deepEqual(lines.slice(0, 2).map(l => l.pens[0]), [project(976), project(826)]);
  assert.equal(layParagraph(list[2], column, 'word').lines[0].pens[3], project(885));      // the text behind its number, 590 + 295
  const d = recoverDocument(shown(list, { writer: 'word', mode: 15, column })), back = d.pages[0].paragraphs;
  assert.deepEqual([d.writer, Math.round(d.margins.left * 20), Math.round(d.margins.edge * 20)], ['word', 1417, 12240 - 1134]);
  assert.deepEqual(back.map(p => [p.left, p.first].map(v => Math.round(v * 20) + 0)), [[0, 0], [567, 360], [709, -709], [0, 709], [0, 0]]);
  for (const p of back) { assert.ok(p.breaks); for (const r of p.rows) assert.ok(r.exact, r.row.text); }
});

test('a line ended by hand is told from one that is full, and filled like the others', () => {
  const list = [{ align: 'justify', runs: [{ ...run, text: `${words.slice(0, 230)}\u2028${words}` }] }, { align: 'justify', runs: [{ ...run, text: words }] }, { align: 'justify', runs: [{ ...run, text: words.slice(9) }] }];
  const by = lineTexts(list[0], 15), ended = by.findIndex(t => t.endsWith('\u2028')), end = k => { const { lines } = layParagraph(list[0], column, 'word'); return lines[k].right; };
  assert.ok(ended > 0 && by[ended].length < by[0].length - 6);
  assert.ok(Math.abs(end(ended) - end(0)) < .2, 'the line before the break reaches the edge');
  const [first] = recoverDocument(shown(list, { writer: 'word', mode: 15 })).pages[0].paragraphs;
  assert.deepEqual(first.rows.map(r => !!r.hard), by.map((_, k) => k === ended));
  assert.ok(first.breaks);
});

test('a heading right below a justified paragraph is none of its lines, even if one of those fits as it is', () => {
  // a column in which one line needs no stretching to speak of, and the last leaves no room for the heading's first word
  const heading = { runs: [{ ...run, text: 'Representatives and others' }] }, wide = runs => runs.reduce((s, c) => s + designWidth(c, run) * 12, 0);
  let tried = 0;
  for (let k = 0; k < 60 && tried < 4; k++) {
    const p = { align: 'justify', runs: [{ ...run, text: words.slice(17 * k % 150) + ' ' + words.slice(0, 31 + 7 * k).trimEnd() }] }, { lines } = layParagraph(p, column, 'word'), own = lines.map(l => wide([...textOf(p).slice(l.from, l.to).trimEnd()]));
    if (lines.length < 5 || !own.slice(0, -1).some(w => Math.abs(w - 468) < .35) || own.at(-1) > 464 || own.at(-1) < 468 - wide([...' Representatives'])) continue;
    tried++;
    const back = recoverDocument(shown([p, { align: 'justify', runs: [{ ...run, text: words }] }, p].flatMap(q => [q, heading]), { writer: 'word', mode: 15, gap: 0 })).pages[0].paragraphs;
    assert.deepEqual(back.map(q => [q.align, q.rows.length]), [['justify', lines.length], ['left', 1], ['justify', 5], ['left', 1], ['justify', lines.length], ['left', 1]]);
  }
  assert.ok(tried, 'such a paragraph was found');
});

test('a dash that stands alone at a line\'s end keeps the blank behind it, a word cut at its dash has none', () => {
  // two lines that end in a dash: the text says which it is
  const lead = 'A thought, during its men, against-water than, day, no and/or. A do Warsaw go in\u2014who our also', end = ' with your keys, could an see very, Kyoto about united great had by \u2013 or men \u2013 such.';
  for (const [dash, there] of [[' \u2013', ' \u2013 with'], ['\u2013', 'also\u2013with'], [' -', ' - with'], ['-', 'also-with']]) {
    const text = lead + dash + (dash[0] === ' ' ? end : end.trimStart()), upTo = lead.length + dash.length + (dash[0] === ' ' ? 1 : 0), p = { align: 'justify', runs: [{ ...run, text }] }, body = { align: 'justify', runs: [{ ...run, text: words + ' ' + words.slice(0, 77) + '.' }] };
    const width = Array.from({ length: 120 }, (_, k) => 440 + k / 2).find(width => layParagraph(p, { origin: 72, width, mode: 14 }, 'word').lines[0].to === upTo);
    assert.ok(width, 'the line ends in the dash');
    const [, back] = recoverDocument(shown([body, p, body], { writer: 'word', mode: 14, column: { origin: 72, width } })).pages[0].paragraphs;
    assert.equal(textOf(back), text);
    assert.ok(back.breaks && textOf(back).includes(there));
  }
});

test('two or three words pushed to the edge by a break made by hand are no tabs', () => {
  for (const few of ['do\u2014think you.', '22/10/2016 man, early.', 'one two three four']) {
    const p = { align: 'justify', runs: [{ ...run, text: `${words.slice(0, 260).trimEnd()} ${few}\u2028${words}` }] }, list = [p, { align: 'justify', runs: [{ ...run, text: words }] }, { align: 'justify', runs: [{ ...run, text: words.slice(9) }] }];
    // the words stand on a line of their own only if the column says so: find one that does
    const width = Array.from({ length: 120 }, (_, k) => 440 + k / 2).find(width => layParagraph(p, { origin: 72, width, mode: 14 }, 'word').lines.some(l => textOf(p).slice(l.from, l.to) === few + '\u2028'));
    assert.ok(width, few);
    const [first] = recoverDocument(shown(list, { writer: 'word', mode: 14, column: { origin: 72, width } })).pages[0].paragraphs;
    assert.equal(textOf(first), textOf(p));
    assert.deepEqual([first.tabs, first.breaks], [[], true]);
  }
});

test('a bar in a filled line has the room the stretched blanks beside it leave, and the letters around it stay', () => {
  const bar = { ...run, text: '\u00a0', gap: 36 }, column = { origin: 72, width: 468 };
  for (const writer of ['exact', 'word', 'classic']) {
    const text = `${words} ${words.slice(0, 200)}`.split(' '), list = [7, 24, 30, 52].map(at => ({ align: 'justify', runs: [{ ...run, text: text.slice(0, at).join(' ') + ' ' }, bar, { ...run, text: ' ' + text.slice(at).join(' ') }] }));
    const d = recoverDocument(shown([...list, { align: 'justify', runs: [{ ...run, text: words }] }], { writer, mode: 14, column })), back = d.pages[0].paragraphs;
    assert.equal(d.writer, writer);
    back.slice(0, 4).forEach((p, k) => {
      const lines = layParagraph(list[k], { ...column, mode: 14 }, writer).lines, thing = list[k].runs[0].text.length, n = lines.findIndex(l => l.from <= thing && thing < l.to), inside = lines[n].from < thing - 1 && lines[n].to > thing + 2;
      const [{ gap }] = p.runs.filter(r => r.gap != null);
      assert.ok(Math.abs(gap - 36) < (inside ? .3 : 1), `${writer}, bar ${k + 1} in line ${n + 1} of ${lines.length}: ${gap}`);
      if (inside) for (const r of p.rows) assert.ok(r.exact, `${writer}: ${r.row.text}`);
      assert.ok(p.breaks);
    });
  }
});

test('known lines break where they are known to; a word longer than the line starts its own and is cut by letters', () => {
  const p = { align: 'justify', runs: [{ ...run, text: words }] }, [one, two, ...rest] = lineTexts(p, 15), at = one.trimEnd().lastIndexOf(' ') + 1;
  const known = [one.slice(0, at), one.slice(at) + two];
  assert.deepEqual(lineTexts({ ...p, known }, 15), [...known, ...rest]);
  // changed text is laid by the rule again, up to the next line that stands whole
  const typed = { align: 'justify', runs: [{ ...run, text: 'No, ' + words }], known: [one.slice(0, at), one.slice(at) + two, ...rest.slice(0, -1)] };
  assert.equal(lineTexts(typed, 15).at(-1), rest.at(-1));
  const long = 'https://www.example.com/' + 'and-so-on-and-on/'.repeat(9).replace(/-/g, '_'), lines = lineTexts({ align: 'justify', runs: [{ ...run, text: `${words.slice(0, 40)} ${long} ${words}` }] }, 15);
  assert.equal(lines[0], words.slice(0, 40) + ' ');
  assert.ok(lines[1].length > 60 && lines[2].length > 60 && `${long} the quick brown`.startsWith(lines[1] + lines[2]), lines.join('|'));
  assert.ok(lines[3].startsWith(`${long.slice(lines[1].length + lines[2].length)} the quick brown`));
});

test('a paragraph the page ends in the middle of is filled to its last line, and its file goes on filling it', () => {
  const p = { align: 'justify', filled: true, runs: [{ ...run, text: words.slice(0, 260).trimEnd() }] }, { lines } = layParagraph(p, column, 'word');
  assert.ok(Math.abs(lines.at(-1).right - lines[0].right) < .2);
  assert.ok(layParagraph({ ...p, filled: false }, column, 'word').lines.at(-1).right < lines[0].right - 5);
  const file = { page: { width: 12240, height: 15840, left: 1440, right: 1440, top: 1440, bottom: 360 }, paragraphs: [{ align: 'justify', filled: true, runs: [{ ...run, size: 12, text: 'and so on' }] }] };
  assert.match(Buffer.from(docx(file)).toString('latin1'), /and so on<\/w:t><\/w:r>.*<w:br\/>/s);
});
