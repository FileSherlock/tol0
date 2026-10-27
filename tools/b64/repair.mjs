// repair.mjs — the characters a read could not certify, put back by the
// file's own checksums. No I/O; decode.mjs calls it on a damaged body.
//
// A damaged range is a run of base64 characters whose glyphs no set
// explained (blocks.mjs puts FILL there and records where). Inside a
// checksummed stream such a range is not lost: of the 64 characters that
// could stand at one position, the one that makes the stream verify is the
// sender's — a wrong one passes a 32-bit check with probability 2⁻³², and a
// repair is accepted only when exactly ONE candidate passes. That is a
// certificate of the same strength as the read's own (an exact pixel match
// cannot false-positive either), so a repaired byte counts as read.
//
// The same goes for a WIDE glyph (blocks.mjs wideGlyphs): a character the
// read certified although its pen step proves a wider glyph stood there. Its
// candidates are the few characters of that width, and the checksum picks.
//
// The checks, by container:
//   PDF   a FlateDecode stream is a zlib stream: inflate + Adler-32;
//         a CCITT G4 image (scanned pages) has no checksum but no slack
//         either: every row must decode to the page width against the row
//         above, all `Rows` of them, then the end-of-block code, then the
//         end of the stream (ccitt.mjs) — a structural check, weaker than a
//         CRC, so it too stands only when ONE combination passes
//   ZIP   (and every Office file: docx, xlsx, pptx, pptm…) a member's data
//         inflates (method 8) to its declared size with its declared CRC-32
//   PNG   every chunk carries a CRC-32 of its type and data
// A range outside every verifiable stream, or several ranges in one stream
// whose combinations are too many to try, stays damaged — listed, not
// guessed. (A wide glyph outside every stream gets the commonest verified
// substitute for its character, if this body has one, and stays listed.)
import { constants, crc32, inflateRawSync, inflateSync } from 'node:zlib';
import { g4 } from './ccitt.mjs';
const SYNC = { finishFlush: constants.Z_SYNC_FLUSH };

const ALPHA = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const MAX_TRIES = 70000;                              // combinations per stream (64³ = 262 144 is too many)

/** base64 chars → bytes, the same way decodeBody does (no padding inside) */
const b64 = s => Buffer.from(s.replace(/=+$/, '').replace(/=/g, 'A'), 'base64');
const byteSpan = (c0, n) => [Math.floor(c0 / 4) * 3, Math.ceil((c0 + n) / 4) * 3];

// ---------------------------------------------------------------- locators
// Each returns [{ start, end, ok(slice) → boolean, what }] — byte ranges of the
// decoded file and the check that proves one.

/** PDF: the data of every object whose first filter is FlateDecode, and of
 *  every CCITT G4 image (K < 0) */
