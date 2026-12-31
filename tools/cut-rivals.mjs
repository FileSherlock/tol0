// Is a letter readCuts names without a mark the only one that fits?
//
// An own search, apart from the solver in engine/cuts.js. It takes a painted page, the bar as it
// was painted and the letters the bar does not touch, and looks for a text whose
// open bytes are the page's, with another character (or none) at the place of a sure
// letter. Every text found is drawn again as a whole and held against the page.
//
// Three laws for the distance from one letter's end to the next pen:
//   any     2.5 px closer or any distance wider
//   strict  0.32 px, less for pairs that fonts kern, the line's own space, hidden letters
//   exact   the font's own advances, summed up (0.03 px a letter and 0.3 px a space may be off)
//
// The last two are asked only where the first finds a text. In a font of one width `any`
// also finds letters that stand off the line's ladder, which the solver rules out.
//
//   node tools/cut-rivals.mjs --seed S [--pages 40] [--rounds 3] [--few 0] [--low] [--real] [--doubt] [--workers 3]
//        [--kinds start,…,corner,strike] [--list pages.tsv] [--used <file>] [--pdfs <folder>] [--truth <dir>] [--kept <dir>] [--out <dir>]
//
// --few: the share of bars that leave only one to three rows or columns. --low: ask only for letters
// with less than a fifth of their ink open. --real: read the painted page again, or the letters
// outside the bars are taken as read. --doubt: ask for the letters in doubt that have a
// rival. The search must find one for each, or it proves nothing.
// Pages are chosen as in cut-bench.mjs, documents set aside are left out. rows.jsonl
// names single letters, no text.
import { fork } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Engine from '../engine/ocr-engine.js';
import Cuts from '../engine/cuts.js';
import { KINDS, barFor, choosePages, coverAt, engineKey, freeLines, keptRead, paint, paletteOf, rngOf, under } from './cut-bench.mjs';
import { barOn } from './cut-foes.mjs';

const HERE = dirname(fileURLToPath(import.meta.url)), REPO = resolve(HERE, '..');
// Two shapes the benchmark has not: a bar that ends inside a letter in both directions, and a low one through the middle.
export const MORE = ['corner', 'strike'];
function moreBar(kind, l, rnd) {
  const g = l.letters, n = g.length, s = l.sizePx, pick = (a, b) => a + Math.floor(rnd() * (b - a + 1)), soft = rnd() < 0.6, f = () => (soft ? rnd() : 0), i = pick(1, Math.max(1, n - 4)), j = Math.min(n - 2, i + pick(1, 9)); if (j < i) return null;
  const x0 = g[i].x0 + pick(0, Math.max(0, g[i].x1 - g[i].x0 - 1)) + f(), x1 = g[j].x1 - pick(0, Math.max(0, g[j].x1 - g[j].x0 - 1)) - f(); if (x1 - x0 < 5) return null;
  if (kind === 'strike') { const y0 = l.baseline - pick(5, Math.round(0.7 * s)) + f(); return { x0, x1, y0, y1: Math.ceil(y0) + pick(4, 6) + f() }; }
  const row = l.baseline - pick(1, Math.max(2, Math.round(0.66 * s) - 1)); return rnd() < 0.5 ? { x0, x1, y0: row + f(), y1: l.baseline + Math.round(0.26 * s) + f() } : { x0, x1, y0: l.baseline - Math.round(0.92 * s) - f(), y1: row - f() };
}
const nameOf = file => basename(file).replace(/\.pdf$/i, '').toUpperCase();
const KERNED = new Set('1:1 A:TVWYvwy’ F:,.A L:TVWYy’ P:,.A R:TVWYy T:,-.:;AOaceiorsuwy V:,-.:;AOaeioruy W:,-.:;AOaeioruy Y:,-.:;AOaeiopquv f:’f r:,-.’gqdceo v:,.eao w:,.eao y:,.eao ‘:‘ ’:s’'.split(' ').flatMap(p => [...p.slice(2)].map(c => p[0] + c)));
const plain = ch => ch.normalize('NFD')[0].replace("'", '’');
const lastOf = r => r._right ??= r.inkC.reduce((a, c) => Math.max(a, c), 0);

/**
 * The question of one bar. page: as the reader has it. bars: all painted ones. rec: the painted record.
 * t: { L, letters, baseline, recs }, letters the truth. Letters the bar comes no nearer than 1 px are given.
 */
