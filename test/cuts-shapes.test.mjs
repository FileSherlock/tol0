// Bars that are not one clean black rectangle, and pages whose bytes are a little off (engine/cuts.js). Every page is drawn here with free fonts.
import test from 'node:test';
import assert from 'node:assert';
import Cuts from '../engine/cuts.js';
import Engine from '../engine/ocr-engine.js';
import { coverAt, rngOf, under } from '../tools/cut-bench.mjs';
import { draw, freeSet } from '../tools/lookup/cases.mjs';

const ROMAN = 'nimbusrom1024', set = freeSet(ROMAN);
const PROSE = ['The quick brown fox jumps over the lazy dog', 'while five wizards box and judge my vow', 'see page 17 for the list of 2,358 items sold', 'and the minutes of the meeting on Tuesday', 'were sent to everyone who asked for them'];
const same = (g, q) => g.ch === q.ch && Math.abs(g.pen - q.pen) <= 0.5;

/** Every row with a bar over the letters 12 … 20, read again. The letters the bar does not touch are taken as read. → [asked, right and sure, right] */
async function ask({ rows: [y0, y1], bar: more = {}, before = () => {}, after = () => {}, parts = b => [b] }) {
  let all = 0, sure = 0, right = 0;
  for (let n = 0; n < PROSE.length; n++) {
    const { page } = draw(PROSE.map((text, i) => ({ font: ROMAN, text, x: 30, y: 40 + 30 * i })), { w: 560, h: 200 }), y = 40 + 30 * n, lines = (await Engine.readPage(page, [set], { tol: 0 })).lines, L = lines.find(L => L.baseline === y), truth = L.glyphs;
    const bars = parts({ x0: Math.floor(truth[12].pen), x1: Math.floor(truth[21].pen), y0: y + y0, y1: y + y1, ...more });
    before(page, y, bars[0]);
    for (const b of bars) for (let r = Math.floor(b.y0); r < b.y1; r++) for (let c = Math.floor(b.x0); c < b.x1; c++) { const a = coverAt(b, c, r), i = r * page.w + c; if (a) page.gray[i] = under(page.gray[i], a, b.color); }
    after(page); page._det = Engine.detectObjects(page);
    const rec = g => set.byPhy.get(L.phy).find(r => r.ch === g.ch && Math.abs(r.phx - (g.pen - Math.floor(g.pen))) < 1e-6);
    const cells = g => { const r = rec(g); let open = 0; for (let k = 0; k < r.inkC.length; k++) if (!coverAt(bars, Math.floor(g.pen) + r.dx + r.inkC[k], y + r.dy + r.inkR[k])) open++; return { open, hid: r.inkC.length - open }; };
    const kept = lines.map(M => (M === L ? { ...L, glyphs: truth.filter(g => !cells(g).hid) } : M)), got = Cuts.readCuts(page, kept, page._det.objects, { only: bars }).lines.find(M => M.baseline === y).glyphs;
    for (const q of got) if (q.under) assert.ok(q.unproven || truth.some(g => same(g, q)), `row ${n}: ${q.ch} at ${q.pen} was not there`);
    for (const g of truth) { const { open, hid } = cells(g); if (!hid || open < 6) continue; all++; const q = got.find(q => same(g, q)); if (q) { right++; if (!q.unproven) sure++; } }
  }
  assert.ok(all > 15, `only ${all} letters are cut`);
  return { all, sure, right };
}

for (const rows of [[-5, 4], [-13, -4]]) {
  const plain = ask({ rows }), edged = [rows[0] - 0.4, rows[1] + 0.4], edgedBlack = ask({ rows: edged });
  for (const color of [20, 40, 60]) test(`a gray bar (${color}) with soft edges over rows ${rows} is read like a black one`, async () => {
    const black = await edgedBlack, gray = await ask({ rows: edged, bar: { color } });
    assert.ok(gray.sure >= 0.9 * black.sure && gray.right >= 0.9 * gray.all, `${gray.sure} of ${gray.all}, black ${black.sure}`);
  });
  test(`two soft rows above and below a bar over rows ${rows}`, async () => {
    const black = await plain, soft = await ask({ rows: [rows[0] - 1, rows[1] + 1], bar: { fade: 2 } });
    assert.ok(soft.right >= 0.8 * soft.all && soft.sure >= 0.6 * black.sure, `${soft.sure} and ${soft.right} of ${soft.all}, black ${black.sure}`);
  });
  test(`one gray level of noise on a page with a bar over rows ${rows}`, async () => {
    const rnd = rngOf('noise'), noisy = await ask({ rows, after: page => { for (let i = 0; i < page.gray.length; i++) if (rnd() < 0.015) page.gray[i] = Math.min(255, Math.max(0, page.gray[i] + (rnd() < 0.5 ? 1 : -1))); } });
    assert.ok(noisy.right >= 0.6 * noisy.all, `${noisy.right} of ${noisy.all}`);
  });
}

for (const high of [3, 4, 6]) test(`a bar of ${high} rows through the middle of the words`, async () => {
  const thin = await ask({ rows: [-6, high - 6] }); assert.ok(thin.right >= 0.9 * thin.all, `${thin.right} of ${thin.all}`);
});

test('two bars on each other, the lower one longer by a strip of two rows', async () => {
  const steps = await ask({ rows: [-5, 4], parts: b => [{ ...b, y0: b.y0 + 2 }, { ...b, x0: b.x0 + 20, x1: b.x1 - 20 }] }); assert.ok(steps.right >= 0.85 * steps.all, `${steps.right} of ${steps.all}`);
});

test('a small sign over a bar that nothing explains does not stay sure', async () => {
  const { page } = draw([{ font: ROMAN, text: PROSE[0], x: 30, y: 40 }], { w: 560, h: 80 }), L = (await Engine.readPage(page, [set], { tol: 0 })).lines.find(L => L.set), from = Math.floor(L.glyphs[12].pen), to = Math.floor(L.glyphs[21].pen);
  for (let y = 25; y < 44; y++) page.gray.fill(0, y * page.w + from, y * page.w + to);
  const dot = set.byPhy.get(L.phy).find(r => r.ch === '.' && r.phx === 0), x = from + 20; page._det = null; page._det = Engine.detectObjects(page);
  const kept = { ...L, glyphs: [...L.glyphs.filter(g => g.pen + g.adv < from || g.pen > to), { ch: '.', pen: x, adv: dot.adv }].sort((a, b) => a.pen - b.pen) };
  const after = Cuts.readCuts(page, [kept], page._det.objects, { only: [{ x0: from, x1: to, y0: 25, y1: 44 }] }).lines[0].glyphs;
  assert.ok(!after.some(g => g.ch === '.' && g.pen === x && !g.unproven));
});

test('words with a line under them', async () => {
  const line = (page, y, b) => page.gray.fill(0, (y + 2) * page.w + b.x0 - 12, (y + 2) * page.w + b.x1 + 12);
  for (const rows of [[-5, 4], [-13, -4]]) { const r = await ask({ rows, before: line }); assert.ok(r.right >= 0.9 * r.all, `${r.right} of ${r.all}`); }
});

test('a speck on the stretch does not keep the other letters from being read', async () => {
  const at = (page, y, x) => (y - 11) * page.w + x, speck = page => { for (let y = 40; y < 200; y += 30) for (const x of [118, 151]) page.gray[at(page, y, x)] = Math.min(page.gray[at(page, y, x)], 90); };
  const r = await ask({ rows: [-5, 4], after: speck }); assert.ok(r.right >= 0.85 * r.all, `${r.right} of ${r.all}`);
});