export function pdfStreams(buf) {
  const out = [];
  const s = buf.toString('latin1');
  // encrypted (the trailer's /Encrypt, or the standard security handler's own
  // dictionary when the trailer is among the damage): no stream is zlib or G4
  // until it is decrypted
  if (/\/Encrypt\s+\d+\s+\d+\s+R/.test(s) || /\/Filter\s*\/Standard\b/.test(s)) return out;
  const re = /(?<!end)stream\r?\n/g;                 // not the tail of an "endstream"
  let m;
  while ((m = re.exec(s))) {
    const start = m.index + m[0].length;
    const dictStart = s.lastIndexOf('obj', m.index);
    const end = s.indexOf('endstream', start);
    if (dictStart < 0 || end < 0) continue;
    re.lastIndex = end;
    let dict = s.slice(dictStart, m.index);
    // the data's length: /Length when it is a number (the last data byte may
    // itself be a CR or LF), else up to the EOL before endstream
    const len = /\/Length\s+(\d+)(?!\s+\d+\s+R)/.exec(dict);
    let e = end;
    if (len && start + +len[1] <= end) e = start + +len[1];
    else while (e > start && (s[e - 1] === '\n' || s[e - 1] === '\r')) e--;
    if (/\/Filter\s*(\[\s*)?\/FlateDecode/.test(dict)) {
      out.push({ start, end: e, what: 'zlib Adler-32 (PDF FlateDecode stream)', bits: 32, content: true,
        ok: d => { try { inflateSync(d); return true; } catch { return false; } },
        prefixOk: d => { try { inflateSync(d, SYNC); return true; } catch { return false; } } });
      continue;
    }
    if (!/\/Filter\s*(\[\s*)?\/CCITTFaxDecode\s*\]?\s*[/>]/.test(dict)) continue;
    const ref = /\/DecodeParms\s+(\d+)\s+(\d+)\s+R/.exec(dict);       // parameters in an object of their own
    if (ref) {
      const o = new RegExp(`(?:^|[^0-9])${ref[1]}\\s+${ref[2]}\\s+obj`).exec(s);
      if (o) dict += s.slice(o.index, s.indexOf('endobj', o.index));
    }
    const num = (k, dflt) => { const x = new RegExp(`/${k}\\s+(-?\\d+)`).exec(dict); return x ? +x[1] : dflt; };
    const K = num('K', 0), cols = num('Columns', 1728), rows = num('Rows', num('Height', 0));
    if (K >= 0 || !rows || /\/EncodedByteAlign\s+true/.test(dict)) continue;   // G3 resynchronises: no check in it
    out.push({ start, end: e, what: 'CCITT G4 structure (every row decodes to the page width, then the end-of-block code)', bits: 64, strongPrefix: true, weak: true,
      ok: d => { const r = g4(d, cols, rows); return r.ok && r.eofb && r.end === d.length; },
      prefixOk: d => { const r = g4(d, cols, rows); return r.ok || r.why === 'data ends'; } });
  }
  return out;
}

/** ZIP: every member's data, checked against the CRC-32 and size the
 *  central directory gives (a local header may defer them to a descriptor) */
export function zipStreams(buf) {
  const out = [];
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65557); i--)
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) return out;
  let off = buf.readUInt32LE(eocd + 16);
  const n = buf.readUInt16LE(eocd + 10);
  for (let k = 0; k < n && off + 46 <= buf.length; k++) {
    if (buf.readUInt32LE(off) !== 0x02014b50) break;
    const method = buf.readUInt16LE(off + 10), crc = buf.readUInt32LE(off + 16) >>> 0;
    const csize = buf.readUInt32LE(off + 20), usize = buf.readUInt32LE(off + 24);
    const nl = buf.readUInt16LE(off + 28), xl = buf.readUInt16LE(off + 30), cl = buf.readUInt16LE(off + 32);
    const lh = buf.readUInt32LE(off + 42);
    off += 46 + nl + xl + cl;
    if (lh + 30 > buf.length || buf.readUInt32LE(lh) !== 0x04034b50) continue;
    const start = lh + 30 + buf.readUInt16LE(lh + 26) + buf.readUInt16LE(lh + 28);
    if (start + csize > buf.length || (method !== 0 && method !== 8)) continue;
    out.push({ start, end: start + csize, what: `ZIP member CRC-32 (${method === 8 ? 'deflate' : 'stored'})`, bits: 32, content: method === 8,
      ...(method === 0 && csize === usize ? { linear: crc } : {}),     // stored: the CRC is affine in the data's bits
      ok: d => {
        try {
          const u = method === 8 ? inflateRawSync(d) : d;
          return u.length === usize && (crc32(u) >>> 0) === crc;
        } catch { return false; }
      },
      ...(method === 8 ? { prefixOk: d => { try { inflateRawSync(d, SYNC); return true; } catch { return false; } } } : {}) });
  }
  return out;
}

/** PNG: every chunk (CRC-32 over type + data) */
export function pngStreams(buf) {
  const out = [];
  if (buf.readUInt32BE(0) !== 0x89504e47) return out;
  for (let o = 8; o + 12 <= buf.length;) {
    const len = buf.readUInt32BE(o);
    if (o + 12 + len > buf.length) break;
    const crcAt = o + 8 + len;
    const want = buf.readUInt32BE(crcAt) >>> 0;
    out.push({ start: o + 4, end: crcAt, what: 'PNG chunk CRC-32', bits: 32, linear: want, ok: d => (crc32(d) >>> 0) === want });
    o = crcAt + 4;
  }
  return out;
}

export const streamsOf = (ext, bytes) =>
  ext === 'pdf' ? pdfStreams(bytes)
  : ['zip', 'docx', 'xlsx', 'pptx'].includes(ext) ? zipStreams(bytes)
  : ext === 'png' ? pngStreams(bytes) : [];

// ---------------------------------------------------------------- repair

