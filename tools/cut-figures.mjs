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
import { paint } from './cut-bench.mjs';
import { draw, freeSet } from './lookup/cases.mjs';

const INK = '#191919', SOFT = '#666666', GRID = '#e6e6e6', NOW = '#257de0', FONT = 'font-family="system-ui, Segoe UI, Helvetica, Arial, sans-serif"';
const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const load = dir => readFileSync(join(dir, 'letters.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l)).filter(r => r.bars);
const cut = rs => rs.flatMap(r => r.letters.filter(l => !l.beside));

const SURE = '#1d5fb0', ACCENT = '#6ea6e8', MARKED = '#bfd9f7', OPEN = '#e9e9e9', WRONG = '#ec4647';

/** Two panels, before and now: what becomes of the letters, by how much of their ink stays visible */
export function shareChart(now, before) {
  const W = 880, H = 456, T = 112, B = 100, PW = 372, xs = [56, 480], y = v => H - B - (H - T - B) * v / 100, out = [];
  const bins = [['edge', l => l.share === 0 && l.softInk > 0], ...[0, 5, 10, 20, 30, 40, 50, 65, 80].map((a, i, all) => { const b = all[i + 1] ?? 100; return [`${a}–${b}`, l => l.share > 0 && 100 * l.share >= a && (100 * l.share < b || b === 100)]; })];
  const rows = [['right and certain', SURE, l => l.verdict === 'right' && !l.doubt], ['right, but an accent may be hidden', ACCENT, l => l.verdict === 'right' && !!l.accent], ['right, marked doubtful', MARKED, l => l.verdict === 'right' && l.doubt && !l.accent], ['left open', OPEN, l => l.verdict === 'open'], ['wrong', WRONG, l => l.verdict === 'wrong']];
  const N = cut(now).filter(l => l.share > 0 || l.softInk > 0).length;
  out.push(`<text x="${xs[0]}" y="26" font-size="17" font-weight="600" fill="${INK}">Letters cut by a black bar: what is read again</text><text x="${xs[0]}" y="46" font-size="13" fill="${SOFT}">${N.toLocaleString('en')} letters that still show something, on ${now.length} pages with painted bars. In % of the letters of each column.</text>`);
  let k = xs[0]; for (const [name, colour] of rows) { out.push(`<rect x="${k}" y="60" width="11" height="11" rx="2" fill="${colour}"/><text x="${k + 17}" y="70" font-size="12.5" fill="${INK}">${name}</text>`); k += 34 + 6.4 * name.length; }
  [['Before', before], ['Now', now]].forEach(([title, pages], p) => {
    const X = xs[p], L = cut(pages), step = PW / bins.length, wide = 24;
    out.push(`<text x="${X}" y="98" font-size="14" font-weight="600" fill="${INK}">${title}</text>`);
    for (const v of [0, 25, 50, 75, 100]) out.push(`<line x1="${X}" x2="${X + PW}" y1="${y(v)}" y2="${y(v)}" stroke="${GRID}"/>`, p ? '' : `<text x="${X - 8}" y="${y(v) + 4}" font-size="12" fill="${SOFT}" text-anchor="end">${v}</text>`);
    bins.forEach(([name, use], i) => {
      const S = L.filter(use), x = X + step * i + (step - wide) / 2; let at = 0; if (!S.length) return;
      for (const [, colour, is] of rows) { const v = 100 * S.filter(is).length / S.length; if (v) out.push(`<rect x="${x.toFixed(1)}" y="${(y(at + v) + (at ? 0 : 0)).toFixed(1)}" width="${wide}" height="${Math.max(0.8, y(at) - y(at + v) - (at + v < 99.9 ? 1.5 : 0)).toFixed(1)}" fill="${colour}"/>`); at += v; }
      const good = 100 * S.filter(rows[0][2]).length / S.length; out.push(`<text x="${(x + wide / 2).toFixed(1)}" y="${(good > 9 ? y(good) + 15 : y(100 * S.filter(l => l.verdict === 'right').length / S.length) - 5).toFixed(1)}" font-size="11" fill="${good > 9 ? '#ffffff' : INK}" text-anchor="middle">${good.toFixed(0)}</text>`);
      out.push(`<text x="${(x + wide / 2).toFixed(1)}" y="${H - B + 17}" font-size="11" fill="${SOFT}" text-anchor="middle">${name}</text>`);
    });
    out.push(`<text x="${X + PW / 2}" y="${H - B + 40}" font-size="12.5" fill="${SOFT}" text-anchor="middle">Share of the letter's ink that stays visible, in %</text>`);
  });
  out.push(`<text x="${xs[0]}" y="${H - 28}" font-size="11.5" fill="${SOFT}">Numbers in the columns: right and certain. “edge”: only the bar's half-transparent rim shows something of the letter.</text><text x="${xs[0]}" y="${H - 12}" font-size="11.5" fill="${SOFT}">${[['Before', before], ['Now', now]].map(([t, R]) => { const w = cut(R).filter(l => l.verdict === 'wrong' && (l.share > 0 || l.softInk > 0)), m = w.filter(l => l.doubt).length; return w.length ? `Wrong ${t.toLowerCase()}: ${w.length}, ${m === w.length ? 'marked doubtful' : `${m} of them marked doubtful`}.` : ''; }).filter(Boolean).join(' ')}</text>`);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" ${FONT} role="img" aria-label="What becomes of cut letters by visible ink, before and now"><rect width="${W}" height="${H}" fill="#ffffff"/>${out.join('')}</svg>\n`;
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
