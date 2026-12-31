// Measure how well letters are read when a black bar hides part of them.
//
// Take pages the reader certifies, so every letter and its pen are known.
// Paint one bar on each free line, read the page again from its pixels and
// compare. Group the letters by the share of their ink that stays open.
//
//   start  the first columns of a letter show, the bar runs on to the right
//   end    its last columns show, the bar comes from the left
//   tops   the bar covers the lower rows of a few letters
//   feet   the bar covers the upper rows of a few letters
//   tails  the archive's usual bar: the text's box, its last row soft
//
// Two ceilings say what the open pixels could tell at best, in the letter's
// own font. `alone` lets the letter stand anywhere. `placed` knows its pen to
// a quarter pixel, as the letters beside it give it. A letter counts when no
// other character of the font leaves the same open pixels. The second and third
// column ask among the characters of a keyboard only: with its accent hidden
// an `á` is an `a`. All three assume the font is known, every open byte is exact
// and one letter stands in the letter's place. Where a pixel may be a few levels
// off, they are lower.
//
//   node tools/cut-bench.mjs --list pages.tsv --pdfs <folder> [--pages 120]
//        [--seed 1] [--aside] [--kinds start,end] [--workers 12] [--out <dir>] [--truth <dir>] [--used <file>]
//        [--fonts arial16,calibri16] [--limit <seconds a page may take>]
//        [--papers plain,gray16-after,ink-0563c1,strike] [--coloured] [--fast <rounds>] [--why]
//
// --papers reads the same bars on the page as other programs would have left it
// (tools/cut-papers.mjs names them, `all` takes every one). The report then has a row for each,
// letters.<paper>.jsonl the letters. --coloured takes the lines that are not in black ink, and
// goes on until --pages pages had one. SAMPLE_MS gives the reader more time for pages it can
// only read at a tolerance.
// --fast paints that many bars a line, one after the other, and takes every letter they do not
// touch as read. --why notes for each letter where the solver dropped the right glyph.
// --used names the documents set aside that were read before (recto-eval's list).
// --fonts takes --pages pages for each font set named, and paints bars only on lines
// with letters of it. The list says which fonts a page has, or its kept read does.
//
// pages.tsv holds `file<TAB>page` lines, with `font set:lines` columns after them if known. One document in eight is set aside by
// its name (the rule of recto-eval/lib/holdout.mjs) and only read with --aside.
// Bars that were in a document are never touched: a line near one is left out,
// and the solver is given the painted bars only.
// The report has counts only. letters.jsonl names single letters, no text.
import { createHash } from 'node:crypto';
import { fork } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Engine from '../engine/ocr-engine.js';
import Cuts from '../engine/cuts.js';
import { PAPERS, SHAPES, barAs, paperOf, placedAs } from './cut-papers.mjs';

const HERE = dirname(fileURLToPath(import.meta.url)), REPO = resolve(HERE, '..');
export const KINDS = ['start', 'end', 'tops', 'feet', 'tails'];

