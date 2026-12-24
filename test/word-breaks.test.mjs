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
import { countRuns, designWidth, kernedIn, layParagraph, placeUnits, projector } from '../engine/word-line.mjs';
import { dressed, facesFrom, lineEnds, recoverDocument, toDocx, tryBar } from '../engine/word-source.mjs';
import { recount } from '../engine/word-rows.mjs';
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
// (read once for all who ask it)
let read = null;
const kerned = () => (read ??= recoverDocument(pages(), { faces }));

test('a kerned document with ligatures and centimetre margins comes back with its look, its margins and its line breaks', () => {
  const plain = recoverDocument(pages());
  assert.ok(!(plain.share >= .9), 'without the font\'s pairs its lines do not come back');
  const d = kerned();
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
  const d = kerned(), list = d.pages.flatMap(p => p.paragraphs), wide = (t, run) => [...t].reduce((s, c) => s + designWidth(c, run) * run.sizePt, 0), blanks = t => ' '.repeat(t.length);
  const every = [...new Set(list.flatMap(p => p.rows.flatMap(r => r.row.text.match(/[A-Za-z]{3,}/g) ?? [])))], n = { end: 0, start: 0, middle: 0 };
  let tried = 0, wrong = 0;
  for (const p of list.filter(q => q.align === 'justify')) for (const [i, r] of p.rows.slice(0, -1).entries()) {
    const { row } = r, words = [...row.text.trimEnd().matchAll(/\S+/g)], ends = lineEnds(list, p, i, d.margins.left);
    for (const [at, w] of [['end', words.at(-1)], ['start', words[0]], ['middle', words[words.length >> 1]]]) {
      const text = w[0], inside = g => g.i >= w.index && g.i < w.index + text.length, hidden = row.glyphs.filter(inside), rest = row.glyphs.filter(g => !inside(g)), { run } = hidden[0];
      if (!/^[A-Za-z]{3,}$/.test(text) || (at === 'end' && !ends.edge) || (at === 'start' && (!i || ends.start == null))) continue;
      const lead = at === 'start' ? '' : blanks(/ *$/.exec(row.text.slice(0, w.index))[0]), trail = at === 'end' ? '' : blanks(/^ */.exec(row.text.slice(w.index + text.length))[0]);
      const others = every.filter(t => t !== text && Math.abs(wide(t, run) - wide(text, run)) < 10).slice(0, 5), bars = [[hidden[0].x - .75, hidden.at(-1).x + 7]];
      const got = tryBar({ ...row, glyphs: rest, bars }, rest.filter(g => g.i < w.index).length, [text, ...others].map(t => lead + t + trail), d, { run, right: p.right, start: at === 'start' ? ends.start : null, to: ends.to, blanks: r.blanks, counted: r.counted }), fits = off => off != null && Math.abs(off) <= got.slack + .04;
      if (!got?.offs) continue;
      assert.ok(fits(got.offs[0]), `${at}: ${text} in "${row.text}", off ${got.offs[0]}`);
      n[at]++;
      tried += others.length;
      wrong += got.offs.slice(1).filter(fits).length;
    }
  }
  // (Word cuts its text every 256 characters, the hidden ones counted: with that known nearly every line can be asked.
  // One at a line's start has room for .01 pt only: three wide letters, .093 pt off where .101 is the most.
  // Steps of .02 pt pass over it)
  assert.ok(n.end >= 17 && n.start >= 23 && n.middle >= 19, JSON.stringify(n));
  assert.ok(wrong <= .04 * tried, `${wrong} of ${tried} others`);
});

// ── the same, laid by the engine ──

