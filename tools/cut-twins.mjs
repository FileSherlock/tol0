// Which open slivers of a letter in one font look like exactly one other
// character of another font? This is where readCuts (engine/cuts.js) could name
// a wrong letter: the hidden text is not in the line's font, and chance agrees.
//
// Every character of every set within 5 px of the line's size, at every quarter
// pixel, is cut at every column and row, and looked up among the same cuts of
// the line's own set. All bytes have to agree. The table counts by independent
// pixels, those that differ from the pixel above and from the one before. PROOF
// in cuts.js is the first number that no wrong letter reaches.
//
//   node tools/cut-twins.mjs times16 [--foes fonts,raised,gray] [--out <folder>]
//   node tools/cut-twins.mjs times16+timesbd16        a line that mixes two sets
//
// `raised` moves the set's own letters by one or two rows, `gray` draws them
// lighter. --out writes what cut-foes.mjs --mined paints on pages. Bars that end
// on whole pixels only: a soft edge tells less, and cuts.js counts it as half.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { openLibrary } from './site-read.mjs';

const TELL = 3, typed = c => c >= ' ' && c <= '~';
/** independent pixels of [column, row, byte] cells */
export function tellsOf(cells) {
  const m = new Map(cells.map(p => [p[0] * 1000 + p[1], p[2]])), at = (c, r) => m.get(c * 1000 + r) ?? 255;
  return cells.filter(([c, r, v]) => Math.abs(v - at(c, r - 1)) > TELL && Math.abs(v - at(c - 1, r)) > TELL).length;
}
const cellsOf = (g, dy = 0, ink = 0) => {
  const out = [];
  for (let k = 0; k < g.inkC.length; k++) { let v = g.inkB[k]; if (ink) { const a = g.alpha[g.inkR[k] * g.w + g.inkC[k]], e = a + (a >> 7); v = (255 * (256 - e) + ink * e) >> 8; } if (v < 255) out.push([g.inkC[k], g.dy + g.inkR[k] + dy, v]); }
  return out.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
};
/** every cut of a letter: [name, open cells]. start/end n: its first or last n columns. tops/feet r: the rows above r, or from r on */
export function* cutsOf(px) {
  if (!px.length) return;
  const c0 = px[0][0], c1 = px.at(-1)[0], part = f => { const o = px.filter(f); return o.length && o.length < px.length ? o : null; };
  for (let n = 1; n <= c1 - c0; n++) for (const [name, f] of [['start', p => p[0] < c0 + n], ['end', p => p[0] > c1 - n]]) { const o = part(f); if (o) yield [name + n, o]; }
  for (let r = -12; r <= 4; r++) for (const [name, f] of [['tops', p => p[1] < r], ['feet', p => p[1] >= r]]) { const o = part(f); if (o) yield [name + r, o]; }
}
const keyOf = (cut, o) => { const c0 = Math.min(...o.map(p => p[0])); return cut + ' ' + o.map(p => `${p[0] - c0},${p[1]},${p[2]}`).join(' '); };

/** → { table: independent pixels → { all, right, wrong }, wrong: the cases } */
export function twins(library, own, foes = ['fonts']) {
  const index = new Map(), size = library.setOf(own[0]).sizePx, others = [], table = {}, wrong = [];
  for (const n of own) for (const g of library.setOf(n).byPhy.get(0)) for (const [cut, o] of cutsOf(cellsOf(g))) { const k = keyOf(cut, o); if (!index.has(k)) index.set(k, new Set()); index.get(k).add(g.ch); }
  if (foes.includes('fonts')) for (const n of library.bundle.dir.keys()) if (!own.includes(n) && Math.abs(library.setOf(n).sizePx - size) <= 5 && !/^bullet|sym|_page/.test(n)) others.push([n, 0, 0]);
  if (foes.includes('raised')) for (const dy of [-2, -1, 1, 2]) for (const n of own) others.push([n, dy, 0]);
  if (foes.includes('gray')) for (const ink of [30, 60, 90, 120, 150]) for (const n of own) others.push([n, 0, ink]);
  for (const [n, dy, ink] of others) for (const g of library.setOf(n).byPhy.get(0) ?? []) if (typed(g.ch)) for (const [cut, o] of cutsOf(cellsOf(g, dy, ink))) {
    const i = tellsOf(o), h = table[i] ??= { all: 0, right: 0, wrong: 0 }, q = index.get(keyOf(cut, o)); h.all++;
    if (q?.size !== 1) continue;
    if (q.has(g.ch)) h.right++; else { h.wrong++; wrong.push({ i, k: o.length, F: n + (dy ? `^${dy}` : '') + (ink ? `~${ink}` : ''), ch: g.ch, cut, as: [...q][0], phx: g.phx }); }
  }
  return { table, wrong };
}

function main(argv) {
  const o = { foes: ['fonts'] };
  for (let i = 0; i < argv.length; i++) if (argv[i] === '--foes') o.foes = argv[++i].split(','); else if (argv[i] === '--out') o.out = resolve(argv[++i]); else if (!o.own && argv[i][0] !== '-') o.own = argv[i].split('+'); else throw new Error(`unknown argument ${argv[i]}`);
  if (!o.own) throw new Error('name the set of the line, as times16');
  const { table, wrong } = twins(openLibrary(), o.own, o.foes);
  console.log('independent pixels | slivers | one character fits, the right one | the wrong one');
  for (const [i, h] of Object.entries(table)) if (h.wrong || h.right) console.log(`${i.padStart(18)} | ${h.all} | ${h.right} | ${h.wrong}`);
  for (const l of wrong.sort((a, b) => b.i - a.i || b.k - a.k).slice(0, 10)) console.log(`${l.ch} of ${l.F}, ${l.cut}, reads ${l.as}: ${l.k} pixels, ${l.i} independent`);
  if (o.out) { mkdirSync(o.out, { recursive: true }); writeFileSync(join(o.out, o.own.join('+') + '.json'), JSON.stringify(wrong.filter(l => l.k >= 3))); }
}
if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) main(process.argv.slice(2));
