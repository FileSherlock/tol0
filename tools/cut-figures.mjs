// Pictures for docs/CUT-LETTERS.md.
//
//   node tools/cut-figures.mjs --run <out dir of cut-bench> --before <the same with CUTS=0> [--out docs/cut-letters]
//
// share.svg    how many letters are read, by how much of their ink stays visible
// example.svg  a line drawn here with a free font, a bar over part of it, and what is read again
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import Engine from '../engine/ocr-engine.js';
import Cuts from '../engine/cuts.js';
import { BINS, paint, rngOf } from './cut-bench.mjs';
import { draw, freeSet } from './lookup/cases.mjs';

const INK = '#191919', SOFT = '#666666', GRID = '#e6e6e6', NOW = '#257de0', WAS = '#f47230', FONT = 'font-family="system-ui, Segoe UI, Helvetica, Arial, sans-serif"';
const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const load = dir => readFileSync(join(dir, 'letters.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l)).filter(r => r.bars);
const cut = rs => rs.flatMap(r => r.letters.filter(l => !l.beside)), sure = l => l.verdict === 'right' && !l.doubt;

/** Rate and 95 % interval per bin. Pages are drawn again, not letters: those of one page are not independent. */
function rates(pages, use, hit, draws = 1000) {
  const rnd = rngOf('figure'), c = pages.map(r => { const S = r.letters.filter(l => !l.beside && use(l)); return [S.length, S.filter(hit).length]; }).filter(c => c[0]);
  const rate = of => 100 * of.reduce((n, a) => n + a[1], 0) / of.reduce((n, a) => n + a[0], 0), all = Array.from({ length: draws }, () => rate(c.map(() => c[Math.floor(rnd() * c.length)]))).sort((a, b) => a - b);
  return { n: c.reduce((n, a) => n + a[0], 0), rate: rate(c), lo: all[Math.floor(0.025 * draws)], hi: all[Math.floor(0.975 * draws)] };
}

export function shareChart(now, before) {
  const W = 760, H = 430, L = 56, R = 212, T = 64, B = 62, x = v => L + (W - L - R) * v / 100, y = v => H - B - (H - T - B) * v / 100, out = [];
  const bins = [0, 5, 10, 20, 30, 40, 50, 65, 80].map((a, i, all) => [a, all[i + 1] ?? 100]), of = ([a, b]) => l => l.share > 0 && 100 * l.share > a - 1e-9 && (100 * l.share < b || b === 100);
  const mid = bins.map(([a, b]) => (a + b) / 2), line = (v, colour, dash) => `<polyline points="${v.map((r, i) => `${x(mid[i]).toFixed(1)},${y(r).toFixed(1)}`).join(' ')}" fill="none" stroke="${colour}" stroke-width="${dash ? 1.5 : 2}" stroke-linejoin="round" stroke-linecap="round"${dash ? ' stroke-dasharray="6 4"' : ''}/>`;
  const N = bins.map(b => rates(now, of(b), sure)), P = bins.map(b => rates(before, of(b), sure)), C = bins.map(b => rates(now, of(b), l => l.typed));
  out.push(`<text x="${L}" y="24" font-size="16" font-weight="600" fill="${INK}">Letters cut by a black bar: how many are read again</text><text x="${L}" y="44" font-size="13" fill="${SOFT}">Read right and named as sure, in % of the letters. ${N.reduce((n, r) => n + r.n, 0).toLocaleString('en')} letters on ${now.length} pages</text>`);
  for (const v of [0, 25, 50, 75, 100]) out.push(`<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="${GRID}"/><text x="${L - 8}" y="${y(v) + 4}" font-size="12" fill="${SOFT}" text-anchor="end">${v}</text>`);
  for (const v of [0, 20, 40, 60, 80, 100]) out.push(`<text x="${x(v)}" y="${H - B + 20}" font-size="12" fill="${SOFT}" text-anchor="middle">${v} %</text>`);
  out.push(`<text x="${(L + W - R) / 2}" y="${H - 16}" font-size="13" fill="${SOFT}" text-anchor="middle">Share of the letter's ink that stays visible</text>`);
  out.push(line(C.map(r => r.rate), SOFT, true), line(P.map(r => r.rate), WAS), line(N.map(r => r.rate), NOW));
  N.forEach((r, i) => out.push(`<line x1="${x(mid[i])}" x2="${x(mid[i])}" y1="${y(r.lo)}" y2="${y(r.hi)}" stroke="${NOW}" stroke-width="1"/>`));
  for (const [v, c] of [[P, WAS], [N, NOW]]) v.forEach((r, i) => out.push(`<circle cx="${x(mid[i]).toFixed(1)}" cy="${y(r.rate).toFixed(1)}" r="4" fill="${c}" stroke="#ffffff" stroke-width="2"/>`));
  const ends = [['Could be told apart', C.at(-1).rate, SOFT, 'keyboard characters'], ['Read now', N.at(-1).rate, NOW, `${N[0].rate.toFixed(0)} % at the left end`], ['Read before', P.at(-1).rate, WAS, `${P[0].rate.toFixed(0)} % at the left end`]].map(e => ({ e, at: y(e[1]) }));
  ends.sort((a, b) => a.at - b.at).forEach((q, i, all) => { if (i) q.at = Math.max(q.at, all[i - 1].at + 36); });
  for (const { e: [name, v, c, note], at } of ends) out.push(`<path d="M${x(mid.at(-1)) + 7} ${y(v)}L${W - R + 8} ${at}h10" fill="none" stroke="${GRID}"/><circle cx="${W - R + 24}" cy="${at}" r="4" fill="${c}"/><text x="${W - R + 34}" y="${at + 4}" font-size="13" fill="${INK}">${name}, ${v.toFixed(0)} %</text><text x="${W - R + 34}" y="${at + 19}" font-size="11" fill="${SOFT}">${note}</text>`);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" ${FONT} role="img" aria-label="Share of cut letters read, by visible ink"><rect width="${W}" height="${H}" fill="#ffffff"/>${out.join('')}</svg>\n`;
}

const TEXT = 'The committee met again on Tuesday.';
export async function example(kinds = [[4, 12, -6.3, 5], [19, 23, -14, 2.4], [28, 34, -14, -2.7]]) {
  const set = freeSet('nimbusrom1024'), base = 24, { page } = draw([{ font: 'nimbusrom1024', text: TEXT, x: 8, y: base }], { w: 262, h: 34 });
  const open = Uint8Array.from(page.gray), whole = (await Engine.readPage(page, [set], { tol: 0 })).lines.find(L => L.set).glyphs, plain = TEXT.replace(/ /g, '');
  if (whole.map(g => g.ch).join('') !== plain) throw new Error('the open line is not read');
  const at = i => i - (TEXT.slice(0, i).match(/ /g)?.length ?? 0), bars = kinds.map(([a, b, up, down]) => ({ x0: whole[at(a)].pen - 0.4, x1: whole[at(b - 1)].pen + whole[at(b - 1)].adv + 0.3, y0: base + up, y1: base + down }));
  const rec = { mode: 1, w: page.w, h: page.h, body: Buffer.from(page.gray), palette: null }; for (const b of bars) paint(rec, b);
  page.gray.set(rec.body); page._det = null; const read = await Engine.readPage(page, [set], { tol: 0 }), after = Cuts.readCuts(page, read.lines, read.objects, { only: bars }).lines;
  const got = after.filter(L => L.set).flatMap(L => L.glyphs), first = read.lines.filter(L => L.set).flatMap(L => L.glyphs), has = (list, g) => list.find(q => q.ch === g.ch && Math.abs(q.pen - g.pen) <= 0.5);
  const Z = 4, X = 96, w = page.w * Z, h = 34 * Z, out = [], rows = [];
  const image = (gray, y0) => { let s = ''; for (let y = 0; y < page.h; y++) for (let x = 0; x < page.w;) { const v = gray[y * page.w + x]; let n = 1; while (x + n < page.w && gray[y * page.w + x + n] === v) n++; if (v < 255) s += `<rect x="${X + x * Z}" y="${y0 + y * Z}" width="${n * Z}" height="${Z}" fill="rgb(${v},${v},${v})"/>`; x += n; } return s; };
  const word = (list, y0) => whole.map(g => { const q = has(list, g); return `<text x="${(X + (g.pen + g.adv / 2) * Z).toFixed(1)}" y="${y0}" font-size="22" text-anchor="middle" font-family="Times New Roman, Nimbus Roman, serif" fill="${q ? (q.under ? NOW : INK) : '#b0b0b0'}">${q ? esc(g.ch) : '·'}</text>`; }).join('');
  const label = (t, y) => `<text x="${X - 14}" y="${y}" font-size="13" fill="${SOFT}" text-anchor="end">${t}</text>`;
  out.push(label('Page', 40 + h / 2), image(open, 40), label('With bars', 50 + 1.5 * h), image(rec.body, 46 + h), label('Before', 92 + 2 * h), word(first, 94 + 2 * h), label('Now', 128 + 2 * h), word(got, 130 + 2 * h));
  const n = whole.filter(g => has(got, g)).length, m = whole.filter(g => has(first, g)).length;
  return { svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${X + w + 16} ${150 + 2 * h}" ${FONT} role="img" aria-label="A line with three bars and what is read again"><rect width="100%" height="100%" fill="#ffffff"/><text x="${X}" y="24" font-size="16" font-weight="600" fill="${INK}">One line, three bars: ${m} of ${whole.length} letters were read before, ${n} now</text>${out.join('')}</svg>\n`, before: m, now: n, of: whole.length, wrong: got.filter(q => !whole.some(g => g.ch === q.ch && Math.abs(q.pen - g.pen) <= 0.5)).length };
}

async function main(argv) {
  const o = { out: 'docs/cut-letters' }; for (let i = 0; i < argv.length; i += 2) o[argv[i].replace(/^--/, '')] = argv[i + 1];
  mkdirSync(resolve(o.out), { recursive: true });
  if (o.run) writeFileSync(join(o.out, 'share.svg'), shareChart(load(o.run), load(o.before)));
  const e = await example(); writeFileSync(join(o.out, 'example.svg'), e.svg); console.log(`example: ${e.before} of ${e.of} before, ${e.now} now, ${e.wrong} wrong`);
}
if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) await main(process.argv.slice(2));
