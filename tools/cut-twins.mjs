// Which open slivers of a letter in one font look like exactly one other
// character of another font? This is where readCuts (engine/cuts.js) could name
// a wrong letter: the hidden text is not in the line's font, and chance agrees.
//
// Every character of every set within 5 px of the line's size, at every quarter
// pixel, is cut at every column and row, and looked up among the same cuts of
// the line's own set. All bytes have to agree. The table counts by independent
// pixels, those that differ from the pixel above and from the one before.
//
//   node tools/cut-twins.mjs times16 [--foes fonts,raised,gray] [--out <folder>]
//   node tools/cut-twins.mjs times16+timesbd16        a line that mixes two sets
//   node tools/cut-twins.mjs --all [--workers 12] [--write]
//
// --all asks the same for every set at once, for a bar of any place and size (`worst`): two
// letters look alike if one rectangle covers all cells in which they differ. The smallest such
// rectangle leaves the most open. --write keeps the result in engine/cut-proof.js, from which
// cuts.js takes how many pixels a letter needs. It takes ten minutes on 16 threads, and is due when the library changes.
//
// `raised` moves the set's own letters by one or two rows, `gray` draws them
// lighter. --out writes what cut-foes.mjs --mined paints on pages. Bars that end
// on whole pixels only: a soft edge tells less, and cuts.js counts it as half.
import { fork } from 'node:child_process';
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

// ── any rectangle ──
/** the sets with text letters: signs and icons are no line's font */
export const textSets = library => [...library.bundle.dir.keys()].filter(n => !/^bullet|sym|_page/.test(n) && (library.setOf(n).byPhy.get(0) ?? []).filter(g => /[a-zA-Z]/.test(g.ch)).length > 40);
const TOP = -40, HIGH = 80, LEFT = -30, WIDE = 90, keys = new Map(), numberOf = k => { let v = keys.get(k); if (v === undefined) keys.set(k, v = keys.size); return v; }, forms = new WeakMap();
/** a glyph's rows and columns as numbers, equal for equal ones */
function formOf(g) {
  let f = forms.get(g); if (f) return f;
  const cells = cellsOf(g).map(([c, r, v]) => [c + g.dx, r, v]), rows = new Int32Array(HIGH).fill(-1), first = new Int32Array(HIGH), cols = new Int32Array(WIDE).fill(-1), R = new Map(), C = new Map();
  for (const [c, r, v] of cells) { if (!R.has(r)) R.set(r, []); R.get(r).push([c, v]); if (!C.has(c)) C.set(c, []); C.get(c).push(`${r}:${v}`); }
  for (const [r, l] of R) { first[r - TOP] = l[0][0]; rows[r - TOP] = numberOf('row ' + l.map(([c, v]) => `${c - l[0][0]}:${v}`)); }
  for (const [c, l] of C) cols[c - LEFT] = numberOf('column ' + l);
  const ends = k => cells.reduce(([a, b], p) => [Math.min(a, p[k]), Math.max(b, p[k])], [Infinity, -Infinity]), [x0, x1] = ends(0), [y0, y1] = ends(1);
  forms.set(g, f = { ch: g.ch, cells, rows, first, cols, x0, x1, y0, y1 }); return f;
}
/** Is one of f's four outer rows and columns the same in g? If not, the rectangle in which they differ covers all of f. */
const touch = (f, g, s) => { const row = y => f.rows[y - TOP] === g.rows[y - TOP] && f.first[y - TOP] === g.first[y - TOP] + s, col = x => x - s >= LEFT && x - s < LEFT + WIDE && f.cols[x - LEFT] === g.cols[x - s - LEFT]; return row(f.y0) || row(f.y1) || col(f.x0) || col(f.x1); };
/** the rectangle [x0, x1, y0, y1] in which f and g, moved by s columns, differ, or null */
function differ(f, g, s) {
  let t = Math.min(f.y0, g.y0), b = Math.max(f.y1, g.y1); const same = y => { const i = y - TOP; return f.rows[i] === g.rows[i] && (f.rows[i] < 0 || f.first[i] === g.first[i] + s); };
  while (t <= b && same(t)) t++; if (t > b) return null; while (same(b)) b--;
  const at = (q, x) => (x < LEFT || x >= LEFT + WIDE ? -1 : q.cols[x - LEFT]), eq = x => at(f, x) === at(g, x - s); let l = Math.min(f.x0, g.x0 + s), r = Math.max(f.x1, g.x1 + s); while (eq(l)) l++; while (eq(r)) r--;
  return [l, r, t, b];
}
/** The most independent pixels with which a letter of another set can look like one wrong character of this one, whatever one rectangle hides (`hide`: its first and last column, first and last row) → { most, cases } */
export function worst(library, own, names = textSets(library)) {
  const set = library.setOf(own), G = set.byPhy.get(0).filter(g => g.inkC.length).map(formOf), cases = [];
  for (const n of names) if (n !== own && Math.abs(library.setOf(n).sizePx - set.sizePx) <= 5) for (const o of library.setOf(n).byPhy.get(0) ?? []) {
    if (!typed(o.ch) || !o.inkC.length) continue;
    const f = formOf(o), found = []; for (const g of G) for (let s = f.x0 - g.x1; s <= f.x1 - g.x0; s++) if (touch(f, g, s)) { const d = differ(f, g, s) ?? [0, -1, 0, -1]; if (d[0] > f.x0 || d[1] < f.x1 || d[2] > f.y0 || d[3] < f.y1) found.push([g.ch, d]); }
    const inside = (a, b) => a[1] < a[0] || (a[0] >= b[0] && a[1] <= b[1] && a[2] >= b[2] && a[3] <= b[3]);
    for (const [ch, d] of found) {
      if (ch === f.ch || d[1] < d[0]) continue;
      const open = f.cells.filter(([c, r]) => c < d[0] || c > d[1] || r < d[2] || r > d[3]), i = open.length < 3 ? 0 : tellsOf(open);
      if (i && !found.some(([q, e]) => q !== ch && inside(e, d))) cases.push({ i, k: open.length, F: n, ch: f.ch, as: ch, phx: o.phx, hide: d });      // no other character has these pixels
    }
  }
  cases.sort((a, b) => b.i - a.i || b.k - a.k); return { most: cases[0]?.i ?? 0, cases };
}

