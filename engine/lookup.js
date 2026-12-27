// lookup.js — which fonts are on this page? A persistent index of small pixel
// patterns, asked before the reader runs, so that the reader tries the few
// fonts a page holds instead of every font the library has.
//
// Runs BESIDE the reader and changes nothing in it: readPageAuto (blindocr.js)
// does not call this file. It is DOM-free and takes the raw glyph bundle, so
// the browser app can use it as it stands once it is switched on.
//
//   1. INDEX (offline, tools/lookup-index.mjs). Every glyph picture of the
//      library, identical pictures stored once with all their owners (set,
//      character, phase, offset). Of each picture two or three small tiles:
//      2×2 pixels for ordinary pages, 3×4 for pages with few gray levels.
//   2. PROJECT. A palette page holds Q(render), so the tiles — not the whole
//      library — go through the page's palette, and a hash table is built of
//      the result. A plain page uses the table built when the index was loaded.
//   3. SCAN. Each tile of the page is looked up once; a candidate is a hit only
//      if EVERY visible ink pixel of the glyph equals the page.
//   4. NOMINATE. Fonts are taken greedily by the ink they explain that no font
//      taken before explains. A wrong font's stray matches (an `l` inside a
//      `d`) lie on ink the right font covers, so they nominate nobody.
//   5. POOL. Fonts whose own ink shares a line are pooled, the others kept
//      apart: `times16+timesbd16,cour13`, found from the page, not from a name.
//   6. READ with the pools and with the fonts one by one. The exact reader
//      (ocr-engine.js) decides every glyph; the lookup only chose what it tries.
//
// A missed pattern can cost a font its nomination, so a read from here is a
// read from a SHORTLIST and says so; "no font found" is a statement about this
// index, never about the world (docs/METHOD.md rule 3).
(function (root) {
  'use strict';

  const node = typeof module !== 'undefined' && module.exports;
  const Engine = node ? require('./ocr-engine.js') : root.OCREngine;

  // Everything that decides what an index holds. A change here changes the
  // version, and an index of another version is not loaded.
  const PARAMS = { version: 1, smallInk: 12, tiles2: 2, tiles3: 3, minInk: 2 };

  const LIMITS = {
    fewLevels: 16,        // at this many gray levels or fewer, 3×4 tiles
    minLevels: 3,         // below it (a fax, a bilevel scan) a small tile says nothing: not looked up
    maxChecks: 3e6,       // glyph comparisons per page; past it the lookup stops and says so
    maxChain: 6000,       // a tile this common in the library locates nothing: skipped
    maxSets: 16,          // fonts tried on one page
    minEvidence: 12,      // ink pixels of its own a font needs to be tried (see nominate)
    minMark: 5,           // …and a small mark on the line of a font already taken
    maxMarks: 4,          // fonts taken for their marks alone
  };

  // ---------------------------------------------------------------- tiles ----
  // The tiles of one picture: the most telling one of each vertical slice, so
  // that a glyph whose edge a neighbour touches is still found by its other
  // side. Telling = many different grays: flat and black-and-white tiles occur
  // in every font. White belongs to a tile only where the picture has no
  // all-ink tile to offer (a hyphen one row high, a one-pixel stem), and in
  // 3×4 tiles, which are larger than most strokes.
  // Returns [[x, y, score], …]; x and y may be −1: tiles reach one white pixel
  // beyond the picture.
  function chooseTiles(bytes, w, h, tw, th, n) {
    const at = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? 255 : bytes[y * w + x]);
    const pick = pad => {
      const best = new Array(n).fill(null);
      for (let y = -pad; y + th <= h + pad; y++) for (let x = -pad; x + tw <= w + pad; x++) {
        let ink = 0, mid = 0, lo = 255, hi = 0;
        const seen = [], steps = new Set();
        for (let r = 0; r < th; r++) for (let c = 0; c < tw; c++) {
          const v = at(x + c, y + r);
          if (v < 255) { ink++; if (v > 0) { mid++; if (!seen.includes(v)) seen.push(v); } }
          if (v < lo) lo = v; if (v > hi) hi = v;
          steps.add(v >> 6);
        }
        if (lo === hi || ink < (pad ? 2 : 4)) continue;
        const score = seen.length * 4 + mid + steps.size * (tw * th > 4 ? 4 : 1) + (hi - lo) / 256;
        const z = Math.max(0, Math.min(n - 1, Math.floor(n * (x + tw / 2) / w)));
        if (!best[z] || score > best[z][2]) best[z] = [x, y, score];
      }
      return best.filter(Boolean);
    };
    const inside = w >= tw && h >= th ? pick(0) : [];
    return inside.length ? inside : pick(1);
  }

  // ---------------------------------------------------------------- build ----
  // One chunk of the index: some sets' pictures, identical ones once. A chunk
  // depends on its own sets and on PARAMS alone, so a new font rebuilds one.
  // sets: [{ name, glyphs: [{ off, cp, ph, dx, dy, w, h }] }] — off counts from
  // the start of the set's payload, ph = phx·4 | phy·2 << 2; bytesOf(i, g) → pixels.
  function buildChunk(sets, bytesOf) {
    const byKey = new Map(), rasters = [];
    let owned = 0;
    sets.forEach((s, si) => {
      for (const g of s.glyphs) {
        const bytes = bytesOf(si, g);
        let ink = 0; for (const v of bytes) if (v < 255) ink++;
        if (ink < PARAMS.minInk) continue;
        const key = g.w + 'x' + g.h + ':' + String.fromCharCode.apply(null, bytes);
        let r = byKey.get(key);
        if (!r) { byKey.set(key, r = { set: si, off: g.off, w: g.w, h: g.h, ink, bytes, own: [] }); rasters.push(r); }
        r.own.push([si, g.cp, g.ph, g.dx, g.dy]); owned++;
      }
    });
    const n = rasters.length;
    const c = { nSets: sets.length, rSet: new Uint16Array(n), rOff: new Uint32Array(n), rW: new Uint8Array(n), rH: new Uint8Array(n), rInk: new Uint16Array(n),
      oFrom: new Uint32Array(n + 1), oSet: new Uint16Array(owned), oCp: new Uint32Array(owned), oPh: new Uint8Array(owned), oDx: new Int16Array(owned), oDy: new Int16Array(owned) };
    const tiles = (tw, th, k) => {
      const T = [], R = [], X = [], Y = [];
      rasters.forEach((r, i) => {
        for (const [x, y] of chooseTiles(r.bytes, r.w, r.h, tw, th, k)) {
          for (let q = 0; q < th; q++) for (let p = 0; p < tw; p++) {
            const a = x + p, b = y + q;
            T.push(a < 0 || b < 0 || a >= r.w || b >= r.h ? 255 : r.bytes[b * r.w + a]);
          }
          R.push(i); X.push(x); Y.push(y);
        }
      });
      return { T: Uint8Array.from(T), R: Uint32Array.from(R), X: Int8Array.from(X), Y: Int8Array.from(Y) };
    };
    let o = 0;
    rasters.forEach((r, i) => {
      c.rSet[i] = r.set; c.rOff[i] = r.off; c.rW[i] = r.w; c.rH[i] = r.h; c.rInk[i] = Math.min(65535, r.ink); c.oFrom[i] = o;
      for (const [s, cp, ph, dx, dy] of r.own) { c.oSet[o] = s; c.oCp[o] = cp; c.oPh[o] = ph; c.oDx[o] = dx; c.oDy[o] = dy; o++; }
    });
    c.oFrom[n] = o;
    return { core: c, t22: tiles(2, 2, PARAMS.tiles2), t34: tiles(3, 4, PARAMS.tiles3) };
  }

  // ---------------------------------------------------------------- files ----
  // A chunk file: 'GLX1' | u32 header length | JSON header { arrays: [[name,
  // type, offset, length]] } | the arrays, each on a 4-byte boundary.
  const TYPES = { Uint8Array, Int8Array, Uint16Array, Int16Array, Uint32Array };
  function pack(obj) {
    const arrays = []; let at = 0;
    const list = Object.entries(obj).filter(([, v]) => ArrayBuffer.isView(v));
    for (const [k, v] of list) { arrays.push([k, v.constructor.name, at, v.length]); at = (at + v.byteLength + 3) & ~3; }
    let head = JSON.stringify({ version: PARAMS.version, arrays }); while (head.length % 4) head += ' ';
    const out = new Uint8Array(8 + head.length + at), dv = new DataView(out.buffer);
    out.set([71, 76, 88, 49]); dv.setUint32(4, head.length, true);
    for (let i = 0; i < head.length; i++) out[8 + i] = head.charCodeAt(i);
    list.forEach(([, v], i) => out.set(new Uint8Array(v.buffer, v.byteOffset, v.byteLength), 8 + head.length + arrays[i][2]));
    return out;
  }
  function unpack(bytes) {
    const u8 = bytes.byteOffset % 4 ? bytes.slice() : bytes;
    if (String.fromCharCode(u8[0], u8[1], u8[2], u8[3]) !== 'GLX1') throw new Error('not a lookup chunk');
    const n = new DataView(u8.buffer, u8.byteOffset, 8).getUint32(4, true);
    const head = JSON.parse(String.fromCharCode.apply(null, u8.subarray(8, 8 + n)));
    if (head.version !== PARAMS.version) throw new Error(`lookup chunk of version ${head.version}, this reader needs ${PARAMS.version}`);
    return Object.fromEntries(head.arrays.map(([k, type, at, len]) => [k, new TYPES[type](u8.buffer, u8.byteOffset + 8 + n + at, len)]));
  }

  // ----------------------------------------------------------------- join ----
  // The chunks of a tier as one index over the raw bundle. names[i] = the i-th
  // chunk's set names, base(name) = where that set's payload starts in `buf`,
  // card(name) = its { sizePx, linear }.
  function joinChunks(chunks, names, buf, base, card) {
    const sum = f => chunks.reduce((a, c) => a + f(c), 0);
    const nR = sum(c => c.rSet.length), nO = sum(c => c.oSet.length);
    const ix = { buf, sets: names.flat(), rAt: new Uint32Array(nR), rW: new Uint8Array(nR), rH: new Uint8Array(nR), rInk: new Uint16Array(nR),
      oFrom: new Uint32Array(nR + 1), oSet: new Uint16Array(nO), oCp: new Uint32Array(nO), oPh: new Uint8Array(nO), oDx: new Int16Array(nO), oDy: new Int16Array(nO),
      tiles: {}, _plain: {} };
    let r0 = 0, o0 = 0, s0 = 0;
    const rBase = [];
    chunks.forEach((c, k) => {
      const q = c, at = names[k].map(base);
      for (let i = 0; i < q.rSet.length; i++) { ix.rAt[r0 + i] = at[q.rSet[i]] + q.rOff[i]; ix.oFrom[r0 + i] = o0 + q.oFrom[i]; }
      ix.rW.set(q.rW, r0); ix.rH.set(q.rH, r0); ix.rInk.set(q.rInk, r0);
      for (let i = 0; i < q.oSet.length; i++) ix.oSet[o0 + i] = q.oSet[i] + s0;
      ix.oCp.set(q.oCp, o0); ix.oPh.set(q.oPh, o0); ix.oDx.set(q.oDx, o0); ix.oDy.set(q.oDy, o0);
      rBase.push(r0); r0 += q.rSet.length; o0 += q.oSet.length; s0 += names[k].length;
    });
    ix.oFrom[nR] = o0;
    // sets drawn alike: one size, one compositing law (card(name) → { sizePx, linear })
    const alike = ix.sets.map(n => { const c = card?.(n); return c ? c.sizePx + (c.linear ? 'l' : 'p') : n; });
    ix.kin = (a, b) => alike[a] === alike[b];
    // tiles arrive with the kind of page that needs them (addTiles)
    ix.rBase = rBase;
    return ix;
  }
  function addTiles(ix, kind, parts) {
    const [tw, th] = kind === '3x4' ? [3, 4] : [2, 2], size = tw * th;
    const n = parts.reduce((a, p) => a + p.R.length, 0);
    const t = { tw, th, n, T: new Uint8Array(n * size), R: new Uint32Array(n), X: new Int8Array(n), Y: new Int8Array(n) };
    let o = 0;
    parts.forEach((p, k) => {
      t.T.set(p.T, o * size); t.X.set(p.X, o); t.Y.set(p.Y, o);
      for (let i = 0; i < p.R.length; i++) t.R[o + i] = p.R[i] + ix.rBase[k];
      o += p.R.length;
    });
    ix.tiles[kind] = t;
    return t;
  }

  // -------------------------------------------------------------- project ----
  const mix = k => { const h = Math.imul(k, 0x9E3779B1); return h ^ (h >>> 15); };
  /** the hash table of a tier's tiles as this page's palette (Q, or null) shows them */
  function project(t, Q) {
    const { n, T, tw, th } = t, size = tw * th;
    let cap = 1024; while (cap < n * 2) cap <<= 1;
    const m = cap - 1, head = new Int32Array(cap).fill(-1), key = new Int32Array(cap), len = new Int32Array(cap), next = new Int32Array(n), slot = new Int32Array(n).fill(-1);
    let flat = 0;
    for (let i = 0, o = 0; i < n; i++, o += size) {
      let k, same = true;
      const a = Q ? Q[T[o]] : T[o];
      if (size === 4) {
        const b = Q ? Q[T[o + 1]] : T[o + 1], c = Q ? Q[T[o + 2]] : T[o + 2], d = Q ? Q[T[o + 3]] : T[o + 3];
        same = a === b && b === c && c === d; k = a | b << 8 | c << 16 | d << 24;
      } else {
        k = 0x811c9dc5 | 0;
        for (let j = 0; j < size; j++) { const v = Q ? Q[T[o + j]] : T[o + j]; if (v !== a) same = false; k = Math.imul(k ^ v, 0x01000193); }
      }
      if (same) { flat++; continue; }                   // the palette swallowed its shape
      let h = mix(k) & m;
      while (head[h] !== -1 && key[h] !== k) h = (h + 1) & m;
      key[h] = k; next[i] = head[h]; head[h] = i; slot[i] = h; len[h]++;
    }
    return { m, head, key, len, next, slot, flat };
  }

  // ----------------------------------------------------------------- scan ----
  /** how many different grays a page shows, white included */
  function grayLevels(gray) {
    const seen = new Uint8Array(256); let n = 0;
    for (let i = 0; i < gray.length; i++) { const v = gray[i]; if (!seen[v]) { seen[v] = 1; n++; } }
    return n;
  }

  /**
   * scan(ix, page, opts) → { hits, … }: every glyph of the library that stands
   * on the page whole. opts: { quant, mask, limits }.
   *   hits   flat [raster, x, y, …], x/y the picture's top left corner
   * A pixel under `mask` (a redaction bar, a rule) is evidence for nothing: no
   * tile is taken from it and no comparison counts it; at least three quarters
   * of a glyph's ink must be in the open. On a coloured page a pixel accepts
   * its interval of grays (ocr-engine acceptor), and tiles over coloured ink go
   * through the map of those intervals.
   */
  function scan(ix, page, opts = {}) {
    const lim = { ...LIMITS, ...opts.limits }, t0 = now();
    const { w, h } = page, gray = page.gray instanceof Uint8Array ? page.gray : Uint8Array.from(page.gray);
    const Q = opts.quant || null, mask = opts.mask || null;
    const levels = grayLevels(gray), kind = levels <= lim.fewLevels ? '3x4' : '2x2';
    const out = { levels, tiles: kind, probes: 0, checks: 0, common: 0, hits: [], exhausted: false, projectMs: 0, scanMs: 0, gray, quant: Q, white: Q ? Q[255] : 255 };
    if (levels < lim.minLevels) { out.reason = 'too few gray levels'; return out; }
    const t = ix.tiles[kind];
    if (!t) throw new Error(`the ${kind} tiles of this index are not loaded`);
    const conv = page.converted && page.bandLo && page.bandHi ? page.converted : null, lo = page.bandLo, hi = page.bandHi;
    let colour = null;
    if (conv) {                                         // gray → the representative its interval is stored as
      colour = Uint8Array.from({ length: 256 }, (_, i) => (Q ? Q[i] : i));
      for (let i = 0; i < gray.length; i++) if (conv[i]) colour.fill(gray[i], lo[i], hi[i] + 1);
    }
    const table = Q ? project(t, Q) : (ix._plain[kind] ??= project(t, null));
    const tints = colour ? project(t, colour) : null;
    const t1 = now(); out.projectMs = t1 - t0;
    const { tw, th } = t, size = tw * th, { T, R, X, Y } = t, { buf, rAt, rW, rH, rInk } = ix;
    const hits = out.hits;

    // the kinds of page tile that are never looked up, or in the coloured table
    const veiled = i => mask && (mask[i] || mask[i + 1] || mask[i + w] || mask[i + w + 1]);
    const tinted = i => conv && (conv[i] || conv[i + 1] || conv[i + w] || conv[i + w + 1]);
    // would library tile j, its corner at (x, y), have been looked up and found there?
    const foundBy = (j, x, y) => {
      if (x < 0 || y < 0 || x + tw > w || y + th > h) return false;
      const at = y * w + x, tab = tinted(at) ? tints : table, q = tab === tints ? colour : Q;
      if (tab.slot[j] < 0 || tab.len[tab.slot[j]] > lim.maxChain || veiled(at)) return false;
      for (let r = 0, o = j * size; r < th; r++) for (let c = 0; c < tw; c++, o++) if (gray[at + r * w + c] !== (q ? q[T[o]] : T[o])) return false;
      return true;
    };
    const whole = (r, gx, gy) => {
      const gw = rW[r], gh = rH[r];
      if (gx < 0 || gy < 0 || gx + gw > w || gy + gh > h) return false;
      let hidden = 0;
      for (let y = 0, o = rAt[r]; y < gh; y++) for (let x = 0, i = (gy + y) * w + gx; x < gw; x++, o++, i++) {
        const p = buf[o];
        if (p === 255) continue;
        if (conv && conv[i] ? p >= lo[i] && p <= hi[i] : gray[i] === (Q ? Q[p] : p)) continue;
        if (mask && mask[i]) { hidden++; continue; }
        return false;
      }
      return hidden === 0 || (hidden * 4 <= rInk[r] && rInk[r] - hidden >= PARAMS.smallInk);
    };
    const probe = (tab, k, x, y) => {
      out.probes++;
      let s = mix(k) & tab.m;
      while (tab.head[s] !== -1 && tab.key[s] !== k) s = (s + 1) & tab.m;
      if (tab.head[s] === -1) return;
      if (tab.len[s] > lim.maxChain) { out.common++; return; }
      for (let i = tab.head[s]; i !== -1; i = tab.next[i]) {
        out.checks++;
        const r = R[i], gx = x - X[i], gy = y - Y[i];
        if (!whole(r, gx, gy)) continue;
        // one hit per place: the first tile of the picture that finds it reports it (its tiles are neighbours in the list)
        let seen = false;
        for (let j = i - 1; j >= 0 && R[j] === r && !seen; j--) seen = foundBy(j, gx + X[j], gy + Y[j]);
        if (!seen) hits.push(r, gx, gy);
      }
    };
    rows: for (let y = 0; y + th <= h; y++) {
      if (out.checks > lim.maxChecks) { out.exhausted = true; break rows; }
      for (let x = 0, i = y * w; x + tw <= w; x++, i++) {
        const a = gray[i];
        let k;
        if (size === 4) {
          const b = gray[i + 1], c = gray[i + w], d = gray[i + w + 1];
          if (a === b && b === c && c === d) continue;
          k = a | b << 8 | c << 16 | d << 24;
        } else {
          let same = true; k = 0x811c9dc5 | 0;
          for (let r = 0; r < th; r++) for (let c = 0, j = i + r * w; c < tw; c++, j++) { const v = gray[j]; if (v !== a) same = false; k = Math.imul(k ^ v, 0x01000193); }
          if (same) continue;
        }
        if (veiled(i)) continue;
        probe(tinted(i) ? tints : table, k, x, y);
      }
    }
    out.scanMs = now() - t1;
    return out;
  }

  // ------------------------------------------------------------- nominate ----
  // The row a glyph stands on. Half-row pictures are the whole-row ones one row
  // down, so ½ above row 234 and row 234 are one place.
  const rowOf = (baseline, phy) => baseline + (phy ? 1 : 0);

  /**
   * nominate(ix, found, page, opts) → { fonts: [{ set, evidence, hits, rows, mark? }], offered, cut }
   * The fonts worth trying, strongest first. `rows` = the rows where the font
   * has ink of its own. opts: { mask, limits, without: [set names] }.
   *
   * What a hit is worth, in ink pixels that no font taken before it — and no
   * other hit of the same font — explains:
   *   all of them     a glyph standing free: whatever ink touches it, this font or one taken before it explains
   *   a third         one that touches unexplained ink: it may be a fragment of a larger glyph
   *   a half          a small free one (a dash, a dot, under 12 pixels): many fonts share it
   *   nothing         a small one or a flat one (one gray only) that touches unexplained ink, or one mostly explained already
   * One free letter is enough to try a font: `42` in a second font is two.
   *
   * A second round looks for marks: Word takes the quotes and dashes of a line
   * from another font than its letters, and one apostrophe is less than a
   * letter's evidence. On a line of a font already taken, a free mark nobody
   * explains is worth trying the font that has it, one of the same size and
   * law first.
   */
  function nominate(ix, found, page, opts = {}) {
    const lim = { ...LIMITS, ...opts.limits }, { w, h } = page, { hits, gray, quant: Q } = found;
    const { buf, rAt, rW, rH, rInk, oFrom, oSet, oPh, oDy } = ix, mask = opts.mask || null;
    const out = new Set((opts.without ?? []).map(n => ix.sets.indexOf(n)));
    const n = hits.length / 3, bySet = new Map();
    for (let k = 0; k < n; k++) {
      const r = hits[3 * k]; let last = -1;
      for (let o = oFrom[r]; o < oFrom[r + 1]; o++) {
        const s = oSet[o];
        if (s === last || out.has(s)) continue;           // a set's owners of one picture stand together
        last = s;
        let l = bySet.get(s); if (!l) bySet.set(s, l = { hits: [], rows: [] });
        l.hits.push(k); l.rows.push(rowOf(hits[3 * k + 2] - oDy[o], oPh[o] >> 2));
      }
    }
    const cover = new Uint8Array(w * h), stamp = new Uint32Array(w * h), flat = new Map();
    let turn = 0;
    const each = (k, f) => {                               // f(page index) for every ink pixel of a hit
      const r = hits[3 * k], gw = rW[r], gh = rH[r];
      for (let y = 0, o = rAt[r]; y < gh; y++) for (let x = 0, i = (hits[3 * k + 2] + y) * w + hits[3 * k + 1]; x < gw; x++, o++, i++) if (buf[o] !== 255) f(i);
    };
    const isFlat = r => {
      if (!flat.has(r)) { let v = -1, one = true; for (let o = rAt[r], z = o + rW[r] * rH[r]; o < z && one; o++) if (buf[o] !== 255) { const q = Q ? Q[buf[o]] : buf[o]; if (v < 0) v = q; else if (q !== v) one = false; } flat.set(r, one); }
      return flat.get(r);
    };
    // the evidence of one font, given what is covered: per hit, its ink nobody else explains
    const weigh = (l, take, per) => {
      const mine = ++turn; let e = 0;
      for (const k of l.hits) each(k, i => { stamp[i] = mine; });
      const foreign = i => gray[i] !== found.white && stamp[i] !== mine && stamp[i] !== mine + 1 && !cover[i] && !(mask && mask[i]);
      turn++;                                              // mine + 1 = counted already for this font
      l.hits.forEach((k, at) => {
        const r = hits[3 * k]; let fresh = 0, touch = false;
        each(k, i => { if (!cover[i] && stamp[i] === mine) fresh++; });
        if (fresh * 2 <= rInk[r]) return;
        each(k, i => { if (stamp[i] === mine) stamp[i] = mine + 1; });
        each(k, i => { if (touch) return; const x = i % w; touch = (x > 0 && foreign(i - 1)) || (x < w - 1 && foreign(i + 1)) || (i >= w && foreign(i - w)) || (i + w < w * h && foreign(i + w)); });
        const small = rInk[r] < PARAMS.smallInk, v = per(fresh, small, touch, r, l.rows[at]);
        if (v) { e += v; take?.(k, l.rows[at]); }
      });
      return e;
    };
    const letters = (fresh, small, touch, r) => (touch ? (small || isFlat(r) ? 0 : fresh / 3) : small ? fresh / 2 : fresh);
    const fonts = [];
    const add = (s, l, e, per, mark) => {
      const rows = new Map(); let count = 0;
      weigh(l, (k, row) => { count++; rows.set(row, (rows.get(row) ?? 0) + 1); }, per);
      for (const k of l.hits) each(k, i => { cover[i] = 1; });
      fonts.push({ set: ix.sets[s], index: s, evidence: Math.round(e), hits: count, rows, ...(mark ? { mark: true } : {}) });
    };
    // greedy by evidence. Taking a font can only lower the others', so a stale
    // value is an upper bound and only the leader needs counting again.
    const queue = [...bySet].map(([s, l]) => ({ s, l, e: weigh(l, null, letters) })).filter(q => q.e >= lim.minEvidence), offered = queue.length;
    while (queue.length && fonts.length < lim.maxSets) {
      let top = 0; for (let i = 1; i < queue.length; i++) if (queue[i].e > queue[top].e || (queue[i].e === queue[top].e && queue[i].s < queue[top].s)) top = i;
      const q = queue[top], e = fonts.length ? weigh(q.l, null, letters) : q.e;
      if (e < q.e) { if (e < lim.minEvidence) queue.splice(top, 1); else q.e = e; continue; }
      add(q.s, q.l, e, letters);
      queue.splice(top, 1);
    }
    const cut = fonts.length >= lim.maxSets ? queue.length : 0;
    // marks on the lines of the fonts taken
    for (let round = 0; fonts.length && round < lim.maxMarks && fonts.length < lim.maxSets; round++) {
      const lines = new Map(); for (const f of fonts) for (const y of f.rows.keys()) { if (!lines.has(y)) lines.set(y, []); lines.get(y).push(f.index); }
      let best = null;
      for (const [s, l] of bySet) {
        if (fonts.some(f => f.index === s)) continue;
        let kin = 0;
        const per = (fresh, small, touch, r, row) => {
          if (touch || !lines.has(row)) return 0;
          if (ix.kin && lines.get(row).some(t => ix.kin(s, t))) kin += fresh;
          return fresh;
        };
        const e = weigh(l, null, per);
        if (e >= lim.minMark && (!best || kin > best.kin || (kin === best.kin && (e > best.e || (e === best.e && s < best.s))))) best = { s, l, e, kin, per };
      }
      if (!best) break;
      add(best.s, best.l, best.e, best.per, true);
    }
    return { fonts, offered, cut };
  }

  /** The fonts that mix on a line, together; the rest on their own. Each pool in library order, which decides ties. */
  function poolsOf(fonts) {
    const pools = [];
    for (const f of fonts) {
      const meet = pools.filter(p => p.some(g => [...f.rows.keys()].some(y => g.rows.has(y))));
      const one = [f, ...meet.flat()];
      for (const p of meet) pools.splice(pools.indexOf(p), 1);
      pools.push(one);
    }
    return pools.map(p => p.sort((a, b) => a.index - b.index).map(f => f.set)).sort((a, b) => b.length - a.length);
  }

  // ----------------------------------------------------------------- read ----
  // What a read of a band is worth: the ink it explains, less a price for every
  // glyph and every □, less what it leaves over. With the price, dots and ticks
  // strewn over a letter's strokes are no gain (at 4 grays a pool explained 11 %
  // more ink with twice the glyphs), and a □ that becomes a full stop still is.
  const PIECE = 6;
  const worthOf = lines => lines.reduce((n, L) => n + L.glyphs.reduce((m, g) => m + g.exact - PIECE, 0) - PIECE * L.fails.length - (L.residual || 0), 0);
  // ink still unexplained on a line. A scrap beside a redaction bar counts here
  // though the reader forgives it as the bar's own (`frags`): in another font it
  // may be a glyph — courier_2 p1, the regular `>` after a barred name on a bold line
  const open = L => (L.set ? L.fails.length > 0 || L.residual > 0 : !L.fragOnly);
  const loose = L => open(L) || (L.frags?.length ?? 0) > 0;
  // every clean line of `was` is in `now` and clean there: the same letters at the same pens, or more on the line
  const keepsClean = (was, now) => was.every(L => {
    if (!L.set || !L.clean) return true;
    const row = rowOf(L.baseline, L.phy), have = new Set();
    for (const M of now) if (M.set && M.clean && rowOf(M.baseline, M.phy) === row) for (const g of M.glyphs) have.add(g.ch + '@' + g.pen);
    return L.glyphs.every(g => have.has(g.ch + '@' + g.pen));
  });

  /**
   * readPage(ix, page, opts) → { lines, objects, report }: the page read from a
   * shortlist, at tolerance 0. lines, objects are Engine.readPage's own; a line
   * may carry `ambiguous` (see twins). The page object is not changed.
   * opts: { sets(name) → glyph set, quant, without, limits, unions: Map kept
   * between pages so that a pool is put together once }
   *
   * Only bands in which a nominated font has a glyph are handed to the reader;
   * any other is reported unread, reason UNKNOWN_FONT: no font was identified
   * there, which does not say the library has none. The reader first takes the
   * fonts one by one, then, on the bands still open, the pools, then all of
   * them as one pool. A pooled read replaces a band's lines only where it
   * explains more (worthOf) and keeps every clean line: a foreign font in a pool can
   * match a fragment of a glyph (docs/METHOD.md rule 4).
   */
  async function readPage(ix, page, opts) {
    const t0 = now(), lim = { ...LIMITS, ...opts.limits }, quant = opts.quant || null;
    const det = page._det && page._det.gray === page.gray ? page._det : (() => {
      const d = Engine.detectObjects(page);
      return page._det = { gray: page.gray, mask: d.mask, objects: d.objects, bands: Engine.findBands(page, d.mask), quant: null };
    })();
    const t1 = now();
    const levels = grayLevels(page.gray);
    if (levels >= lim.minLevels) ix.needTiles?.(levels <= lim.fewLevels ? '3x4' : '2x2');
    const found = scan(ix, page, { quant, mask: det.mask, limits: lim });
    const t2 = now();
    const nom = nominate(ix, found, page, { mask: det.mask, without: opts.without, limits: lim });
    const pools = poolsOf(nom.fonts), t3 = now();

    // the bands a nominated font has a glyph in
    const names = new Set(nom.fonts.map(f => f.index)), rows = new Uint8Array(page.h + 1);
    for (let k = 0; k < found.hits.length; k += 3) {
      const r = found.hits[k];
      let ours = false; for (let o = ix.oFrom[r]; o < ix.oFrom[r + 1] && !ours; o++) ours = names.has(ix.oSet[o]);
      if (ours) rows.fill(1, found.hits[k + 2], found.hits[k + 2] + ix.rH[r]);
    }
    const bands = det.bands, seen = bands.map(([a, b]) => { for (let y = a; y < b; y++) if (rows[y]) return true; return false; });
    const bandOf = L => { for (let i = 0; i < bands.length; i++) if (L.top < bands[i][1] && L.bot > bands[i][0]) return i; return -1; };
    const union = opts.unions ?? new Map();
    const pooled = list => {
      if (list.length === 1) return opts.sets(list[0]);
      const key = list.join('+'); if (!union.has(key)) union.set(key, Engine.unionSets(list.map(opts.sets)));
      return union.get(key);
    };
    const passes = [];
    async function pass(kind, sets, which) {
      const t = now(), only = bands.filter((_, i) => which[i]);
      const r = await Engine.readPage({ ...page, _det: { ...det, bands: only } }, sets, { tol: 0, quant, progress: opts.progress });
      const by = new Map(); for (const L of r.lines) { const i = bandOf(L); if (!by.has(i)) by.set(i, []); by.get(i).push(L); }
      passes.push({ kind, bands: only.length, ms: now() - t });
      return by;
    }
    const best = new Map(), from = new Map(), tryOn = seen.slice();
    if (nom.fonts.length && seen.some(Boolean)) {
      const order = nom.fonts.map(f => f.index).sort((a, b) => a - b).map(i => ix.sets[i]);
      const rungs = [['one by one', order.map(n => [n])]];
      if (pools.some(p => p.length > 1)) rungs.push(['pools', pools]);
      if (pools.length > 1) rungs.push(['one pool', [order]]);
      for (const [kind, lists] of rungs) {
        if (!tryOn.some(Boolean)) break;
        const by = await pass(kind, lists.map(pooled), tryOn);
        for (let i = 0; i < bands.length; i++) {
          if (!tryOn[i]) continue;
          const nowL = by.get(i) ?? [], was = best.get(i);
          if (!was || (worthOf(nowL) > worthOf(was) && keepsClean(was, nowL))) { best.set(i, nowL); from.set(i, kind); }
          tryOn[i] = best.get(i).some(loose);
        }
      }
    }
    const t4 = now();
    const lines = [], regions = [];
    bands.forEach(([top, bot], i) => {
      if (seen[i]) { lines.push(...best.get(i) ?? []); return; }
      const u = unreadBand(page, det, top, bot); if (u) lines.push(u);
    });
    const shortlist = nom.fonts.map(f => opts.sets(f.set));
    const mixed = shortlist.length ? twins(shortlist, quant) : null;
    for (const L of lines) {
      if (L.set && mixed) markAmbiguous(L, mixed, quant);
      if (open(L)) regions.push({ top: L.top, bot: L.bot, baseline: L.baseline ?? null, marks: L.fails.length,
        reason: L.set ? 'UNEXPLAINED_INK' : seen[bandOf(L)] ? 'NO_FONT_READS_IT' : found.exhausted ? 'BUDGET_EXHAUSTED' : 'UNKNOWN_FONT' });
    }
    const t5 = now();
    return { lines, objects: det.objects, report: {
      search: found.exhausted || nom.cut ? 'BUDGET_EXHAUSTED' : 'SHORTLIST',
      levels: found.levels, tiles: found.tiles, probes: found.probes, checks: found.checks, hits: found.hits.length / 3, common: found.common,
      fonts: nom.fonts.map(f => ({ set: f.set, evidence: f.evidence, hits: f.hits, rows: f.rows.size, ...(f.mark ? { mark: true } : {}) })), offered: nom.offered, cut: nom.cut, pools,
      bands: bands.length, bandsRead: seen.filter(Boolean).length, passes, regions,
      won: [...from.values()].reduce((m, k) => ({ ...m, [k]: (m[k] ?? 0) + 1 }), {}),
      ms: { objects: t1 - t0, project: found.projectMs, scan: found.scanMs, nominate: t3 - t2, read: t4 - t3, twins: t5 - t4, total: t5 - t0 } } };
  }

  // a band handed to nobody, as the reader reports one it could not read; null for dust and box spill
  function unreadBand(page, det, top, bot) {
    let x0 = page.w, x1 = -1, ink = 0, colour = 0;
    for (let y = top; y < bot; y++) for (let x = 0, i = y * page.w; x < page.w; x++, i++) if (page.gray[i] < 255 && !det.mask[i]) { ink++; if (page.converted?.[i]) colour++; if (x < x0) x0 = x; if (x > x1) x1 = x; }
    if (!ink || (ink <= 12 && (ink <= 2 || (x1 - x0 + 1) * (bot - top) >= 20 * ink))) return null;
    const spill = det.objects.some(o => o.type === 'box' && x0 >= o.x0 - 2 && x1 < o.x1 + 2 && top >= o.y0 - 3 && bot <= o.y1 + 3);
    return { top, bot, baseline: null, glyphs: [], fails: spill ? [] : [x0], fragOnly: spill, colour: colour * 2 >= ink, residual: 0,
      boxes: det.objects.filter(o => o.type === 'box' && o.y0 < bot && o.y1 > top).map(o => [o.x0 - 2, o.x1 + 2]), objects: [], set: null };
  }

  // ----------------------------------------------------------- ambiguity ----
  // Two characters whose pictures are the same pixels on this page, on the same
  // row, cannot be told apart by it: `–` and `—` of DejaVu Sans Mono. twins()
  // finds them among the fonts tried; the line keeps the reader's choice and
  // says what else it could be. This compares glyph for glyph. It does not try
  // other ways to cut a line into glyphs, so a line without the mark is
  // UNPROVEN, not unique: UNIQUE_AMONG_TRIED needs the verifier of PLAN.md §4.
  const shapeOf = (g, phy, Q) => {
    let a = g.w, b = -1, c = g.h, d = -1; const v = i => (Q ? Q[g.inkB[i]] : g.inkB[i]), white = Q ? Q[255] : 255;
    for (let k = 0; k < g.inkB.length; k++) if (v(k) !== white) { const x = g.inkC[k], y = g.inkR[k]; if (x < a) a = x; if (x > b) b = x; if (y < c) c = y; if (y > d) d = y; }
    if (b < 0) return null;
    const w = b - a + 1, px = new Array(w * (d - c + 1)).fill(white);
    for (let k = 0; k < g.inkB.length; k++) { const x = g.inkC[k] - a, y = g.inkR[k] - c; if (x >= 0 && y >= 0 && x < w && y <= d - c) px[y * w + x] = v(k); }
    return (g.dy + c - (phy ? 1 : 0)) + '|' + w + '|' + String.fromCharCode.apply(null, px);
  };
  function twins(sets, Q) {
    const chars = new Map();
    for (const s of sets) for (const [phy, glyphs] of s.byPhy) for (const g of glyphs) {
      const k = shapeOf(g, phy, Q); if (k === null) continue;
      let c = chars.get(k); if (!c) chars.set(k, c = new Set()); c.add(g.ch);
    }
    const rec = new Map(sets.map(s => [s.name, new Map([...s.byPhy].map(([phy, glyphs]) => [phy, new Map(glyphs.map(g => [g.ch + '|' + g.phx, g]))]))]));
    return { chars, rec };
  }
  function markAmbiguous(L, { chars, rec }, Q) {
    L.identity = 'UNPROVEN';
    for (const g of L.glyphs) {
      const r = rec.get(g.src ?? L.font)?.get(L.phy)?.get(g.ch + '|' + (g.pen - Math.floor(g.pen)));
      const k = r && shapeOf(r, L.phy, Q), c = k && chars.get(k);
      if (c && c.size > 1) { (L.ambiguous ??= []).push({ pen: g.pen, ch: g.ch, also: [...c].filter(x => x !== g.ch) }); L.identity = 'AMBIGUOUS'; }
    }
  }

  const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

  const api = { PARAMS, LIMITS, chooseTiles, buildChunk, pack, unpack, joinChunks, addTiles, project, grayLevels, scan, nominate, poolsOf, readPage, rowOf };
  if (node) module.exports = api;
  else root.OCRLookup = api;
})(typeof self !== 'undefined' ? self : this);