/** chars: the body's base64 (FILL in damaged places), damage: [[c0, n, why, 'alt'?], …],
 *  streams: from a locator above, on the decoded bytes,
 *  suspects: [[c, candidates, why], …] — wide glyphs (blocks.mjs wideGlyphs)
 *  → { chars, fixed: [[c0, n, how]], open: [[c0, n, why, reason]],
 *      chose: { read char: { substitute: n } } — what the checks picked for wide glyphs }
 *
 *  Per stream: the LOST characters are unknowns — 64 candidates each, and an
 *  unexplained cluster's left neighbour too on a second pass (the exact read
 *  may have taken it for a pixel SUBSET of itself, the rest of it left in the
 *  cluster). A WIDE glyph is not enumerated blindly: it takes the substitute
 *  the checks have chosen most often for its character in this body
 *  (hypothesis A), and only if nothing verifies does one wide glyph at a time
 *  try its other candidates, the character read among them (hypotheses B).
 *  Streams with the fewest unknowns go first, so they teach the rest.
 *  A repair stands when exactly ONE combination passes the stream's check
 *  and the combinations tried leave the check at least 8 of its bits: a
 *  wrong combination passes a 32-bit check with odds 2⁻³², so 2²⁴ tries keep
 *  a false repair below 2⁻⁸ even when the hypothesis itself is wrong. A lost
 *  line read at tolerance is not enumerated: it stands or falls with the
 *  stream. */
export function repairStreams(chars, damage, streams, suspects = []) {
  const fixed = [], open = [], chose = {};
  const a = chars.split('');
  const work = b64(chars);                            // the decoded bytes; candidates are written into it in place
  // rewrite the 3-byte groups under these char positions from `over`, else `a`
  const write = (positions, over) => {
    for (const q of new Set([...positions].map(p => p >> 2))) {
      let s4 = '';
      for (let i = 0; i < 4; i++) { const p = q * 4 + i; const c = over.get(p) ?? a[p] ?? 'A'; s4 += c === '=' ? 'A' : c; }
      const b = Buffer.from(s4, 'base64');
      for (let i = 0; i < 3; i++) if (q * 3 + i < work.length) work[q * 3 + i] = b[i];
    }
  };
  const home = (c0, n) => {
    const [b0, b1] = byteSpan(c0, n);
    return streams.find(z => b0 < z.end && b1 > z.start && b0 >= z.start - 2 && b1 <= z.end + 2);
  };
  const byStream = new Map(), guess = [];
  const sites = [...damage.map(d => ({ c0: d[0], n: d[1], why: d[2], alt: d[3] === 'alt', fits: d[4] })),
    ...suspects.map(([c0, cands, why]) => ({ c0, n: 1, why, cands, read: a[c0] }))];
  for (const x of sites) {
    const st = home(x.c0, x.n);
    if (!st) { if (x.cands) guess.push([x, 'not inside a checksummed stream']); else open.push([x.c0, x.n, x.why, 'not inside a checksummed stream']); continue; }
    if (!byStream.has(st)) byStream.set(st, []);
    byStream.get(st).push(x);
  }
  const prior = x => [...x.cands, x.read].map((c, i) => [c, chose[x.read]?.[c] ?? 0, i]).sort((p, q) => q[1] - p[1] || p[2] - q[2]).map(([c]) => c);
  const unknowns = xs => xs.reduce((n, x) => n + (x.cands ? 1 : x.alt && x.n > 3 ? 0 : 100 * x.n), 0);
  for (const [st, xs] of [...byStream].sort((p, q) => unknowns(p[1]) - unknowns(q[1]))) {
    xs.sort((p, q) => p.c0 - q.c0);
    // as read: a checksum that passes settles it; a structural check (G4) may
    // pass a wide glyph's substitute as well, so those go to solve()
    if (!(st.weak && xs.some(x => x.cands)) && st.ok(work.subarray(st.start, st.end))) {
      for (const x of xs) fixed.push([x.c0, x.n, `${st.what}: ${x.cands ? 'verified as read' : x.alt ? 'the tolerant re-read verified' : 'verified with the stream'}`]);
      continue;
    }
    const fail = why => { for (const x of xs) if (x.cands) guess.push([x, why]); else open.push([x.c0, x.n, x.why, why]); };
    if (xs.some(x => x.n > 3 && !x.alt)) { fail('a whole line lost in this stream: too many combinations'); continue; }
    const t0 = Date.now();
    const r = solve(st, xs, { a, work, write, prior, deadline: t0 + SECONDS * 1000 });
    if (process.env.B64_REPAIR_TRACE) console.error(`  [repair] ${st.what.slice(0, 26)} @${st.start} ${st.end - st.start} B: ${xs.filter(x => !x.cands).length} lost, ${xs.filter(x => x.cands).length} wide → ${r.patch ? 'repaired' : r.why} ${Date.now() - t0} ms rss ${(process.memoryUsage().rss / 2 ** 30).toFixed(1)} GB`);
    if (!r.patch) { fail(r.why); continue; }
    for (const [p, c] of r.patch) a[p] = c;
    write(r.patch.keys(), new Map());
    for (const x of xs) {
      // a place several passing combinations disagree on keeps one of their
      // values (the stream decodes) and stays listed
      const at = x.cands ? [x.c0] : [...(r.neighbours && !x.alt && x.c0 > 0 ? [x.c0 - 1] : []), ...Array.from({ length: x.n }, (_, k) => x.c0 + k)];
      const why = at.map(p => r.open.get(p)).find(Boolean);
      if (why) { open.push([x.c0, x.n, x.cands ? `${x.why}; '${a[x.c0]}' assumed` : x.why, why]); continue; }
      if (x.cands) { const h = chose[x.read] ??= {}; h[a[x.c0]] = (h[a[x.c0]] ?? 0) + 1; }
      fixed.push([x.c0, x.n, `${st.what}: the one combination that verifies${r.neighbours ? ' (a cluster\'s left neighbour taken as unknown too)' : ''}`]);
    }
  }
  // a wide glyph no check could settle: if the checks in this body have proved
  // a substitute for its character ('I' → 'L'), the commonest one stands in —
  // a guess; with nothing proved, the character read stays. Listed either way.
  for (const [x, why] of guess) {
    const h = Object.entries(chose[x.read] ?? {}).filter(([c]) => x.cands.includes(c)).sort((p, q) => q[1] - p[1]);
    if (h.length) a[x.c0] = h[0][0];
    open.push([x.c0, 1, `${x.why}; '${a[x.c0]}' ${h.length ? 'assumed' : 'kept'}`, why]);
  }
  return { chars: a.join(''), fixed, open, chose };
}

