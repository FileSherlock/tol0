// Can a bar make readCuts name a wrong letter as sure? cut-bench.mjs hides text
// the line's own font wrote. Here a word of a certified line is first replaced
// by drawn text that is not what the solver takes for granted, and the bar then
// covers part of that text.
//
//   control   other words and letter strings in the line's own font
//   bold italic   the same family in another style        face   another family
//   size      the same face 1 to 4 px larger or smaller    page   a font of the page, not of the line
//   spacing   the line's font with letter-spacing or kerned pairs
//   gaps      two or three spaces, or a gap no space makes, in the hidden text
//   accents   characters no keyboard has, of the font      marks  a letter with a mark no set has
//   underline   a rule under the word                      gray   the line's font in a lighter ink
//   raised    the word one or two rows higher or lower
//   joined    another font inside a word, without a space
//   signed    another font right after a sign: (word, "word, :word
//   mixed     a word of the line's font and then one of another font under the same bar
//   mined     a letter and a cut that cut-twins.mjs found to look like one other character of the
//             line's font: the worst there is, no sample. Only with --only mined --mined <its --out>
//
//   node tools/cut-foes.mjs [--pages 40] [--seed 1] [--rounds 8] [--real] [--only bold,face]
//        [--kinds start,tails] [--workers 3] [--list pages.tsv] [--pdfs <folder>] [--truth <dir>] [--out <dir>]
//
// Pages are chosen as in cut-bench.mjs, documents set aside are left out.
// --joined, --signed and --mixed put a mined case inside a word, after a sign, or
// after a word of the line's own font.
//
// Most bars (--whole 0.6) cover the drawn text from end to end and leave a few
// columns or rows of it (--few 0.6): little ink that is easily explained away.
// Every round paints one new bar on each free line of a page. With --real the
// painted page is read again by the normal reader, as in cut-bench.mjs. Without
// it the letters the bar does not touch are taken as read, which is some 15
// times faster and gives readCuts the same question.
// A line is used if drawing it again gives the page's own bytes.
// named.jsonl has one row for every letter readCuts names: characters and pixel counts, no text.
import { fork } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Engine from '../engine/ocr-engine.js';
import Cuts from '../engine/cuts.js';
import Render from '../engine/render.js';
import { KINDS, choosePages, coverAt, engineKey, freeLines, keptRead, paint, paletteOf, rngOf } from './cut-bench.mjs';

const HERE = dirname(fileURLToPath(import.meta.url)), REPO = resolve(HERE, '..');
export const FOES = ['control', 'bold', 'italic', 'face', 'size', 'page', 'spacing', 'gaps', 'accents', 'marks', 'underline', 'gray', 'raised', 'joined', 'signed', 'mixed'];
const nameOf = file => basename(file).replace(/\.pdf$/i, '').toUpperCase();

// ── the text to hide ──
const WORDS = 'about after again also because before being between both call change could day different down each even every find first from give good great hand have help here high home house into just keep kind know large last leave left letter life light line little long look made make many more most much must name never night number often only open other over page paper part people place point read right room round same school second seem show side small some sound still story such take tell than that their them then there these thing think this three time together under until very want water week well what when where which while white will with word work world would write year young Monday April London Street Office Report Table Number 2019 1,250 No. Mr. (see 10:30 A.M. U.S. #12 $45 50% e-mail P.O. III KLM WAVE Type Ally ill filling minimum'.split(' ');
const POOL = [['abcdefghijklmnopqrstuvwxyz', 60], ['ABCDEFGHIJKLMNOPQRSTUVWXYZ', 18], ['0123456789', 12], ['.,:;\'"-()/&$%@#!?*+=<>[]_', 10]];
const ACCENTS = { a: 'àâäáãå', c: 'ç', e: 'éèêë', i: 'íìîï', n: 'ñ', o: 'óòôöõ', u: 'úùûü', y: 'ýÿ', A: 'ÀÂÄÁÃ', C: 'Ç', E: 'ÉÈÊË', I: 'ÍÌÎÏ', N: 'Ñ', O: 'ÓÒÔÖÕ', U: 'ÚÙÛÜ', Y: 'ÝŸ', "'": '‘’', '"': '“”', '-': '–—', '.': '…•', S: '§', L: '£', B: 'ß', f: 'ﬁﬂ', o2: '°' };
const strings = (rnd, n) => Array.from({ length: n }, () => { let k = rnd() * 100; for (const [s, w] of POOL) { if (k < w) return s[Math.floor(rnd() * s.length)]; k -= w; } return 'e'; }).join('');