export function question(page, quant, bars, bar, t, foreignInk, dark) {
  const { L, letters, baseline } = t, set = L.set, W = page.w, Hh = page.h;
  const near = l => { const gx = Math.floor(l.pen) + l.rec.dx, gy = baseline + l.rec.dy; for (let k = 0; k < l.rec.inkC.length; k++) { const x = gx + l.rec.inkC[k], y = gy + l.rec.inkR[k]; if (x + 1 >= Math.floor(bar.x0) - 0 && x - 1 < Math.ceil(bar.x1) && y + 1 >= Math.floor(bar.y0) && y - 1 < Math.ceil(bar.y1)) return true; } return false; };
  const free = letters.map(l => !near(l)), a = letters.reduce((m, l, i) => (free[i] && l.pen + l.adv / 2 < bar.x0 ? i : m), -1); let c = letters.findIndex((l, i) => free[i] && l.pen + l.adv / 2 > bar.x1); if (c < 0) c = letters.length;
  const A = letters[a] ?? null, C = letters[c] ?? null, before = letters.slice(0, a + 1), after = letters.slice(c);
  const X0 = Math.max(0, Math.floor(A ? A.pen - 12 : bar.x0 - 60)), X1 = Math.min(W, Math.ceil(C ? C.pen + 30 : bar.x1 + 60)), Y0 = Math.max(0, baseline - set.maxAsc), Y1 = Math.min(Hh, baseline + set.maxDesc), H = Y1 - Y0;
  const at = (x, y) => (x - X0) * H + y - Y0, n = (X1 - X0) * H;
  const cover = new Uint8Array(n), skip = new Uint8Array(n), got = new Float32Array(n);
  const pal = dark.palette ?? null;
  for (let x = X0; x < X1; x++) for (let y = Y0; y < Y1; y++) {
    const i = at(x, y); got[i] = page.gray[y * W + x];
    for (const b of bars) { const v = coverAt(b, x, y); if (v >= 255) skip[i] = 1; else if (v) cover[i] = v; }
    if (foreignInk.has(y * W + x)) skip[i] = 2;
    if (cover[i] && page.converted?.[y * W + x]) skip[i] = 2;
  }
  // The byte that shows where composite v lies under cover a
  const conv = page.converted, snaps = new Map(), snap = v => {
    if (!pal) return v; let r = snaps.get(v);
    if (r === undefined) { let best = null, d0 = Infinity; for (const c of pal) { let d = 0; for (const k of c) d += (k - v) ** 2; if (d < d0) { d0 = d; best = c; } } snaps.set(v, r = best.every(k => k === best[0]) ? best[0] : NaN); }      // no gray: this cell tells nothing
    return r; };
  const show = (i, v) => { const o = quant ? quant[v] : v, k = cover[i]; return k ? snap(under(o, k)) : o; };
  const lo = new Float32Array(n), hi = new Float32Array(n);
  for (let x = X0; x < X1; x++) for (let y = Y0; y < Y1; y++) { const i = at(x, y), p = y * W + x; lo[i] = hi[i] = got[i]; if (!cover[i] && conv?.[p]) { lo[i] = page.bandLo[p]; hi[i] = page.bandHi[p]; } }
  const ok = (i, v) => { if (skip[i]) return true; if (lo[i] !== hi[i] || (!cover[i] && conv?.[(Y0 + i % H) * W + X0 + Math.floor(i / H)])) return v >= lo[i] && v <= hi[i]; const w = show(i, v); return w === got[i] || w !== w; };
  const mayBe = (i, v) => skip[i] || (lo[i] !== hi[i] ? v >= lo[i] : !(show(i, v) < got[i]));         // other ink can only darken
  const paper = new Uint8Array(n); for (let i = 0; i < n; i++) paper[i] = ok(i, 255) ? 1 : 0;
  const colNeed = new Int32Array(X1 - X0 + 1); for (let x = 0; x < X1 - X0; x++) for (let r = 0; r < H; r++) if (!paper[x * H + r]) colNeed[x]++;
  const nodes = [], blind = new Map();
  const pen0 = A ? A.pen + A.adv - 2 : X0 + 3, pen1 = C ? C.pen : X1 - 1;
  for (const r of set.byPhy.get(L.phy) ?? []) {
    const gy = baseline + r.dy;
    for (let pi = Math.floor(pen0); pi + r.phx < pen1; pi++) {
      const pen = pi + r.phx, gx = pi + r.dx; if (pen < pen0 || gx < X0 || gx + r.w > X1 || gy < Y0 || gy + r.h > Y1) continue;
      let seen = 0, good = true;
      for (let k = 0; k < r.inkC.length; k++) { const i = (gx - X0 + r.inkC[k]) * H + gy - Y0 + r.inkR[k]; if (skip[i]) continue; const v = r.inkB[k]; if (!mayBe(i, v)) { good = false; break; } if (show(i, v) !== show(i, 255)) seen++; }
      if (!good) continue;
      if (seen) nodes.push({ r, ch: r.ch, pen, q: Math.round(4 * (pen - X0)), gx, gy, x0: gx + r.inkLeft, x1: gx + lastOf(r) + 1, end: pen + r.adv, seen });
      else { const q = Math.round(4 * (pen - X0)); if (!blind.has(q)) blind.set(q, []); if (!blind.get(q).some(b => b.ch === r.ch && b.adv === r.adv)) blind.get(q).push({ r, ch: r.ch, adv: r.adv, pen, q }); }
    }
  }
  nodes.sort((p, q) => p.pen - q.pen || p.x0 - q.x0);
  return { page, L, set, A, C, before, after, X0, X1, Y0, Y1, H, ok, show, skip, cover, got, paper, colNeed, nodes, blind, baseline, bar, space: L.spaceAdv || 0.25 * set.sizePx };
}