// ── choosing pages ──
export function rngOf(text) {
  let h = 1779033703 ^ text.length;
  for (let i = 0; i < text.length; i++) { h = Math.imul(h ^ text.charCodeAt(i), 3432918353); h = (h << 13) | (h >>> 19); }
  let a = h >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const nameOf = file => basename(file).replace(/\.pdf$/i, '').toUpperCase();
export const setAside = file => parseInt(createHash('sha256').update(nameOf(file)).digest('hex')[0], 16) < 2;
/** the font sets of a row's page, as the list names them, or else its kept read. With them in the list a seed draws the same pages whatever was read before. */
function fontsOf(row, truth) {
  const [file, page, ...named] = row.split('\t'), at = !named.length && truth && join(truth, `${nameOf(file)}.p${page}.json`);
  if (at && existsSync(at)) return new Set(JSON.parse(readFileSync(at, 'utf8')).lines.filter(L => L.sure).flatMap(L => L.glyphs.map(g => g.src ?? L.parts[0])));
  return new Set(named.map(n => n.replace(/:\d+$/, '')));
}
export function choosePages(list, { pages, seed, aside, used = new Set(), fonts, truth }) {
  if (fonts) {                                              // so many pages for each font; a page drawn for two is read once for both
    const jobs = new Map(), rows = list.split(/\r?\n/).filter(r => r && r[0] !== '#').map(r => [r, fontsOf(r, truth)]);
    for (const font of fonts) for (const j of choosePages(rows.filter(([, has]) => has.has(font)).map(([r]) => r).join('\n'), { pages, seed: `${seed} ${font}`, aside, used })) {
      const k = `${j.file} ${j.page}`; if (jobs.has(k)) jobs.get(k).fonts.push(font); else jobs.set(k, { ...j, fonts: [font] });
    }
    return [...jobs.values()];
  }
  const byDoc = new Map();
  for (const row of list.split(/\r?\n/)) {
    if (!row || row[0] === '#') continue;
    const [file, page] = row.split('\t'), kept = setAside(file) && !used.has(nameOf(file));
    if (kept !== !!aside) continue;
    if (!byDoc.has(file)) byDoc.set(file, []);
    byDoc.get(file).push(+page);
  }
  const rnd = rngOf(`pages ${seed}`), docs = [...byDoc].map(d => [rnd(), d]).sort((a, b) => a[0] - b[0]).slice(0, pages);
  return docs.map(([, [file, own]]) => ({ file, page: own[Math.floor(rnd() * own.length)] }));
}

// ── a bar ──
/**
 * The share of pixel (x, y) the bar covers, in 8 bits, cut off and not rounded: with
 * `under` this gives the bytes counted on the archive's own bars (187 and 153 at 16 px,
 * 27 and 27 at 13 px). MuPDF fills a rectangle by samples (LAWS §11), up to 23 levels off.
 */
export const coverAt = (r, x, y) => {
  if (Array.isArray(r)) return r.reduce((a, q) => Math.max(a, coverAt(q, x, y)), 0);      // of several bars the most
  const cx = Math.min(x + 1, r.x1) - Math.max(x, r.x0), cy = Math.min(y + 1, r.y1) - Math.max(y, r.y0);
  if (!(cx > 0 && cy > 0)) return 0;
  let part = cx * cy;                                       // `corner`: a radius. `fade`: soft rows above and below
  if (r.corner && (x < r.x0 + r.corner || x + 1 > r.x1 - r.corner) && (y < r.y0 + r.corner || y + 1 > r.y1 - r.corner)) {
    let n = 0; for (let i = 0.5; i < 8; i++) for (let j = 0.5; j < 8; j++) { const px = x + i / 8, py = y + j / 8, dx = Math.max(r.x0 + r.corner - px, px - r.x1 + r.corner, 0), dy = Math.max(r.y0 + r.corner - py, py - r.y1 + r.corner, 0); if (px >= r.x0 && px <= r.x1 && py >= r.y0 && py <= r.y1 && dx * dx + dy * dy <= r.corner ** 2) n++; }
    part = n / 64;
  }
  if (r.fade) part *= Math.min(1, (Math.min(y - Math.floor(r.y0), Math.ceil(r.y1) - 1 - y) + 1) / (r.fade + 1));
  return r.round ? Math.round(255 * part) : Math.floor(255 * part + 1e-6);
};
/** what is left of byte v under coverage a (LAWS §2), with paint of gray c. `round`: as programs blend that round to the nearest */
export const under = (v, a, c = 0, round = false) => (round ? Math.round(v + (c - v) * a / 255) : (v * (256 - a - (a >> 7)) + c * (a + (a >> 7))) >> 8);

const blend = under;
export function paint(rec, r) {
  const { w, h, body, mode } = rec, ch = mode === 1 ? 1 : 3, pal = rec.palette;
  for (let y = Math.max(0, Math.floor(r.y0)); y < Math.min(h, Math.ceil(r.y1)); y++)
    for (let x = Math.max(0, Math.floor(r.x0)); x < Math.min(w, Math.ceil(r.x1)); x++) {
      const a = coverAt(r, x, y), o = (y * w + x) * ch;
      if (!a) continue;
      for (let k = 0; k < ch; k++) body[o + k] = under(body[o + k], a, r.color, r.round);
      if (!pal || a >= 255) continue;
      let best = null, d0 = Infinity;                       // a page saved with a palette has no colour of its own for a new edge
      for (const c of pal) { let d = 0; for (let k = 0; k < ch; k++) d += (c[k] - body[o + k]) ** 2; if (d < d0) { d0 = d; best = c; } }
      for (let k = 0; k < ch; k++) body[o + k] = best[k];
    }
}
/** The page's colours, or null for more than `max`. Pixels fully under `bars` count as black: a colour only they have must not show. */
export function paletteOf({ mode, w, h, body }, bars = [], max = 256) {
  const seen = new Set(), ch = mode === 1 ? 1 : 3, black = new Uint8Array(w * h);
  for (const r of bars) for (let y = Math.max(0, Math.floor(r.y0)); y < Math.min(h, Math.ceil(r.y1)); y++) for (let x = Math.max(0, Math.floor(r.x0)); x < Math.min(w, Math.ceil(r.x1)); x++) if (coverAt(r, x, y) >= 255) black[y * w + x] = 1;
  if (black.includes(1)) seen.add(0);
  for (let i = 0; i < w * h * ch; i += ch) {
    if (black[i / ch]) continue;
    seen.add(ch === 1 ? body[i] : body[i] << 16 | body[i + 1] << 8 | body[i + 2]); if (seen.size > max) return null; }
  return [...seen].map(c => (ch === 1 ? [c] : [c >> 16, c >> 8 & 255, c & 255]));
}

// Where the bar of this kind goes on line L (letters: with `x0`, `x1`, the
// columns of their ink), or null. Half the bars end on whole pixels.
export function barFor(kind, L, rnd) {
  const g = L.letters, n = g.length, s = L.sizePx, soft = rnd() < 0.5, pick = (a, b) => a + Math.floor(rnd() * (b - a + 1));
  const f = () => (soft ? rnd() : 0), full = { y0: L.baseline - Math.round(0.92 * s) - f(), y1: L.baseline + Math.round(0.26 * s) + f() };
  if (kind === 'start' || kind === 'end') {
    const more = pick(2, 8), i = kind === 'start' ? pick(1, n - 2 - 1) : pick(3, n - 2), j = kind === 'start' ? Math.min(n - 2, i + more) : Math.max(1, i - more);
    const c = g[i], wide = c.x1 - c.x0;
    if (wide < 2) return null;
    const show = pick(1, wide - 1);
    if (kind === 'start') { const x0 = c.x0 + show + f(), x1 = Math.max(g[j].x1, g[j + 1].x0); return g[j + 1].x0 < g[j].x1 || x1 - x0 < 4 ? null : { ...full, x0, x1 }; }
    const x1 = c.x1 - show - f(), x0 = Math.min(g[j].x0, g[j - 1].x1);
    return g[j - 1].x1 > g[j].x0 || x1 - x0 < 4 ? null : { ...full, x0, x1 };
  }
  const i = pick(1, Math.max(1, n - 5)), j = Math.min(n - 2, i + pick(2, 11));
  if (g[i - 1].x1 > g[i].x0 || g[j + 1].x0 < g[j].x1) return null;
  if (kind === 'tails') { const [up, down] = s < 14.5 ? [10.894 / 13, 3.894 / 13] : [14.267 / 16, 3.4 / 16]; return { x0: Math.max(g[i].pen, g[i - 1].x1), x1: Math.min(g[j].pen + g[j].adv, g[j + 1].x0), y0: L.baseline - up * s, y1: L.baseline + down * s }; }
  const row = L.baseline - pick(1, Math.max(2, Math.round(0.66 * s) - 1)), x = { x0: g[i].x0, x1: g[j].x1 };
  return kind === 'tops' ? { ...x, y0: row + f(), y1: full.y1 } : { ...x, y0: full.y0, y1: row - f() };
}

// ── what the open pixels could tell ──
// Cells of a glyph under a bar: 0 hidden, else the byte seen. Compare every
// character of the font at every pen with the letter that is there.
export function ceiling(letter, recs, L, r, others) {
  const under = (v, a) => blend(v, a, r.color, r.round), t = letter.rec, tx = Math.floor(letter.pen) + t.dx, ty = L.baseline + t.dy;
  const seen = new Map(); let open = 0, ink = 0, dark = 0, darkOpen = 0, soft = 0;
  for (let k = 0; k < t.inkC.length; k++) {
    const x = tx + t.inkC[k], y = ty + t.inkR[k], a = coverAt(r, x, y), v = 255 - t.inkB[k];
    ink++; dark += v; if (!a) { open++; darkOpen += v; } else if (under(255, a) - under(t.inkB[k], a) > 3) soft++;
    seen.set(y * 65536 + x, t.inkB[k]);
  }
  if ((!open && !soft) || !recs) return { ink, open, soft, share: darkOpen / dark, alone: false, placed: false, typed: false, typedPlaced: false, rivals: '' };
  const same = g => g.w === t.w && g.h === t.h && g.dx === t.dx && g.dy === t.dy && g.phx === t.phx && g.bytes.every((b, i) => b === t.bytes[i]);
  const fits = (g, pi) => {
    const gx = pi + g.dx, gy = L.baseline + g.dy; let hit = 0;
    for (let k = 0; k < g.inkC.length; k++) {
      const x = gx + g.inkC[k], y = gy + g.inkR[k], a = coverAt(r, x, y); if (a >= 255) continue;
      const key = y * 65536 + x, was = seen.get(key) ?? 255;
      if (was < 255) { if (under(was, a) !== under(g.inkB[k], a)) return false; hit++; }
      else if (!others.has(key) && under(255, a) !== under(g.inkB[k], a)) return false;
    }
    if (hit === seen.size) return true;
    const has = new Set(); for (let k = 0; k < g.inkC.length; k++) has.add((gy + g.inkR[k]) * 65536 + gx + g.inkC[k]);
    for (const [key, v] of seen) if (!has.has(key)) { const a = coverAt(r, key % 65536, Math.floor(key / 65536)); if (under(255, a) !== under(v, a)) return false; }
    return true;
  };
  const far = new Set(), close = new Set();                 // characters that fit somewhere, and those that fit at the letter's own place
  for (const g of recs) {
    if (g.ch === letter.ch || close.has(g.ch) || same(g)) continue;
    const at = letter.pen - g.phx, near = Math.round(at);
    if (Math.abs(at - near) <= 0.25 && fits(g, near)) { close.add(g.ch); far.add(g.ch); continue; }
    if (!far.has(g.ch)) for (let p = Math.floor(letter.pen) - 14; p <= letter.pen + 14; p++) if (fits(g, p)) { far.add(g.ch); break; }
  }
  const typed = set => ![...set].some(ch => ch >= ' ' && ch <= '~');
  return { ink, open, soft, share: darkOpen / dark, alone: !far.size, placed: !close.size, typed: typed(far), typedPlaced: typed(close), rivals: [...close].slice(0, 8).join('') };
}

// ── scoring ──
/**
 * letters: the truth of the bar's line. got: the reader's glyphs. → a verdict each, and what was made up.
 * right: the same character within 1 px. wrong: another one there, or on top of more than half of the
 * letter. extra: what is left and touches the bar's reach.
 */
export function score(letters, got, reach) {
  const left = new Set(got), out = [], off = (g, t) => Math.abs(g.pen - t.pen);
  const over = (g, t) => Math.min(g.pen + g.adv, t.pen + t.adv) - Math.max(g.pen, t.pen) > 0.5 * Math.min(g.adv, t.adv);
  const take = (t, ok) => { let best = null; for (const g of left) if (ok(g) && (!best || off(g, t) < off(best, t))) best = g; if (best) left.delete(best); return best; };
  const hits = letters.map(t => take(t, g => g.ch === t.ch && off(g, t) <= 1));
  letters.forEach((t, i) => { const g = hits[i] ?? take(t, g => off(g, t) <= 1 || over(g, t)); out.push({ verdict: !g ? 'open' : hits[i] ? 'right' : 'wrong', as: g && !hits[i] ? g.ch : undefined, doubt: !!g?.unproven, under: !!g?.under, ...(g?.unproven && g.accent ? { accent: true } : {}) }); });
  return { out, extra: [...left].filter(g => g.under || (g.pen + g.adv > reach[0] && g.pen < reach[1])) };
}

// ── one page ──
const touches = (o, r, m) => o.x0 < r.x1 + m && o.x1 > r.x0 - m && o.y0 < r.y1 + m && o.y1 > r.y0 - m;
async function worker() {
  const mupdf = await import('mupdf'), { openLibrary, sitePage, readSitePage } = await import('./site-read.mjs'), { pageRecord } = await import('./rasterize-mupdf.mjs');
  const library = openLibrary(), cutsOn = process.env.CUTS !== '0';
  const cut = (page, r, only, trace) => { const t1 = performance.now(), c = Cuts.readCuts(page, r.lines, r.objects, { only, trace }); return { ...r, lines: cutsOn ? c.lines : r.lines, cutMs: performance.now() - t1 }; };
  const read = async rec => { const page = sitePage(rec), t = performance.now(), r = await readSitePage(page, library, { sampleMs: +process.env.SAMPLE_MS || 4000 }); return { ...r, ms: performance.now() - t }; };
  process.on('message', async job => {
    if (!job) process.exit(0);
    try { process.send(await onePage(job, { mupdf, pageRecord, read, setOf: n => library.setOf(n), sitePage, cut })); } catch (e) { process.send({ job, error: String(e?.stack ?? e).slice(0, 400) }); }
  });
  process.send({ ready: true });
}

// The read of the untouched page is kept: every later run of the same page
// starts from the same letters, whatever the engine does by then. The normal read
// of the painted page is kept too, by its own bytes and the engine's files.
async function truthOf(job, rec, read, setOf) { return keptRead(join(job.truth, `${nameOf(job.file)}.p${job.page}.json`), () => read({ ...rec, body: Buffer.from(rec.body) }), setOf); }

// The reader's answer without its rasters, which come back from the font sets.
export async function keptRead(at, read, setOf) {
  if (!existsSync(at)) {
    const r = await read(), keep = ({ ch, pen, adv, src, clip, visible, unproven }) => ({ ch, pen, adv, src, clip, visible, unproven });
    const lines = r.lines.map(L => ({ font: L.font, parts: L.set?.name.split('+'), baseline: L.baseline, phy: L.phy, top: L.top, bot: L.bot, clean: L.clean, tol: L.tol, quant: L.quant, fails: L.fails ?? [], residual: L.residual, spaceAdv: L.spaceAdv,
      sure: !!(L.clean && !L.tol && !L.fails.length && !L.residual && L.set), ...(L.moved?.length ? { moved: L.moved } : {}), ...(L.inks?.length ? { inks: L.inks } : {}), glyphs: L.glyphs.map(keep) }));
    mkdirSync(dirname(at), { recursive: true }); writeFileSync(at + process.pid, JSON.stringify({ ms: r.ms, objects: r.objects, lines })); renameSync(at + process.pid, at);
  }
  const t = JSON.parse(readFileSync(at, 'utf8')), sets = new Map();
  for (const L of t.lines) L.fails ??= [];                 // older kept reads lack it
  for (const L of t.lines) if (L.parts) {
    const key = L.parts.join('+');
    if (!sets.has(key)) sets.set(key, L.parts.length > 1 ? Engine.unionSets(L.parts.map(setOf)) : setOf(key));
    L.set = sets.get(key);
  }
  return t;
}
// What decides a normal read: these files, and what keptRead keeps of it. engine/cuts.js works on its result.
export const engineKey = () => { const h = createHash('sha256').update('with pens'); for (const f of ['ocr-engine.js', 'lookup.js', 'readlookup.js', 'blindocr.js', 'core.js', 'library.js', 'render.js']) h.update(readFileSync(join(REPO, 'engine', f))); return h.digest('hex').slice(0, 12); };

/**
 * The certified lines with free paper round them, with their letters and glyph records: none is
 * near a bar or a rule of the document. `framed` allows an upright rule 8 px or more from the
 * text, as whole reports stand in such a frame, and `underlined` a line under a link.
 */
export function freeLines(base, { framed = false, underlined = false } = {}) {
  const objects = base.objects.filter(o => !(underlined && o.type === 'rule' && o.y1 - o.y0 <= 3));
  const certified = L => L.sure && !L.glyphs.some(g => g.clip != null || g.unproven), lines = [];
  for (const L of base.lines) {
    if (!certified(L) || L.glyphs.length < 6) continue;
    const from = Math.min(...L.glyphs.map(g => g.pen)) - 8, to = Math.max(...L.glyphs.map(g => g.pen + g.adv)) + 8;
    if (objects.some(b => b.y1 > L.top - 4 && b.y0 < L.bot + 4 && !(framed && b.type === 'vrule' && (b.x1 < from || b.x0 > to)))) continue;             // the document's own bars and rules
    if (base.lines.some(M => M !== L && M.baseline != null && Math.abs(M.baseline - L.baseline) < 0.9 * L.set.sizePx)) continue;
    const recs = L.set.byPhy.get(L.phy) ?? [];
    const letters = [...L.glyphs].sort((a, b) => a.pen - b.pen).map(g => { const phx = g.pen - Math.floor(g.pen), rec = recs.find(q => q.ch === g.ch && Math.abs(q.phx - phx) < 1e-6 && (!g.src || !q.src || q.src === g.src)); if (!rec) return null; const x0 = Math.floor(g.pen) + rec.dx + rec.inkLeft; return { ch: g.ch, pen: g.pen, adv: g.adv, src: g.src, rec, x0, x1: Math.floor(g.pen) + rec.dx + Math.max(...rec.inkC) + 1 }; });
    if (letters.some(l => !l)) continue;
    lines.push({ L, letters, recs, sizePx: L.set.sizePx, baseline: L.baseline });
  }
  return lines;
}

// The ink a letter is printed in, from the pixels it fills whole or its darkest ones
export function inkOf(rec, l, baseline) {
  const { rec: r } = l, ch = rec.mode === 1 ? 1 : 3, dark = r.inkB.reduce((a, b) => Math.min(a, b), 255), sum = [0, 0, 0]; let n = 0;
  for (let k = 0; k < r.inkC.length; k++) if (r.inkB[k] <= dark + 8) { const o = ((baseline + r.dy + r.inkR[k]) * rec.w + Math.floor(l.pen) + r.dx + r.inkC[k]) * ch; for (let c = 0; c < 3; c++) sum[c] += rec.body[o + (ch === 1 ? 0 : c)] ?? 255; n++; }
  const [a, b, c] = sum.map(v => v / n - dark), most = Math.max(a, b, c);
  return most < 32 ? 'black' : most - Math.min(a, b, c) < 32 ? 'gray' : 'colour';
}

/** → { job, papers: { name: { letters, made, bars, boxes, ms } } } and the first of them again at the top */
export async function onePage(job, tools) {
  if (!job.rounds) return drawnPage(job, tools);
  let all = null; for (let round = 0; round < job.rounds; round++) {
    const r = await drawnPage({ ...job, round }, tools); if (!r.papers) return r;
    if (!all) all = r; else for (const [name, q] of Object.entries(r.papers)) { const a = all.papers[name]; for (const l of [...q.letters, ...q.made]) l.round = round; a.letters.push(...q.letters); a.made.push(...q.made); a.boxes.push(...q.boxes); a.bars += q.bars; a.ms[2] += q.ms[2]; }
  }
  return Object.assign(all, Object.values(all.papers)[0]);
}
async function drawnPage(job, { mupdf, pageRecord, read, setOf, sitePage, cut }) {
  const doc = mupdf.PDFDocument.openDocument(readFileSync(join(job.pdfs, job.file)), 'application/pdf'); let rec;
  try { rec = pageRecord(doc, job.page); } finally { doc.destroy?.(); }
  if (!rec) return { job, letters: [], why: 'no image' };
  if (job.coloured && rec.mode === 1 && !rec.body.some(v => v > 100 && v < 140)) return { job, letters: [], why: 'no line' };
  const base = await truthOf(job, rec, read, setOf), rnd = rngOf(`${job.seed} ${nameOf(job.file)} ${job.page}${job.round ? ` ${job.round}` : ''}`);
  const taken = []; let lines = freeLines(base, { framed: !!job.fonts, underlined: job.coloured }).filter(l => !job.fonts || l.letters.filter(q => job.fonts.includes(setOfLetter(q, l.L))).length > 2);
  for (const l of lines) for (const q of l.letters) q.in = inkOf(rec, q, l.baseline);
  if (job.coloured) lines = lines.filter(l => l.letters.filter(q => q.in !== 'black').length >= 4);
  for (const l of lines) for (let k = 0; k < 4; k++) {
    const kind = job.kinds[Math.floor(rnd() * job.kinds.length)], bar = barFor(kind, l, rnd);
    if (bar && !base.objects.some(o => touches(o, bar, 2) && !(job.coloured && o.type === 'rule' && o.y1 - o.y0 <= 3)) && !taken.some(t => t.bar.y1 > bar.y0 - 3 && t.bar.y0 < bar.y1 + 3)) { taken.push({ ...l, kind, bar }); break; }
  }
  if (!taken.length) return { job, letters: [], why: 'no line' };
  const papers = {};
  for (const name of job.papers ?? ['plain']) papers[name] = await onPaper(name, job, { rec, base, taken, lines }, { mupdf, read, setOf, sitePage, cut });
  return { job, papers, ...Object.values(papers)[0] };
}

// Where the solver dropped the right glyph: the sound part of every answer is that it is still among what it holds possible.
function whyLost(q, l, seen, page) {
  const T = seen.filter(t => Math.abs(t.L.baseline - l.baseline) <= 1 && (t.nodes ? (!t.A || q.pen > t.A.g.pen) && (!t.C || q.pen < t.C.g.pen) : q.pen + q.adv > t.bar.x0 - 2 && q.pen < t.bar.x1 + 2));
  if (!T.length) return 'not asked';
  const out = T.map(t => {
    if (!t.nodes) return t.why;
    const own = t.nodes.find(n => n.r.ch === q.ch && Math.abs(n.pen - q.pen) < 0.1), near = t.live.some(n => Math.min(n.end, q.pen + q.adv) - Math.max(n.pen, q.pen) > 0.3 * Math.min(n.r.adv, q.adv)), how = `${t.rough ? 'rough' : 'exact'}${near ? ', others stand' : ''}`;
    if (own) return t.live.includes(own) ? 'held' : `dropped, ${how}`;
    const { w } = page, W = t.X1 - t.X0, gx = Math.floor(q.pen) + q.rec.dx, gy = l.baseline + q.rec.dy, bad = [];
    for (let k = 0; k < q.rec.inkC.length; k++) { const x = gx + q.rec.inkC[k], y = gy + q.rec.inkR[k]; if (x < t.X0 || x >= t.X1 || y < t.Y0 || y >= t.Y1) continue; const i = (y - t.Y0) * W + x - t.X0; if (t.state[i] !== 1 && t.off(i, x, y, q.rec.inkB[k])) bad.push(`${['open', '', 'soft', 'other'][t.state[i]] ?? ''} ${page.gray[y * w + x]} for ${q.rec.inkB[k]}${t.state[i] === 2 ? ` under ${t.own[i]}` : ''}`); }
    return `no glyph, ${how}: ${bad.length ? `${bad.length} off, ${bad.slice(0, 3).join('; ')}` : 'too little of it'}`;
  });
  return out.find(w => w === 'held') ?? out.find(w => /others stand/.test(w)) ?? out[0];
}

async function onPaper(name, job, { rec, base, taken, lines }, { mupdf, read, setOf, sitePage, cut }) {
  const rnd = rngOf(`${job.seed} ${nameOf(job.file)} ${job.page} ${name}${job.round ? ` ${job.round}` : ''}`), black = taken.filter(t => t.letters.every(q => q.in === 'black'));
  const P = paperOf(name, rec, black, { rnd, mupdf, solid: (x, y) => coverAt(bars, x, y) >= 255 }), second = new Set();
  // A shape can take a bar where there is none of the document's, and to a second line
  const drawn = taken.map(t => { const d = P.steps.shape ? placedAs(P.steps.shape, t, lines.filter(l => !second.has(l)), taken, rnd) : { rects: [t.bar] }; if (!d || (P.steps.shape && d.rects.some(r => base.objects.some(o => touches(o, r, 2))))) return null; if (d.also) second.add(d.also); return { ...t, ...d, rects: d.rects.map(r => barAs(P.steps, r, rnd)) }; }).filter(Boolean), bars = drawn.flatMap(t => t.rects);
  let dark = { ...P.page, palette: P.own ? paletteOf(P.page, bars) : null };
  for (const t of drawn) for (const b of [...(t.before ?? []), ...t.rects]) paint(dark, b);
  dark = { ...P.finish(dark), palette: null };
  const page = sitePage(dark); page._det = Engine.detectObjects(page);
  const cutAway = new Map(); if (job.rounds) for (const t of drawn) for (const l of t.also ? [t, t.also] : [t]) cutAway.set(l.L, new Set(l.letters.filter(q => q.rec.inkC.some((c, k) => coverAt(t.rects, Math.floor(q.pen) + q.rec.dx + c, l.baseline + q.rec.dy + q.rec.inkR[k]))).map(q => q.pen)));
  const kept = job.rounds ? { ms: 0, objects: page._det.objects, lines: base.lines.map(L => ({ ...L, quant: L.quant || P.steps.after.length + P.steps.before.length > 0, glyphs: L.glyphs.filter(g => !cutAway.get(L)?.has(g.pen)) })) }
    : await keptRead(join(job.truth, '..', 'painted', job.key, `${nameOf(job.file)}.p${job.page}.${createHash('sha256').update(dark.body).digest('hex').slice(0, 10)}.json`), () => read(dark), setOf);
  const seen = [], after = cut(page, kept, bars, job.why ? t => seen.push(t) : undefined), all = drawn.flatMap(t => [{ ...t, bar: t.rects.length > 1 ? t.rects : t.rects[0] }, ...(t.also ? [{ ...t.also, kind: t.kind, bar: t.rects.length > 1 ? t.rects : t.rects[0] }] : [])]);
  return { ...grade(all, after.lines, name === 'plain' && !job.rounds, job.why ? (q, t) => whyLost(q, t, seen, page) : null), boxes: all.map(t => ({ kind: t.kind, y: t.baseline, line: createHash('sha256').update(t.L.font + t.letters.map(l => l.ch).join('')).digest('hex').slice(0, 10), ...[t.bar].flat()[0] })), ms: [Math.round(base.ms), Math.round(after.ms), Math.round(after.cutMs ?? 0)] };
}
const setOfLetter = (l, L) => l.src ?? L.parts?.[0] ?? L.font;

/**
 * taken: painted bars with the letters of their line. lines: what was read. → a row for each
 * letter a bar touches, and for each lost beside one. The ceilings are for the page as it was (`plain`).
 */
export function grade(taken, lines, plain = true, why = null) {
  const rows = [], made = []; let count = 0;
  for (const t of taken) {
    const r = [t.bar].flat()[0], reach = [Math.min(...[t.bar].flat().map(b => b.x0)), Math.max(...[t.bar].flat().map(b => b.x1))], L = lines.filter(M => M.baseline != null && Math.abs(M.baseline - t.baseline) <= 1 && M.glyphs.length), got = L.flatMap(M => M.glyphs);
    const cells = l => l.rec.inkC.reduce((n, c, k) => n + (coverAt(t.bar, Math.floor(l.pen) + l.rec.dx + c, t.baseline + l.rec.dy + l.rec.inkR[k]) ? 1 : 0), 0);
    const hit = t.letters.filter(l => (l.hid = cells(l)) > 0), rest = t.letters.filter(l => !l.hid);
    if (!hit.length) continue;
    count++;
    const { out, extra } = score([...hit, ...rest], got, [reach[0] - 1, reach[1] + 1]);
    for (const g of extra) made.push({ kind: t.kind, as: g.ch, doubt: !!g.unproven, under: !!g.under, y: t.baseline, pen: g.pen });
    hit.forEach((l, i) => {
      const others = new Set(); for (const m of t.letters) if (m !== l && m.x1 > l.x0 - 16 && m.x0 < l.x1 + 16) for (let k = 0; k < m.rec.inkC.length; k++) others.add((t.baseline + m.rec.dy + m.rec.inkR[k]) * 65536 + Math.floor(m.pen) + m.rec.dx + m.rec.inkC[k]);
      const own = t.recs.filter(q => !l.src || !q.src || q.src === l.src), c = ceiling(l, plain ? own : null, t, t.bar, others);
      rows.push({ kind: t.kind, ch: l.ch, set: setOfLetter(l, t.L), size: t.sizePx, ...(!l.in || l.in === 'black' ? {} : { in: l.in }), soft: r.x0 % 1 !== 0 || r.x1 % 1 !== 0 || r.y0 % 1 !== 0 || r.y1 % 1 !== 0, row: t.kind === 'tops' ? t.baseline - r.y0 : t.kind === 'feet' ? t.baseline - r.y1 : undefined,
        ink: c.ink, open: c.open, softInk: c.soft, share: +c.share.toFixed(4), alone: c.alone, placed: c.placed, typed: c.typed, typedPlaced: c.typedPlaced, rivals: c.rivals, ...out[i], bar: count, y: t.baseline, pen: l.pen, ...(why && (c.open || c.soft) ? { why: why(l, t) } : {}) });
    });
    rest.forEach((l, i) => { const o = out[hit.length + i]; if (o.verdict !== 'right') rows.push({ kind: t.kind, ch: l.ch, beside: true, near: l.x1 > reach[0] - 4 && l.x0 < reach[1] + 4, ...o, y: t.baseline, pen: l.pen }); });
  }
  return { letters: rows, made, bars: count };
}

// ── the report ──
export const BINS = [[0, 0], [1e-9, 0.05], [0.05, 0.1], [0.1, 0.2], [0.2, 0.3], [0.3, 0.4], [0.4, 0.5], [0.5, 0.65], [0.65, 0.8], [0.8, 1.01]];
const pc = (n, of) => (of ? `${(100 * n / of).toFixed(1)}` : '–');
export function table(rows) {
  const out = ['| visible ink | letters | could be told, any character | keyboard characters | and its place known | read right and sure | right, only an accent in doubt | right, marked doubtful | wrong | wrong, marked | left open |', '|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|'];
  const line = (name, R) => { if (!R.length) return; const n = f => R.filter(f).length; out.push(`| ${name} | ${R.length} | ${pc(n(r => r.alone), R.length)} | ${pc(n(r => r.typed), R.length)} | ${pc(n(r => r.typedPlaced), R.length)} | ${pc(n(r => r.verdict === 'right' && !r.doubt), R.length)} | ${pc(n(r => r.verdict === 'right' && r.accent), R.length)} | ${pc(n(r => r.verdict === 'right' && r.doubt && !r.accent), R.length)} | ${n(r => r.verdict === 'wrong' && !r.doubt)} | ${n(r => r.verdict === 'wrong' && r.doubt)} | ${pc(n(r => r.verdict === 'open'), R.length)} |`); };
  for (const [a, b] of BINS) if (a === b) { line('none', rows.filter(r => !r.share && !r.softInk)); line('only through a soft edge', rows.filter(r => !r.share && r.softInk)); } else line( `${a < 0.01 ? 'up to' : Math.round(100 * a) + '–'}${a < 0.01 ? ' ' : ''}${Math.min(100, Math.round(100 * b))} %`, rows.filter(r => r.share >= a && r.share < b && r.share > 0));
  line('**some**', rows.filter(r => r.share > 0));
  return out.join('\n');
}
/** `hit` among `use`, in %, with the 95 % interval from drawing the pages again: letters of a page are not independent */
export function interval(results, use, hit, draws = 2000) {
  const c = results.map(r => { const S = r.letters.filter(l => !l.beside && use(l)); return [S.length, S.filter(hit).length]; }).filter(c => c[0]), rnd = rngOf('interval'), all = [];
  if (!c.length) return '–';
  const rate = of => { let n = 0, k = 0; for (const [a, b] of of) { n += a; k += b; } return 100 * k / n; };
  for (let d = 0; d < draws; d++) all.push(rate(c.map(() => c[Math.floor(rnd() * c.length)])));
  all.sort((a, b) => a - b);
  return `${rate(c).toFixed(1)} % (${all[Math.floor(0.025 * draws)].toFixed(1)}–${all[Math.floor(0.975 * draws)].toFixed(1)})`;
}
/** A row for each font set, commonest first. The interval and the number of pages say how far a row can be trusted. */
export function byFont(results, use = l => l.share > 0) {
  const sets = new Map(); for (const r of results) for (const l of r.letters) if (!l.beside && use(l)) { if (!sets.has(l.set)) sets.set(l.set, { n: 0, size: l.size, pages: new Set() }); const s = sets.get(l.set); s.n++; s.pages.add(r); }
  const out = ['| font set | px | pages | letters | could be told, keyboard characters | right and sure, 95 % interval by pages | only an accent in doubt | marked doubtful | wrong | wrong, marked | left open |', '|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|'];
  for (const [set, s] of [...sets].sort((a, b) => b[1].n - a[1].n)) {
    const R = results.flatMap(r => r.letters.filter(l => !l.beside && use(l) && l.set === set)), n = f => R.filter(f).length;
    out.push(`| ${set} | ${+s.size.toFixed(2)} | ${s.pages.size} | ${s.n} | ${pc(n(l => l.typed), s.n)} | ${interval(results, l => use(l) && l.set === set, l => l.verdict === 'right' && !l.doubt)} | ${pc(n(l => l.verdict === 'right' && l.accent), s.n)} | ${pc(n(l => l.verdict === 'right' && l.doubt && !l.accent), s.n)} | ${n(l => l.verdict === 'wrong' && !l.doubt)} | ${n(l => l.verdict === 'wrong' && l.doubt)} | ${pc(n(l => l.verdict === 'open'), s.n)} |`);
  }
  return out.join('\n');
}
export function report(results, o) {
  const done = results.filter(r => r.bars), rows = done.flatMap(r => r.letters), cut = rows.filter(r => !r.beside), beside = rows.filter(r => r.beside), made = done.flatMap(r => r.made);
  const out = [`# Letters under painted bars, seed ${o.seed}${o.aside ? ', documents set aside' : ''}`, '', `${done.length} pages, ${done.reduce((n, r) => n + r.bars, 0)} bars, ${cut.length} letters touched, ${cut.filter(r => r.share > 0).length} of them with some ink left open. ${results.filter(r => r.error).length} pages failed, ${results.filter(r => r.why).length} had no line to use.`,
    `Letters made up inside a bar: ${made.filter(m => !m.doubt).length}, and ${made.filter(m => m.doubt).length} marked doubtful. Letters beside a bar that got lost: ${beside.filter(b => b.verdict === 'open').length} (${beside.filter(b => b.verdict === 'open' && b.near).length} touching it), changed: ${beside.filter(b => b.verdict === 'wrong').length}.`,
    `Reading time: ${(done.reduce((n, r) => n + r.ms[0], 0) / done.length).toFixed(0)} ms a page before, ${(done.reduce((n, r) => n + r.ms[1], 0) / done.length).toFixed(0)} ms with bars, ${(done.reduce((n, r) => n + r.ms[2], 0) / done.length).toFixed(0)} ms of it for cut letters.`, ''];
  const some = l => l.share > 0, sure = l => l.verdict === 'right' && !l.doubt, shows = l => l.share > 0 || l.softInk > 0, line = new Map();
  for (const r of done) for (const l of r.letters) if (!l.beside && some(l)) { const k = r.boxes.find(b => b.y === l.y)?.line; line.set(k, (line.get(k) ?? 0) + 1); }
  const most = [...line.values()].sort((a, b) => b - a), n = most.reduce((a, b) => a + b, 0);
  out.push('Rates with 95 % intervals, drawn by page:', '',
    `- Letters with some ink left open: right and sure ${interval(done, some, sure)}, right with only an accent in doubt ${interval(done, some, l => l.verdict === 'right' && !!l.accent)}, right but doubtful ${interval(done, some, l => l.verdict === 'right' && l.doubt && !l.accent)}, left open ${interval(done, some, l => l.verdict === 'open')}.`,
    ...o.kinds.filter(k => k !== 'tails').map(k => `- ${k}: right and sure ${interval(done, l => some(l) && l.kind === k, sure)}.`),
    ...(o.kinds.includes('tails') ? [`- Bars drawn as the archive's are (tails): right and sure ${interval(done, l => l.kind === 'tails', sure)} of all letters under them, ${interval(done, l => l.kind === 'tails' && shows(l), sure)} of those that show anything.`] : []),
    `- These letters stand on ${line.size} different lines of text. The ten commonest hold ${pc(most.slice(0, 10).reduce((a, b) => a + b, 0), n)} % of them.`, '', '## All bars', '', table(cut), '');
  out.push('## Letters with some ink left open, by font set', '', byFont(done), '');
  for (const k of o.kinds) out.push(`## ${k}`, '', table(cut.filter(r => r.kind === k)), '');
  return out.join('\n');
}

/** A row for each paper. `cuts` named the letter, or the `reader` did and cuts.js left it standing. */
export function papersTable(byPaper) {
  const out = ['| paper | bars | letters with open ink | right and sure | only an accent in doubt | doubtful | open | wrong and sure: cuts, reader | wrong, marked | made up: cuts, reader | made up, marked | lost beside a bar, touching it | changed beside | ms for cut letters |', '|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|'];
  for (const [name, results] of Object.entries(byPaper)) {
    const done = results.filter(r => r.bars), L = done.flatMap(r => r.letters), cut = L.filter(l => !l.beside), some = l => l.share > 0, S = cut.filter(some), M = done.flatMap(r => r.made), n = (R, f) => R.filter(f).length;
    out.push(`| ${name} | ${done.reduce((n, r) => n + r.bars, 0)} | ${S.length} | ${interval(done, some, l => l.verdict === 'right' && !l.doubt)} | ${interval(done, some, l => l.verdict === 'right' && !!l.accent)} | ${interval(done, some, l => l.verdict === 'right' && l.doubt && !l.accent)} | ${interval(done, some, l => l.verdict === 'open')} | ${n(cut, l => l.verdict === 'wrong' && !l.doubt && l.under)}, ${n(cut, l => l.verdict === 'wrong' && !l.doubt && !l.under)} | ${n(cut, l => l.verdict === 'wrong' && l.doubt)} | ${n(M, m => !m.doubt && m.under)}, ${n(M, m => !m.doubt && !m.under)} | ${n(M, m => m.doubt)} | ${n(L, l => l.beside && l.verdict === 'open')}, ${n(L, l => l.beside && l.verdict === 'open' && l.near)} | ${n(L, l => l.beside && l.verdict === 'wrong')} | ${Math.round(done.reduce((n, r) => n + r.ms[2], 0) / done.length)} |`);
  }
  return out.join('\n');
}

async function main(argv) {
  const o = { pages: 120, seed: 1, limit: 90, truth: join(REPO, 'bulk-out', 'cut-bench', 'truth'), workers: 12, kinds: KINDS, papers: ['plain'], list: resolve(REPO, '../recto-eval/out/bars/perfect.tsv'), pdfs: '/mnt/fast/epstein', used: resolve(REPO, '../recto-eval/holdout-used.txt') };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i], next = () => argv[++i];
    if (a === '--list') o.list = resolve(next()); else if (a === '--pdfs') o.pdfs = resolve(next()); else if (a === '--pages') o.pages = +next(); else if (a === '--seed') o.seed = next();
    else if (a === '--aside') o.aside = true; else if (a === '--kinds') o.kinds = next().split(','); else if (a === '--workers') o.workers = +next(); else if (a === '--truth') o.truth = resolve(next()); else if (a === '--out') o.out = resolve(next()); else if (a === '--used') o.used = resolve(next());
    else if (a === '--limit') o.limit = +next(); else if (a === '--fonts') o.fonts = next().split(',');
    else if (a === '--papers') { const p = next(); o.papers = p === 'all' ? [...PAPERS, ...SHAPES] : p.split(','); } else if (a === '--coloured') o.coloured = true; else if (a === '--fast') o.rounds = +next(); else if (a === '--why') o.why = true;
    else throw new Error(`unknown argument ${a}`);
  }
  o.out ??= join(REPO, 'bulk-out', 'cut-bench', `${o.aside ? 'aside-' : ''}${o.seed}`);
  if (!existsSync(o.used)) console.error(`no ${o.used}: name it with --used, or a seed draws other pages than elsewhere`);
  const used = new Set(existsSync(o.used) ? readFileSync(o.used, 'utf8').split(/\r?\n/).filter(l => l && l[0] !== '#') : []);
  const key = engineKey(), jobs = choosePages(readFileSync(o.list, 'utf8'), { ...o, pages: o.coloured ? 12 * o.pages : o.pages, used }).map((j, i) => ({ ...j, i, seed: o.seed, pdfs: o.pdfs, kinds: o.kinds, truth: o.truth, key, papers: o.papers, rounds: o.rounds, why: o.why, coloured: o.coloured })); let results = [], at = 0; const t0 = Date.now();
  await Promise.all(Array.from({ length: Math.min(o.workers, jobs.length) }, () => new Promise(res => {
    let kid, now = null, late, begun = false;
    // A page that takes minutes is given up and counted as failed, so that one page does not hold up a run.
    const give = () => { clearTimeout(late); now = o.coloured && results.filter(r => r.bars).length >= o.pages ? null : jobs[at++] ?? null; kid.send(now); if (!now) return res(); const own = kid; late = setTimeout(() => own.kill('SIGKILL'), 1000 * o.limit * o.papers.length); };
    const start = () => { kid = fork(fileURLToPath(import.meta.url), ['--worker'], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'], execArgv: ['--max-old-space-size=900'] });
      kid.on('message', m => { begun = true; if (!m.ready) { results.push(m); now = null; } give(); });
      kid.on('exit', c => { if (now) { results.push({ job: now, error: `the worker ended (${c ?? `after ${o.limit} s`})` }); now = null; start(); } else if (!begun) { console.error('A worker could not start. Is assets/glyphs there? See docs/CUT-LETTERS.md, "Repeat it".'); process.exit(1); } }); };
    start();
  })));
  results.sort((a, b) => a.job.i - b.job.i);
  if (o.coloured) { let n = 0; results = results.filter(r => r.error || (r.bars && n++ < o.pages)); }
  mkdirSync(o.out, { recursive: true });
  const byPaper = Object.fromEntries(o.papers.map(p => [p, results.map(r => ({ job: { file: r.job.file, page: r.job.page, ...(r.job.fonts ? { fonts: r.job.fonts } : {}) }, ...(r.papers ? r.papers[p] : { letters: [], why: r.why, error: r.error }) }))]));
  for (const [p, R] of Object.entries(byPaper)) writeFileSync(join(o.out, p === 'plain' ? 'letters.jsonl' : `letters.${p}.jsonl`), R.map(r => JSON.stringify(r)).join('\n') + '\n');
  const text = o.papers.length === 1 && !o.coloured ? report(byPaper[o.papers[0]], o) : `# Letters under painted bars, seed ${o.seed}${o.coloured ? ', lines in coloured ink' : ''}\n\n${results.filter(r => r.bars).length} pages. ${results.filter(r => r.error).length} failed.\n\n${papersTable(byPaper)}`; writeFileSync(join(o.out, 'report.md'), text + '\n');
  console.log(text); console.log(`${((Date.now() - t0) / 1000).toFixed(0)} s, ${o.out}`);
  for (const r of results.filter(r => r.error).slice(0, 5)) console.error(`${r.job.file} p${r.job.page}: ${r.error}`);
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) (process.argv[2] === '--worker' ? worker() : main(process.argv.slice(2))).catch(e => { console.error(e); process.exit(1); });
