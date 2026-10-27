// glyphcheck.mjs — a second, exact look at one glyph of a certified line.
//
// A WIDE glyph (blocks.mjs wideGlyphs) was read as a character whose pen step
// is too narrow for it: the read matched a pixel SUBSET ('I') of a wider
// glyph ('L') and left the rest of it (a light foot) unexplained. Here every
// candidate is placed at the read pen, at the pen's phase, and must explain
// the page EXACTLY — tolerance 0, the read's own standard — over everything
// from its pen to the next glyph's box: its raster inside its box, white
// outside it. Pixels a neighbour's raster inks are left out (the blend of two
// overlapping glyphs is the reader's business, not this check's), and so are
// the pixels beside a neighbour's ink: there the two glyphs' antialiasing
// meet. Where an 'I' and an 'L' differ — the foot, out to the right — is
// tested in full.
//
// A LOST character (an unexplained cluster, blocks.mjs mend) gets the same
// test at each pen its left neighbour's advances allow: no glyph matched
// there in the read, and one candidate may match exactly when the blend at
// its edges is set aside.
//
//   glyphCheck(pdfPath, sites) → [[candidates that match exactly], …] per site
//   glyphCheckPages(pageOf, sites) — the same on page records from pageOf(pno)
//   site: { pno, baseline, phy, font, pen, ch (read; null for a lost one), next: [ch, pen] | null, prev: [ch, pen] | null, cands }
//   rereadBody(pdfPath, body) → [[char, read, now, kind]] — body.chars, .damage
//     and .suspects updated in place
import { readFileSync } from 'node:fs';
import { materializeSet } from '../glyph-bundle.mjs';

const sets = new Map();
function setOf(font) {
  if (!sets.has(font)) {
    const s = materializeSet(font), by = new Map();
    for (const [phy, recs] of s.byPhy) for (const r of recs) by.set(`${r.ch}|${r.phx}|${phy}`, r);
    sets.set(font, by);
  }
  return sets.get(font);
}

// one document open at a time: wasm memory never shrinks, and the biggest of
// these PDFs is 468 MB — opened once per pass it ran the heap out
let open = null;
export async function glyphCheck(pdfPath, sites) {
  const mupdf = await import('mupdf');
  const { pageRecord } = await import('../rasterize-mupdf.mjs');
  if (open?.path !== pdfPath) {
    try { open?.doc.destroy?.(); } catch { /* already gone */ }
    open = { path: pdfPath, doc: mupdf.PDFDocument.openDocument(readFileSync(pdfPath), 'application/pdf') };
  }
  return glyphCheckPages(pno => pageRecord(open.doc, pno), sites);
}

/** the same, on pages from `pageOf(pno)` → { w, h, mode, body } (rasterize-mupdf's record) */
export function glyphCheckPages(pageOf, sites) {
  const pages = new Map();
  const out = [];
  for (const s of sites) {
    if (!pages.has(s.pno)) { pages.clear(); pages.set(s.pno, pageOf(s.pno)); }
    const P = pages.get(s.pno), step = P.mode === 4 ? 3 : 1;
    const px = (x, y) => x < 0 || y < 0 || x >= P.w || y >= P.h ? 255 : P.body[(y * P.w + x) * step];
    const set = setOf(s.font);
    const rec = (ch, pen) => set.get(`${ch}|${pen - Math.floor(pen)}|${s.phy ?? 0}`);
    const place = (r, pen) => r && { r, x0: Math.floor(pen) + r.dx, y0: s.baseline + r.dy };
    const inks = (g, x, y) => {                          // does this placed raster ink (x, y)?
      if (!g) return false;
      const c = x - g.x0, w = y - g.y0;
      return c >= 0 && w >= 0 && c < g.r.w && w < g.r.h && g.r.bytes[w * g.r.w + c] < 255;
    };
    const prev = s.prev && place(rec(...s.prev), s.prev[1]), next = s.next && place(rec(...s.next), s.next[1]);
    const exact = [];
    for (const c of s.ch ? [s.ch, ...s.cands] : s.cands) {
      const g = place(rec(c, s.pen), s.pen);
      if (!g) continue;
      // the region the glyph owns: the rows of its box (and of the glyph read
      // there), from its pen on to the next glyph's box
      const rd = (s.ch && place(rec(s.ch, s.pen), s.pen)) || g;
      const xa = Math.min(g.x0, Math.floor(s.pen)), xb = next ? Math.max(next.x0, g.x0 + g.r.w) : g.x0 + g.r.w;
      const ya = Math.min(g.y0, rd.y0), yb = Math.max(g.y0 + g.r.h, rd.y0 + rd.r.h);
      let bad = 0;
      for (let y = ya; y < yb && !bad; y++) for (let x = xa; x < xb && !bad; x++) {
        // a neighbour's ink, and the pixel beside it, is where two glyphs blend
        if (inks(prev, x, y) || inks(prev, x - 1, y) || inks(next, x, y) || inks(next, x + 1, y)) continue;
        const c0 = x - g.x0, r0 = y - g.y0;
        const want = c0 >= 0 && r0 >= 0 && c0 < g.r.w && r0 < g.r.h ? g.r.bytes[r0 * g.r.w + c0] : 255;
        if (px(x, y) !== want) bad++;
      }
      if (!bad) exact.push(c);
    }
    out.push(exact);
  }
  return out;
}

