// Read letters a black bar covers only in part, from what stays open of them.
//
// scanLine takes one letter at a time and wants a whole open column of it. A bar
// across the lower half of a word leaves none. This pass takes the stretch
// between the last sure letter on each side of a bar as one question.
//
//   1. Every glyph of the line's fonts at every quarter pixel is held against
//      the open pixels. Under the bar anything goes, outside every byte must be
//      right. A pixel darker than the glyph waits for a neighbour.
//   2. The glyphs that fit are linked from left to right. Two may follow each
//      other if the distance is an advance, a space, or room for letters that
//      leave no ink outside the bar. All open ink between them must be theirs.
//   3. A letter is read if every chain from side to side holds it: some open
//      pixel is explained by that character and by no other.
//
// The chains err on the side of too many, so a doubt costs a letter and does not
// make one up. What leaves no pixel outside the bar is never named.
// A letter with a rival no keyboard has (`á` for `a` with the accent hidden) is
// named and marked `unproven`, as is one with fewer than three open pixels.
// No line gets a certificate here. See docs/LAWS.md §8.
//
// Two things come first. missedBars finds black rectangles that have no box, and
// letters read out of their black are dropped. findLost finds the lines that the
// reader lost as a whole because a bar cuts the letters it looks at first.
(function (root) {
  'use strict';

  const node = typeof module !== 'undefined' && module.exports;
  const Engine = node ? require('./ocr-engine.js') : root.OCREngine;

  const LOW = 4, WIDE = 12;            // rows: anything lower is a rule, not a bar. A bar the reader missed is at least WIDE px long.
  const REACH = 60;                    // px: a stretch with no sure letter on one side is read this far past the bar
  const MOST = 900, MOST_LINKS = 60000; // glyphs that fit and links of one bar, more is no answer
  const GAP = 6, SLACK = 3;            // open pixels: price of an odd gap, and how much worse a chain may be to count as a rival
  const HIDDEN = 1, SOFT = 2, FOREIGN = 3;
  const under = (v, k) => (v * k) >> 8;
  const typedChar = ch => ch >= ' ' && ch <= '~';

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

  /** What a bar leaves of its window: state per cell, and for soft cells the bar's own byte there */
  function cellsOf(page, bar, X0, X1, Y0, Y1, softSeen) {
    const w = X1 - X0, state = new Uint8Array(w * (Y1 - Y0)), own = new Uint8Array(state.length);
    for (const o of bar.parts) {
      for (let y = Math.max(Y0, o.y0); y < Math.min(Y1, o.y1); y++) for (let x = Math.max(X0, o.x0); x < Math.min(X1, o.x1); x++) state[(y - Y0) * w + x - X0] = HIDDEN;
    }
    const inside = (x, y) => bar.parts.some(o => x >= o.x0 && x < o.x1 && y >= o.y0 && y < o.y1);
    // The lightest byte that several cells of an outer row or column share is the
    // bar's own: ink under it only darkens. A light edge can lie just outside the box
    // that was found. There white paper would be the lightest byte.
    const ring = (cells, outside) => {
      const n = new Map(); let all = 0; for (const [x, y] of cells) { if (x < 0 || y < 0 || x >= page.w || y >= page.h) return; const v = page.gray[y * page.w + x]; n.set(v, (n.get(v) ?? 0) + 1); all++; }
      const least = Math.max(2, (outside ? 0.25 : 0.08) * all), top = Math.max(...n.keys());
      if (outside && top > 252) return;
      const v = [...n].filter(([, c]) => c >= least).map(([v]) => v).sort((a, b) => b - a)[0];
      if (v === undefined || v < 24 || v > 252 || (outside && top - v > 3)) return;
      for (const [x, y] of cells) { if (x < X0 || x >= X1 || y < Y0 || y >= Y1) continue; const i = (y - Y0) * w + x - X0; state[i] = softSeen ? SOFT : HIDDEN; own[i] = v; }
    };
    for (const o of bar.parts) {
      const row = y => Array.from({ length: Math.max(0, o.x1 - o.x0 - 2) }, (_, k) => [o.x0 + 1 + k, y]), col = x => Array.from({ length: Math.max(0, o.y1 - o.y0 - 2) }, (_, k) => [x, o.y0 + 1 + k]);
      if (o.y1 - o.y0 < 3) continue;
      const free = cells => cells.filter(([x, y]) => !inside(x, y));
      ring(row(o.y0).filter(([x, y]) => !inside(x, y - 1))); ring(row(o.y1 - 1).filter(([x, y]) => !inside(x, y + 1)));
      ring(col(o.x0).filter(([x, y]) => !inside(x - 1, y))); ring(col(o.x1 - 1).filter(([x, y]) => !inside(x + 1, y)));
      ring(free(row(o.y0 - 1)), true); ring(free(row(o.y1)), true); ring(free(col(o.x0 - 1)), true); ring(free(col(o.x1)), true);
    }
    return { state, own, w };
  }

  const recordOf = (L, g) => {
    const phx = g.pen - Math.floor(g.pen);
    return (L.set?.byPhy.get(L.phy) ?? []).find(r => r.ch === g.ch && Math.abs(r.phx - phx) < 1e-6 && (!g.src || !r.src || r.src === g.src)) ?? null;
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
  // A glyph's ink, darkest first: a wrong place shows at once.
  const byDark = g => g._dark ??= Int32Array.from(g.inkB.keys()).sort((a, b) => g.inkB[a] - g.inkB[b]);
  const inkLast = g => g._last ??= g.inkC.reduce((a, c) => Math.max(a, c), 0);

  /**
   * readCuts(page, lines, objects, { only, quant, kern }) → { lines, added, bars }.
   * `only` lists the bars to read at, as { x0, x1, y0, y1 }: the caller must name
   * them, and no other bar of the page is read. Lines keep their objects, those with new letters are copies. Added glyphs carry
   * `under: true`, `clip` (hidden pixels) and `visible` (open ones), like the
   * reader's own. `also` lists what else fits an unproven one.
   */
  function readCuts(page, lines, objects, opts = {}) {
    const { only } = opts; if (!Array.isArray(only)) throw new Error('readCuts: name the bars to read at in `only`');
    const named = o => only.some(b => o.x0 < b.x1 + 1 && o.x1 > b.x0 - 1 && o.y0 < b.y1 + 1 && o.y1 > b.y0 - 1);
    const missed = missedBars(page, lines, objects).filter(named), bars = barsOf([...objects.filter(named), ...missed]); let added = 0, asked = 0;
    if (!bars.length) return { lines, added, bars: 0 };
    const has = new Uint8Array(256); for (let i = 0; i < page.gray.length; i++) has[page.gray[i]] = 1;
    const levels = has.reduce((a, b) => a + b, 0), quant = opts.quant ?? null, softSeen = quant || levels >= 200;
    if (missed.length) lines = lines.map(L => (L.set && L.baseline != null ? without(L, (r, g) => 2 * hiddenOf(missed, r, g.pen, L.baseline) >= r.inkC.length) : L));      // read out of a bar's own black
    lines = findLost(page, lines, objects, bars, quant); const out = lines.slice();
    // Fonts of lines that are read without a doubt. A bar may hide a word in bold.
    const fonts = new Set(lines.filter(L => L.set && L.clean).flatMap(L => L.glyphs.map(g => g.src ?? L.font)));
    for (let n = 0; n < lines.length; n++) {
      if (!lines[n].set || lines[n].baseline == null || !lines[n].glyphs.length) continue;
      for (const bar of bars) {
        const L = out[n], s = L.set.sizePx;
        if (bar.y1 <= L.baseline - 0.75 * s || bar.y0 >= L.baseline + 0.25 * s) continue;
        const got = solve(page, out, L, bar, { quant, softSeen, fonts, kern: opts.kern, trace: opts.trace });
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
    const recs = (set.byPhy.get(phy) ?? []).filter(r => !r.src || o.fonts.has(r.src) || L.glyphs.some(g => g.src === r.src));
    if (!recs.length) return no('no font');
    const Y0 = Math.max(0, baseline - set.maxAsc), Y1 = Math.min(H, baseline + set.maxDesc);
    const sureAt = rim => [...L.glyphs].sort((a, b) => a.pen - b.pen).map(g => ({ g, r: recordOf(L, g) })).filter(({ g, r }) => r && !g.unproven && g.clip == null && !hiddenOf(bar.parts, r, g.pen, baseline, rim));
    const before = list => list.filter(({ g }) => g.pen + g.adv / 2 < bar.x0).at(-1) ?? null, after = list => list.find(({ g }) => g.pen + g.adv / 2 > bar.x1) ?? null;
    let sure = sureAt(1), A = before(sure), C = after(sure);
    if (!A && !C) { sure = sureAt(0); A = before(sure); C = after(sure); }         // a letter that only touches the bar, if there is no other
    if (!A && !C) return no('no sure letter');
    const end = q => Math.floor(q.g.pen) + q.r.dx + inkLast(q.r) + 1, start = q => Math.floor(q.g.pen) + q.r.dx + q.r.inkLeft;
    const from = A ? A.g.pen + A.g.adv - 2.5 : Math.max(0, bar.x0 - REACH), to = C ? C.g.pen : Math.min(W, bar.x1 + REACH);
    if (to - from > 1200) return no('too wide');
    const X0 = Math.max(0, Math.floor(from) - 6), X1 = Math.min(W, Math.ceil(to) + 8);
    const { state, own, w } = cellsOf(page, bar, X0, X1, Y0, Y1, o.softSeen && !set.linear);
    const at = (x, y) => (y - Y0) * w + x - X0;
    // Ink of the letters on both sides, of other lines and of other bars proves nothing here.
    const foreign = (r, pen, base) => { const gx = Math.floor(pen) + r.dx, gy = base + r.dy; for (let k = 0; k < r.inkC.length; k++) { const x = gx + r.inkC[k], y = gy + r.inkR[k]; if (x >= X0 && x < X1 && y >= Y0 && y < Y1 && state[at(x, y)] !== HIDDEN) state[at(x, y)] = FOREIGN; } };
    for (const q of sure) if ((A && q.g.pen <= A.g.pen) || (C && q.g.pen >= C.g.pen)) foreign(q.r, q.g.pen, baseline);
    for (const M of lines) if (M !== L && M.set && M.baseline != null && Math.abs(M.baseline - baseline) < 3 * set.sizePx) for (const g of M.glyphs) { const r = recordOf(M, g); if (r) foreign(r, g.pen, M.baseline); }
    const mask = page._det?.mask;
    if (mask) for (let y = Y0; y < Y1; y++) for (let x = X0; x < X1; x++) { const i = at(x, y), m = mask[y * W + x]; if (!state[i] && m && gray[y * W + x] < 255 && !near(bar, x, y)) state[i] = FOREIGN; }
    // Under a soft edge a byte is rounded by the bar, and on a page with a palette
    // before and after it. `span` gives the lightest and darkest byte that can show.
    const ksOf = v => Engine.edgeKs(o.quant, v), qu = o.quant, spans = new Map(), span = (ev, gb) => {
      const key = ev << 8 | gb; let v = spans.get(key); if (v) return v;
      const ks = ksOf(ev); let a = gb, b = gb; if (qu) { while (a > 0 && qu[a - 1] === qu[gb]) a--; while (b < 255 && qu[b + 1] === qu[gb]) b++; }
      const lo = under(a, ks.length ? ks[0] : ev), hi = under(b, ks.length ? ks[ks.length - 1] : ev + 1);
      spans.set(key, v = [(qu ? qu[lo] : lo) - 1, (qu ? qu[hi] : hi) + 1]); return v;
    }, fitsSoft = (i, p, gb) => { const [lo, hi] = span(own[i], gb); return gray[p] >= lo && gray[p] <= hi; };
    // Open ink to be explained, left to right by columns
    const need = new Uint8Array(state.length); let any = 0;
    const lo = A ? 0 : X0, hi = C ? X1 : W;
    for (let y = Y0; y < Y1; y++) for (let x = X0; x < X1; x++) {
      const i = at(x, y), p = y * W + x; if (state[i] === HIDDEN || state[i] === FOREIGN || x < lo || x >= hi) continue;
      if (state[i] === SOFT ? gray[p] < own[i] - 3 : !ACC.ok(p, 255, 0)) { need[i] = 1; any++; }
    }
    if (!any) return no('no open ink');

    // 1. glyphs that fit
    const nodes = [], first = Math.ceil(from * 4) / 4, reach = new Int32Array(w + 1);
    for (let c = 0; c < w; c++) { let n = 0; for (let k = c; k < need.length; k += w) n += need[k]; reach[c + 1] = reach[c] + n; }
    for (const r of recs) for (let pi = Math.floor(first) - 1; pi + r.phx <= to - 0.5; pi++) {
      const pen = pi + r.phx; if (pen < first) continue;
      const gx = pi + r.dx, gy = baseline + r.dy; if (gx < X0 || gx + r.w > X1 || gy < Y0 || gy + r.h > Y1 || reach[gx + r.w - X0] === reach[gx - X0]) continue;
      const order = byDark(r); let open = 0, soft = 0, wait = 0, hid = 0, ok = true;
      for (let n = 0; n < order.length; n++) {
        const k = order[n], i = at(gx + r.inkC[k], gy + r.inkR[k]), p = (gy + r.inkR[k]) * W + gx + r.inkC[k], gb = r.inkB[k];
        if (state[i] === HIDDEN) hid++;
        else if (state[i] === FOREIGN) { if (!ACC.ok(p, gb, 0) && !ACC.darker(p, gb, 0)) { ok = false; break; } }
        else if (state[i] === SOFT) { if (fitsSoft(i, p, gb)) { if (need[i]) soft++; } else if (gray[p] < span(own[i], gb)[0]) wait++; else { ok = false; break; } }
        else if (ACC.ok(p, gb, 0)) open++;
        else if (ACC.darker(p, gb, 0)) wait++;
        else { ok = false; break; }
      }
      if (!ok || !(open + soft) || wait > Math.max(2, 0.35 * (open + soft + wait))) continue;
      nodes.push({ r, pen, pi, gx, gy, open, soft, wait, hid, x0: gx + r.inkLeft, x1: gx + inkLast(r) + 1, end: pen + r.adv, typed: typedChar(r.ch) });
      if (nodes.length > MOST) return no('too many glyphs fit');
    }
    nodes.sort((a, b) => a.pen - b.pen || a.x0 - b.x0);

    // 2. chains
    const space = L.spaceAdv || 0.25 * set.sizePx, blanks = [...new Set(recs.filter(r => typedChar(r.ch)).map(r => r.adv))], thin = Math.min(...blanks);
    const hidRow = Array.from({ length: w }, (_, c) => { let n = 0; for (let y = Y0; y < baseline; y++) if (state[(y - Y0) * w + c] === HIDDEN) n++; return n; });
    // Is there room between two places for nothing, for blanks, or for letters that leave no trace?
    const joins = (endA, penB, chA, chB, seen) => {
      const d = penB - endA, k = o.kern?.get?.(chA + chB) ?? 0;
      if (Math.abs(d - k) <= 0.3 || (seen && d >= -2.3 && d <= 0.55)) return true;
      if (d >= 0.65 * space && d <= 2.6 * space) return true;
      if (d < thin - 0.5) return false;
      const a = Math.max(0, Math.floor(endA + 1) - X0), b = Math.min(w, Math.ceil(penB - 1) - X0); let dark = 0; for (let c = a; c < b; c++) if (hidRow[c]) dark++;
      if (2 * dark < b - a) return false;                                    // open paper hides no letters
      return d >= 1.8 * thin || blanks.some(v => Math.abs(d - v) <= 0.55);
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
        if (!joins(p.end, q.pen, p.r.ch, q.r.ch, true)) continue;
        // ink between the two that neither has, and that nothing before could have, breaks the link
        if (q.x0 > p.x1 && !given(p.x1 + 2, q.x0, [])) { if (q.x0 > p.x1 + 40) break; continue; }
        if (links.push([a, b]) > MOST_LINKS) return null; into[b].push(links.length - 1); outOf[a].push(links.length - 1);
      }
      const opens = N.map(q => (A ? joins(A.g.pen + A.g.adv, q.pen, A.g.ch, q.r.ch, true) : true) && given(colsFrom, q.x0, []));
      const ends = N.map(q => (C ? joins(q.end, C.g.pen, q.r.ch, C.g.ch, true) : true) && given(q.x1, colsTo, []));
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
        links.push([a, b, joins(p.end, q.pen, p.r.ch, q.r.ch, true) ? 0 : GAP]); into[b].push(links.length - 1); outOf[a].push(links.length - 1);
      }
      const opens = N.map(q => (!A || joins(A.g.pen + A.g.adv, q.pen, A.g.ch, q.r.ch, true) ? 0 : GAP) + missing(colsFrom, q.x0, []));
      const ends = N.map(q => (!C || joins(q.end, C.g.pen, q.r.ch, C.g.ch, true) ? 0 : GAP) + missing(q.x1, colsTo, []));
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
    let all = answer(() => true), rough = false; if (all === null) return no(nodes.length ? 'too many links' : 'no glyph fits');
    if (!all.length) { rough = true; all = leastOff(() => true); if (!all) return no('no chain'); }
    const strong = nd => !rough || (nd.open + nd.soft >= 8 && !nd.wait), proven = claims(all).filter(strong), only = nd => nd.typed || proven.includes(nd);
    const typed = !nodes.some(nd => !nd.typed) ? all : rough ? leastOff(only) : answer(only);
    if (o.trace) o.trace({ L, bar, A, C, nodes, live: all, typed, need, state, own, X0, X1, Y0, Y1, softSeen: o.softSeen });
    const res = proven.map(nd => ({ nd, sure: true }));
    for (const nd of claims(typed ?? []).filter(strong)) if (!proven.some(q => Math.abs(q.pen - nd.pen) < 0.6 * Math.min(q.r.adv, nd.r.adv))) res.push({ nd, sure: false });
    return res.filter(({ nd }) => nd.hid || nd.open + nd.soft).map(({ nd, sure }) => ({ ch: nd.r.ch, pen: nd.pen, adv: nd.r.adv, exact: nd.open, pending: nd.wait, ...(nd.r.src ? { src: nd.r.src } : {}), clip: nd.hid, visible: nd.open, under: true,
      ...(sure ? {} : { also: [...new Set(all.filter(q => Math.abs(q.pen - nd.pen) <= 0.5 && q.r.ch !== nd.r.ch).map(q => q.r.ch))].slice(0, 8).join('') }), unproven: !sure || nd.open + nd.soft < 3, x0: nd.x0, x1: nd.x1 }));
  }

  // Dark cells within the mask's margin of the bar are open page here.
  const near = (bar, x, y) => bar.parts.some(p => x >= p.x0 - 8 && x < p.x1 + 8 && y >= p.y0 - 8 && y < p.y1 + 8);

  /** New letters beside those the reader has. Where both say something different, the reader's stays, in doubt. */
  function merge(L, got) {
    const glyphs = L.glyphs.map(g => ({ ...g })), clash = (a, b) => Math.min(a.pen + a.adv, b.pen + b.adv) - Math.max(a.pen, b.pen) > 0.5 * Math.min(a.adv, b.adv), add = [];
    let changed = false;
    for (const { x0, x1, ...n } of got) {
      const own = glyphs.filter(g => clash(g, n));
      if (!own.length) { add.push(n); changed = true; continue; }
      for (const g of own) if (g.ch !== n.ch && !g.unproven && !n.unproven) { g.unproven = true; g.also = n.ch; changed = true; }
    }
    if (!changed) return L;
    const fails = L.fails.filter(c => !got.some(n => c >= n.x0 - 1 && c < n.x1 + 1));
    return { ...L, glyphs: [...glyphs, ...add].sort((a, b) => a.pen - b.pen), fails };
  }

  const api = { readCuts, barsOf, missedBars, findLost };
  if (node) module.exports = api;
  else root.OCRCuts = api;
})(typeof self !== 'undefined' ? self : this);