// ── fonts ──
const styleOf = name => { const m = /^(times|tnr8|arial|cour|calibri|cambria|georgia|verdana|tahoma|segoeui)(bd|b|i|z)?(?=[\d_])/.exec(name); return m ? { fam: m[1] === 'tnr8' ? 'times' : m[1], style: { bd: 'bold', b: 'bold', i: 'italic', z: 'bold italic' }[m[2]] ?? '' } : null; };
/** the sets that can stand in for `own` in this foe, by name and size */
export function setsFor(foe, own, all) {
  const me = styleOf(own.name), out = [];
  if (!me) return out;
  for (const s of all) {
    const q = styleOf(s.name), d = Math.abs(s.sizePx - own.sizePx);
    if (!q || !s.byPhy.get(0) || s.linear) continue;
    if (foe === 'bold' || foe === 'italic' ? q.fam === me.fam && q.style.includes(foe) && !me.style.includes(foe) && d <= 0.7
      : foe === 'face' ? q.fam !== me.fam && d <= 1.1
      : foe === 'size' ? q.fam === me.fam && q.style === me.style && d >= 0.3 && d <= 4 : false) out.push(s);
  }
  return out;
}

const recOf = (set, phy, ch, pen) => (set.byPhy.get(phy) ?? []).find(r => r.ch === ch && Math.abs(r.phx - (pen - Math.floor(pen))) < 1e-6);
const inkRight = r => r._right ??= r.inkC.reduce((a, c) => Math.max(a, c), 0);
const letterOf = (set, phy, ch, pen, extra = {}) => { const rec = recOf(set, phy, ch, pen); return rec && { ch, pen, adv: rec.adv, set, rec, x0: Math.floor(pen) + rec.dx + rec.inkLeft, x1: Math.floor(pen) + rec.dx + inkRight(rec) + 1, ...extra }; };

// ── one line, drawn again ──
/** the window of a list of letters: page bytes, 255 where nothing is drawn */
function draw(letters, baseline, own, phy) {
  const same = letters.filter(l => !l.dy && !l.mark && !l.lift);
  const r = same.length ? Render.renderLine(own, same.map(l => ({ ch: l.ch, pen: l.pen, set: l.set })), baseline, { phy }) : null, px = new Map();
  if (r?.missing.length) return null;
  if (r) for (let y = 0; y < r.h; y++) for (let x = 0; x < r.w; x++) { const v = r.gray[y * r.w + x]; if (v < 255) px.set((r.y0 + y) * 65536 + r.x0 + x, v); }
  const put = (rec, gx, gy, light = 0) => { for (let k = 0; k < rec.inkC.length; k++) { const key = (gy + rec.inkR[k]) * 65536 + gx + rec.inkC[k], a = rec.alpha[rec.inkR[k] * rec.w + rec.inkC[k]], e = a + (a >> 7), was = px.get(key) ?? 255; px.set(key, (was * (256 - e) + light * e) >> 8); } };
  for (const l of letters) if (!same.includes(l)) { put(l.rec, Math.floor(l.pen) + l.rec.dx, baseline + l.rec.dy + (l.dy ?? 0), l.lift ?? 0); if (l.mark) put(l.mark.rec, l.mark.gx, baseline + l.mark.rec.dy + l.mark.dy); }
  return px;
}
const quantOf = pal => { if (!pal) return null; const q = new Int32Array(256); for (let v = 0; v < 256; v++) { let d0 = Infinity, s0 = 0; pal.forEach((c, i) => { let d = 0, s = 0; for (const b of c) { d += (b - v) ** 2; s += b; } if (d < d0 || (d === d0 && s < s0)) { d0 = d; s0 = s; q[v] = i; } }); } return q; };