const words = 'the quick brown fox jumps over a lazy dog, and every good boy does fine while nobody minds the small print of an old contract; it was signed on Monday. '.repeat(3).trim(), run = { family: 'Times New Roman', sizePt: 12 };
const column = { origin: 72, width: 468 }, textOf = p => p.runs.map(r => r.text).join('');
// lines of a paragraph as a page shows them: letters, and gaps counted in blanks
// (off: by how much a line starts beside its place; a filled one ends at the edge all the same)
function shown(list, { writer, mode, column: at = column, gap = 12, faces: own = null, off = () => 0 }) {
  const rows = [];
  let y = 84;
  for (const p of list) {
    const { status, lines, reason } = layParagraph(p, { ...at, mode }, writer), text = textOf(p), gapAt = p.runs.flatMap(r => [...r.text].map(() => r.gap ?? null));
    assert.equal(status, 'predicted', reason);
    for (const l of lines) {
      const row = { y: Math.round(y / .75) * .75, text: '', glyphs: [], bars: [] };
      let end = null;
      const beside = off(rows.length), blanks = [...text.slice(l.from, l.to).trimEnd()].filter(c => c === ' ').length;
      for (let i = l.from; i < l.to; i++) {
        const x = l.pens[i - l.from];
        if (gapAt[i] != null) { row.bars.push([Math.round((x - .75) / .75) * .75, Math.round((x + gapAt[i] + .75) / .75) * .75]); continue; }
        if (/\s/.test(text[i])) continue;
        if (end != null && x - end > .5) row.text += ' '.repeat(Math.max(1, Math.round((x - end) / 3)));
        row.glyphs.push({ c: text[i], i: row.text.length, x: seen(x + beside * (l.wrapped ? 1 - [...text.slice(l.from, i)].filter(c => c === ' ').length / blanks : 1)), run: own ?? run });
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
  const d = recoverDocument(shown(list, { writer: 'word', mode: 15 })), [first] = d.pages[0].paragraphs;
  assert.deepEqual(first.rows.map(r => !!r.hard), by.map((_, k) => k === ended));
  assert.ok(first.breaks);
  // and it is a break in the file, not a letter Word does not know
  const xml = Buffer.from(docx(toDocx(d.pages))).toString('utf8');
  assert.equal(xml.split('<w:br/>').length, 2);
  assert.ok(!xml.includes('\u2028'));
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

// a word of a recovered line under a black, the line asked with it and with others
const LIKE = ['the', 'over', 'lazy', 'every', 'good', 'boy', 'does', 'fine', 'while', 'nobody', 'minds', 'small', 'print', 'contract', 'signed', 'quick', 'brown', 'jumps'];
// (keep: so many of its last letters stay)
function hide(d, p, i, at, { from = -1.5, to = 1.5, counted = true, keep = 0 } = {}) {
  const r = p.rows[i], { row } = r, words = [...row.text.trimEnd().matchAll(/\S+/g)], full = words.at(at), w = Object.assign([full[0].slice(0, full[0].length - keep)], { index: full.index }), inside = g => g.i >= w.index && g.i < w.index + w[0].length, under = row.glyphs.filter(inside), rest = row.glyphs.filter(g => !inside(g)), { run: face } = under[0];
  const lead = rest.some(g => g.i < w.index) ? ' ' : '', trail = !keep && rest.some(g => g.i > w.index) ? ' ' : '';
  // (the paragraph as it is with the bar: a line that opens with one says where the black begins)
  const own = { ...p, rows: p.rows.with(i, { ...r, barStart: lead ? null : under[0].x + from }) }, list = d.pages.flatMap(q => q.paragraphs).map(q => (q === p ? own : q)), ends = lineEnds(list, own, i, d.margins.left), last = under.at(-1), end = last.x + (designWidth(last.c, face) || designWidth(last.c, dressed({ glyphs: [{ run: face }] }, null, faces).glyphs[0].run)) * face.sizePt;
  const got = tryBar({ ...row, glyphs: rest, bars: [[under[0].x + from, end + to]] }, rest.filter(g => g.i < w.index).length, [w[0], ...LIKE.filter(t => t !== w[0])].map(t => lead + t + trail), d, { run: face, right: p.right, start: lead ? null : ends.start, to: ends.to, blanks: r.blanks, counted: counted ? r.counted : null });
  return { got, ends, fits: got?.offs ? got.offs.map(o => o != null && Math.abs(o) <= got.slack + .04) : null };
}

test('a hidden text is measured between two places: a side that nothing holds gets no answer, and is named', () => {
  const texts = [0, 1, 2, 3].map(k => ({ align: 'justify', runs: [{ ...run, text: words.slice(17 * k) + ' ' + words.slice(0, 40 + 23 * k) + '.' }] })), ragged = { runs: [{ ...run, text: words }] }, tabbed = { left: 54, first: -54, align: 'justify', runs: [{ ...run, text: 'Name:\t' + words }] };
  for (const writer of ['word', 'exact']) {
    const d = recoverDocument(shown([...texts, ragged, tabbed, tabbed, tabbed], { writer, mode: 14 })), list = d.pages[0].paragraphs, [p] = list, left = list.find(q => q.align === 'left'), named = list.at(-1);
    assert.equal(d.writer, writer);
    // letters and the edge, the line's start and letters, letters on both sides
    for (const at of [-1, 0, 6]) { const { fits } = hide(d, p, 1, at); assert.ok(fits?.[0], `${writer}: word ${at}`); assert.ok(fits.filter(Boolean).length < 4); }
    // the black ends before the edge, or begins behind the line's start: the line ended or began elsewhere
    assert.deepEqual(hide(d, p, 1, -1, { to: -6 }).got, { why: 'short' });
    { const { ends, got } = hide(d, p, 1, 0, { from: 6 }); assert.equal(ends.start, null); assert.equal(got, null); }
    // a paragraph's last line and a ragged one have no edge to end at
    assert.equal(hide(d, p, p.rows.length - 1, -1).ends.edge, false);
    assert.equal(hide(d, left, 1, -1).ends.edge, false);
    // what stands behind a tab stands at its stop, however long the text before it: a label under the black, and one with more room behind it than a blank
    const label = hide(d, named, 0, 0);
    assert.deepEqual(label.got, { why: 'tab', side: 'right' }, `${writer}: ${JSON.stringify(label.got)}`);
    assert.deepEqual(hide(d, p, 1, 6, { to: -14 }).got, { why: 'tab', side: 'right' });
    assert.deepEqual(hide(d, p, 1, 6, { from: 14 }).got, { why: 'tab', side: 'left' });
    // but its colon left in sight holds it, and what stands behind the tab is not asked
    { const { got, fits } = hide(d, named, 0, 0, { keep: 1, to: .5 }); assert.ok(fits?.[0], `${writer}: ${JSON.stringify(got)}`); assert.ok(fits.filter(Boolean).length < 4); }
  }
});

// a justified line by itself, one word of it under a black: what may stand there
// (wrong: the edge the engine is told is so many points off; move: the letters behind the black stand so far off;
// dark: the black ends so much before the word does)
function* hidden(width, { wrong = 0, dark = 0, move = 0, writer = 'word', mode = 14 } = {}) {
  const at = { origin: 72, width }, { lines } = layParagraph({ align: 'justify', runs: [{ ...run, text: words }] }, { ...at, mode }, writer);
  for (const line of lines.slice(0, -1)) {
    const t = words.slice(line.from, line.to).trimEnd();
    for (const { 0: word, index: from } of t.matchAll(/[a-z]{4,}/g)) {
      const to = from + word.length;
      if (!from || to >= t.length || t[to] !== ' ' || t[from - 1] !== ' ') continue;
      const glyphs = [...t].flatMap((c, i) => (c === ' ' || (i >= from && i < to) ? [] : [{ c, i, x: seen(line.pens[i] + (i >= to ? move : 0)), run }]));
      const ask = (texts, only = () => true) => { const own = glyphs.filter(only); return tryBar({ text: t.slice(0, from) + ' '.repeat(word.length) + t.slice(to), glyphs: own, bars: [[line.pens[from] - .3 + dark, line.pens[to] + .3 - dark]] }, own.findIndex(g => g.i > from), texts.map(w => ` ${w} `), { writer, margins: { left: 72, edge: 72 + width + wrong, mode } }, { run, justified: true }); };
      yield { word, ask, t, from, to, blank: line.pens[to + 1] - line.pens[to] };
    }
  }
}
test('no text proves its own line: what is said of one does not depend on which others are asked', () => {
  let asked = 0, laid = 0;
  for (const width of [440, 453, 467]) for (const { word, ask } of hidden(width)) {
    const others = LIKE.filter(w => w !== word), all = ask([word, ...others]), without = ask(others), alone = ask([word]);
    asked++;
    assert.deepEqual([!!without?.offs, !!alone?.offs], [!!all?.offs, !!all?.offs], `${word}, ${width}`);
    if (!all?.offs) continue;
    laid++;
    assert.ok(Math.abs(all.offs[0]) <= all.slack, word);
    assert.equal(alone.offs[0], all.offs[0]);
    assert.deepEqual(without.offs, all.offs.slice(1));
  }
  assert.ok(asked > 40 && laid >= .95 * asked, `${laid} of ${asked}`);
});

test('whether a line has room for a text is calculated: right lines are asked, lines whose letters or edge are a little off are not', () => {
  // (a quarter of a point is what a blank more in the text can look like: some lines pass with it)
  for (const [writer, mode] of [['word', 14], ['word-printed', 15], ['classic-printed', 14], ['classic-distiller', 14], ['exact', 14]]) {
    const count = how => { let asked = 0, laid = 0, right = 0; for (const width of [440, 453, 467]) for (const { word, ask } of hidden(width, { writer, mode, ...how })) { const got = ask([word]); asked++; if (got?.offs) { laid++; right += Math.abs(got.offs[0]) <= got.slack; } } return { asked, laid, right }; };
    const { asked, laid, right } = count({});
    assert.ok(asked > 100 && laid >= .9 * asked && right === laid, `${writer}: ${laid} of ${asked}, ${right} right`);
    for (const [how, most] of [[{ move: .24 }, .3], [{ move: -.4 }, .12], [{ wrong: .6 }, .12], [{ wrong: 1.5 }, .12]]) { const n = count(how); assert.ok(n.laid <= most * n.asked, `${writer}, ${JSON.stringify(how)}: ${n.laid} of ${n.asked}`); }
  }
});

test('a justified line\'s wide blanks are no tab, also where its edge is not known; a gap wider than they are is one', () => {
  let widest = 0, asked = 0;
  for (const wrong of [0, 3, 12]) for (const { word, ask, blank, t, from, to } of hidden(150, { wrong })) {
    const got = ask([word]);
    assert.ok(!got?.why, `${word}, blank ${blank}, edge ${wrong} off: ${JSON.stringify(got)}`);
    widest = Math.max(widest, blank);
    asked++;
    // with no blank in sight nothing says how wide one is here
    const near = g => g.i >= t.lastIndexOf(' ', from - 2) + 1 && g.i < (t.indexOf(' ', to + 1) + 1 || Infinity);
    assert.ok(!ask([word], near)?.why, word);
  }
  assert.ok(asked > 20 && widest > 8, `${asked}, ${widest}`);
  let tabs = 0;
  for (const { word, ask, t, from, to } of hidden(467, { dark: 14 })) if (word.length > 4) { tabs++; assert.deepEqual(ask([word]), { why: 'tab', side: 'both' }, `${word} in ${t.slice(from - 9, to + 9)}`); }
  assert.ok(tabs > 4);
});

test('a kerned line, too, is asked whether any text at all leaves its letters in place', () => {
  const d = kerned(), p = d.pages.flatMap(q => q.paragraphs)[9], at = p.rows[1].row.text.trimEnd().split(/ +/).indexOf('this\u2014she'), { got, fits } = hide(d, p, 1, at);
  assert.ok(at > 0 && fits?.[0], JSON.stringify(got));
  assert.ok(fits.filter(Boolean).length < 3);
});

test('before mode 15 nothing is kerned with a hyphen or a dash, on the page as under a bar', () => {
  const list = { 'r|-': -.02001953125, '\u2019|s': -.05517578125, ' |V': -.01806640625, 'V|a': -.11083984375, 'r|g': -.01806640625, ' |W': -.01806640625, 'W|e': -.080078125, 'r|\u2019': .037109375 }, kern = (a, b) => list[`${a}|${b}`] ?? 0;
  // a line of made-up words as Word 365 laid it in mode 14, and where its PDF has the letters
  const text = 'those war-always Kyoto Kyoto\u2019s with. Vargas other but (so our) and/or of Wendell Parker\u2019s on', own = { ...run, kern, ligature: () => null };
  const word = [70.824,74.16,80.16,86.16,90.828,100.332,108.996,114.252,118.22,122.3,127.58,130.916,139.58,144.86,150.86,159.728,168.392,174.392,180.392,183.728,194.024,202.688,208.688,214.688,218.024,224.024,227.384,236.252,244.916,248.252,251.588,257.588,264.56,271.88,277.16,280.88,286.88,292.16,301.028,307.028,310.364,316.364,321.692,329.816,335.816,341.816,349.364,353.36,358.028,368.192,374.192,380.192,384.188,392.3,397.58,403.58,409.58,412.916,418.916,427.208,433.208,441.116,451.436,456.716,462.716,468.824,474.104,477.44,485,491.708,496.988,500.984,506.984,512.228,516.656,520.016,528.884,534.884];
  const off = mode => { const { lines } = layParagraph({ align: 'justify', known: [text + ' '], runs: [{ ...own, text: text + ' and so on' }] }, { origin: 70.85, width: 541.15 - 70.85, mode }, 'word'); return Math.max(...[...text].flatMap((c, i) => (c === ' ' ? [] : [lines[0].pens[i]])).map((v, k) => Math.abs(v - word[k]))); };
  assert.equal(word.length, solid(text).length);
  assert.ok(off(14) < .0006, `mode 14: ${off(14)}`);
  assert.ok(off(15) > .1, `mode 15: ${off(15)}`);
  const marks = '-\u2013\u2014';
  for (const mark of marks) { assert.equal(kernedIn(14, () => -.02)('r', mark), 0); assert.equal(kernedIn(14, () => -.02)(mark, 'T'), 0); assert.equal(kernedIn(15, () => -.02)('r', mark), -.02); }
  for (const mark of './\u2019 v') assert.equal(kernedIn(14, () => -.02)('r', mark), -.02);
  // a page of such lines is read by the same rule, and a word hidden in them asked by it
  const pairs = { ...list, 'n|-': -.03, '-|o': -.04, 'o|v': -.04, 'a|z': -.05, 'b|o': -.04, 's|m': -.05, 'c|k': -.04, 'a|t': -.03, 'n|d': -.03 }, tables = { 'Times New Roman||': { kern: pairs, openKern: pairs, ligatures: {} } }, look = facesFrom(tables), hyphened = 'the quick brown fox jumps over a lazy dog, and every good boy does fine while nobody minds the small print of an old contract; Wendell signed it for the other-old lawyer-on Monday, and that was all. '.repeat(3).trim();
  const texts = [0, 4, 9].map(k => ({ align: 'justify', runs: [{ ...run, kern: (a, b) => pairs[`${a}|${b}`] ?? 0, ligature: () => null, text: hyphened.slice(k) }] }));
  const d = recoverDocument(shown(texts, { writer: 'word', mode: 14 }), { faces: look }), all = d.pages[0].paragraphs, rows = all.flatMap(p => p.rows);
  assert.deepEqual([d.writer, d.margins.mode, !!d.margins.look?.kern], ['word', 14, true]);
  assert.equal(rows.filter(r => r.exact).length, rows.length);
  // (and one with a hyphen by itself, with no new piece of text made up to explain it)
  { const own = rows.filter(r => /-/.test(r.row.text)); assert.ok(own.length > 4 && own.every(r => r.found.exact && !r.found.edits), own.filter(r => !r.found.exact || r.found.edits).map(r => r.row.text).join('|')); }
  let asked = 0, right = 0;
  for (const p of all) for (let i = 1; i < p.rows.length - 1; i++) for (const at of [2, 5, 8]) { if (!/-/.test(p.rows[i].row.text) || !/^[a-z]{3,}$/.test(p.rows[i].row.text.trim().split(/ +/)[at] ?? '')) continue; asked++; right += !!hide({ ...d, faces: look }, p, i, at).fits?.[0]; }
  assert.ok(asked >= 8 && right >= .9 * asked, `${right} of ${asked}`);
});

test('Word cuts by the count of its letters, the hidden ones included: lines with a cut are asked with it', () => {
  // three paragraphs of 1,400 characters: every third line or so has a cut in it
  const long = (words + ' ').repeat(4).slice(0, 1400), d = recoverDocument(shown([0, 10, 26].map(k => ({ align: 'justify', runs: [{ ...run, text: long.slice(k) }] })), { writer: 'word', mode: 15 })), list = d.pages[0].paragraphs;
  let asked = 0, known = 0, without = 0;
  for (const p of list) for (let i = 1; i < p.rows.length - 1; i++) for (const at of [3, 9]) {
    asked++;
    const a = hide(d, p, i, at), b = hide(d, p, i, at, { counted: false });
    if (a.fits) { known++; assert.ok(a.fits[0], `line ${i + 1}, word ${at + 1}: ${a.got.offs[0]}`); }
    without += !!b.fits;
  }
  assert.ok(known >= .95 * asked, `${known} of ${asked}`);
  assert.ok(without <= .85 * asked, `without the count ${without}`);
});

test('the count starts anew behind a line break made by hand and behind a number of Word\'s own', () => {
  const x = n => 'x'.repeat(n), of = (text, how) => countRuns([...text].map(c => ({ c, run, tab: c === '\t', ends: c === '\u2028' })), 15, how), cuts = (text, numbered = 0) => of(text, { numbered }).flatMap((g, i) => (g.block || (g.count && g.count % 256 === 0) ? [i] : []));
  // where Word's own files have them (recto-eval, probes/word/BREAKS.md)
  assert.deepEqual(cuts(x(61) + '\u2028' + x(640)), [318, 512]);
  assert.deepEqual(cuts(x(150) + '\u2028' + x(640)), [407, 512, 768]);
  assert.deepEqual(cuts('1.\t' + x(700), 3), [259, 515]);
  assert.deepEqual(cuts('1.\t' + x(700)), [258, 512]);
  // and a line by itself is counted as in its paragraph
  const text = x(150) + '\u2028' + x(640), all = of(text);
  for (const at of [40, 151, 300, 511, 512, 700]) of(text.slice(at), { at, from: at - all[at].count }).forEach((g, k) => assert.deepEqual([g.count, g.block], [all[at + k].count, all[at + k].block], `${at} + ${k}`));
});

test('typed numbers are told from Word\'s own by where the text behind them is cut, and the file cuts there too', () => {
  const long = (words + ' ').repeat(3), own = [3, 0, 3, 0], d = recoverDocument(shown(own.map((numbered, k) => ({ left: 36, first: -36, align: 'justify', numbered, runs: [{ ...run, text: `${k + 1}.\t${long.slice([0, 10, 26, 4][k], 560)}` }] })), { writer: 'word', mode: 15 })), list = d.pages[0].paragraphs;
  assert.deepEqual(list.map(p => p.numbered ?? 0), own);
  for (const p of list) for (const r of p.rows) assert.ok(r.exact, r.row.text);
  // (there every number is a typed one, so a new piece starts Word's count behind it, and at every 512th letter from there)
  assert.deepEqual(toDocx(d.pages[0]).paragraphs.map(p => p.runs.map(r => r.text.length).slice(0, -1)), [[3, 512], [], [3, 512], []]);
});

test('a bar that opens a line: the line before may have been ended by hand, and then the count starts there', () => {
  // the page with the first word of the third line under a black, once behind a break made by hand and once in running text
  // (one where the letters behind the 256th show which of the two it was)
  const long = (words + ' ').repeat(3), text = long.slice(4), of = at => [0, 10, 26, 43].map((k, i) => ({ align: 'justify', runs: [{ ...run, text: i ? long.slice(k, 700) : at ? text.slice(0, at) + '\u2028' + text.slice(at + 1, 640) : text.slice(0, 640) }] }));
  for (const at of [163, 0]) {
    const [page] = shown(of(at), { writer: 'word', mode: 15 }), row = page.rows[2], [w] = row.text.match(/\S+/), under = row.glyphs.filter(g => g.i < w.length), last = under.at(-1), bars = [[under[0].x - 1, last.x + designWidth(last.c, run) * 12 + 1]];
    page.rows[2] = { ...row, bars, glyphs: row.glyphs.slice(w.length) };
    const d = recoverDocument([page]), [p] = d.pages[0].paragraphs, r = p.rows[2], ends = lineEnds(d.pages[0].paragraphs, p, 2, d.margins.left);
    assert.ok(p.rows.length > 5, 'the line is one of the paragraph');
    const got = tryBar(page.rows[2], 0, [w, ...LIKE].map(t => t + ' '), d, { run, right: p.right, start: ends.start, to: ends.to, blanks: r.blanks, counted: r.counted });
    assert.ok(got?.offs && Math.abs(got.offs[0]) <= got.slack + .04, `${at ? 'behind a break' : 'in running text'}: ${JSON.stringify(got)}, counted ${JSON.stringify(r.counted)}`);
  }
});

test('without a grid lines start a little apart, and say themselves where, and where they end', () => {
  // as converters write them: up to a twentieth of a point off
  const off = k => [0, .035, -.03, .02, -.04][k % 5], texts = [0, 1, 2, 3].map(k => ({ align: 'justify', runs: [{ ...run, text: words.slice(17 * k) + ' ' + words.slice(0, 40 + 23 * k) + '.' }] }));
  const d = recoverDocument(shown(texts, { writer: 'exact', mode: 14, off })), list = d.pages[0].paragraphs, rows = list.flatMap(p => p.rows);
  assert.equal(d.writer, 'exact');
  assert.ok(rows.filter(r => r.exact).length >= .95 * rows.length, `${rows.filter(r => r.exact).length} of ${rows.length}`);
  let asked = 0, right = 0;
  for (const p of list) for (let i = 1; i < p.rows.length - 1; i++) for (const at of [-1, 0, 5]) { const { fits } = hide(d, p, i, at); asked++; right += !!fits?.[0]; }
  assert.ok(right >= .95 * asked, `${right} of ${asked}`);
});

test('a face the tables do not have is asked by the widths its font brings', () => {
  // (the fixture has the letters its own words need: no q, x or z)
  const face = { family: 'Georgia', sizePt: 11 }, dress = r => dressed({ glyphs: [{ run: r }] }, null, faces).glyphs[0].run, plainer = 'every good boy does fine while nobody minds the small print of an old contract; it was signed on Monday, and the brown dog ran over the hill. '.repeat(3).trim();
  const texts = [0, 6, 11].map(k => ({ align: 'justify', runs: [{ ...dress(face), text: plainer.slice(k) }] }));
  const d = recoverDocument(shown(texts, { writer: 'word', mode: 15, faces: face }), { faces }), [p] = d.pages[0].paragraphs;
  assert.equal(d.writer, 'word');
  // (the row as the page has it: its runs know nothing of widths)
  const bare = { ...d, faces, pages: d.pages }, r = p.rows[1], plain = { ...r, row: { ...r.row, glyphs: r.row.glyphs.map(g => ({ ...g, run: face })) } }, { fits } = hide(bare, { ...p, rows: p.rows.map(q => (q === r ? plain : q)) }, 1, 5);
  assert.ok(fits?.[0], 'the hidden word fits');
});

test('a line stretched to twice its blanks has one between its words, not two', () => {
  const wide = c => designWidth(c, run) * 12, text = 'lazy dog and every good boy does fine', row = { text: '', glyphs: [], bars: [] };
  let x = 72;
  // as a grid of 300 dots shows it: the gaps are not all alike, and one stands out
  [...text].forEach((c, i) => { if (c === ' ') { row.text += '  '; x += [6, 5.8, 6, 5.6, 6.1, 5.9, 6][[...text.slice(0, i)].filter(q => q === ' ').length % 7]; return; } row.glyphs.push({ c, i: row.text.length, x, run }); row.text += c; x += wide(c); });
  assert.equal(recount(row).text, text);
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