const CAP = 48;                                    // survivors carried from site to site (prefix-checked search)
const NEAR = 24;                                   // lost characters closer than this (bytes) are tried together
const BRUTE = 4096;                                // combinations tried whole, without a prefix check
const MAXFOUND = 16;                               // passes collected at most per hypothesis
const SECONDS = +(process.env.B64_REPAIR_SECONDS || 90);   // time one stream may cost

/** one stream: hypothesis A (every wide glyph its prior), then B (one wide
 *  glyph otherwise); under each, every combination of the lost characters.
 *  Under a checksum, B runs only when A finds nothing, and one pass is the
 *  answer. Under a structural check (G4: no checksum, and a wrong run length
 *  can still make a valid page) B always runs, to find RIVALS: a place where
 *  two passing combinations disagree is not settled — it keeps the value the
 *  pens and the prior prefer, so the stream decodes, and stays listed.
 *  → { patch: Map(pos → char), open: Map(pos → reason), neighbours } | { why } */
function solve(st, xs, ctx) {
  const wide = xs.filter(x => x.cands);
  const lost = xs.filter(x => !x.cands && !(x.alt && x.n > 3));
  const clusters = lost.some(x => !x.alt);
  let last = 'no combination verifies';
  for (const neighbours of clusters ? [false, true] : [false]) {
    // slots: [char position, candidates] — a lost character whose gap fixed its
    // width takes the characters of that width, any other all 64
    const slots = [];
    for (const x of lost) {
      if (neighbours && !x.alt && x.c0 > 0 && !slots.some(([p]) => p === x.c0 - 1)) slots.push([x.c0 - 1, ALPHA]);
      for (let k = 0; k < x.n; k++) slots.push([x.c0 + k, x.fits && x.n === 1 ? x.fits : ALPHA]);
    }
    const base = new Map(wide.map(x => [x.c0, ctx.prior(x)[0]]));
    const alts = [];
    for (const x of wide) for (const c of ctx.prior(x).slice(1)) alts.push([x.c0, c]);
    const space = slots.reduce((n, [, c]) => n * c.length, 1);
    if (Math.log2(space) > st.bits - 8) { last = 'too many unknowns for the check to single one out'; continue; }
    // hypothesis A
    let r = combos(st, slots, base, ctx);
    if (r.late) { last = 'too many combinations to try'; continue; }
    if (r.blunt) { last = 'the prefix check does not narrow the candidates'; continue; }
    const hits = r.found.map(f => new Map([...base, ...f]));
    let whole = r.found.length < MAXFOUND;             // every pass is known
    // hypotheses B
    if ((!hits.length || st.weak) && alts.length && Math.log2(space * (1 + alts.length)) <= st.bits - 8) {
      for (const [p, c] of alts) {
        const fix = new Map(base); fix.set(p, c);
        r = combos(st, slots, fix, ctx);
        if (r.late || r.blunt) { whole = false; if (!hits.length) last = r.late ? 'too many combinations to try' : 'the prefix check does not narrow the candidates'; break; }
        hits.push(...r.found.map(f => new Map([...fix, ...f])));
        if (r.found.length >= MAXFOUND) whole = false;
        if (!st.weak && hits.length > 1) break;
      }
    }
    if (!hits.length) continue;
    if (hits.length === 1 && whole) return { patch: hits[0], open: new Map(), neighbours };
    // several pass: keep the one the prior prefers (A's), list where they disagree
    const keep = hits.find(h => [...base].every(([p, c]) => h.get(p) === c)) ?? hits[0];
    if (!whole && !st.content) return { why: 'several combinations verify' };
    const open = new Map();
    for (const p of keep.keys()) {
      const vals = [...new Set(hits.map(h => h.get(p)))];
      if (vals.length < 2) continue;
      // under a check of the decoded content, passes that differ decode alike:
      // the bits are ones the stream never uses
      open.set(p, st.content ? 'several values decode to the same content: bits the stream does not use'
        : `several values pass the check: ${vals.join(' ')}`);
    }
    if (!st.content && !whole) return { why: 'several combinations verify' };
    return { patch: keep, open, neighbours };
  }
  return { why: last };
}

