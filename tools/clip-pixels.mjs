// Run node tools/clip-pixels.mjs to see how often a limited font pool misreads
// part of a glyph from another face. The test uses synthetic pages and requires
// Times Regular and Bold in the local bundle. It scores characters independently
// of their positions.
import Blind from '../engine/blindocr.js';
import Render from '../engine/render.js';
import { readBundle } from './glyph-bundle.mjs';
import { setOf } from './lookup/readers.mjs';

const pool = ['times16', 'timesbd16'], { dir } = readBundle();
if (!pool.every(name => dir.has(name))) throw new Error('This benchmark needs times16 and timesbd16 in the glyph bundle.');
const sets = pool.map(setOf);
const cases = [];
let fonts = 0;
for (const [name, entry] of dir) {
  if (entry.sizePx !== 16 || pool.includes(name) || entry.linear) continue;
  const set = setOf(name), glyphs = set.byPhy.get(0) ?? [];
  if (!['n', 'j'].every(ch => glyphs.some(g => g.ch === ch && !g.phx))) continue;
  fonts++;
  for (const g of glyphs) {
    if (!/^[a-zA-Z0-9]$/.test(g.ch)) continue;
    // Open one more column each time. An empty column adds no new case.
    const ink = new Uint16Array(g.w);
    for (const c of g.inkC) ink[c]++;
    for (const left of [true, false]) {
      let shown = 0;
      for (let n = 1; n < g.w; n++) {
        const count = ink[left ? n - 1 : g.w - n];
        if (!count) continue;
        shown += count;
        if (shown > 3) break;
        const cut = 120 + g.dx + (left ? n : g.w - n);
        cases.push({ set, ch: g.ch, pen: 120 + g.phx, x0: left ? cut : 78, x1: left ? 180 : cut, shown });
      }
    }
  }
}

// Flank each bar with known Times text to fix the row and the reader's font.
const labels = [...'Fromthen'].map((ch, i) => ({ ch, pen: [20, 29, 34.25, 42.25, 210, 214.5, 222.5, 229.5][i] }));
const counts = new Map();
for (let i = 0; i < cases.length; i += 39) {
  const page = { w: 300, h: 1240, gray: new Uint8Array(300 * 1240).fill(255) };
  const truth = new Map();
  for (const [j, c] of cases.slice(i, i + 39).entries()) {
    const y = 40 + 30 * j;
    truth.set(y, c);
    Render.paste(page, Render.renderLine(sets[0], labels, y), sets[0]);
    Render.paste(page, Render.renderLine(c.set, [c], y), c.set);
    for (let r = y - 13; r < y + 5; r++) page.gray.fill(0, r * page.w + c.x0, r * page.w + c.x1);
  }
  const { lines } = await Blind.readPage(page, sets, { tol: 0, union: true });
  for (const L of lines) for (const g of L.glyphs) {
    if (g.clip == null) continue;
    const original = truth.get(L.baseline);
    if (!original) throw new Error(`Unexpected clipped glyph on row ${L.baseline}`);
    // A wrong character can match just one of several exposed pixels.
    const row = counts.get(g.visible) ?? { claimed: 0, wrong: 0, flagged: 0, wrongUnflagged: 0, fewerThanShown: 0 };
    const wrong = g.ch !== original.ch;
    row.claimed++;
    if (wrong) row.wrong++;
    if (g.unproven) row.flagged++;
    if (wrong && !g.unproven) row.wrongUnflagged++;
    if (g.visible < original.shown) row.fewerThanShown++;
    counts.set(g.visible, row);
  }
}
console.log(`${fonts} other fonts, ${cases.length} placements, grouped by open pixels matched`);
console.table(Object.fromEntries(counts));