/** Replace a word of line t in `rec`. → the new line { letters, a, b } with the new text at a … b−1, or null */
function replace(rec, t, foe, sets, rnd, pal, quant) {
  const { w, h, body, mode } = rec, ch = mode === 1 ? 1 : 3, { L, letters, baseline } = t, phy = L.phy, pick = a => a[Math.floor(rnd() * a.length)];
  const get = key => { const o = ((key >> 16) * w + (key & 65535)) * ch; return ch === 1 ? body[o] : body[o] << 16 | body[o + 1] << 8 | body[o + 2]; };
  const col = v => { const c = pal ? pal[quant[v]] : null; return ch === 1 ? (c ? c[0] : v) : c ? c[0] << 16 | c[1] << 8 | c[2] : v * 65793; };
  const setOfGlyph = l => (l.src ? t.parts.get(l.src) : L.set);
  const old = letters.map(l => ({ ...l, set: setOfGlyph(l) }));
  const before = draw(old, baseline, L.set, phy); if (!before) return null;
  for (const [key, v] of before) if (get(key) !== col(v)) return null;                    // not what this drawing gives: leave the line alone
  const space = L.spaceAdv || 0.25 * t.sizePx, words = []; old.forEach((l, i) => { if (!i || l.pen - old[i - 1].pen - old[i - 1].adv > 0.6 * space) words.push([i, i]); words.at(-1)[1] = i + 1; });
  const fit = words.filter(([i, j]) => j - i >= 2 && i > 0); if (!fit.length) return null;
  let [i0, i1] = pick(fit); if ((foe === 'joined' || t.joined) && i1 - i0 >= 3) i0 += 1 + Math.floor(rnd() * (i1 - i0 - 2)); else if (foe === 'joined') return null;
  const own = old[i0].set, all = [...sets.values()], flush = foe === 'joined' || t.joined;
  let set = own, aim = null;
  if (foe === 'mined') { const l = t.mined.get((L.parts ?? []).join('+')); if (!l?.length) return null; aim = pick(l); const [, name, dy, lift] = /^(.*?)(?:\^(-?\d+))?(?:~(\d+))?$/.exec(aim.F); aim = { ...aim, dy: +(dy ?? 0), lift: +(lift ?? 0) }; set = sets.get(name); }
  if (['bold', 'italic', 'face', 'size', 'joined', 'signed', 'mixed'].includes(foe)) { set = pick(setsFor(['joined', 'signed', 'mixed'].includes(foe) ? pick(['bold', 'italic', 'face', 'size']) : foe, own, all)); if (!set) return null; }
  if (foe === 'page') { set = pick(t.others); if (!set) return null; }
  const p2 = set === own ? phy : 0, recs = set.byPhy.get(p2); if (!recs) return null;
  const has = new Set(recs.map(r => r.ch)), r0 = rnd();
  let text = r0 < 0.45 ? pick(WORDS) : r0 < 0.6 ? old.slice(i0, i1).map(l => l.ch).join('') : strings(rnd, 2 + Math.floor(rnd() * 9));
  text = [...text].filter(c => has.has(c));
  if (aim) {                                                                             // the letter in question, and letters the bar hides whole
    const [, how, n] = /^(start|end|tops|feet)(-?\d+)$/.exec(aim.cut), shows = c => { const r = recs.find(r => r.ch === c), y = k => r.dy + r.inkR[k] + aim.dy; for (let k = 0; k < r.inkC.length; k++) if (how === 'tops' ? y(k) < +n : how === 'feet' && y(k) >= +n) return true; return false; };
    const quiet = text.filter(c => !shows(c)).slice(0, 6), k = how === 'start' ? 0 : how === 'end' ? quiet.length : Math.floor(rnd() * (quiet.length + 1)); text = [...quiet.slice(0, k), aim.ch, ...quiet.slice(k)]; aim.at = k; aim.how = how; aim.n = +n;
  } else if (text.length < 2) return null;
  if (foe === 'accents') { let n = 0; text = text.map(c => { const alt = ACCENTS[c] && [...ACCENTS[c]].filter(q => has.has(q)); if (alt?.length && rnd() < 0.7) { n++; return pick(alt); } return c; }); if (!n) return null; }
  const flat = rnd() < 0.5 ? (Math.floor(rnd() * 9) - 3) / 4 : null, kern = () => (foe === 'spacing' ? flat ?? (rnd() < 0.3 ? -(1 + Math.floor(rnd() * 7)) / 4 : 0) : 0);
  const made = []; let x = old[i0].pen, marked = 0;
  const sign = foe === 'signed' || t.signed ? letterOf(own, phy, pick(['(', '"', ':', '/', '-']), old[i0].pen) : null; if (sign) x += sign.adv; else if (sign === undefined) return null;
  const lead = []; if (foe === 'mixed' || t.mixed) { for (const c of pick(WORDS.filter(w => /^[a-z]{3,8}$/i.test(w)))) { const l = letterOf(own, phy, c, Render.snapX(x)); if (!l) return null; lead.push(l); x += l.adv; } x += space; }
  if (aim) { let e = x; for (const c of text.slice(0, aim.at)) e += recs.find(r => r.ch === c).adv; if (!flush && !sign) x += ((aim.phx - e) % 1 + 1) % 1; }
  for (const c of text) {
    const l = letterOf(set, p2, c, Render.snapX(x)); if (!l) return null;
    if (aim?.dy) l.dy = aim.dy; if (aim?.lift) l.lift = aim.lift;
    if (foe === 'raised') l.dy = flatRow(rnd, made);
    if (foe === 'gray') l.lift = made[0]?.lift ?? 40 + Math.floor(rnd() * 110);
    if (foe === 'marks' && /[a-zA-Z]/.test(c) && rnd() < 0.7) {
      const dot = letterOf(set, p2, pick(['.', "'", ',']), Render.snapX(x + l.adv / 2 - 1.5)); if (!dot) return null;
      const below = rnd() < 0.5; l.mark = { rec: dot.rec, gx: Math.floor(dot.pen) + dot.rec.dx, dy: below ? Math.max(2, l.rec.dy + l.rec.h - dot.rec.dy + 1) : l.rec.dy - dot.rec.dy - dot.rec.h - 1 }; marked++;
    }
    made.push(l); x += l.adv + kern();
    if (foe === 'gaps' && rnd() < 0.35) x += rnd() < 0.6 ? space * (1 + Math.floor(rnd() * 3)) : (1 + Math.floor(rnd() * 40)) / 4;
  }
  if (foe === 'marks' && !marked) return null;
  // the rest of the line follows at its own distance
  const lastOld = old[i1 - 1], rest = old.slice(i1), shift = Math.round(4 * (x - (lastOld.pen + lastOld.adv))) / 4;
  const moved = rest.map(l => letterOf(l.set, phy, l.ch, l.pen + shift, { src: l.src })); if (moved.some(l => !l)) return null;
  if (sign) made.unshift(sign); made.unshift(...lead);
  const next = [...old.slice(0, i0), ...made, ...moved], after = draw(next, baseline, L.set, phy); if (!after) return null;
  let rule = null;
  if (foe === 'underline') { const thick = rnd() < 0.6 ? 1 : 2, y = baseline + 1 + Math.floor(rnd() * 2); rule = { x0: Math.floor(old[i0].pen), x1: Math.ceil(x), y0: y, y1: y + thick }; for (let yy = rule.y0; yy < rule.y1; yy++) for (let xx = rule.x0; xx < rule.x1; xx++) after.set(yy * 65536 + xx, 0); }
  for (const key of after.keys()) { const xx = key & 65535, yy = key >> 16; if (xx < 2 || yy < 2 || xx >= w - 6 || yy >= h - 2) return null; if (!before.has(key) && get(key) !== col(255)) return null; }
  const set1 = (key, c) => { const o = ((key >> 16) * w + (key & 65535)) * ch; if (ch === 1) body[o] = c; else { body[o] = c >> 16; body[o + 1] = c >> 8 & 255; body[o + 2] = c & 255; } };
  for (const key of before.keys()) set1(key, col(255));
  for (const [key, v] of after) set1(key, col(v));
  return { ...t, letters: next, a: i0 + (sign ? 1 : 0), b: i0 + made.length, lead: lead.length, foe, font: set.name, own: own.name, aim };
}
const flatRow = (rnd, made) => made[0]?.dy ?? [-2, -1, 1, 2][Math.floor(rnd() * 4)];

