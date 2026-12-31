// Does readCuts call a letter certain that only looks like one?
//
// For each glyph set, take the letters of other fonts that look most like one wrong letter of
// this set (`worst` in cut-twins.mjs). Draw each on a line of the set, alone and inside a word,
// and hide exactly the rectangle that makes them look alike. No longer list of cases is worse.
//
//   node tools/cut-worst.mjs verdana16 times16        these sets
//   node tools/cut-worst.mjs --all [--workers 12]     every set of the library, ten minutes on 16 threads
//
// The letters the bar does not touch are taken as read. Nothing here needs a document.
import { fork } from 'node:child_process';
import { resolve } from 'node:path';
import Engine from '../engine/ocr-engine.js';
import Cuts from '../engine/cuts.js';
import Render from '../engine/render.js';
import { paint } from './cut-bench.mjs';
import { textSets, worst } from './cut-twins.mjs';
import { openLibrary, sitePage } from './site-read.mjs';

const MOST = 200, LEAST = 2;             // cases of a set, and independent pixels a case shows at least
const recordAt = (set, ch, pen) => set.byPhy.get(0).find(r => r.ch === ch && Math.abs(r.phx - (pen - Math.floor(pen))) < 1e-6);

/** One case of `worst` on a line of its own → 'wrong and certain', 'wrong, in doubt', 'open' or 'right', or null if it cannot be drawn */
export function drawn(library, own, c, inside) {
  const set = library.setOf(own), foreign = library.setOf(c.F), s = set.sizePx, w = 760, h = 120, base = 60, gray = Buffer.alloc(w * h, 255), letters = []; let x = 30;
  const put = (r, pen) => { for (let k = 0; k < r.inkC.length; k++) { const i = (base + r.dy + r.inkR[k]) * w + Math.floor(pen) + r.dx + r.inkC[k], a = r.alpha[r.inkR[k] * r.w + r.inkC[k]]; gray[i] = (gray[i] * (256 - a - (a >> 7))) >> 8; } };
  const write = text => { for (const ch of text) { if (ch === ' ') { x += 0.27 * s; continue; } const pen = Render.snapX(x), r = recordAt(set, ch, pen); if (!r) return false; letters.push({ ch, pen, adv: r.adv, r }); put(r, pen); x += r.adv; } return true; };
  if (!write('The report was sent')) return null;
  if (!inside) x += 2 * s; const at = Math.floor(x), own2 = foreign.byPhy.get(0).find(r => r.ch === c.ch && r.phx === c.phx); put(own2, at + c.phx); x = at + c.phx + own2.adv + (inside ? 0 : 2 * s);
  if (!write('and the answer came')) return null;
  const [c0, c1, r0, r1] = c.hide, bar = { x0: at + c0, x1: at + c1 + 1, y0: base + r0, y1: base + r1 + 1 }; if (bar.x1 - bar.x0 < 4 || bar.y1 - bar.y0 < 3) return null;
  const rec = { mode: 1, w, h, body: gray, palette: null }; paint(rec, bar); const page = sitePage(rec); page._det = Engine.detectObjects(page);
  const hidden = l => l.r.inkC.some((q, k) => { const X = Math.floor(l.pen) + l.r.dx + q, Y = base + l.r.dy + l.r.inkR[k]; return X >= bar.x0 && X < bar.x1 && Y >= bar.y0 && Y < bar.y1; });
  const line = { set, font: own, parts: [own], baseline: base, phy: 0, top: base - set.maxAsc, bot: base + set.maxDesc, spaceAdv: 0.27 * s, fails: [], objects: [], boxes: [], clean: true, residual: 0, tol: 0, glyphs: letters.filter(l => !hidden(l)).map(({ ch, pen, adv }) => ({ ch, pen, adv })) };
  const got = Cuts.readCuts(page, [line], page._det.objects, { only: [bar] }).lines[0].glyphs.filter(g => g.under && !letters.some(l => l.ch === g.ch && Math.abs(l.pen - g.pen) <= 0.5)), wrong = got.filter(g => g.ch !== c.ch);
  return wrong.some(g => !g.unproven) ? 'wrong and certain' : wrong.length ? 'wrong, in doubt' : got.length ? 'right' : 'open';
}

function check(library, own, names) {
  const sum = {}, bad = []; for (const c of worst(library, own, names).cases.filter(c => c.i >= LEAST).slice(0, MOST)) for (const inside of [false, true]) {
    const v = drawn(library, own, c, inside); if (!v) continue; sum[v] = (sum[v] ?? 0) + 1; if (v === 'wrong and certain') bad.push(`${own}: ${c.ch} of ${c.F} as ${c.as}, ${c.i} independent pixels${inside ? ', inside a word' : ''}`);
  }
  return { own, sum, bad };
}

async function main(argv) {
  const k = argv.indexOf('--workers'), workers = k < 0 ? 12 : +argv[k + 1], todo = argv.includes('--all') ? textSets(openLibrary()) : argv.filter((a, i) => a[0] !== '-' && (k < 0 || i !== k + 1)), all = {}; let sets = 0;
  if (!todo.length) throw new Error('name a set, as times16, or --all');
  await Promise.all(Array.from({ length: Math.min(workers, todo.length) }, () => new Promise((res, rej) => {
    const kid = fork(import.meta.filename, ['--worker'], { execArgv: ['--max-old-space-size=1200'] }), give = () => { const n = todo.shift(); if (n) kid.send(n); else { kid.disconnect(); res(); } };
    kid.on('message', m => { if (m.own) { sets++; for (const [v, n] of Object.entries(m.sum)) all[v] = (all[v] ?? 0) + n; for (const b of m.bad) console.log(b); } give(); });
    kid.on('exit', c => { if (c) rej(new Error(`a worker ended (${c})`)); });
  })));
  console.log(`${sets} sets, ${Object.values(all).reduce((a, b) => a + b, 0)} cases: ${['wrong and certain', 'wrong, in doubt', 'open', 'right'].map(v => `${all[v] ?? 0} ${v}`).join(', ')}`);
}
if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  if (process.argv[2] === '--worker') { const library = openLibrary(), names = textSets(library); process.on('message', own => process.send(check(library, own, names))); process.send({}); } else await main(process.argv.slice(2));
}
