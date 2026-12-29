// runs-diff.mjs — two `bulk.mjs compare --lines` runs over the same documents,
// before a change and after it: the score, and every certified line that is
// gone or has other letters. The score is the one of docs/lookup/NEXT.md:
// documents and lines certified, for all documents and for those whose main
// font (the one the lookup has most evidence for) is times16.
//
//   node tools/lookup/runs-diff.mjs <run before> <run after> [--show 40] [--font times16]
//
// It prints text of the corpus: for the terminal, not for a committed report.
import { resolve } from 'node:path';
import { readRecords } from '../bulk/sink.mjs';
import { expandLine } from '../bulk/slim.mjs';
import { recordsOf } from '../bulk/job-compare.mjs';
import { diff } from './compare.mjs';

const args = process.argv.slice(2), opt = (n, d) => { const i = args.indexOf(n); return i < 0 ? d : args.splice(i, 2)[1]; };
const show = +opt('--show', 40), font = opt('--font', 'times16');
const [A, B] = args.map(d => readRecords(resolve(d)));
const read = p => p.xl ?? p.lk;
const mainFont = d => { const m = {}; for (const p of d.p) for (const [f, e] of read(p)?.fonts ?? []) m[f] = (m[f] ?? 0) + e; return Object.entries(m).sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'none'; };
const names = [...A.keys()].filter(n => B.has(n) && A.get(n).p.some(read));
const tally = () => ({ documents: 0, certified: 0, 'nothing certified': 0, lines: 0, 'certified lines': 0, '… with a blot at a bar': 0, 'rows without a reading': 0, cpu: 0 });
const add = (t, d) => {
  const P = d.p.map(read).filter(Boolean), sum = k => P.reduce((n, x) => n + x[k], 0);
  t.documents++; if (d.right.xl ?? d.right.lk) t.certified++; if (!sum('clean')) t['nothing certified']++;
  t.lines += sum('lines'); t['certified lines'] += sum('clean'); t['rows without a reading'] += sum('unread'); t.cpu += sum('cpu');
  for (const p of d.p) for (const L of p.l ?? []) if (L.baseline && !L.fails && !L.residual && L.boxFrags?.length) t['… with a blot at a bar']++;
};
const all = [tally(), tally()], ours = [tally(), tally()], n = {}, lost = [], fuller = [], leaned = { lines: 0, pixels: 0 };
const fell = names.filter(k => (A.get(k).right.xl ?? A.get(k).right.lk) && !(B.get(k).right.xl ?? B.get(k).right.lk));
for (const k of names) {
  const a = A.get(k), b = B.get(k), main = mainFont(a) === font;            // by the run before, so that both columns hold the same documents
  add(all[0], a); add(all[1], b); if (main) { add(ours[0], a); add(ours[1], b); }
  for (const p of a.p) {
    const q = b.p.find(x => x.pno === p.pno);
    if (!p.l || !q?.l) continue;
    for (const L of q.l) if (L.dithered && !L.fails && !L.residual) { leaned.lines++; leaned.pixels += L.dithered; }
    const was = recordsOf({ lines: p.l.map(expandLine) }), now = recordsOf({ lines: q.l.map(expandLine) }), d = diff(was, now);
    // certified before and after, every letter where it was, and more of them: not a loss
    const at = (R, c) => R.filter(r => !r.unread && r.clean && r.baseline + (r.phy ? 1 : 0) === c.row), ink = r => r.glyphs.map(g => g[0] + '@' + g[1]);
    const grew = c => at(was, c).length > 0 && at(was, c).every(r => at(now, c).some(m => { const have = new Set(ink(m)); return ink(r).every(k => have.has(k)); }));
    for (const [kind, c] of Object.entries(d)) if (typeof c === 'number') n[kind] = (n[kind] ?? 0) + c;
    for (const c of d.changes) if (c.kind === 'lost' || (c.was?.clean && c.kind !== 'gained')) (c.kind === 'lost' && grew(c) ? fuller : lost).push({ k, pno: p.pno, ...c });
  }
}
const table = (title, [x, y]) => { console.log(`\n${title}`); for (const k of Object.keys(x)) console.log(`  ${k.padEnd(24)} ${String(k === 'cpu' ? Math.round(x[k] / 1000) + ' s' : x[k]).padStart(8)} → ${String(k === 'cpu' ? Math.round(y[k] / 1000) + ' s' : y[k]).padStart(8)}`); };
table(`documents whose main font is ${font}`, ours); table('all documents', all);
console.log('\nlines:', JSON.stringify(n), `\ncertified with the palette step redrawn: ${leaned.lines} lines, ${leaned.pixels} pixels`);
console.log(`certified documents that no longer are: ${fell.length}`, fell.slice(0, 20).join(' '));
console.log(`certified lines that are certified with more letters: ${fuller.length}`);
for (const c of fuller.slice(0, show)) console.log(`  ${c.k} p${c.pno} row ${c.row}  ${JSON.stringify(c.was.text)} → ${c.now ? JSON.stringify(c.now.text) : "in another line of its row"}`);
console.log(`certified lines gone or changed: ${lost.length}`, JSON.stringify(Object.fromEntries([...new Set(lost.map(c => c.kind))].map(k => [k, lost.filter(c => c.kind === k).length]))));
// (lines gone and other letters first; a changed space or font is counted, and listed only if there is room)
const rank = c => ['lost', 'letters'].indexOf(c.kind) >>> 0; lost.sort((a, b) => rank(a) - rank(b));
for (const c of lost.slice(0, show)) console.log(`  ${c.k} p${c.pno} row ${c.row} ${c.kind}\n    was ${JSON.stringify(c.was)}\n    now ${JSON.stringify(c.now)}`);
