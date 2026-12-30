// Read letters a black bar covers only in part, from what stays open of them.
//
// scanLine takes one letter at a time and wants a whole open column of it. A bar
// across the lower half of a word leaves none. This pass takes the stretch
// between the last sure letter on each side of a bar as one question.
//
//   1. Every glyph of the line's fonts at every quarter pixel is held against
//      the open pixels. Under the bar anything goes, outside every byte must be
//      right. A pixel darker than the glyph waits for a neighbour. What the bar
//      covers is taken from its own pixels (shapeOf), not from the box found.
//   2. The glyphs that fit are linked from left to right. Two may follow each
//      other if the distance is an advance (closer only for pairs that fonts
//      kern), a space as wide as this line's, or the sum of letters that leave no
//      ink outside the bar at that place. All open ink between them must be theirs.
//   3. A letter is read if every chain from side to side holds it: some open
//      pixel is explained by that character and by no other.
//
// The chains err on the side of too many, so a doubt costs a letter and does not
// make one up. What leaves no pixel outside the bar is never named.
// A letter with a rival no keyboard has (`á` for `a` with the accent hidden) is
// named and marked `unproven`, as is one with fewer than three open pixels.
// A letter the reader is sure of is marked `unproven` where a rival's other part can
// lie under the bar.
//
// The hidden text may be of a font the line has not. A sliver of it can look like
// one letter of this font by chance. Between different fonts this took at most four
// pixels that differ from their neighbours (tools/cut-twins.mjs). So letters need five,
// alone or as a run at their exact advances, and are `unproven` below that.
// So is a letter with ink above or below that no letter explains: its accent, where the
// font has none. `accent` marks a letter in doubt only for an accent that may be hidden.
// No line gets a certificate here. See docs/LAWS.md §8.
//
// Two things come first. missedBars finds black rectangles that have no box, and
// letters read out of their black are dropped. findLost finds the lines that the
// reader lost as a whole because a bar cuts the letters it looks at first.
(function (root) {
  'use strict';

  const node = typeof module !== 'undefined' && module.exports;
  const Engine = node ? require('./ocr-engine.js') : root.OCREngine;

  const BLACK = 8;                     // bytes up to here are the body of a bar
  const LOW = 4, WIDE = 12;            // rows: anything lower is a rule, not a bar. A bar the reader missed is at least WIDE px long.
  const REACH = 60;                    // px: a stretch with no sure letter on one side is read this far past the bar
  const MOST = 900, MOST_LINKS = 60000; // glyphs that fit and links of one bar, more is no answer
  const GAP = 6, SLACK = 3;            // open pixels: price of an odd gap, and how much worse a chain may be to count as a rival
  const NEAR = 0.32;                   // px: two pens on quarter pixels against the unrounded advance
  const PROOF = 5, TELL = 3;           // independent pixels a letter or a run of them needs, and what makes a byte different
  const HIDDEN = 1, SOFT = 2, FOREIGN = 3, OPEN = 4, BAND = 5, WIDEST = 1200, STRIDE = WIDEST + 20;
  const SAME = Uint8Array.from({ length: 256 }, (_, v) => v);
  const under = (v, k) => (v * k) >> 8;
  const typedChar = ch => ch >= ' ' && ch <= '~', inWord = ch => /[\p{L}\p{N}]/u.test(ch);

  /** Objects that touch and are drawn as bars, as one: { parts, x0, x1, y0, y1 } */
  function barsOf(objects) {
    const left = objects.filter(o => (o.type === 'box' || o.type === 'rule') && o.x1 - o.x0 >= 4), bars = [];
    while (left.length) {
      const parts = [left.pop()];
      for (let k = 0; k < parts.length; k++) for (let i = left.length - 1; i >= 0; i--) {
        const a = parts[k], b = left[i];
        if (a.x0 <= b.x1 && b.x0 <= a.x1 && a.y0 <= b.y1 && b.y0 <= a.y1) parts.push(...left.splice(i, 1));
      }
      const all = (f, m) => m(...parts.map(f)), bar = { parts, x0: all(o => o.x0, Math.min), x1: all(o => o.x1, Math.max), y0: all(o => o.y0, Math.min), y1: all(o => o.y1, Math.max) };
      if (bar.y1 - bar.y0 >= LOW) bars.push(bar);
    }
    return bars.sort((a, b) => a.x0 - b.x0);
  }

  /**
   * Solid black rectangles the reader did not name a box, or only in part. It takes a
   * low bar for a rule and may read letters out of a short one. A dash in a heading
   * is no bar: the black of the sure glyphs there fills it.
   */
  function missedBars(page, lines, objects) {
    const { gray, w: W, h: H } = page, out = []; let open = [];
    for (let y = 0; y <= H; y++) {
      const next = [];
      for (let x = 0; y < H && x < W; x++) if (gray[y * W + x] <= 8) {
        const a = x; while (x < W && gray[y * W + x] <= 8) x++;
        if (x - a < WIDE) continue;
        const up = open.find(o => Math.min(o.x1, x) - Math.max(o.x0, a) >= 0.9 * Math.max(x - a, o.x1 - o.x0));
        if (up) { up.on = true; next.push({ x0: Math.max(up.x0, a), x1: Math.min(up.x1, x), y0: up.y0 }); } else next.push({ x0: a, x1: x, y0: y });
      }
      for (const { on, ...o } of open) if (!on && y - o.y0 >= 3 && y - o.y0 <= 24 && !objects.some(b => b.type === 'box' && b.x0 - 1 <= o.x0 && b.x1 + 1 >= o.x1 && b.y0 - 1 <= o.y0 && b.y1 + 1 >= y)) out.push({ type: 'box', ...o, y1: y });
      open = next;
    }
    const inked = o => lines.reduce((n, L) => n + (L.set && L.baseline != null && L.baseline - L.set.maxAsc < o.y1 && L.baseline + L.set.maxDesc > o.y0 ? L.glyphs.reduce((m, g) => { const r = !g.unproven && g.pen < o.x1 + 8 && g.pen + g.adv > o.x0 - 8 ? recordOf(L, g) : null; return m + (r ? hiddenOf([o], r, g.pen, L.baseline, 0, 16) : 0); }, 0) : 0), 0);
    return out.filter(o => inked(o) < 0.9 * (o.x1 - o.x0) * (o.y1 - o.y0));
  }

  /**
   * What a bar hides, from its pixels: the objects found can miss its last rows or
   * take in the stem of a letter that touches it. Its body is what 4 × 3 black cells
   * fill and touches the objects' own cells. Sets the bar's extent, `size` in cells and
   * `shape` { X, Y, w, h, state, own }: HIDDEN cells, and SOFT ones with the byte the
   * edge gives on white paper.
   */
  function shapeOf(page, bar, by = 8) {
    const X = Math.max(0, bar.x0 - by), Y = Math.max(0, bar.y0 - by), w = Math.min(page.w, bar.x1 + by) - X, h = Math.min(page.h, bar.y1 + by) - Y;
    const state = new Uint8Array(w * h), own = new Uint8Array(w * h), g = (c, r) => page.gray[(Y + r) * page.w + X + c];
    const part = new Uint8Array(w * h); let size = 0, both = 0;
    for (const o of bar.parts) for (let r = o.y0 - Y; r < o.y1 - Y; r++) for (let c = o.x0 - X; c < o.x1 - X; c++) if (r >= 0 && c >= 0 && r < h && c < w && !part[r * w + c]) { part[r * w + c] = 1; size++; }
    // 4 × 3 cells of black, those reached from the objects' cells
    const solid = new Uint8Array(w * h), run = new Uint8Array(w * h), from = [];
    for (let r = 0; r < h; r++) for (let c = 0, n = 0; c < w; c++) { n = g(c, r) <= BLACK ? n + 1 : 0; run[r * w + c] = Math.min(n, 4); }
    for (let r = 2; r < h; r++) for (let c = 3; c < w; c++) if (run[r * w + c] === 4 && run[(r - 1) * w + c] === 4 && run[(r - 2) * w + c] === 4) for (let i = r - 2; i <= r; i++) solid.fill(1, i * w + c - 3, i * w + c + 1);
    for (let i = 0; i < w * h; i++) if (solid[i] && part[i]) { state[i] = HIDDEN; from.push(i); both++; }
    for (let i; (i = from.pop()) !== undefined;) for (const j of [i - 1, i + 1, i - w, i + w]) if (j >= 0 && j < w * h && solid[j] && !state[j] && (Math.abs(j - i) > 1 || Math.floor(j / w) === Math.floor(i / w))) { state[j] = HIDDEN; from.push(j); }
    // The body goes on: look further. A bar can have been found in pieces.
    if (by < 40 && state.some((s, i) => { const c = i % w, r = (i - c) / w; return s && ((!r && Y) || (!c && X) || (c === w - 1 && X + w < page.w) || (r === h - 1 && Y + h < page.h)); })) return shapeOf(page, bar, by + 16);
    // A stem or a foot that touches the bar is as black as the bar. It is one to three lines
    // wide and shorter than the bar's side.
    const trim = (n, m, cell) => {
      const long = Array.from({ length: n }, (_, a) => { let k = 0; for (let b = 0; b < m; b++) if (state[cell(a, b)] === HIDDEN) k++; return k; });
      const stub = long.map((k, a) => k > 0 && k < 0.7 * Math.max(...long.slice(Math.max(0, a - 4), a + 5)));
      for (let a = 0, b; a < n; a = b + 1) { for (b = a; b < n && stub[b]; b++); if (b > a && b - a <= 3) for (let c = a; c < b; c++) for (let d = 0; d < m; d++) state[cell(c, d)] = 0; }
    };
    trim(w, h, (c, r) => r * w + c); trim(h, w, (r, c) => r * w + c);
    if (2 * both < size) for (let i = 0; i < w * h; i++) if (part[i]) state[i] = HIDDEN;      // no black bar: as it was found
    const body = state.slice(), at = (c, r) => c >= 0 && r >= 0 && c < w && r < h && body[r * w + c] === HIDDEN;
    // One edge: the cells beside the body in a row or column. Ink under a soft edge only
    // darkens, so the lightest byte several of them share is the edge's own. Where white
    // paper shows there is no edge, and where neither can be told the cells tell nothing.
    const edge = cells => {
      const n = new Map(); for (const [c, r] of cells) { const v = g(c, r); n.set(v, (n.get(v) ?? 0) + 1); }
      const top = Math.max(...n.keys()); if (top > 254 || (top > 252 && 4 * n.get(top) < cells.length)) return;
      const least = cells.length >= 12 ? 2 : Math.max(2, 0.25 * cells.length), v = Math.max(-1, ...[...n].filter(([v, c]) => c >= least && top - v <= 3).map(([v]) => v));
      for (const [c, r] of cells) { const i = r * w + c; if (state[i] === HIDDEN) continue; if (v < 10 || state[i]) state[i] = HIDDEN; else { state[i] = SOFT; own[i] = v; } }
    };
    const along = (n, m, cell, side) => { for (let r = 0; r < m; r++) for (let c = 0, k; c < n; c = k + 1) { for (k = c; k < n && !at(...cell(k, r)) && at(...side(k, r)); k++); if (k > c) edge(Array.from({ length: k - c }, (_, i) => cell(c + i, r))); } };
    along(w, h, (c, r) => [c, r], (c, r) => [c, r + 1]); along(w, h, (c, r) => [c, r], (c, r) => [c, r - 1]);
    along(h, w, (r, c) => [c, r], (r, c) => [c + 1, r]); along(h, w, (r, c) => [c, r], (r, c) => [c - 1, r]);
    // Where two soft edges meet both shades multiply: that cell tells nothing.
    for (let r = 1; r < h - 1; r++) for (let c = 1; c < w - 1; c++) if (!state[r * w + c]) for (const [a, b] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) if (at(c + a, r + b) && state[r * w + c + a] && state[(r + b) * w + c] && !at(c + a, r) && !at(c, r + b)) state[r * w + c] = HIDDEN;
    let x0 = w, x1 = 0, y0 = h, y1 = 0; size = 0;
    for (let i = 0; i < w * h; i++) if (state[i] === HIDDEN) { const x = i % w, y = Math.floor(i / w); size++; if (x < x0) x0 = x; if (x >= x1) x1 = x + 1; if (y < y0) y0 = y; y1 = y + 1; }
    return Object.assign(bar, { shape: { X, Y, w, h, state, own }, size }, size ? { x0: X + x0, x1: X + x1, y0: Y + y0, y1: Y + y1 } : {});
  }

  /** The bar's cells in a window. On a page that shows no edges, and in linear sets, a soft cell tells nothing. */
  function cellsOf(page, bar, others, X0, X1, Y0, Y1, softSeen) {
    const w = X1 - X0, state = new Uint8Array(w * (Y1 - Y0)), own = new Uint8Array(state.length);
    for (const b of [...others, bar]) {
      const m = b.shape;
      for (let y = Math.max(Y0, m.Y); y < Math.min(Y1, m.Y + m.h); y++) for (let x = Math.max(X0, m.X); x < Math.min(X1, m.X + m.w); x++) {
        const i = (y - Y0) * w + x - X0, j = (y - m.Y) * m.w + x - m.X, s = m.state[j]; if (!s) continue;
        if (b !== bar) state[i] = FOREIGN; else { state[i] = s === SOFT && !softSeen ? HIDDEN : s; own[i] = m.own[j]; }
      }
    }
    return { state, own, w };
  }

  /** Does the bar touch the letter, or come within `rim` px of it? */
  const touched = ({ shape: m }, r, pen, baseline, rim) => {
    const gx = Math.floor(pen) + r.dx - m.X, gy = baseline + r.dy - m.Y; if (gx > m.w || gx + r.w < 0 || gy > m.h || gy + r.h < 0) return false;
    for (let k = 0; k < r.inkC.length; k++) for (let q = Math.max(0, gy + r.inkR[k] - rim); q <= Math.min(m.h - 1, gy + r.inkR[k] + rim); q++) for (let c = Math.max(0, gx + r.inkC[k] - rim); c <= Math.min(m.w - 1, gx + r.inkC[k] + rim); c++) if (m.state[q * m.w + c]) return true;
    return false;
  };
  /**
   * Was the letter read out of the bar? The reader can take a bar's black or its edge for
   * a dash or a stroke. It has no pixel of its own, or the reader calls it whole (no
   * `clip`) while half of it is hidden.
   */
  const buried = (page, { shape: m, size }, r, g, baseline) => {
    const gx = Math.floor(g.pen) + r.dx - m.X, gy = baseline + r.dy - m.Y, n = r.inkC.length; if (size < 2 * n) return false;
    let hid = 0, bare = 0;
    for (let k = 0; k < n; k++) { const c = gx + r.inkC[k], q = gy + r.inkR[k], i = q * m.w + c; if (c < 0 || q < 0 || c >= m.w || q >= m.h) continue; if (m.state[i] === HIDDEN) hid++; else if (m.state[i] === SOFT && page.gray[(m.Y + q) * page.w + m.X + c] >= m.own[i] - 3) bare++; }
    return hid + bare === n || (g.clip == null && 2 * hid >= n);
  };
  // The raster of a letter that was read. Asked for whole pages, so kept by set and height.
  const books = new WeakMap(), key = (ch, phx) => ch + Math.round(4 * phx);
  const recordOf = (L, g) => {
    if (!L.set) return null;
    let book = books.get(L.set); if (!book) books.set(L.set, book = new Map());
    let page = book.get(L.phy); if (!page) { book.set(L.phy, page = new Map()); for (const r of L.set.byPhy.get(L.phy) ?? []) { const k = key(r.ch, r.phx); if (page.has(k)) page.get(k).push(r); else page.set(k, [r]); } }
    return page.get(key(g.ch, g.pen - Math.floor(g.pen)))?.find(r => !g.src || !r.src || r.src === g.src) ?? null;
  };
  /** How many pixels of a glyph (those no lighter than `most`) lie under these bars, or within `rim` px of one */
  const hiddenOf = (parts, r, pen, baseline, rim = 0, most = 255) => {
    const gx = Math.floor(pen) + r.dx, gy = baseline + r.dy; let n = 0;
    for (let k = 0; k < r.inkC.length; k++) { const x = gx + r.inkC[k], y = gy + r.inkR[k]; if (r.inkB[k] <= most && parts.some(p => x >= p.x0 - rim && x < p.x1 + rim && y >= p.y0 - rim && y < p.y1 + rim)) n++; }
    return n;
  };
  /** A line without the glyphs that `drop` names. A □ stands for each until it is read again. */
  const without = (L, drop) => {
    const gone = L.glyphs.filter(g => { const r = recordOf(L, g); return r && drop(r, g); });
    return gone.length ? { ...L, glyphs: L.glyphs.filter(g => !gone.includes(g)), fails: [...L.fails, ...gone.map(g => Math.floor(g.pen + g.adv / 2))].sort((a, b) => a - b), clean: false } : L;
  };
  // Pairs the kern tables of Times New Roman and Arial move closer, in all their versions
  const KERNED = new Set('1:1 A:TVWYvwy’ F:,.A L:TVWYy’ P:,.A R:TVWYy T:,-.:;AOaceiorsuwy V:,-.:;AOaeioruy W:,-.:;AOaeioruy Y:,-.:;AOaeiopquv f:’f r:,-.’gqdceo v:,.eao w:,.eao y:,.eao ‘:‘ ’:s’'.split(' ').flatMap(p => [...p.slice(2)].map(c => p[0] + c)));
  const plain = ch => ch.normalize('NFD')[0].replace("'", '’');
  const ACCENTED = 'ACEINOUYaceinouy';  // letters that take an accent in the sets that have any

  /** How letters follow each other on this line: its spaces as measured, kerning only for pairs that have it */
  function spacingOf(L, recs, place, kern) {
    const typed = recs.filter(r => typedChar(r.ch)), advs = typed.map(r => r.adv), mono = Math.max(...advs) - Math.min(...advs) < 0.3 && typed.length > 20;
    const known = mono || recs.every(r => /^(times|timesbd|timesi|timesbi|tnr|arial|arialbd|cour|verdana|tahoma)/i.test(r.src ?? L.font ?? '')), g = L.glyphs.filter(g => !g.unproven && g.clip == null).sort((a, b) => a.pen - b.pen);
    const gaps = []; let odd = 0, n = 0; for (let i = 1; i < g.length; i++) { const d = g[i].pen - g[i - 1].pen - g[i - 1].adv; if (d > 1.2) gaps.push(d); else { n++; if (Math.abs(d) > NEAR && !KERNED.has(plain(g[i - 1].ch) + plain(g[i].ch))) odd++; } }
    const loose = !known || (odd > 1 && odd > 0.03 * n), guess = L.spaceAdv || (mono ? advs[0] : 0.25 * L.set.sizePx), near = gaps.filter(d => d > 0.6 * guess && d < 1.7 * guess).sort((a, b) => a - b), mid = near[near.length >> 1];
    // In a font of one width every pen lies on one ladder. The nearest sure letters give its place.
    let grid = null; if (mono) {
      const v = advs[0], q = [...g].sort((a, b) => Math.abs(a.pen - place) - Math.abs(b.pen - place)).slice(0, 24), e = q.map(g => g.pen - q[0].pen - v * Math.round((g.pen - q[0].pen) / v)), a = Math.min(...e), b = Math.max(...e);
      if (q.length >= 4 && b - a <= 0.27) grid = pen => { const d = pen - q[0].pen, r = d - v * Math.round(d / v); return r >= b - 0.27 && r <= a + 0.27; };
    }
    const one = mono ? advs[0] : near.length > 1 && near[near.length - 1] - near[0] < 0.7 ? mid : 0;
    return {
      grid, kerns: !mono, kern: (a, b) => kern?.get?.(a + b) ?? 0,
      least: (a, b) => (loose || (!mono && KERNED.has(plain(a) + plain(b))) ? -2.3 : -NEAR), most: loose ? 0.55 : NEAR,
      blanks: one ? [one] : [0.8 * guess, guess, 1.2 * guess],
      space: d => (one && !loose ? [1, 2, 3].some(k => Math.abs(d - k * one) <= 0.2 + NEAR) : d >= 0.65 * guess && d <= 2.6 * guess),
    };
  }
  // A glyph's ink from its top row down, as steps in the window of `solve`. scanLine sorts a glyph's ink anew the first time it uses it.
  const cellsIn = g => {
    if (g._cells?.of === g.inkC) return g._cells;
    const by = Array.from(g.inkC.keys()).sort((a, b) => g.inkR[a] - g.inkR[b] || g.inkC[a] - g.inkC[b]);
    return g._cells = { of: g.inkC, n: by.length, step: Int32Array.from(by, k => g.inkR[k] * STRIDE + g.inkC[k]), ink: Uint8Array.from(by, k => g.inkB[k]), c: Int16Array.from(by, k => g.inkC[k]), r: Int16Array.from(by, k => g.inkR[k]) };
  };
  const inkLast = g => g._last ??= g.inkC.reduce((a, c) => Math.max(a, c), 0);

  /**
   * readCuts(page, lines, objects, { only, quant, kern }) → { lines, added, bars }.
   * `only` lists the bars to read at, as { x0, x1, y0, y1 }: the caller must name
   * them, and no other bar of the page is read. Lines keep their objects, those with
   * new letters are copies. Added glyphs carry `under: true`, `clip` (hidden pixels)
   * and `visible` (open ones), like the reader's own. `also` lists what else fits an
   * unproven one.
   */
  function readCuts(page, lines, objects, opts = {}) {
    const { only } = opts; if (!Array.isArray(only)) throw new Error('readCuts: name the bars to read at in `only`');
    const named = o => only.some(b => o.x0 < b.x1 + 1 && o.x1 > b.x0 - 1 && o.y0 < b.y1 + 1 && o.y1 > b.y0 - 1);
    const missed = missedBars(page, lines, objects), shaped = list => { const one = new Map(); for (const bar of barsOf(list)) { shapeOf(page, bar); one.set([bar.x0, bar.x1, bar.y0, bar.y1].join(), bar); } return [...one.values()]; };      // a bar found in pieces is one
    const bars = shaped([...objects, ...missed].filter(named)); let added = 0, asked = 0;
    if (!bars.length) return { lines, added, bars: 0 };
    const others = shaped([...objects, ...missed].filter(o => !named(o)));             // not read, but their black is no letter's ink
    const has = new Uint8Array(256); for (let i = 0; i < page.gray.length; i++) has[page.gray[i]] = 1;
    const levels = has.reduce((a, b) => a + b, 0), quant = opts.quant ?? null, softSeen = quant || levels >= 200;
    lines = lines.map(L => (L.set && L.baseline != null ? without(L, (r, g) => bars.some(b => buried(page, b, r, g, L.baseline))) : L));      // read out of a bar's own black
    lines = findLost(page, lines, objects, bars, quant); const out = lines.slice();
    // Fonts of lines that are read without a doubt. A bar may hide a word in bold.
    const fonts = new Set(lines.filter(L => L.set && L.clean).flatMap(L => L.glyphs.map(g => g.src ?? L.font)));
    for (let n = 0; n < lines.length; n++) {
      if (!lines[n].set || lines[n].baseline == null || !lines[n].glyphs.length) continue;
      for (const bar of bars) {
        const L = out[n], s = L.set.sizePx;
        if (bar.y1 <= L.baseline - 0.75 * s || bar.y0 >= L.baseline + 0.25 * s) continue;
        const got = solve(page, out, L, bar, { bars: [...bars, ...others], quant, softSeen, fonts, kern: opts.kern, trace: opts.trace });
        asked++;
        if (!got || !got.length) continue;
        const next = merge(L, got);
        if (next !== L) { added += next.glyphs.filter(g => g.under).length - L.glyphs.filter(g => g.under).length; out[n] = next; }
      }
    }
    return { lines: out, added, bars: asked };
  }

  /**
   * Rows that stayed unread as a whole beside a bar. The reader finds a line by the
   * first letters of its longest word. If a bar cuts those, it finds no line. Look
   * at the letters between the bars instead, in the fonts of the certified lines at
   * every baseline. Three letters find the line, or a single one on a baseline that
   * lies as far from the next line as other lines do from theirs. Then the line is
   * read as the reader reads it, but for the letters under a bar, which readCuts asks
   * for. It gets no certificate: the page's ink is not counted again.
   */
  function findLost(page, lines, objects, bars, quant) {
    const sure = lines.filter(L => L.set && L.clean), rows = lines.filter(L => !L.set && L.fails.length && bars.some(b => b.y0 < L.bot && b.y1 > L.top));
    if (!sure.length || !rows.length) return lines;
    const { gray, w: W, h: H } = page, mask = page._det.mask, taken = new Uint8Array(W * H), out = lines.slice();
    const take = L => { for (const g of L.glyphs) { const r = recordOf(L, g); if (r) for (let k = 0; k < r.inkC.length; k++) { const x = Math.floor(g.pen) + r.dx + r.inkC[k], y = L.baseline + r.dy + r.inkR[k]; if (x >= 0 && x < W && y >= 0 && y < H) taken[y * W + x] = 1; } } };
    for (const L of lines) if (L.set && L.baseline != null) take(L);
    // Pooled fonts first, and the phases the certified lines have
    const sets = [...new Set(sure.map(L => L.set))].sort((a, b) => (b.parts?.length ?? 1) - (a.parts?.length ?? 1)), times = phy => sure.filter(L => L.phy === phy).length;
    const ways = sets.flatMap(set => [...set.byPhy.keys()].map(phy => ({ set, phy }))).sort((a, b) => times(b.phy) - times(a.phy));
    const halos = objects.filter(o => o.type === 'box').map(o => [o.x0 - 2, o.x1 + 2, o.y0 - 3, o.y1 + 3]);
    const rules = objects.filter(o => o.type === 'rule' && o.name !== 'underlined blank' && !bars.some(b => b.parts.includes(o)));
    const ys = [...new Set(lines.filter(L => L.set && L.baseline != null).map(L => L.baseline))].sort((a, b) => a - b), pitch = new Map(); ys.forEach((y, i) => { if (i) pitch.set(y - ys[i - 1], (pitch.get(y - ys[i - 1]) ?? 0) + 1); });
    const inStep = yb => { const a = ys.findLast(y => y < yb), b = ys.find(y => y > yb); return pitch.get(yb - a) >= 2 || pitch.get(b - yb) >= 2; };
    for (const row of rows) {
      const { top, bot } = row, near = bars.filter(b => b.y0 < bot && b.y1 > top), ink = new Uint8Array(W);
      for (let y = top; y < bot; y++) for (let x = 0; x < W; x++) { const i = y * W + x; if (gray[i] < 255 && !mask[i] && !taken[i]) ink[x] = 1; }
      const x0 = ink.indexOf(1), x1 = ink.lastIndexOf(1) + 1; if (x0 < 0) continue;
      // What the bars leave free, from blank column to blank column if there is one
      const free = []; let from = x0;
      for (const b of [...near, { x0: W, x1: W }]) {
        let a = from, z = Math.min(x1, b.x0);
        if (a > x0) while (a < z && ink[a]) a++;
        while (a < z && !ink[a]) a++;
        if (z < x1) while (z > a && ink[z]) z--;
        if (z <= a) [a, z] = [from, Math.min(x1, b.x0)];                      // no blank column: the letters touch the bar
        if (z > a) free.push([Math.max(0, a - 2), Math.min(W, z + (z < x1 ? 1 : 4), a + 160)]);
        from = Math.max(from, b.x1);
      }
      let best = null;
      const floods = free.map(() => new Map());
      for (const { set, phy } of ways) for (let yb = Math.min(H, bot + set.maxAsc); yb > top; yb--) {
        let n = 0, score = 0;
        free.forEach(([a, z], i) => { const s = Engine.scanLine(page, mask, set, phy, yb, a, z, 4, 2, 0, quant, null, top, taken, null, { rules, floodCache: floods[i] }); n += s.glyphs.length; score += s.glyphs.reduce((t, g) => t + g.exact, 0) - 20 * s.fails.length; });
        if (score > (best?.score ?? 0)) best = { set, phy, yb, score, n };
      }
      if (!best || !(inStep(best.yb) || (best.n >= 3 && best.score >= 12 * best.n))) continue;
      const { set, phy, yb } = best, under = x => near.some(b => x >= b.x0 && x < b.x1);
      let xl = Math.max(0, x0 - 2), xr = Math.min(W, x1 + 3); for (let n = 0; n < 24 && xr < W && under(xr); n++) xr++; for (let n = 0; n < 24 && xl > 0 && under(xl - 1); n++) xl--;
      const L = Engine.scanLine(page, mask, set, phy, yb, xl, xr, Infinity, Infinity, 0, quant, halos, top, taken, null, { rules, floodCache: new Map() }); if (!L.glyphs.length) continue;
      const votes = new Map(); for (const g of L.glyphs) votes.set(g.src ?? set.name, (votes.get(g.src ?? set.name) ?? 0) + 1);
      const font = [...votes].sort((a, b) => b[1] - a[1])[0][0], like = lines.find(M => M.set && M.font === font) ?? lines.find(M => M.set === set);
      const found = Object.assign(L, { top, bot, baseline: yb, phy, set, font, tol: 0, quant: !!quant, union: !!set.parts, spaceAdv: like.spaceAdv, objects: row.objects, boxes: row.boxes, clean: false });
      const line = without(found, (r, g) => near.some(b => hiddenOf(b.parts, r, g.pen, yb)));
      out[out.indexOf(row)] = line; take(line);
    }
    return out;
  }

  function solve(page, lines, L, bar, o) {
    const no = why => { o.trace?.({ why, L, bar }); return null; };
    const { gray, w: W, h: H } = page, { set, phy, baseline } = L, ACC = Engine.acceptor(page, o.quant);
    const used = new Set(L.glyphs.map(g => g.src)), recs = (set.byPhy.get(phy) ?? []).filter(r => !r.src || o.fonts.has(r.src) || used.has(r.src));
    if (!recs.length) return no('no font');
    const Y0 = Math.max(0, baseline - set.maxAsc), Y1 = Math.min(H, baseline + set.maxDesc);
    const sureAt = rim => [...L.glyphs].sort((a, b) => a.pen - b.pen).map(g => ({ g, r: recordOf(L, g) })).filter(({ g, r }) => r && !g.unproven && g.clip == null && !touched(bar, r, g.pen, baseline, rim));
    const before = list => list.filter(({ g }) => g.pen + g.adv / 2 < bar.x0).at(-1) ?? null, after = list => list.find(({ g }) => g.pen + g.adv / 2 > bar.x1) ?? null;
    let sure = sureAt(1), A = before(sure), C = after(sure);
    if (!A && !C) { sure = sureAt(0); A = before(sure); C = after(sure); }         // a letter that only touches the bar, if there is no other
    const end = q => Math.floor(q.g.pen) + q.r.dx + inkLast(q.r) + 1, start = q => Math.floor(q.g.pen) + q.r.dx + q.r.inkLeft;
    const from = A ? A.g.pen + A.g.adv - 2.5 : Math.max(0, bar.x0 - REACH), to = C ? C.g.pen : Math.min(W, bar.x1 + REACH);
    if (to - from > WIDEST) return no('too wide');
    const X0 = Math.max(0, Math.floor(from) - 6), X1 = Math.min(W, Math.ceil(to) + 8);
    const { state, own, w } = cellsOf(page, bar, o.bars.filter(b => b !== bar), X0, X1, Y0, Y1, o.softSeen && !set.linear);
    const at = (x, y) => (y - Y0) * w + x - X0;
    // Ink of the letters on both sides, of other lines and of other bars proves nothing here.
    const beyond = new Set(), foreign = (r, pen, base) => { const gx = Math.floor(pen) + r.dx, gy = base + r.dy; if (gx >= X1 || gx + r.w <= X0) return; for (let k = 0; k < r.inkC.length; k++) { const x = gx + r.inkC[k], y = gy + r.inkR[k]; if (y < Y0 || y >= Y1) beyond.add(y * W + x); else if (x >= X0 && x < X1 && state[at(x, y)] !== HIDDEN) state[at(x, y)] = FOREIGN; } };
    for (const q of sure) if ((A && q.g.pen <= A.g.pen) || (C && q.g.pen >= C.g.pen)) foreign(q.r, q.g.pen, baseline);
    for (const M of lines) if (M !== L && M.set && M.baseline != null && Math.abs(M.baseline - baseline) < 3 * set.sizePx) for (const g of M.glyphs) { if (g.pen > X1 + 8 || g.pen < X0 - 3 * set.sizePx) continue; const r = recordOf(M, g); if (r) foreign(r, g.pen, M.baseline); }
    const mask = page._det?.mask;
    if (mask) for (let y = Y0; y < Y1; y++) for (let x = X0; x < X1; x++) { const i = at(x, y), m = mask[y * W + x]; if (!state[i] && m && gray[y * W + x] < 255 && !near(bar, x, y)) state[i] = FOREIGN; }
    // Under a soft edge a byte is rounded by the bar, and on a page with a palette
    // before and after it. `span` gives the lightest and darkest byte that can show.
    // A byte half way between two of the palette may have gone to either.
    const qu = o.quant, light = v => (qu ? (qu[v] < v && 2 * v - qu[v] < 256 && qu[2 * v - qu[v]] === 2 * v - qu[v] ? 2 * v - qu[v] : qu[v]) : v), spans = new Map(), kOf = new Map();
    const ksOf = ev => { let r = kOf.get(ev); if (!r) { r = [ev, ev + 1]; const ks = []; for (let k = 0; k <= 256; k++) { const v = (255 * k) >> 8; if ((qu ? qu[v] : v) === ev || light(v) === ev) ks.push(k); } if (ks.length) r = [ks[0], ks.at(-1)]; kOf.set(ev, r); } return r; };
    const span = (ev, gb) => {
      const key = ev << 8 | gb; let v = spans.get(key); if (v) return v;
      const ks = ksOf(ev); let a = gb, b = gb; if (qu) { while (a > 0 && qu[a - 1] === qu[gb]) a--; while (b < 255 && qu[b + 1] === qu[gb]) b++; }
      const lo = under(a, ks[0]), hi = under(b, ks[1]);
      spans.set(key, v = [(qu ? qu[lo] : lo) - 1, light(hi) + 1]); return v;
    }, fitsSoft = (i, p, gb) => { const [lo, hi] = span(own[i], gb); return gray[p] >= lo && gray[p] <= hi; };
    // Open ink to be explained, left to right by columns
    const need = new Uint8Array(state.length); let any = 0;
    const lo = A || !X0 ? 0 : X0 + set.sizePx, hi = C || X1 === W ? X1 : X1 - set.sizePx;
    for (let y = Y0; y < Y1; y++) for (let x = X0; x < X1; x++) {
      const i = at(x, y), p = y * W + x; if (state[i] === HIDDEN || state[i] === FOREIGN || x < lo || x >= hi) continue;
      if (state[i] === SOFT ? gray[p] < own[i] - 3 : !ACC.ok(p, 255, 0)) { need[i] = 1; any++; }
    }
    if (!any) return no('no open ink');

    // 1. glyphs that fit
    const law = spacingOf(L, recs, (bar.x0 + bar.x1) / 2, o.kern), nodes = [], first = Math.ceil(from * 4) / 4;
    const reach = new Int32Array(w + 1), sumUp = () => { for (let c = 0; c < w; c++) { let n = 0; for (let k = c; k < need.length; k += w) n += need[k]; reach[c + 1] = reach[c] + n; } };
    const inkIn = (a, b) => { a = Math.max(0, a - X0); b = Math.min(w, b - X0); return b > a ? reach[b] - reach[a] : 0; };          // open ink in columns a … b−1
    sumUp();
    // The window once more in rows of STRIDE cells, with the lightest and darkest byte each
    // cell takes: a glyph's cells are then fixed steps, and a wrong place shows after a few.
    const cells = new Uint8Array(STRIDE * (Y1 - Y0)), least = new Float32Array(cells.length), most = new Float32Array(cells.length), conv = page.converted && page.bandLo && page.bandHi ? page.converted : null;
    let above = 0, below = 0;
    for (let y = Y0; y < Y1; y++) for (let x = X0; x < X1; x++) {
      const i = at(x, y), j = (y - Y0) * STRIDE + x - X0, p = y * W + x, s = state[i];
      if (s === HIDDEN) { cells[j] = HIDDEN; if (y < baseline - 0.33 * set.sizePx) above++; else below++; } else if (s === SOFT) cells[j] = SOFT;
      else { const c = conv && conv[p]; cells[j] = s === FOREIGN ? FOREIGN : c ? BAND : OPEN; least[j] = c ? (s === FOREIGN ? 0 : page.bandLo[p]) : gray[p]; most[j] = c ? page.bandHi[p] : gray[p]; }
    }
    const back = above > below, share = qu ?? SAME;                        // begin where the bar is not
    for (const r of recs) {
      const { step: steps, n: size, ink, c: col, r: row } = cellsIn(r), gy = baseline + r.dy; if (gy < Y0 || gy + r.h > Y1) continue;
      for (let pi = Math.max(Math.ceil(first - r.phx), X0 - r.dx), stop = Math.min(to - 0.5 - r.phx, X1 - r.w - r.dx); pi <= stop; pi++) {
        const pen = pi + r.phx, gx = pi + r.dx; if (reach[gx + r.w - X0] === reach[gx - X0] || (law.grid && !law.grid(pen))) continue;
        const base = (gy - Y0) * STRIDE + gx - X0; let open = 0, soft = 0, wait = 0, hid = 0, n = 0;
        for (; n < size; n++) {
          const k = back ? size - 1 - n : n, j = base + steps[k], s = cells[j]; if (s === HIDDEN) { hid++; continue; }
          if (s === SOFT) { const x = gx + col[k], y = gy + row[k], i = at(x, y), v = gray[y * W + x], [lo, hi] = span(own[i], ink[k]); if (v > hi) break; if (v < lo) wait++; else if (need[i]) soft++; continue; }
          const v = s === BAND ? ink[k] : share[ink[k]];
          if (v < least[j]) break;
          if (s !== FOREIGN) { if (v <= most[j]) open++; else wait++; }
        }
        if (n < size || !(open + soft) || wait > Math.max(2, 0.35 * (open + soft + wait))) continue;
        nodes.push({ r, pen, pi, gx, gy, open, soft, wait, hid, x0: gx + r.inkLeft, x1: gx + inkLast(r) + 1, end: pen + r.adv, typed: typedChar(r.ch) });
        if (nodes.length > MOST) return no('too many glyphs fit');
      }
    }
    nodes.sort((a, b) => a.pen - b.pen || a.x0 - b.x0);

    // 2. chains
    const typedRecs = recs.filter(r => typedChar(r.ch)), step = Math.min(...typedRecs.map(r => r.adv));
    // Does a letter here leave no trace? Asked again and again for the same places, so kept.
    const phases = new Map(); for (const r of typedRecs) { if (!phases.has(r.phx)) phases.set(r.phx, new Map()); const m = phases.get(r.phx); if (m.has(r.adv)) m.get(r.adv).push(r); else m.set(r.adv, [r]); }
    const blind = (r, pi) => {
      const gx = pi + r.dx, gy = baseline + r.dy; if (gx < X0 || gx + r.w > X1 || gy < Y0 || gy + r.h > Y1) return false;
      const { step: steps, n: size, ink } = cellsIn(r), base = (gy - Y0) * STRIDE + gx - X0;
      for (let n = 0; n < size; n++) { const k = back ? size - 1 - n : n, s = cells[base + steps[k]]; if (s !== HIDDEN && (s !== SOFT || ink[k] < 252)) return false; }
      return true;
    };
    const traceless = new Map(), silent = pen => {
      const q = Math.round(4 * pen); let v = traceless.get(q); if (v) return v;
      const pi = Math.floor(q / 4); v = []; for (const [adv, list] of phases.get(q / 4 - pi) ?? []) if (list.some(r => blind(r, pi))) v.push(adv);
      traceless.set(q, v); return v;
    };
    // Every place the next letter can start when only traceless letters and spaces come first
    const starts = new Map(), startsFrom = endA => {
      const key = Math.round(8 * endA); let hit = starts.get(key); if (hit) return hit;
      hit = new Uint8Array(4 * (X1 - X0 + 4)); const real = new Float64Array(hit.length), add = t => { const i = Math.round(4 * (t - X0)); if (i >= 0 && i < hit.length && !hit[i]) { hit[i] = 1; real[i] = t; } };
      for (const v of silent(endA)) add(endA + v);
      for (const b of law.blanks) for (const v of silent(endA + b)) add(endA + b + v);
      for (let i = 0; i < hit.length; i++) if (hit[i]) { const t = real[i]; for (const v of silent(t)) add(t + v); for (const b of law.blanks) add(t + b); }
      starts.set(key, hit); return hit;
    };
    // Is there room between two places for nothing, for spaces, or for letters that leave no trace?
    const joins = (endA, penB, chA, chB) => {
      const d = penB - endA;
      if (Math.abs(d - law.kern(chA, chB)) <= NEAR || (d >= law.least(chA, chB) && d <= law.most)) return true;
      if (law.space(d)) return true;
      if (d < 0.6 * step) return false;
      const hit = startsFrom(endA), lo = Math.max(0, Math.round(4 * (penB - X0 - 0.4))), hi = Math.min(hit.length - 1, Math.round(4 * (penB - X0 + (law.kerns ? 1.5 : 0.4))));
      for (let i = lo; i <= hi; i++) if (hit[i]) return true;
      return false;
    };
    const inkAt = (nd, x, y) => { const c = x - nd.gx, r = y - nd.gy; return c >= 0 && r >= 0 && c < nd.r.w && r < nd.r.h ? nd.r.bytes[r * nd.r.w + c] : 255; };
    const alphaAt = (nd, x, y) => { const c = x - nd.gx, r = y - nd.gy; return c >= 0 && r >= 0 && c < nd.r.w && r < nd.r.h ? nd.r.alpha[r * nd.r.w + c] : 0; };
    // Do these glyphs together give every open byte of columns a … b−1?
    const lin = set.linear, given = (a, b, list) => !missing(a, b, list, 1), missing = (a, b, list, most = Infinity) => {
      let off = 0;
      for (let x = Math.max(a, X0); x < Math.min(b, X1); x++) for (let y = Y0; y < Y1; y++) {
        const i = at(x, y), p = y * W + x; if (state[i] === HIDDEN || state[i] === FOREIGN) continue;
        const on = list.filter(nd => nd && inkAt(nd, x, y) < 255);
        if (off >= most) return off;
        if (!on.length) { if (need[i]) off++; continue; }
        if (on.length === 1) { const gb = inkAt(on[0], x, y); if (!(state[i] === SOFT ? fitsSoft(i, p, gb) : ACC.ok(p, gb, 0))) off++; continue; }
        if (lin || on.some(nd => nd.r.lin)) continue;
        let v = 255; for (const nd of on) { const e = alphaAt(nd, x, y); v = (v * (256 - e - (e >> 7))) >> 8; }
        if (!(state[i] === SOFT ? fitsSoft(i, p, v) : ACC.ok(p, v, 0))) off++;
      }
      return off;
    };
    const colsFrom = A ? end(A) - 3 : X0, colsTo = C ? start(C) + 3 : X1;
    const answer = use => {
      const N = nodes.filter(use); if (!N.length) return null;
      const links = [], into = N.map(() => []), outOf = N.map(() => []);
      for (let a = 0; a < N.length; a++) for (let b = a + 1; b < N.length; b++) {
        const p = N[a], q = N[b]; if (q.pen <= p.pen + 0.5 || q.pen < p.end - 2.6) continue;
        // ink between the two that neither has, and that nothing before could have, breaks the link
        if (inkIn(p.x1 + 2, q.x0)) { if (inkIn(p.x1 + 2, q.x0 - 12)) break; continue; }
        if (!joins(p.end, q.pen, p.r.ch, q.r.ch)) continue;
        if (links.push([a, b]) > MOST_LINKS) return null; into[b].push(links.length - 1); outOf[a].push(links.length - 1);
      }
      const opens = N.map(q => (A ? joins(A.g.pen + A.g.adv, q.pen, A.g.ch, q.r.ch) : true) && !inkIn(colsFrom, q.x0));
      const ends = N.map(q => (C ? joins(q.end, C.g.pen, q.r.ch, C.g.ch) : true) && !inkIn(q.x1, colsTo));
      // A state is a link: the ink from the left letter's first column to the right one's is judged with the letter before.
      const fw = new Uint8Array(links.length), bw = new Uint8Array(links.length), byLeft = links.map((_, i) => i).sort((i, j) => links[i][1] - links[j][1] || links[i][0] - links[j][0]);
      const memo = new Map(), judged = (p, l) => { const key = (p + 1) * MOST_LINKS + l; let v = memo.get(key); if (v === undefined) { const [a, b] = links[l]; memo.set(key, v = given(N[a].x0, N[b].x0, [p < 0 ? null : N[p], N[a], N[b]])); } return v; };
      for (const l of byLeft) { const [a] = links[l]; if ((opens[a] && judged(-1, l)) || into[a].some(i => fw[i] && judged(links[i][0], l))) fw[l] = 1; }
      const tail = (p, a) => given(N[a].x0, N[a].x1, [p < 0 ? null : N[p], N[a]]);
      const live = new Uint8Array(N.length);
      N.forEach((_, a) => { if (opens[a] && ends[a] && tail(-1, a)) live[a] = 1; });
      for (const l of byLeft.slice().reverse()) if (fw[l]) { const [a, b] = links[l]; if ((ends[b] && tail(a, b)) || outOf[b].some(j => bw[j] && judged(a, j))) bw[l] = 1; }
      for (let l = 0; l < links.length; l++) if (fw[l] && bw[l]) { live[links[l][0]] = 1; live[links[l][1]] = 1; }
      return N.filter((_, a) => live[a]);
    };
    // Where no chain gives every byte, one spot is not what it should be: a letter of
    // another font, a speck, a bar drawn otherwise. Take the chains that leave the
    // least ink unexplained, and those hardly worse. A gap no letter makes costs GAP.
    const leastOff = use => {
      const N = nodes.filter(q => use(q) && q.open + q.soft >= 3); if (!N.length || N.length > 160) return null;
      const links = [], into = N.map(() => []), outOf = N.map(() => []);
      for (let a = 0; a < N.length; a++) for (let b = a + 1; b < N.length; b++) {
        const p = N[a], q = N[b]; if (q.pen <= p.pen + 0.5 || q.pen < p.end - 2.6 || q.pen > p.end + 40) continue;
        links.push([a, b, joins(p.end, q.pen, p.r.ch, q.r.ch) ? 0 : GAP]); into[b].push(links.length - 1); outOf[a].push(links.length - 1);
      }
      const opens = N.map(q => (!A || joins(A.g.pen + A.g.adv, q.pen, A.g.ch, q.r.ch) ? 0 : GAP) + inkIn(colsFrom, q.x0));
      const ends = N.map(q => (!C || joins(q.end, C.g.pen, q.r.ch, C.g.ch) ? 0 : GAP) + inkIn(q.x1, colsTo));
      const memo = new Map(), cost = (p, l) => { const key = (p + 1) * MOST_LINKS + l; let v = memo.get(key); if (v === undefined) { const [a, b, c] = links[l]; memo.set(key, v = c + missing(N[a].x0, N[b].x0, [p < 0 ? null : N[p], N[a], N[b]])); } return v; };
      const tail = (p, a) => missing(N[a].x0, N[a].x1, [p < 0 ? null : N[p], N[a]]) + ends[a];
      const order = links.map((_, i) => i).sort((i, j) => links[i][1] - links[j][1] || links[i][0] - links[j][0]), fw = new Float64Array(links.length).fill(Infinity), bw = new Float64Array(links.length).fill(Infinity);
      for (const l of order) { const [a] = links[l]; fw[l] = opens[a] + cost(-1, l); for (const i of into[a]) fw[l] = Math.min(fw[l], fw[i] + cost(links[i][0], l)); }
      for (const l of order.slice().reverse()) { const [a, b] = links[l]; bw[l] = tail(a, b); for (const j of outOf[b]) bw[l] = Math.min(bw[l], bw[j] + cost(a, j)); }
      const own = N.map((_, a) => opens[a] + tail(-1, a)); let least = Math.min(...own); for (let l = 0; l < links.length; l++) least = Math.min(least, fw[l] + bw[l]);
      if (least > 0.5 * any) return null;
      const live = new Set(N.filter((_, a) => own[a] <= least + SLACK)); for (let l = 0; l < links.length; l++) if (fw[l] + bw[l] <= least + SLACK) { live.add(N[links[l][0]]); live.add(N[links[l][1]]); }
      return [...live];
    };
    const claims = live => {
      const by = new Map();
      for (const nd of live) for (let k = 0; k < nd.r.inkC.length; k++) { const i = at(nd.gx + nd.r.inkC[k], nd.gy + nd.r.inkR[k]); if (need[i]) { if (!by.has(i)) by.set(i, new Set()); by.get(i).add(nd); } }
      const got = new Map();
      for (const ndSet of by.values()) {
        const chs = new Set([...ndSet].map(nd => nd.r.ch)); if (chs.size > 1) continue;
        const list = [...ndSet], pens = list.map(nd => nd.pen); if (Math.max(...pens) - Math.min(...pens) > 0.6) continue;
        for (const nd of list) got.set(nd, (got.get(nd) ?? 0) + 1);
      }
      // one node a place: the one with the most open pixels of its own
      const best = []; for (const [nd, n] of [...got].sort((a, b) => b[1] - a[1] || (b[0].open + b[0].soft) - (a[0].open + a[0].soft))) if (!best.some(q => Math.abs(q.pen - nd.pen) < 0.6 * Math.min(q.r.adv, nd.r.adv))) best.push(nd);
      return best;
    };
    // The hidden text may be of a font this line has not. A few pixels of it can look like
    // one letter by chance, and how many is no measure: every row of a stem is the same.
    // Count the pixels that differ from the one above and from the one before.
    const tells = nd => {
      let n = 0; const { r } = nd;
      for (let k = 0; k < r.inkC.length; k++) {
        const c = r.inkC[k], y = r.inkR[k], x = nd.gx + c, row = nd.gy + y; if (x < X0 || x >= X1 || row < Y0 || row >= Y1) continue;
        const i = at(x, row), v = r.inkB[k], p = row * W + x;
        if (state[i] === HIDDEN || state[i] === FOREIGN || !(state[i] === SOFT ? fitsSoft(i, p, v) : ACC.ok(p, v, 0))) continue;
        const dim = state[i] === SOFT ? own[i] / 255 : 1, open = j => state[j] !== HIDDEN && state[j] !== FOREIGN;
        const up = y && row > Y0 && open(i - w) ? r.bytes[(y - 1) * r.w + c] : 255, before = c && x > X0 && open(i - 1) ? r.bytes[y * r.w + c - 1] : 255;
        if (dim * Math.abs(v - up) > TELL && dim * Math.abs(v - before) > TELL) n += state[i] === SOFT ? 0.5 : 1;
      }
      return n;
    };
    // Ink over or under a letter that no letter explains may be its accent, also where the
    // font has none and its rows end lower. A line along the row is a rule.
    const stray = new Uint8Array(need.length), loose = (x, y) => {
      if (y >= Y0 && y < Y1) return need[at(x, y)] || stray[at(x, y)];
      const p = y * W + x; return !ACC.ok(p, 255, 0) && !mask?.[p] && !beyond.has(p) && !o.bars.some(q => x >= q.x0 - 2 && x <= q.x1 + 1 && y >= q.y0 - 2 && y <= q.y1 + 1);
    };
    const bare = nd => {
      let n = 0; const from = Math.max(X0, Math.min(nd.x0, Math.floor(nd.pen))), to = Math.min(X1, Math.max(nd.x1, Math.ceil(nd.end))), wide = Math.max(8, 1.5 * (to - from));
      const known = [nd, ...all.filter(q => Math.abs(q.pen - nd.pen) >= 0.6 * Math.min(q.r.adv, nd.r.adv))];       // not what a rival at its place would explain
      for (let y = Math.max(0, Math.min(Y0, baseline - Math.ceil(0.95 * set.sizePx))); y < Math.min(H, Math.max(Y1, baseline + Math.ceil(0.3 * set.sizePx))); y++) for (let x = from; x < to; x++) {
        if (!loose(x, y) || known.some(q => inkAt(q, x, y) < 255)) continue;
        let a = x, b = x; while (a > X0 && loose(a - 1, y)) a--; while (b < X1 - 1 && loose(b + 1, y)) b++;
        if (b - a + 1 < wide && ++n >= 2) return false;
      }
      return true;
    };
    // Letters that follow each other at their exact advance vouch for one another. The sure
    // letter beside them does not: a font can change after a sign, or inside a word.
    const vouched = list => {
      const next = (a, b) => inWord(a.ch) === inWord(b.ch) && Math.abs(b.pen - a.end - law.kern(a.ch, b.ch)) <= NEAR, as = nd => ({ ch: nd.r.ch, pen: nd.pen, end: nd.end });
      const runs = []; for (const nd of [...list].sort((a, b) => a.pen - b.pen)) if (runs.length && next(as(runs.at(-1).at(-1)), as(nd))) runs.at(-1).push(nd); else runs.push([nd]);
      return new Set(runs.filter(run => run.reduce((n, nd) => n + tells(nd), 0) >= PROOF).flat());
    };
    let all = answer(() => true), rough = false; if (all === null) return no(nodes.length ? 'too many links' : 'no glyph fits');
    if (!all.length) {
      // Ink no fitting glyph reaches belongs to something else. Above and below the letters that is another line.
      const reached = new Uint8Array(need.length); for (const nd of nodes) for (let k = 0; k < nd.r.inkC.length; k++) reached[at(nd.gx + nd.r.inkC[k], nd.gy + nd.r.inkR[k])] = 1;
      let left = 0; for (let i = 0; i < need.length; i++) if (need[i] && !reached[i]) { const y = Y0 + Math.floor(i / w); need[i] = 0; stray[i] = 1; state[i] = FOREIGN; left++; if (y >= baseline - 0.8 * set.sizePx && y < baseline + 0.25 * set.sizePx) rough = true; }
      if (left) { sumUp(); all = answer(() => true) ?? []; }
    }
    if (!all.length) { if (!A && !C) return no('no sure letter'); rough = true; all = leastOff(() => true); if (!all) return no('no chain'); }
    const strong = nd => !rough || (nd.open + nd.soft >= 8 && !nd.wait), proven = claims(all).filter(strong), only = nd => nd.typed || proven.includes(nd);
    const typed = !nodes.some(nd => !nd.typed) ? all : rough ? leastOff(only) : answer(only);
    if (o.trace) o.trace({ L, bar, A, C, nodes, rough, live: all, typed, need, state, own, X0, X1, Y0, Y1, softSeen: o.softSeen });
    const res = proven.map(nd => ({ nd, sure: true }));
    for (const nd of claims(typed ?? []).filter(strong)) if (!proven.some(q => Math.abs(q.pen - nd.pen) < 0.6 * Math.min(q.r.adv, nd.r.adv))) res.push({ nd, sure: false });
    // Most sets have no accented letters, so no rival tells that an accent may lie under the
    // bar. Three rows over the letter hold one, over an `i` those of its dot, a cedilla three below.
    const barred = (x, y) => o.bars.some(({ shape: m }) => x >= m.X && y >= m.Y && x < m.X + m.w && y < m.Y + m.h && m.state[(y - m.Y) * m.w + x - m.X]);
    const accents = new Set(recs.filter(r => r.ch.normalize('NFD').length > 1).map(r => plain(r.ch) + (r.src ?? ''))), tall = Math.max(2, Math.round(0.19 * set.sizePx));
    const mayHide = ({ r, gx, gy }) => {
      if (!ACCENTED.includes(r.ch) || accents.has(r.ch + (r.src ?? ''))) return false;
      const mid = gx + Math.round((r.inkLeft + inkLast(r)) / 2), all = y => { for (let k = 0; k < tall; k++) for (let x = mid - 1; x <= mid + 1; x++) if (!barred(x, y + k)) return false; return true; };
      const top = gy + r.inkR.reduce((a, b) => Math.min(a, b), 99); return all(r.ch === 'i' ? top : top - tall) || ('cC'.includes(r.ch) && all(gy + r.inkR.reduce((a, b) => Math.max(a, b), 0) + 1));
    };
    const known = vouched(proven), knownTyped = vouched(res.map(q => q.nd)), enough = nd => nd.open + nd.soft >= 3 && bare(nd);
    // The reader names a letter by itself, on three open pixels. It needs what the others need.
    const between = L.glyphs.filter(g => !g.unproven && (!A || g.pen > A.g.pen) && (!C || g.pen < C.g.pen)), weak = [];
    { const cut = between.filter(g => g.clip != null).map(g => ({ g, r: recordOf(L, g) })).filter(({ r }) => r).map(({ g, r }) => ({ g, r, pen: g.pen, end: g.pen + g.adv, gx: Math.floor(g.pen) + r.dx, gy: baseline + r.dy, x0: Math.floor(g.pen) + r.dx + r.inkLeft, x1: Math.floor(g.pen) + r.dx + inkLast(r) + 1 }));
      const others = res.map(q => q.nd).filter(nd => !cut.some(q => Math.abs(q.pen - nd.pen) < 0.5)), fine = vouched([...cut, ...others]); for (const q of cut) if (!fine.has(q) || !bare(q)) weak.push({ of: q.g, unproven: true }); else if (mayHide(q)) weak.push({ of: q.g, unproven: true, accent: true }); }
    // A letter the reader is sure of can have a rival whose other part lies under the bar: `.` and `:`
    const contested = between.filter(g => !weak.some(q => q.of === g) && !proven.some(q => q.r.ch === g.ch && Math.abs(q.pen - g.pen) < 0.5)).map(g => {
      const at = all.filter(q => Math.abs(q.pen - g.pen) <= 0.5), also = at.filter(q => q.typed && q.hid && q.r.ch !== g.ch); if (!at.some(q => q.r.ch === g.ch) || !also.length) return null;
      const chs = [...new Set(also.map(q => q.r.ch))], q = !typedChar(g.ch) && chs.length === 1 ? also[0] : null;      // of `î` and `i` the one a keyboard has
      return { of: g, unproven: true, also: q ? g.ch : chs.slice(0, 8).join(''), ...(q ? { ch: q.r.ch, pen: q.pen, adv: q.r.adv, clip: q.hid, visible: q.open, under: true } : {}) };
    }).filter(Boolean);
    return [...weak, ...contested].concat(res.filter(({ nd }) => nd.hid || nd.open + nd.soft).map(({ nd, sure }) => ({ ch: nd.r.ch, pen: nd.pen, adv: nd.r.adv, exact: nd.open, pending: nd.wait, ...(nd.r.src ? { src: nd.r.src } : {}), clip: nd.hid, visible: nd.open, under: true, rough,
      ...(sure ? {} : { also: [...new Set(all.filter(q => Math.abs(q.pen - nd.pen) <= 0.5 && q.r.ch !== nd.r.ch).map(q => q.r.ch))].slice(0, 8).join('') }), unproven: !sure || !known.has(nd) || !enough(nd) || mayHide(nd), ...((!sure || mayHide(nd)) && knownTyped.has(nd) && enough(nd) ? { accent: true } : {}), x0: nd.x0, x1: nd.x1 })));
  }

  // Dark cells within the mask's margin of the bar are open page here.
  const near = (bar, x, y) => x >= bar.x0 - 8 && x < bar.x1 + 8 && y >= bar.y0 - 8 && y < bar.y1 + 8;

  /**
   * New letters beside those the reader has. A letter it left in doubt gives way to one
   * all chains hold. Where both are sure of something different, the open pixels speak
   * against the reader's: the other one stands there, in doubt.
   */
  function merge(L, got) {
    const doubted = new Map(got.filter(n => n.of).map(({ of, ...n }) => [of, n])), glyphs = L.glyphs.map(g => ({ ...g, ...doubted.get(g) })), clash = (a, b) => Math.min(a.pen + a.adv, b.pen + b.adv) - Math.max(a.pen, b.pen) > 0.5 * Math.min(a.adv, b.adv), add = [];
    let changed = doubted.size > 0; got = got.filter(n => !n.of);
    for (const { x0, x1, rough, ...n } of got) {
      const own = glyphs.filter(g => clash(g, n));
      // What every chain holds settles what the reader left in doubt, but for a hidden accent.
      if (own.length && !rough && (!n.unproven || n.accent) && own.every(g => g.unproven && (!n.unproven || g.ch === n.ch))) { for (const g of own) glyphs.splice(glyphs.indexOf(g), 1); add.push(n); changed = true; continue; }
      if (!own.length) { add.push(n); changed = true; continue; }
      if (rough || n.unproven || own.length > 1 || own[0].ch === n.ch) { for (const g of own) if (g.ch !== n.ch && !g.unproven && !n.unproven) { g.unproven = true; g.also = n.ch; changed = true; } continue; }
      if (!own[0].unproven) { glyphs.splice(glyphs.indexOf(own[0]), 1); add.push({ ...n, unproven: true, also: own[0].ch }); changed = true; }
    }
    if (!changed) return L;
    const fails = L.fails.filter(c => !got.some(n => c >= n.x0 - 1 && c < n.x1 + 1));
    return { ...L, glyphs: [...glyphs, ...add].sort((a, b) => a.pen - b.pen), fails };
  }

  const api = { readCuts, barsOf, missedBars, findLost };
  if (node) module.exports = api;
  else root.OCRCuts = api;
})(typeof self !== 'undefined' ? self : this);