/** every combination of the lost characters `slots` that passes, with the
 *  wide glyphs as `fix` says (MAXFOUND found means: maybe more) */
function combos(st, slots, fix, { a, work, write, deadline }) {
  const view = () => work.subarray(st.start, st.end);
  const pos = slots.map(([p]) => p);
  const all = [...fix.keys(), ...pos];
  const done = r => { write(all, new Map()); return r; };
  write(fix.keys(), fix);
  if (!slots.length) return done({ found: st.ok(view()) ? [new Map()] : [], cost: 1 });
  if (st.linear !== undefined) return done(linear(st, slots, fix, a, view, write));
  const found = [];
  let cost = 0;
  const total = slots.reduce((n, [, c]) => n * c.length, 1);
  if (total <= BRUTE && !st.strongPrefix) {
    const idx = new Array(slots.length).fill(0);
    for (let t = 0; t < total && found.length < MAXFOUND; t++) {
      const over = new Map(fix);
      slots.forEach(([p, c], i) => over.set(p, c[idx[i]]));
      write(pos, over);
      cost++;
      if ((cost & 15) === 0 && Date.now() > deadline) return done({ found: [], cost, late: true });
      if (st.ok(view())) found.push(new Map(slots.map(([p, c], i) => [p, c[idx[i]]])));
      for (let i = 0; i < idx.length; i++) { if (++idx[i] < slots[i][1].length) break; idx[i] = 0; }
    }
    return done({ found, cost });
  }
  // prefix-checked: the slots in groups, a beam of survivors from group to group
  const groups = [];
  for (const sl of [...slots].sort((x, y) => x[0] - y[0])) {
    const g = groups.at(-1);
    if (g && byteSpan(sl[0], 1)[0] - byteSpan(g.at(-1)[0], 1)[1] < NEAR) g.push(sl); else groups.push([sl]);
  }
  let beam = [new Map()];
  for (let k = 0; k < groups.length; k++) {
    const lastGroup = k === groups.length - 1;
    const limit = lastGroup ? 0 : byteSpan(groups[k + 1][0][0], 1)[0] - st.start - 8;
    const gpos = groups[k].map(([p]) => p), gtotal = groups[k].reduce((n, [, c]) => n * c.length, 1);
    const next = [];
    for (const prev of beam) {
      const idx = new Array(groups[k].length).fill(0);
      for (let t = 0; t < gtotal; t++) {
        const pick = new Map(prev);
        groups[k].forEach(([p, c], i) => pick.set(p, c[idx[i]]));
        write([...prev.keys(), ...gpos], new Map([...fix, ...pick]));
        cost++;
        if ((cost & 15) === 0 && Date.now() > deadline) return done({ found: [], cost, late: true });
        const ok = lastGroup ? st.ok(view()) : !st.prefixOk || limit <= 0 || st.prefixOk(view().subarray(0, limit));
        if (ok) next.push(pick);
        for (let i = 0; i < idx.length; i++) { if (++idx[i] < groups[k][i][1].length) break; idx[i] = 0; }
        if (next.length >= (lastGroup ? MAXFOUND : CAP + 1)) break;
      }
      write([...prev.keys(), ...gpos], fix);
      if (next.length >= (lastGroup ? MAXFOUND : CAP + 1)) break;
    }
    if (lastGroup || !next.length) return done({ found: next, cost });
    if (next.length > CAP) return done({ found: [], cost, blunt: true });   // the prefix check cannot tell them apart
    beam = next;
  }
  return done({ found: [], cost });
}