// ── distances ──
export function lawsOf(Q, letters) {
  const { space: sp } = Q, gaps = []; for (let i = 1; i < letters.length; i++) { const d = letters[i].pen - letters[i - 1].pen - letters[i - 1].adv; if (d > 1.2) gaps.push(d); }
  const near = gaps.filter(d => d > 0.6 * sp && d < 1.7 * sp).sort((a, b) => a - b), mid = near[near.length >> 1], one = near.length > 1 && near.at(-1) - near[0] < 0.7 ? mid : 0;
  return {
    any: { back: 2.5, free: true, step: (a, b, d) => d >= -2.5 },
    strict: { back: 2.3, step: (a, b, d) => Math.abs(d) <= 0.32 || (d < 0 && d >= -2.3 && KERNED.has(plain(a) + plain(b))) || (one ? [1, 2, 3].some(k => Math.abs(d - k * one) <= 0.4) : d >= 0.65 * sp && d <= 2.6 * sp) },
    exact: { sum: true, spaces: one ? [one] : [], far: one ? 0.3 : 0, sp, mono: letters.length > 8 && Math.max(...letters.map(l => l.adv)) - Math.min(...letters.map(l => l.adv)) < 0.05 },
  };
}

/** A text that gives every open byte without the letters `ban` names, as [{ r, ch, pen, hidden }], or null. `most` states are tried. */
const LATE = new Error('late');
export function search(...q) { try { return find(...q); } catch (e) { if (e !== LATE) throw e; return { tried: 0, over: true }; } }
function find(Q, law, ban, { fonts = null, most = 40000, time = 10000 } = {}) {
  const stop = performance.now() + time;
  const { X0, X1, H, ok, colNeed, blind, A, C } = Q, width = X1 - X0, use = r => !fonts || !r.src || fonts.has(r.src);
  const nodes = Q.nodes.filter(q => !ban(q) && use(q.r)), size = 4 * width + 8;
  // The letters given are fixed ink.
  const fixedAt = new Uint8Array(width * H).fill(255), put = (cv, off, r, gx, gy) => { for (let k = 0; k < r.inkC.length; k++) { const x = gx + r.inkC[k] - X0, i = x * H + gy - Q.Y0 + r.inkR[k] - off; if (x < 0 || x >= width || i < 0 || i >= cv.length) continue; const v = cv[i]; if (v === 255) cv[i] = r.inkB[k]; else { const a = r.alpha[r.inkR[k] * r.w + r.inkC[k]]; cv[i] = (v * (256 - a - (a >> 7))) >> 8; } } };
  for (const l of Q.before) put(fixedAt, 0, l.rec, Math.floor(l.pen) + l.rec.dx, Q.baseline + l.rec.dy);
  const minLeft = Math.min(0, ...nodes.map(q => q.x0 - q.pen)), minAdv = Math.min(...(Q.L.set.byPhy.get(Q.L.phy) ?? []).map(r => r.adv));
  const byPen = Array.from({ length: size }, () => []); for (const q of nodes) byPen[q.q].push(q);
  // Pens the next letter can have after `end`, through letters that leave no trace
  const hidden = q => (blind.get(q) ?? []).filter(b => use(b.r));
  const nextOf = law.sum ? nextExact() : law.free ? nextAny() : nextPair();
  function nextAny() {
    const memo = new Map(), list = [{ c: null, d: 0, way: null }];
    return e => { const from = Math.max(0, Math.ceil(4 * (e - law.back - X0) - 1e-6)); let hit = memo.get(from); if (!hit) { hit = new Map(); for (let q = from; q < size; q++) hit.set(q, list); memo.set(from, hit); } return hit; };
  }
  function nextPair() {
    const memo = new Map(), lo = -law.back, D = (e, ch) => { const out = []; for (let q = Math.max(0, Math.ceil(4 * (e + lo - X0) - 1e-6)); q < size; q++) { const d = X0 + q / 4 - e; if (d > 40) break; out.push([q, d]); } return out; };
    return (e, ch) => {
      const key = Math.round(64 * (e - X0)) + '|' + plain(ch ?? ''); let hit = memo.get(key); if (hit) return hit;
      const pens = new Map(), stack = [[e, ch, null]], done = new Set();                 // pen → how to get there; a pair rule needs the letter before
      while (stack.length) { if (performance.now() > stop) throw LATE; const [f, c, way] = stack.pop(); for (const [q, d] of D(f, c)) { const plainStep = c == null || law.step(c, '\u0000', d);
        if (!pens.has(q)) pens.set(q, []); const list = pens.get(q); if (list.length < 12 && !list.some(o => o.c === c && o.d === d)) list.push({ c, d, way });
        for (const b of hidden(q)) { if (!plainStep && !law.step(c, b.ch, d)) continue; const g = b.pen + b.adv, k = Math.round(16 * (g - X0)) + plain(b.ch); if (done.has(k)) continue; done.add(k); stack.push([g, b.ch, { b, way }]); } } }
      memo.set(key, hit = pens); return hit;
    };
  }
  function nextExact() {
    // Where the pen really is lies in a range, a quarter pixel wide at most. Advances add up.
    const memo = new Map();
    return (range, ch) => {
      const key = range.map(v => Math.round(32 * v)).join() + plain(ch ?? ''); let hit = memo.get(key); if (hit) return hit;
      const pens = new Map(), stack = [[range, null, 0, ch]], done = new Set();
      while (stack.length) { if (performance.now() > stop) throw LATE; const [[a, b], way, sp, was] = stack.pop();
        for (let q = Math.max(0, Math.round(4 * (a - X0))); q <= Math.min(size - 1, Math.round(4 * (b - X0))); q++) {
          const p = X0 + q / 4, r = [Math.max(a, p - 0.13), Math.min(b, p + 0.13)]; if (r[0] > r[1]) continue;
          if (!pens.has(q)) pens.set(q, []); if (pens.get(q).length < 12) pens.get(q).push({ range: r, way, was: sp ? null : was });
          for (const h of hidden(q)) { const g = [r[0] + h.adv - 0.03, r[1] + h.adv + 0.03], k = Math.round(16 * g[0]) + '|' + Math.round(16 * g[1]) + plain(h.ch); if (g[0] > X1 || done.has(k)) continue; done.add(k); stack.push([g, { b: h, way }, 0, h.ch]); }
        }
        if (!sp && was != null && !law.mono) for (let q = Math.max(0, Math.round(4 * (a - 2.3 - X0))); q < Math.round(4 * (a - X0)); q++) {      // closer, for a pair that fonts kern
          const p = X0 + q / 4, r = [p - 0.13, p + 0.13]; if (!pens.has(q)) pens.set(q, []); if (pens.get(q).length < 12) pens.get(q).push({ range: r, way, was, pair: true });
          for (const h of hidden(q)) { if (!KERNED.has(plain(was) + plain(h.ch))) continue; const g = [r[0] + h.adv - 0.03, r[1] + h.adv + 0.03], k = Math.round(16 * g[0]) + '|' + Math.round(16 * g[1]) + plain(h.ch); if (g[0] > X1 || done.has(k)) continue; done.add(k); stack.push([g, { b: h, way }, 0, h.ch]); }
        }
        if (sp < 3 && law.spaces.length) { const g = [a + law.spaces[0] - law.far, b + law.spaces[0] + law.far], k = 's' + sp + Math.round(16 * g[0]) + '|' + Math.round(16 * g[1]); if (!done.has(k) && g[0] < X1) { done.add(k); stack.push([g, way, sp + 1, null]); } }
        else if (sp < 1 && !law.spaces.length) { const g = [a + 0.65 * law.sp, b + 2.6 * law.sp], k = 't' + Math.round(16 * g[0]) + '|' + Math.round(16 * g[1]); if (!done.has(k) && g[0] < X1) { done.add(k); stack.push([g, way, 3, null]); } }
      }
      memo.set(key, hit = pens); return hit;
    };
  }
  const T = 48, start = A ? Math.floor(A.pen + A.adv - law.backOr(1.5) + minLeft) - 1 : X0;
  const verify = (cv, off, from, to) => { for (let x = Math.max(from, X0); x < Math.min(to, X1); x++) for (let r = 0; r < H; r++) { const i = (x - X0) * H + r; if (!ok(i, i - off >= 0 && i - off < cv.length ? cv[i - off] : 255)) return false; } return true; };
  const firstNeed = new Int32Array(width + 2); { let f = X1; for (let x = width; x >= 0; x--) { if (colNeed[x]) f = X0 + x; firstNeed[x] = f; } }
  const V0 = Math.max(X0, start), first = { V: V0, cv: fixedAt.slice((V0 - X0) * H, Math.min(width, V0 - X0 + T) * H), R: A ? Math.floor(A.pen) + A.rec.dx + A.rec.w : X0, e: A ? (law.sum ? [A.pen - 0.125 + A.adv, A.pen + 0.125 + A.adv] : A.pen + A.adv) : null, ch: A?.ch ?? null, from: null, node: null };
  const seen = new Set(), stack = [first]; let tried = 0;
  const startAny = new Map(); if (!A) for (let q = 0; q < size; q++) startAny.set(q, law.sum ? [{ range: [X0 + q / 4 - 0.125, X0 + q / 4 + 0.125], way: null }] : [{ c: null, d: 0, way: null }]);
  // The last letter of a text: the given letter C, or white paper to the end
  const closes = (s, pens) => {
    const cv = new Uint8Array(Math.max(0, X1 - s.V) * H).fill(255); cv.set(s.cv.subarray(0, Math.min(s.cv.length, cv.length)));
    let how = null; if (C) { const q = Math.round(4 * (C.pen - X0)); const list = pens.get(q); if (!list) return null; how = law.sum ? list.find(o => !o.pair || KERNED.has(plain(o.was) + plain(C.ch))) : list.find(o => o.c == null || law.step(o.c, C.ch, o.d)); if (!how) return null; }
    for (const l of Q.after) if (Math.floor(l.pen) + l.rec.dx + l.rec.w < X1) put(cv, (s.V - X0) * H, l.rec, Math.floor(l.pen) + l.rec.dx, Q.baseline + l.rec.dy);
    const to = C ? Math.floor(C.pen) + C.rec.dx + lastOf(C.rec) + 1 : X1; return verify(cv, (s.V - X0) * H, s.V, Math.min(to, X1)) ? { way: how?.way ?? null } : null;
  };
  while (stack.length) {
    const s = stack.pop(); if (++tried > most || performance.now() > stop) return { tried, over: true };
    const pens = s.e == null ? startAny : nextOf(s.e, s.ch), end = closes(s, pens);
    if (end) {
      const text = [], hide = w => { for (; w; w = w.way) text.push({ r: w.b.r, ch: w.b.ch, pen: w.b.pen, hidden: true }); };
      hide(end.way); for (let q = s; q.node; q = q.from) { text.push({ r: q.node.r, ch: q.node.ch, pen: q.node.pen }); hide(q.way); } return { tried, text: text.reverse() };
    }
    const need = firstNeed[Math.min(width, Math.max(s.V, s.R) - X0)];
    for (const [q, list] of pens) for (const nd of byPen[q]) {
      const how = law.sum ? list.filter(o => !o.pair || KERNED.has(plain(o.was) + plain(nd.ch))) : [list.find(o => o.c == null || law.step(o.c, nd.ch, o.d))]; if (!how[0]) continue;
      const V = Math.max(s.V, Math.min(X1, Math.floor(nd.pen + Math.max(minAdv, nd.r.adv) - law.backOr(1.5) + minLeft) - 1));
      if (nd.x0 > need && need < V) continue;
      const cv = new Uint8Array(Math.min(width - (s.V - X0), T + V - s.V) * H).fill(255); cv.set(s.cv.subarray(0, Math.min(cv.length, s.cv.length))); put(cv, (s.V - X0) * H, nd.r, nd.gx, nd.gy);
      if (!verify(cv, (s.V - X0) * H, s.V, V)) continue;
      const rest = cv.slice((V - s.V) * H), R = Math.max(s.R, nd.x1);
      let sum = ''; for (let i = 0; i < Math.max(0, R - V) * H && i < rest.length; i++) sum += String.fromCharCode(rest[i]);
      for (const o of how) { const e = law.sum ? [o.range[0] + nd.r.adv - 0.03, o.range[1] + nd.r.adv + 0.03] : nd.end, key = `${law.sum ? e.map(v => Math.round(32 * v)) : Math.round(64 * e)}|${law.free ? '' : nd.ch}|${V}|${sum}`; if (seen.has(key)) continue; seen.add(key); stack.push({ V, cv: rest, R, e, ch: nd.ch, from: s, node: nd, way: o.way }); }
    }
  }
  return { tried, text: null };
}