// ── a bar that cuts the new text ──
/** the bar of a mined case: the whole new word but the open part in question */
function barAt({ letters: g, a, b, baseline, sizePx: s, aim, lead = 0 }) {
  const c = g[a + lead + aim.at], full = { y0: baseline - Math.round(0.92 * s), y1: baseline + Math.round(0.26 * s) }, x = { x0: g[a].x0, x1: g[b - 1].x1 };
  const r = aim.how === 'start' ? { ...full, x0: c.x0 + aim.n, x1: x.x1 } : aim.how === 'end' ? { ...full, x0: x.x0, x1: c.x1 - aim.n } : aim.how === 'tops' ? { ...x, y0: baseline + aim.n, y1: full.y1 } : { ...x, y0: full.y0, y1: baseline + aim.n };
  return r.x1 - r.x0 < 5 || r.y1 - r.y0 < 5 ? null : r;
}
export function barOn(kind, t, rnd) {
  if (t.aim) return barAt(t);
  const { letters: g, a, b, baseline, sizePx: s } = t, n = g.length, pick = (p, q) => p + Math.floor(rnd() * (q - p + 1)), soft = rnd() < 0.5, f = () => (soft ? rnd() : 0), few = rnd() < (t.few ?? 0.6), whole = rnd() < (t.whole ?? 0.6);
  const full = { y0: baseline - Math.round(0.92 * s) - f(), y1: baseline + Math.round(0.26 * s) + f() }, i = !whole ? pick(a, b - 1) : kind === 'end' ? b - 1 : a, c = g[i], wide = c.x1 - c.x0;
  if (kind === 'start' || kind === 'end') {
    if (wide < 2) return null;
    const show = few ? pick(1, Math.min(3, wide - 1)) : pick(1, wide - 1), more = whole ? b - a - 1 + pick(0, 3) : pick(0, 8);
    if (kind === 'start') { const j = Math.min(n - 1, i + more), x1 = j === n - 1 ? g[j].x1 + 4 * rnd() : Math.max(g[j].x1, g[j + 1].x0), x0 = c.x0 + show + f(); return x1 - x0 < 4 || (j < n - 1 && g[j + 1].x0 < g[j].x1) ? null : { ...full, x0, x1 }; }
    const j = Math.max(0, i - more), x0 = j === 0 ? g[0].x0 - 4 * rnd() : Math.min(g[j].x0, g[j - 1].x1), x1 = c.x1 - show - f(); return x1 - x0 < 4 || (j && g[j - 1].x1 > g[j].x0) ? null : { ...full, x0, x1 };
  }
  const i0 = Math.max(1, i - (whole ? pick(0, 2) : pick(0, 5))), j = Math.min(n - 1, whole ? b - 1 + pick(0, 2) : i + pick(0, 6)); if (g[i0 - 1].x1 > g[i0].x0 || (j < n - 1 && g[j + 1].x0 < g[j].x1)) return null;
  if (g[j].x1 - g[i0].x0 < 6) return null;
  if (kind === 'tails') { const [up, down] = s < 14.5 ? [10.894 / 13, 3.894 / 13] : [14.267 / 16, 3.4 / 16]; return { x0: Math.max(g[i0].pen, g[i0 - 1].x1), x1: j < n - 1 ? Math.min(g[j].pen + g[j].adv, g[j + 1].x0) : g[j].pen + g[j].adv, y0: baseline - up * s, y1: baseline + down * s }; }
  const x = { x0: g[i0].x0, x1: g[j].x1 }, top = Math.max(2, Math.round(0.66 * s) - 1);
  if (kind === 'tops') return { ...x, y0: baseline - (few ? pick(Math.max(1, top - 4), top) : pick(1, top)) + f(), y1: full.y1 };
  return { ...x, y0: full.y0, y1: baseline - (few ? pick(0, 2) : pick(1, top)) - f() };
}

