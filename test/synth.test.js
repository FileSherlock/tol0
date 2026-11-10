// synth.test.js — the synthetic examples (synth/): pages mupdf drew in the
// free faces, with every answer computed as they were drawn. Each is read as
// the gate reads a document — its embedded image decoded (rasterize-mupdf
// pageRecord), its pool's sets at its pool's tolerance, page after page with
// the cross-page carry — and must give its transcript row for row with no □;
// and every mark on it must come out of detectObjects and barShapes as its
// spec says: a bar a box at the bar's own pixels that barShapes calls a bar,
// a logo or a plate or a band a box that it calls no bar, for the reason
// given; and no box anywhere else may be called a bar.
//
// The sets are taken from their committed .npz (assets/fonts/), not from the
// per-machine bundle, so this runs on a fresh clone: npm install, npm test.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { createHash } = require('node:crypto');
const { existsSync, readdirSync, readFileSync } = require('node:fs');
const { join } = require('node:path');
const Engine = require('../engine/ocr-engine.js');

const REPO = join(__dirname, '..');
const OUT = join(REPO, 'synth', 'out');
const NAMES = existsSync(OUT)
  ? readdirSync(OUT).filter(f => f.endsWith('.answer.json')).map(f => f.slice(0, -'.answer.json'.length)).sort() : [];

const meets = (a, b) => a.x0 < b[2] && b[0] < a.x1 && a.y0 < b[3] && b[1] < a.y1;
const fmt = o => `${o.type} [${o.x0}, ${o.y0}, ${o.x1}, ${o.y1}]`;

// every page of an example, read the way blind-read --all reads it
async function readExample(name) {
  const mupdf = await import('mupdf');
  const { pageRecord } = await import('../tools/rasterize-mupdf.mjs');
  const { pageFromRecord, loadSets, pageResult } = await import('../tools/read-core.mjs');
  const { POOLS, SETS } = await import('../tools/glyph-registry.mjs');
  const answer = JSON.parse(readFileSync(join(OUT, `${name}.answer.json`), 'utf8'));
  const bytes = readFileSync(join(OUT, `${name}.pdf`));
  assert.strictEqual(createHash('sha256').update(bytes).digest('hex').slice(0, 16), answer.pdf,
    `${name}.pdf is not the PDF its answer was computed for — run: node synth/build.mjs ${name}`);
  const pool = answer.read.pool ? POOLS[answer.read.pool] : null;
  const glyphs = pool ? pool.glyphs : answer.read.glyphs;
  const tol = answer.read.tol ?? pool?.tol ?? 0;
  const npz = n => {
    const e = SETS.find(([s]) => s === n);
    assert.ok(e, `set ${n} is not in the registry`);
    return join(REPO, 'assets', 'fonts', e[1]);
  };
  const sets = loadSets(glyphs.split(',').map(g => g.split('+').map(npz).join('+')));
  const doc = mupdf.PDFDocument.openDocument(bytes, 'application/pdf');
  const carry = { last: null, picks: new Map() };
  const pages = [];
  try {
    for (let pno = 1; pno <= doc.countPages(); pno++) {
      const rec = pageRecord(doc, pno);
      assert.ok(rec, `${name} p${pno} has no page image`);
      const page = pageFromRecord(rec.mode, rec.w, rec.h, rec.body);
      const { lines, objects } = await Engine.readPage(page, sets, { tol, carry });
      pages.push({ page, objects, verdicts: Engine.barShapes(page, objects), result: pageResult(pno, lines, objects) });
    }
  } finally { doc.destroy?.(); }
  return { answer, pages };
}