/** Draw the whole text between the given letters and count the open bytes that differ from the page. */
export function wrongBytes(Q, text) {
  const { X0, X1, Y0, H, ok } = Q, cv = new Uint8Array((X1 - X0) * H).fill(255), all = [...Q.before.map(l => ({ r: l.rec, pen: l.pen })), ...text, ...Q.after.map(l => ({ r: l.rec, pen: l.pen }))].sort((a, b) => a.pen - b.pen); let off = 0;
  for (const { r, pen } of all) for (let k = 0; k < r.inkC.length; k++) { const x = Math.floor(pen) + r.dx + r.inkC[k] - X0, y = Q.baseline + r.dy + r.inkR[k] - Y0; if (x < 0 || x >= X1 - X0) continue; const i = x * H + y; if (cv[i] === 255) cv[i] = r.inkB[k]; else { const a = r.alpha[r.inkR[k] * r.w + r.inkC[k]]; cv[i] = (cv[i] * (256 - a - (a >> 7))) >> 8; } }
  const from = Q.A ? Math.floor(Q.A.pen) - X0 : 0, to = (Q.C ? Math.floor(Q.C.pen) + Q.C.rec.dx + lastOf(Q.C.rec) + 1 : X1) - X0;
  for (let i = from * H; i < to * H; i++) if (!ok(i, cv[i])) off++;
  return off;
}