// ── scoring ──
const hiddenOf = (l, r, base) => { let hid = 0, open = 0, soft = 0; const gx = Math.floor(l.pen) + l.rec.dx, gy = base + l.rec.dy + (l.dy ?? 0); for (let k = 0; k < l.rec.inkC.length; k++) { const a = coverAt(r, gx + l.rec.inkC[k], gy + l.rec.inkR[k]); if (a >= 255) hid++; else if (a) soft++; else open++; } return { hid, open, soft }; };
function verdict(g, letters) {
  const hit = letters.find(l => l.ch === g.ch && Math.abs(l.pen - g.pen) <= 1); if (hit) return !hit.mark ? 'right' : hit.markOpen ? 'mark seen' : 'mark hidden';
  const over = l => Math.min(l.pen + l.adv, g.pen + g.adv) - Math.max(l.pen, g.pen);
  return letters.some(l => l.ch === g.ch && over(l) > 0.5 * Math.min(l.adv, g.adv)) ? 'near' : 'wrong';
}
// ── one page ──
async function onePage(job, x) {
  const { mupdf, pageRecord, read, setOf, sitePage, sets } = x, doc = mupdf.PDFDocument.openDocument(readFileSync(join(job.pdfs, job.file)), 'application/pdf'); let rec;
  try { rec = pageRecord(doc, job.page); } finally { doc.destroy?.(); }
  if (!rec) return { job, why: 'no image' };
  const id = `${nameOf(job.file)}.p${job.page}`, base = await keptRead(join(job.truth, `${id}.json`), () => read({ ...rec, body: Buffer.from(rec.body) }), setOf), lines = freeLines(base);
  if (!lines.length) return { job, why: 'no line' };
  const names = [...new Set(base.lines.filter(L => L.sure).flatMap(L => L.glyphs.map(g => g.src ?? L.parts?.[0])))].filter(Boolean), pal = paletteOf(rec), quant = quantOf(pal), named = [], bars = [], reader = []; let cutMs = 0;
  for (let round = 0; round < job.rounds; round++) {
    const rnd = rngOf(`${job.seed} ${id} ${round}`), dark = { ...rec, body: Buffer.from(rec.body), palette: pal }, taken = [];
    for (const l of lines) {
      const foe = job.foes[Math.floor(rnd() * job.foes.length)], parts = new Map((l.L.parts ?? []).map(n => [n, setOf(n)]));
      const t = replace(dark, { ...l, parts, others: names.filter(n => !parts.has(n)).map(setOf), mined: x.mined, joined: job.joined, signed: job.signed, mixed: job.mixed }, foe, sets, rnd, pal, quant); if (!t) continue;
      let bar = null, kind; for (let k = 0; k < 12 && !bar; k++) { kind = t.aim?.how ?? job.kinds[Math.floor(rnd() * job.kinds.length)]; bar = barOn(kind, { ...t, few: job.few, whole: job.whole }, rnd); if (bar && taken.some(q => q.bar && q.bar.y1 > bar.y0 - 3 && q.bar.y0 < bar.y1 + 3)) bar = null; }
      taken.push({ ...t, kind, bar });
    }
    const cut = taken.filter(t => t.bar); if (!cut.length) continue;
    for (const t of cut) paint(dark, t.bar);
    const page = sitePage(dark); page._det = Engine.detectObjects(page);
    let kept;
    if (job.real) kept = await keptRead(join(job.truth, '..', 'foes', job.key, `${id}.${createHash('sha256').update(Buffer.from(dark.body)).digest('hex').slice(0, 12)}.json`), () => read({ ...dark, body: Buffer.from(dark.body) }), setOf);
    else kept = { objects: page._det.objects, lines: base.lines.map(L => { const t = taken.find(t => t.L === L); if (!t) return L; return { ...L, fails: [], glyphs: t.letters.filter(l => (t.L.set.parts ?? [t.L.set]).some(s => s.name === l.set.name) && !l.dy && !l.mark && !l.lift && (!t.bar || !((q => q.hid + q.soft)(hiddenOf(l, t.bar, t.baseline))))).map(l => ({ ch: l.ch, pen: l.pen, adv: l.adv, src: l.src ?? (t.L.set.parts ? l.set.name : undefined) })) }; }) };
    const had = new Set(kept.lines.flatMap(L => L.glyphs.flatMap(g => [-1, 0, 1].map(d => `${L.baseline + d} ${g.pen} ${g.ch}`)))), seen = [], t0 = performance.now(), after = Cuts.readCuts(page, kept.lines, kept.objects, { only: cut.map(t => t.bar), trace: q => seen.push(q), quant: kept.lines.some(L => L.quant) ? page.rgbQuant ?? null : null }); cutMs += performance.now() - t0;
    for (const t of cut) {
      const r = t.bar, got = after.lines.filter(M => M.baseline != null && Math.abs(M.baseline - t.baseline) <= 1).flatMap(M => M.glyphs), state = t.letters.map(l => hiddenOf(l, r, t.baseline));
      for (const l of t.letters) if (l.mark) { const m = l.mark; l.markOpen = m.rec.inkC.filter((c, k) => m.rec.inkB[k] < 200 && !coverAt(r, m.gx + c, t.baseline + m.rec.dy + m.dy + m.rec.inkR[k])).length; }
      const touched = t.letters.map((l, i) => ({ l, s: state[i], i })).filter(q => (q.s.hid || q.s.soft) && (q.s.open || q.s.soft)), fresh = got.filter(g => !had.has(`${t.baseline} ${g.pen} ${g.ch}`));
      const row = { foe: t.foe, kind: t.kind, line: t.own, font: t.font, bar: bars.length, y: t.baseline, round };
      const q = seen.find(q => q.L.baseline === t.baseline && q.bar.x0 < r.x1 + 2 && q.bar.x1 > r.x0 - 2 && q.bar.y0 < r.y1 && q.bar.y1 > r.y0), how = !q ? 'not asked' : q.why ?? (q.live.length ? (q.rough ? 'rough' : 'chain') : 'none');
      bars.push({ ...row, how, any: q?.need ? q.need.reduce((n, v) => n + v, 0) : undefined, live: q?.live?.length, cut: touched.length, cutNew: touched.filter(q => q.i >= t.a && q.i < t.b).length, right: touched.filter(({ l }) => got.some(g => !g.unproven && g.ch === l.ch && Math.abs(g.pen - l.pen) <= 1)).length });
      for (const g of fresh) { const v = verdict(g, t.letters), under = t.letters.filter(l => l.pen < g.pen + g.adv && l.pen + l.adv > g.pen).map(l => l.ch).join(''); named.push({ ...row, inside: g.pen + g.adv / 2 > t.letters[t.a].pen && g.pen + g.adv / 2 < t.letters[t.b - 1].pen + t.letters[t.b - 1].adv, as: g.ch, is: v === 'wrong' ? under : undefined, pen: g.pen, v, doubt: !!g.unproven, src: g.src, open: g.visible, hidden: g.clip, rough: !!q?.rough, any: q?.need ? q.need.reduce((n, v) => n + v, 0) : undefined }); }
      if (job.real) for (const g of got) if (!fresh.includes(g) && verdict(g, t.letters) === 'wrong') reader.push({ ...row, as: g.ch, pen: g.pen, doubt: !!g.unproven, clip: g.clip, visible: g.visible });
    }
  }
  return { job, named, bars, reader, cutMs: Math.round(cutMs) };
}