/** A stored member (or PNG chunk) checked by CRC-32: the CRC is affine in the
 *  data's bits and every bit of a base64 character is one bit of the data, so
 *  the lost characters are 6 unknown bits each in 32 linear equations —
 *  solved by elimination over GF(2), not by trying 64ⁿ combinations. */
function linear(st, slots, fix, a, view, write) {
  const cur = p => fix.get(p) ?? a[p] ?? 'A';
  const val = p => Math.max(0, ALPHA.indexOf(cur(p)));
  const c0 = crc32(view()) >>> 0;
  const target = (c0 ^ st.linear) >>> 0;
  const cols = [];                                    // per unknown bit: how it moves the CRC
  for (const [p] of slots) for (let j = 0; j < 6; j++) {
    write([p], new Map([...fix, [p, ALPHA[val(p) ^ (1 << j)]]]));
    cols.push((crc32(view()) ^ c0) >>> 0);
    write([p], fix);
  }
  const basis = new Map(), nulls = [];                // pivot bit → [vector, which columns make it]; combinations that move nothing
  cols.forEach((v, k) => {
    let m = 1n << BigInt(k);
    for (let b = 31; b >= 0 && v; b--) {
      if (!((v >>> b) & 1)) continue;
      const e = basis.get(b);
      if (!e) { basis.set(b, [v, m]); return; }      // a new pivot
      v = (v ^ e[0]) >>> 0; m ^= e[1];
    }
    nulls.push(m);                                    // reduced to nothing
  });
  let t = target, m = 0n;
  for (let b = 31; b >= 0; b--) {
    if (!((t >>> b) & 1)) continue;
    const e = basis.get(b);
    if (!e) return { found: [], cost: cols.length + 1 };
    t = (t ^ e[0]) >>> 0; m ^= e[1];
  }
  // every solution is m ⊕ any combination of the null vectors; keep those
  // whose characters are all among their slot's candidates
  if (nulls.length > 16) return { found: [], cost: cols.length + 1, blunt: true };
  const found = [];
  for (let z = 0; z < 2 ** nulls.length && found.length < MAXFOUND; z++) {
    let x = m;
    nulls.forEach((v, i) => { if ((z >> i) & 1) x ^= v; });
    const sol = new Map();
    let fits = true;
    slots.forEach(([p, cands], i) => {
      let d = 0;
      for (let j = 0; j < 6; j++) if ((x >> BigInt(i * 6 + j)) & 1n) d |= 1 << j;
      const c = ALPHA[val(p) ^ d];
      if (cands.length < 64 && !cands.includes(c)) fits = false;
      sol.set(p, c);
    });
    if (!fits) continue;
    write(slots.map(([p]) => p), new Map([...fix, ...sol]));
    if (st.ok(view())) found.push(sol);
    write(slots.map(([p]) => p), fix);
  }
  return { found, cost: cols.length + 2 ** nulls.length };
}