// ── pages ──
async function onePage(job, x) {
  const { mupdf, pageRecord, read, setOf, sitePage } = x, doc = mupdf.PDFDocument.openDocument(readFileSync(join(job.pdfs, job.file)), 'application/pdf'); let rec;
  try { rec = pageRecord(doc, job.page); } finally { doc.destroy?.(); }
  if (!rec) return { job, why: 'no image' };
  const id = `${nameOf(job.file)}.p${job.page}`, base = await keptRead(join(job.truth, `${id}.json`), () => read({ ...rec, body: Buffer.from(rec.body) }), setOf), lines = freeLines(base); for (const L of base.lines) L.fails ??= []; if (!lines.length) return { job, why: 'no line' };
  const out = [], t = { cut: 0, search: 0 }; let bars = 0;
  for (let round = 0; round < job.rounds; round++) {
    const rnd = rngOf(`rivals ${job.seed} ${id} ${round}`), taken = [], dark = { ...rec, body: Buffer.from(rec.body) };
    for (const l of lines) for (let k = 0; k < 6; k++) {
      const kind = job.kinds[Math.floor(rnd() * job.kinds.length)]; let bar;
      if (MORE.includes(kind)) { bar = moreBar(kind, l, rnd); if (bar && bar.y1 - bar.y0 < 4) bar = null; } else if (rnd() < job.few) { const n = l.letters.length, a = 1 + Math.floor(rnd() * Math.max(1, n - 4)), b = Math.min(n - 1, a + 2 + Math.floor(rnd() * 8)); bar = barOn(kind, { ...l, a, b, few: 1, whole: 0.5 }, rnd); } else bar = barFor(kind, l, rnd);
      if (!bar || base.objects.some(o => o.x0 < bar.x1 + 2 && o.x1 > bar.x0 - 2 && o.y0 < bar.y1 + 2 && o.y1 > bar.y0 - 2) || taken.some(q => q.bar.y1 > bar.y0 - 3 && q.bar.y0 < bar.y1 + 3)) continue;
      taken.push({ ...l, kind, bar }); break;
    }
    if (!taken.length) continue;
    dark.palette = paletteOf(rec, taken.map(q => q.bar)); for (const q of taken) paint(dark, q.bar);
    const page = sitePage(dark); page._det = Engine.detectObjects(page);
    const hit = (l, q) => { let n = 0; const gx = Math.floor(l.pen) + l.rec.dx, gy = q.baseline + l.rec.dy; for (let k = 0; k < l.rec.inkC.length; k++) if (coverAt(q.bar, gx + l.rec.inkC[k], gy + l.rec.inkR[k])) n++; return n; };
    const again = job.real ? await keptRead(join(job.kept, job.key, `${id}.${createHash('sha256').update(Buffer.from(dark.body)).digest('hex').slice(0, 12)}.json`), () => read({ ...dark, body: Buffer.from(dark.body) }), setOf) : null;
    const kept = again?.lines ?? base.lines.map(L => { const q = taken.find(q => q.L === L); return q ? { ...L, fails: [], glyphs: q.letters.filter(l => !hit(l, q)).map(({ ch, pen, adv, src }) => ({ ch, pen, adv, src })) } : L; });
    const seen = [], quant = kept.some(L => L.quant) ? page.rgbQuant ?? null : null, t0 = performance.now(), after = Cuts.readCuts(page, kept, again?.objects ?? page._det.objects, { only: taken.map(q => q.bar), quant, trace: q => seen.push(q) }).lines; t.cut += performance.now() - t0;
    for (const q of taken) {
      bars++;
      const now = after.filter(M => M.baseline != null && Math.abs(M.baseline - q.baseline) <= 1 && M.set).flatMap(M => M.glyphs), foreign = new Set();
      for (const M of base.lines) if (M !== q.L && M.set && M.baseline != null && Math.abs(M.baseline - q.baseline) < 60) for (const g of M.glyphs) { const r = (M.set.byPhy.get(M.phy) ?? []).find(r => r.ch === g.ch && Math.abs(r.phx - (g.pen - Math.floor(g.pen))) < 1e-6 && (!g.src || !r.src || r.src === g.src)); if (r) for (let k = 0; k < r.inkC.length; k++) foreign.add((M.baseline + r.dy + r.inkR[k]) * page.w + Math.floor(g.pen) + r.dx + r.inkC[k]); }
      const sure = q.letters.map(l => { const n = hit(l, q); if (!n) return null; const g = now.find(g => g.ch === l.ch && Math.abs(g.pen - l.pen) <= 1); let open = 0, all = 0; const gx = Math.floor(l.pen) + l.rec.dx, gy = q.baseline + l.rec.dy; for (let k = 0; k < l.rec.inkC.length; k++) { const v = 255 - l.rec.inkB[k]; all += v; if (!coverAt(q.bar, gx + l.rec.inkC[k], gy + l.rec.inkR[k])) open += v; } return { l, g, share: open / all, open: l.rec.inkC.length - n }; }).filter(Boolean);
      // Letters with open ink that the solver's own chains leave out: a chain is missing.
      const T = seen.filter(k => Math.abs(k.L.baseline - q.baseline) <= 1 && k.bar.x0 < q.bar.x1 + 2 && k.bar.x1 > q.bar.x0 - 2 && k.bar.y0 < q.bar.y1 && k.bar.y1 > q.bar.y0).at(-1), needs = T?.need ? s => { const w = T.X1 - T.X0, r = s.l.rec; for (let k = 0; k < r.inkC.length; k++) { const x = Math.floor(s.l.pen) + r.dx + r.inkC[k] - T.X0, y = q.baseline + r.dy + r.inkR[k] - T.Y0; if (x >= 0 && x < w && y >= 0 && y < T.Y1 - T.Y0 && T.need[y * w + x]) return true; } return false; } : null;
      if (!T) out.push({ kind: q.kind, lost: 'not asked', y: q.baseline, round, bar: q.bar, n: sure.length }); else if (!T.nodes) { if (sure.some(s => s.open)) out.push({ kind: q.kind, lost: T.why, y: q.baseline, round, bar: q.bar, n: sure.length, unmarked: sure.filter(s => s.g && !s.g.unproven).length }); }
      else for (const s of sure) if (needs(s)) { const same = k => k.r.ch === s.l.ch && Math.abs(k.pen - s.l.pen) < 0.1, node = T.nodes.some(same); if (!T.live.some(same)) out.push({ kind: q.kind, lost: node ? (T.rough ? 'rough' : 'no chain has it') : 'does not fit', rough: T.rough, of: s.l.ch, pen: s.l.pen, set: s.l.src ?? q.L.font, share: +s.share.toFixed(3), y: q.baseline, round, bar: q.bar, live: T.live.length, as: s.g ? (s.g.unproven ? 'doubt' : 'sure') : 'open' }); }
      const wrong = now.filter(g => !g.unproven && g.pen + g.adv > q.bar.x0 - 1 && g.pen < q.bar.x1 + 1 && !q.letters.some(l => l.ch === g.ch && Math.abs(g.pen - l.pen) <= 1)).map(g => g.ch);
      if (wrong.length) out.push({ kind: q.kind, wrong: wrong.join(''), y: q.baseline, round, bar: q.bar });
      const ask = sure.filter(s => s.g && (job.doubt ? s.g.unproven && s.g.also : !s.g.unproven) && (!job.low || s.share < 0.2)); if (!ask.length) continue;
      const Q = question(page, quant, taken.map(q => q.bar), q.bar, q, foreign, dark), laws = lawsOf(Q, q.letters); for (const k of Object.values(laws)) k.backOr = d => k.back ?? (k.sum ? 0.3 : d);
      const used = new Set(base.lines.filter(L => L.sure).flatMap(L => L.glyphs.map(g => g.src))), t1 = performance.now(), truth = search(Q, laws.any, () => false, { time: 3000 }), truthOk = truth.text ? wrongBytes(Q, truth.text) : -1;
      let own = null, tired = false;
      for (const s of ask) {
        const ban = nd => nd.ch === s.l.ch && Math.abs(nd.pen - s.l.pen) <= 1, row = { kind: q.kind, ch: s.l.ch, own: !s.g.under, set: s.l.src ?? q.L.font, share: +s.share.toFixed(3), open: s.open, y: q.baseline, pen: s.l.pen, round, bar: q.bar, truth: truthOk, nodes: Q.nodes.length, lin: !!Q.set.linear };
        for (const k of job.doubt ? ['any'] : ['any', 'strict', 'exact']) { if (k !== 'any' && !row.any?.text && !row.any?.over) break; const f = search(Q, laws[k], ban, { fonts: k === 'any' ? null : used, time: k === 'any' ? (tired ? 300 : 4000) : 2000 }); if (k === 'any' && f.over) tired = true; row[k] = { tried: f.tried, over: !!f.over, text: !!f.text }; if (f.text) { row[k].off = wrongBytes(Q, f.text); const p = f.text.filter(c => Math.abs(c.pen + c.r.adv / 2 - s.l.pen - s.l.adv / 2) < 0.5 * (c.r.adv + s.l.adv)); row[k].at = p.map(c => (c.hidden ? `(${c.ch})` : c.ch) + (c.pen - s.l.pen >= 0 ? '+' : '') + (c.pen - s.l.pen)).join(' '); row[k].n = f.text.length; if (k === 'exact') { own ??= search(Q, laws.exact, () => false); row.own = !!own.text; } } }
        out.push(row);
      }
      t.search += performance.now() - t1;
    }
  }
  return { job, rows: out, bars, ms: t };
}