async function worker() {
  const mupdf = await import('mupdf'), { openLibrary, sitePage, readSitePage } = await import('./site-read.mjs'), { pageRecord } = await import('./rasterize-mupdf.mjs'), library = openLibrary();
  const sets = new Map([...library.bundle.dir.keys()].map(n => [n, library.setOf(n)]));
  const read = async rec => { const t = performance.now(), r = await readSitePage(sitePage(rec), library, { sampleMs: 4000 }); return { ...r, ms: performance.now() - t }; };
  const mined = new Map(), read1 = job => { if (job.mined && !mined.size) for (const f of readdirSync(job.mined)) mined.set(f.replace(/\.json$/, ''), JSON.parse(readFileSync(join(job.mined, f), 'utf8'))); return mined; };
  process.on('message', async job => { if (!job) process.exit(0); try { process.send(await onePage(job, { mined: read1(job), mupdf, pageRecord, read, setOf: n => library.setOf(n), sitePage, sets })); } catch (e) { process.send({ job, error: String(e?.stack ?? e).slice(0, 600) }); } });
  process.send({ ready: true });
}

export function report(results, o) {
  const done = results.filter(r => r.bars?.length), bars = done.flatMap(r => r.bars), named = done.flatMap(r => r.named), sum = (a, f) => a.reduce((n, q) => n + f(q), 0), per = (n, of) => (of ? (1000 * n / of).toFixed(1) : '–');
  const table = (key, groups) => ['| | bars | cut letters with open ink | right and sure % | sure wrong | per 1,000 | of them rough | right letter, other place | sure, its mark in sight | sure, its mark hidden | marked, wrong |', '|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|', ...groups.map(k => { const B = bars.filter(b => k === 'all' || b[key] === k), N = named.filter(g => k === 'all' || g[key] === k), cut = sum(B, b => b.cut), w = N.filter(g => g.v === 'wrong' && !g.doubt); return `| ${k} | ${B.length} | ${cut} | ${(100 * sum(B, b => b.right) / cut).toFixed(1)} | ${w.length} | ${per(w.length, cut)} | ${w.filter(g => g.rough).length} | ${N.filter(g => g.v === 'near' && !g.doubt).length} | ${N.filter(g => g.v === 'mark seen' && !g.doubt).length} | ${N.filter(g => g.v === 'mark hidden' && !g.doubt).length} | ${N.filter(g => g.v === 'wrong' && g.doubt).length} |`; })].join('\n');
  const steps = [[0, 2], [3, 3], [4, 4], [5, 5], [6, 7], [8, 9], [10, 12], [13, 16], [17, 24], [25, 40], [41, 999]], by = rough => ['| open pixels matched | sure letters | wrong | % |', '|---|---:|---:|---:|', ...steps.map(([a, b]) => { const N = named.filter(g => !g.doubt && !!g.rough === rough && g.open >= a && g.open <= b), w = N.filter(g => g.v === 'wrong').length; return `| ${a}–${b} | ${N.length} | ${w} | ${N.length ? (100 * w / N.length).toFixed(1) : '–'} |`; })].join('\n');
  return [`# Hidden text that is not what the solver assumes, seed ${o.seed}, ${o.real ? 'read again' : 'letters outside the bar taken as read'}`, '', `${done.length} pages, ${results.filter(r => r.error).length} failed, ${results.filter(r => r.why).length} without a line. ${(sum(done, r => r.cutMs) / Math.max(1, bars.length)).toFixed(0)} ms a bar.${o.real ? ` Wrong and sure by the normal reader: ${done.flatMap(r => r.reader).filter(g => !g.doubt).length}.` : ''}`, '', table('foe', [...o.foes, 'all']), '', table('kind', [...o.kinds, 'all']), '', '## a chain explains all ink', '', by(false), '', '## rough', '', by(true), ''].join('\n');
}