async function all(o) {
  const names = textSets(openLibrary()), most = {}, todo = [...names]; let done = 0;
  await Promise.all(Array.from({ length: o.workers }, () => new Promise((res, rej) => {
    const kid = fork(import.meta.filename, ['--worker'], { execArgv: ['--max-old-space-size=1200'] }), give = () => { const n = todo.shift(); if (n) kid.send(n); else { kid.disconnect(); res(); } };
    kid.on('message', m => { if (m.own) { most[m.own] = m.most; if (m.most > 4) console.log(`${m.own}: ${m.most}, ${m.cases.map(c => `${c.ch} of ${c.F} as ${c.as}`).join(', ')}`); if (++done % 20 === 0) console.error(`${done} of ${names.length}`); } give(); });
    kid.on('exit', c => { if (c) rej(new Error(`a worker ended (${c})`)); });
  })));
  if (o.write) writeFileSync(resolve(import.meta.dirname, '../engine/cut-proof.js'), proofFile(most));
  return most;
}
/** engine/cut-proof.js for these numbers */
export function proofFile(most) {
  const by = {}; for (const n of Object.keys(most).sort()) (by[Math.max(5, most[n] + 1)] ??= []).push(n);
  return `// How many independent pixels a cut letter needs before cuts.js calls it certain, by glyph set.
// Made by \`node tools/cut-twins.mjs --all --write\`: one more than any letter of another font in
// the library shows that looks like a wrong one, whatever one bar hides, and at least five.
// A set that was not compared needs the most.
(function (root) {
  'use strict';
  const SETS = {
${Object.entries(by).map(([n, l]) => `    ${n}: '${l.join(' ')}',`).join('\n')}
  };
  const need = new Map(Object.entries(SETS).flatMap(([n, l]) => l.split(' ').map(s => [s, +n]))), most = Math.max(...need.values());
  const api = { proofOf: name => need.get(name) ?? most };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.OCRCutProof = api;
})(typeof self !== 'undefined' ? self : this);
`;
}

function main(argv) {
  const o = { foes: ['fonts'], workers: 12 };
  for (let i = 0; i < argv.length; i++) if (argv[i] === '--foes') o.foes = argv[++i].split(','); else if (argv[i] === '--all') o.all = true; else if (argv[i] === '--write') o.write = true; else if (argv[i] === '--workers') o.workers = +argv[++i]; else if (argv[i] === '--out') o.out = resolve(argv[++i]); else if (!o.own && argv[i][0] !== '-') o.own = argv[i].split('+'); else throw new Error(`unknown argument ${argv[i]}`);
  if (o.all) return all(o);
  if (!o.own) throw new Error('name the set of the line, as times16, or --all');
  const { table, wrong } = twins(openLibrary(), o.own, o.foes);
  console.log('independent pixels | slivers | one character fits, the right one | the wrong one');
  for (const [i, h] of Object.entries(table)) if (h.wrong || h.right) console.log(`${i.padStart(18)} | ${h.all} | ${h.right} | ${h.wrong}`);
  for (const l of wrong.sort((a, b) => b.i - a.i || b.k - a.k).slice(0, 10)) console.log(`${l.ch} of ${l.F}, ${l.cut}, reads ${l.as}: ${l.k} pixels, ${l.i} independent`);
  if (o.out) { mkdirSync(o.out, { recursive: true }); writeFileSync(join(o.out, o.own.join('+') + '.json'), JSON.stringify(wrong.filter(l => l.k >= 3))); }
}
if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  if (process.argv[2] === '--worker') { const library = openLibrary(), names = textSets(library); process.on('message', own => { const { most, cases } = worst(library, own, names); process.send({ own, most, cases: cases.slice(0, 3) }); }); process.send({}); } else await main(process.argv.slice(2));
}