/** Settle what the page itself settles, before any checksum is asked: a wide
 *  glyph whose one exact match is another character becomes it; one whose
 *  only exact match is the character read was read right (a step across a
 *  space in prose, say) and is no suspect; a lost character with exactly one
 *  exact match, over all its possible pens, is read.
 *  Neighbours are taken as they stand after each pass — a glyph next to a
 *  corrected 'L' is checked beside the L's foot, not an I's — and passes run
 *  until nothing changes. A lost character that still matches nothing may
 *  sit beside a subset read too (an 'I' that is an 'L', its step hidden by
 *  the cluster): its left neighbour then takes the substitutes this body has
 *  proved for its character, and the two are read again together.
 *  A line read at tolerance in place of a damaged one is certified when each
 *  of its characters matches exactly where it was read.
 *  body.adv (findBodies) gives the advances.
 *  → [[char, read, now, kind ('wide' | 'lost' | 'tolerant'), n?]] */
export async function rereadBody(pdfPath, b) {
  const chars = b.chars.split(''), done = [];
  const dropWide = new Set(), dropLost = new Set();
  const near = (spot, c0) => ({ prev: spot.prev && [chars[c0 - 1], spot.prev[1]], next: spot.next && [chars[c0 + 1], spot.next[1]] });
  for (let pass = 0; pass < 4; pass++) {
    const sites = [], refs = [];
    b.suspects.forEach((x, i) => { if (x[3] && !dropWide.has(i)) { sites.push({ ...x[3], ...near(x[3], x[0]), ch: chars[x[0]], cands: x[1] }); refs.push(['wide', i]); } });
    b.damage.forEach((d, i) => {
      if (!d[5] || d[1] !== 1 || dropLost.has(i)) return;
      for (const pen of d[5].pens) { sites.push({ ...d[5], ...near(d[5], d[0]), pen, ch: null, cands: d[4] }); refs.push(['lost', i]); }
    });
    if (!sites.length) break;
    const res = await glyphCheck(pdfPath, sites);
    const lostHits = new Map();
    let changed = false;
    res.forEach((exact, j) => {
      const [kind, i] = refs[j];
      if (kind === 'lost') { if (!lostHits.has(i)) lostHits.set(i, new Set()); for (const c of exact) lostHits.get(i).add(c); return; }
      const x = b.suspects[i], read = chars[x[0]];
      if (exact.length === 1 && exact[0] !== read) { done.push([x[0], read, exact[0], 'wide']); chars[x[0]] = exact[0]; dropWide.add(i); changed = true; }
      else if (exact.length === 1 && exact[0] === read) { dropWide.add(i); changed = true; }
    });
    for (const [i, hits] of lostHits) if (hits.size === 1) {
      const d = b.damage[i], c = [...hits][0];
      done.push([d[0], chars[d[0]], c, 'lost']); chars[d[0]] = c; dropLost.add(i); changed = true;
    }
    if (!changed) break;
  }
  // a lost character beside a subset read: the pair, again
  const proved = new Map();
  for (const [, from, to, kind] of done) if (kind === 'wide') { if (!proved.has(from)) proved.set(from, new Set()); proved.get(from).add(to); }
  if (b.adv && proved.size) {
    const sites = [], refs = [];
    b.damage.forEach((d, i) => {
      const sp = d[5];
      if (!sp || d[1] !== 1 || dropLost.has(i) || !sp.prev || !proved.has(chars[d[0] - 1])) return;
      const gap = sp.next[1] - sp.prev[1];
      for (const sub of proved.get(chars[d[0] - 1])) for (const u of b.adv.usual[sub] ?? []) {
        const xs = Object.entries(b.adv.mean).filter(([c, m]) => /^[A-Za-z0-9+/]$/.test(c) && Math.abs(gap - u - m) <= 0.26).map(([c]) => c);
        if (!xs.length) continue;
        const pen = sp.prev[1] + u;
        // the neighbour as its substitute, the lost glyph after it
        sites.push({ ...sp, pen: sp.prev[1], ch: sub, cands: [], prev: sp.prev2 && [chars[d[0] - 2], sp.prev2[1]], next: [xs[0], pen] }); refs.push([i, sub, null, 'left']);
        for (const x of xs) { sites.push({ ...sp, pen, ch: null, cands: [x], prev: [sub, sp.prev[1]], next: [chars[d[0] + 1], sp.next[1]] }); refs.push([i, sub, x, 'lost']); }
      }
    });
    if (sites.length) {
      const res = await glyphCheck(pdfPath, sites);
      const ok = new Map();                            // damage index → [[sub, x]] that both match exactly
      const leftOk = new Set();
      res.forEach((exact, j) => { const [i, sub, x, kind] = refs[j]; if (kind === 'left' && exact.includes(sub)) leftOk.add(`${i}|${sub}`); });
      res.forEach((exact, j) => {
        const [i, sub, x, kind] = refs[j];
        if (kind !== 'lost' || !exact.includes(x) || !leftOk.has(`${i}|${sub}`)) return;
        if (!ok.has(i)) ok.set(i, []);
        if (!ok.get(i).some(([s2, x2]) => s2 === sub && x2 === x)) ok.get(i).push([sub, x]);
      });
      for (const [i, pairs] of ok) if (pairs.length === 1) {
        const d = b.damage[i], [sub, x] = pairs[0];
        done.push([d[0] - 1, chars[d[0] - 1], sub, 'wide'], [d[0], chars[d[0]], x, 'lost']);
        chars[d[0] - 1] = sub; chars[d[0]] = x; dropLost.add(i);
      }
    }
  }
  // a line read at tolerance in place of a damaged one: certified when every
  // one of its characters, as it reads, matches exactly at its pen
  {
    const sites = [], refs = [];
    b.damage.forEach((d, i) => {
      if (!d[6] || d[3] !== 'alt' || dropLost.has(i) || d[6].length !== d[1]) return;
      d[6].forEach((sp, k) => { sites.push({ ...sp, ...near(sp, d[0] + k), ch: chars[d[0] + k], cands: [] }); refs.push([i, k]); });
    });
    if (sites.length) {
      const res = await glyphCheck(pdfPath, sites), good = new Map();
      res.forEach((exact, j) => { const [i, k] = refs[j]; if (!good.has(i)) good.set(i, 0); if (exact.includes(sites[j].ch)) good.set(i, good.get(i) + 1); });
      for (const [i, n] of good) if (n === b.damage[i][1]) { done.push([b.damage[i][0], chars[b.damage[i][0]], chars[b.damage[i][0]], 'tolerant', n]); dropLost.add(i); }
    }
  }
  b.chars = chars.join('');
  b.suspects = b.suspects.filter((_, i) => !dropWide.has(i));
  b.damage = b.damage.filter((_, i) => !dropLost.has(i));
  return done;
}