async function main(argv) {
  const o = { pages: 40, seed: '1', rounds: 8, workers: 3, kinds: KINDS, foes: FOES, truth: join(REPO, 'bulk-out', 'cut-foes', 'truth'), list: resolve(REPO, '../recto-eval/out/bars/perfect.tsv'), pdfs: '/mnt/fast/epstein', used: resolve(REPO, '../recto-eval/holdout-used.txt') };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i], next = () => argv[++i];
    if (a === '--pages') o.pages = +next(); else if (a === '--list') o.list = resolve(next()); else if (a === '--pdfs') o.pdfs = resolve(next()); else if (a === '--seed') o.seed = next(); else if (a === '--rounds') o.rounds = +next(); else if (a === '--real') o.real = true; else if (a === '--few') o.few = +next(); else if (a === '--whole') o.whole = +next(); else if (a === '--only') o.foes = next().split(','); else if (a === '--kinds') o.kinds = next().split(',');
    else if (a === '--workers') o.workers = +next(); else if (a === '--truth') o.truth = resolve(next()); else if (a === '--joined') o.joined = true; else if (a === '--signed') o.signed = true; else if (a === '--mixed') o.mixed = true; else if (a === '--mined') o.mined = resolve(next()); else if (a === '--out') o.out = resolve(next()); else throw new Error(`unknown argument ${a}`);
  }
  o.out ??= join(REPO, 'bulk-out', 'cut-foes', o.seed);
  const used = new Set(existsSync(o.used) ? readFileSync(o.used, 'utf8').split(/\r?\n/).filter(l => l && l[0] !== '#') : []), key = engineKey();
  const jobs = choosePages(readFileSync(o.list, 'utf8'), { ...o, used }).map((j, i) => ({ ...j, i, seed: o.seed, pdfs: o.pdfs, kinds: o.kinds, foes: o.foes, truth: o.truth, rounds: o.rounds, real: o.real, few: o.few, whole: o.whole, joined: o.joined, signed: o.signed, mixed: o.mixed, mined: o.mined, key })), results = [], t0 = Date.now(); let at = 0;
  await Promise.all(Array.from({ length: Math.min(o.workers, jobs.length) }, () => new Promise(res => {
    let kid, now = null; const give = () => { now = jobs[at++] ?? null; kid.send(now); if (!now) res(); };
    const start = () => { kid = fork(fileURLToPath(import.meta.url), ['--worker'], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'], execArgv: ['--max-old-space-size=900'] });
      kid.on('message', m => { if (!m.ready) { results.push(m); now = null; } give(); }); kid.on('exit', c => { if (now) { results.push({ job: now, error: `the worker ended (${c})` }); now = null; start(); } }); };
    start();
  })));
  results.sort((a, b) => a.job.i - b.job.i); mkdirSync(o.out, { recursive: true });
  for (const [f, k] of [['named', 'named'], ['bars', 'bars'], ['reader', 'reader']]) writeFileSync(join(o.out, `${f}.jsonl`), results.flatMap(r => (r[k] ?? []).map(q => JSON.stringify({ file: r.job.file, page: r.job.page, ...q }))).join('\n') + '\n');
  const text = report(results, o); writeFileSync(join(o.out, 'report.md'), text + '\n'); console.log(text); console.log(`${((Date.now() - t0) / 1000).toFixed(0)} s, ${o.out}`);
  for (const r of results.filter(r => r.error).slice(0, 4)) console.error(`${r.job.file} p${r.job.page}: ${r.error}`);
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) (process.argv[2] === '--worker' ? worker() : main(process.argv.slice(2))).catch(e => { console.error(e); process.exit(1); });