// what a mark's spec says, against what the engine made of its pixels
function checkMark(m, objects, verdicts) {
  const hit = objects.map((o, i) => ({ o, v: verdicts[i] })).filter(({ o }) => meets(o, m.rect));
  const boxes = hit.filter(({ o }) => o.type === 'box');
  const what = `${m.kind} [${m.rect.join(', ')}]${m.note ? ` (${m.note})` : ''}`;
  const seen = hit.map(({ o, v }) => `${fmt(o)} ${v ? (v.bar ? 'bar' : v.why) : ''}`).join('; ') || 'nothing';
  switch (m.expect) {
    case 'any': return;
    case 'bar': {
      const same = boxes.find(({ o }) => Math.abs(o.x0 - m.rect[0]) <= 1 && Math.abs(o.y0 - m.rect[1]) <= 1 &&
        Math.abs(o.x1 - m.rect[2]) <= 1 && Math.abs(o.y1 - m.rect[3]) <= 1);
      assert.ok(same, `${what}: no box at the bar's pixels — the engine found ${seen}`);
      assert.ok(same.v?.bar, `${what}: barShapes calls it ${same.v?.why} — ${seen}`);
      return;
    }
    case 'bars': {
      // bars that touch arrive as one run on the rows they share: whatever
      // boxes the engine cut them into must all be bars, and cover the mark
      assert.ok(boxes.length && boxes.every(({ v }) => v?.bar), `${what}: not all bars — ${seen}`);
      let covered = 0;
      for (let y = m.rect[1]; y < m.rect[3]; y++) for (let x = m.rect[0]; x < m.rect[2]; x++)
        if (hit.some(({ o }) => o.type !== 'vrule' && x >= o.x0 && x < o.x1 && y >= o.y0 && y < o.y1)) covered++;
      const area = (m.rect[2] - m.rect[0]) * (m.rect[3] - m.rect[1]);
      assert.ok(covered >= 0.95 * area, `${what}: boxes cover ${covered} of its ${area} px — ${seen}`);
      return;
    }
    case 'rule':
      assert.ok(hit.some(({ o }) => o.type === 'rule'), `${what}: no rule — the engine found ${seen}`);
      assert.ok(!boxes.some(({ v }) => v?.bar), `${what}: called a bar — ${seen}`);
      return;
    case 'none':
      assert.ok(!boxes.some(({ v }) => v?.bar), `${what}: called a bar — ${seen}`);
      return;
    default:
      assert.ok(boxes.length, `${what}: no box — the engine found ${seen}`);
      assert.ok(!boxes.some(({ v }) => v?.bar), `${what}: called a bar, expected ${m.expect} — ${seen}`);
      assert.ok(boxes.some(({ v }) => v?.why === m.expect), `${what}: expected ${m.expect} — ${seen}`);
  }
}

test('synth: the examples are there, each with its PDF, truth and answer', () => {
  assert.ok(NAMES.length > 0, 'no synth/out/*.answer.json — run: node synth/build.mjs');
  for (const n of NAMES) for (const ext of ['pdf', 'truth.txt'])
    assert.ok(existsSync(join(OUT, `${n}.${ext}`)), `synth/out/${n}.${ext} is missing`);
});

// □ is allowed only inside a mark that says it leaves residue (a seal the
// object masks cut into pieces): an unread band must start on its rows, an
// unread cluster in a read line must lie in its columns, on rows it covers
function checkResidue(name, pno, json, marks) {
  const res = marks.filter(m => m.residue);
  for (const l of json.lines) {
    if (l.unread)
      assert.ok(res.some(m => l.top >= m.rect[1] - 1 && l.top < m.rect[3]),
        `${name} p${pno}: unread ink at row ${l.top}, in no mark that leaves residue`);
    for (const c of l.failCols ?? [])
      assert.ok(res.some(m => c >= m.rect[0] - 1 && c <= m.rect[2] && m.rect[1] < l.baseline + 8 && m.rect[3] > l.baseline - 20),
        `${name} p${pno}: □ at column ${c} of the line at ${l.baseline} ("${l.text}"), in no mark that leaves residue`);
  }
}

for (const name of NAMES) {
  test(`synth ${name}: the transcript, row for row, □ only where a mark leaves residue, and every mark judged as its spec says`, async () => {
    const { answer, pages } = await readExample(name);
    const truth = readFileSync(join(OUT, `${name}.truth.txt`), 'utf8').split('\n').slice(0, -1);
    const rows = p => p.result.texts.filter(t => t !== '');           // '' is an unread band, judged below
    assert.deepStrictEqual(pages.flatMap(rows), truth, `${name}: the read is not the truth`);
    for (const [i, p] of pages.entries()) {
      const ap = answer.pages[i];
      assert.deepStrictEqual(rows(p), ap.lines.map(l => l.text), `${name} p${i + 1}: rows`);
      checkResidue(name, i + 1, p.result.json, ap.marks);
      for (const m of ap.marks) checkMark(m, p.objects, p.verdicts);
      // a box called a bar must be one of the page's bars
      const bars = ap.marks.filter(m => ['bar', 'bars', 'any'].includes(m.expect));
      p.objects.forEach((o, k) => {
        if (o.type !== 'box' || !p.verdicts[k]?.bar) return;
        assert.ok(bars.some(m => meets(o, m.rect)), `${name} p${i + 1}: ${fmt(o)} is called a bar, and no bar was drawn there`);
      });
    }
  });
}