async function library() {
  const mupdf = await import('mupdf'), { openLibrary, sitePage, readSitePage } = await import('./site-read.mjs'), { pageRecord } = await import('./rasterize-mupdf.mjs'), library = openLibrary();
  const read = async rec => { const t = performance.now(), r = await readSitePage(sitePage(rec), library, { sampleMs: 4000 }); return { ...r, ms: performance.now() - t }; };
  return { mupdf, pageRecord, read, setOf: n => library.setOf(n), sitePage };
}
async function worker() {
  const x = await library();
  process.on('message', async job => { if (!job) process.exit(0); try { process.send(await onePage(job, x)); } catch (e) { process.send({ job, error: String(e?.stack ?? e).slice(0, 600) }); } });
  process.send({ ready: true });
}
async function main(argv) {
  const o = { pages: 40, seed: '1', rounds: 3, few: 0, workers: 3, kinds: KINDS, truth: join(REPO, 'bulk-out', 'cut-bench', 'truth'), list: resolve(REPO, '../recto-eval/out/bars/perfect.tsv'), used: resolve(REPO, '../recto-eval/holdout-used.txt'), pdfs: '/mnt/fast/epstein' };
  for (let i = 0; i < argv.length; i++) { const k = argv[i].slice(2); if (['low', 'doubt', 'real'].includes(k)) o[k] = true; else if (k === 'kinds') o.kinds = argv[++i].split(','); else if (['pages', 'rounds', 'few', 'workers'].includes(k)) o[k] = +argv[++i]; else o[k] = argv[++i]; }
  o.key = engineKey(); o.out ??= join(REPO, 'bulk-out', 'cut-rivals', o.seed); o.kept ??= join(REPO, 'bulk-out', 'cut-rivals', 'painted'); const used = new Set(readFileSync(o.used, 'utf8').split(/\r?\n/).filter(l => l && l[0] !== '#')), results = [], t0 = Date.now(); let at = 0;
  const jobs = choosePages(readFileSync(o.list, 'utf8'), { ...o, used, aside: false }).map((j, i) => ({ ...j, i, ...Object.fromEntries(['seed', 'rounds', 'few', 'low', 'doubt', 'real', 'kept', 'key', 'kinds', 'truth', 'pdfs'].map(k => [k, o[k]])) }));
  await Promise.all(Array.from({ length: Math.min(o.workers, jobs.length) }, () => new Promise(res => {
    let kid, now = null; const give = () => { now = jobs[at++] ?? null; kid.send(now); if (!now) res(); };
    const start = () => { kid = fork(fileURLToPath(import.meta.url), ['--worker'], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'], execArgv: ['--max-old-space-size=900'] }); kid.on('message', m => { if (!m.ready) { results.push(m); now = null; if (results.length % 5 === 0) console.error(`… ${results.length} pages, ${results.reduce((n, r) => n + (r.rows?.length ?? 0), 0)} letters, ${((Date.now() - t0) / 1000).toFixed(0)} s, search ${results.reduce((n, r) => n + (r.ms?.search ?? 0), 0) / 1000 | 0} s`); } give(); }); kid.on('exit', c => { if (now) { results.push({ job: now, error: `the worker ended (${c})` }); now = null; start(); } }); };
    start();
  })));
  const rows = results.flatMap(r => (r.rows ?? []).map(q => ({ file: r.job.file, page: r.job.page, ...q }))), S = rows.filter(r => r.ch), n = f => S.filter(f).length;
  mkdirSync(o.out, { recursive: true }); writeFileSync(join(o.out, 'rows.jsonl'), rows.map(r => JSON.stringify(r)).join('\n') + '\n');
  console.log(`${results.length} pages, ${results.filter(r => r.error).length} failed, ${results.reduce((a, r) => a + (r.bars ?? 0), 0)} bars, ${S.length} sure letters asked for, ${n(r => r.share < 0.2)} of them with less than a fifth open. ${((Date.now() - t0) / 1000).toFixed(0)} s. Named and wrong: ${rows.filter(r => r.wrong).map(r => r.wrong).join(' ') || 'none'}.`);
  const gone = {}; for (const r of rows) if (r.lost) { const k = `${r.lost}${r.rough ? ' (rough)' : ''}`; gone[k] = (gone[k] ?? 0) + 1; } console.log('right letters the solver leaves out:', JSON.stringify(gone));
  console.log(`the search finds a text without a ban ${n(r => r.truth === 0)}`);
  for (const [name, f] of [['all', () => true], ['under a fifth open', r => r.share < 0.2]]) console.log(`${name}: ${n(f)}; other text, any distance ${n(r => f(r) && r.any?.text)} (gave up ${n(r => f(r) && r.any?.over)}); strict law ${n(r => f(r) && r.strict?.text)} (gave up ${n(r => f(r) && r.strict?.over)}); exact advances ${n(r => f(r) && r.exact?.text)} (gave up ${n(r => f(r) && r.exact?.over)}); of found, bytes off when drawn again ${n(r => f(r) && ['any', 'strict', 'exact'].some(k => r[k]?.off))}`);
  for (const r of results.filter(r => r.error).slice(0, 4)) console.error(`${r.job.file} p${r.job.page}: ${r.error}`);
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) (process.argv[2] === '--worker' ? worker() : main(process.argv.slice(2))).catch(e => { console.error(e); process.exit(1); });
