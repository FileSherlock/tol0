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
// The checksums, by container:
//   PDF   a FlateDecode stream is a zlib stream: inflate + Adler-32
//   ZIP   (and every Office file: docx, xlsx, pptx, pptm…) a member's data
//         inflates (method 8) to its declared size with its declared CRC-32
//   PNG   every chunk carries a CRC-32 of its type and data
// A range outside every verifiable stream, or several ranges in one stream
// whose combinations are too many to try, stays damaged — listed, not
// guessed.
import { constants, crc32, inflateRawSync, inflateSync } from 'node:zlib';
const SYNC = { finishFlush: constants.Z_SYNC_FLUSH };

const ALPHA = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const MAX_TRIES = 70000;                              // combinations per stream (64³ = 262 144 is too many)

/** base64 chars → bytes, the same way decodeBody does (no padding inside) */
const b64 = s => Buffer.from(s.replace(/=+$/, '').replace(/=/g, 'A'), 'base64');
const byteSpan = (c0, n) => [Math.floor(c0 / 4) * 3, Math.ceil((c0 + n) / 4) * 3];

// ---------------------------------------------------------------- locators
// Each returns [{ start, end, ok(slice) → boolean, what }] — byte ranges of the
// decoded file and the check that proves one.

/** PDF: the data of every object whose first filter is FlateDecode */
export function pdfStreams(buf) {
  const out = [];
  const s = buf.toString('latin1');
  const re = /(?<!end)stream\r?\n/g;                 // not the tail of an "endstream"
  let m;
  while ((m = re.exec(s))) {
    const start = m.index + m[0].length;
    const dictStart = s.lastIndexOf('obj', m.index);
    const end = s.indexOf('endstream', start);
    if (dictStart < 0 || end < 0) continue;
    re.lastIndex = end;
    if (!/\/Filter\s*(\[\s*)?\/FlateDecode/.test(s.slice(dictStart, m.index))) continue;
    let e = end;
    while (e > start && (s[e - 1] === '\n' || s[e - 1] === '\r')) e--;   // the EOL before endstream is not data
    out.push({ start, end: e, what: 'zlib Adler-32 (PDF FlateDecode stream)',
      ok: d => { try { inflateSync(d); return true; } catch { return false; } },
      prefixOk: d => { try { inflateSync(d, SYNC); return true; } catch { return false; } } });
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
    out.push({ start, end: start + csize, what: `ZIP member CRC-32 (${method === 8 ? 'deflate' : 'stored'})`,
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
    out.push({ start: o + 4, end: crcAt, what: 'PNG chunk CRC-32', ok: d => (crc32(d) >>> 0) === want });
    o = crcAt + 4;
  }
  return out;
}

export const streamsOf = (ext, bytes) =>
  ext === 'pdf' ? pdfStreams(bytes)
  : ['zip', 'docx', 'xlsx', 'pptx'].includes(ext) ? zipStreams(bytes)
  : ext === 'png' ? pngStreams(bytes) : [];

// ---------------------------------------------------------------- repair

/** chars: the body's base64 (FILL in damaged places), damage: [[c0, n, why, 'alt'?], …]
 *  streams: from a locator above, on the decoded bytes
 *  → { chars, fixed: [[c0, n, how]], open: [[c0, n, why, reason]] }
 *
 *  Per stream, its damaged SITES are solved in order. A site's unknowns are
 *  the lost characters — and, for an unexplained cluster, the character just
 *  left of it, which the exact read may have taken for a pixel SUBSET of
 *  itself (an 'I' inside an 'L', the rest of the 'L' left in the cluster).
 *  Candidates for a site are kept when the stream still inflates without
 *  error up to the next site (a zlib/deflate prefix check — most wrong
 *  candidates break within a few hundred bytes); the survivors of the last
 *  site face the full checksum, and the repair stands only when exactly one
 *  combination verifies. */
export function repairStreams(chars, damage, streams) {
  const fixed = [], open = [];
  const byStream = new Map();
  let bytes = b64(chars);
  for (const d of damage) {
    const [b0, b1] = byteSpan(d[0], d[1]);
    const st = streams.find(z => b0 < z.end && b1 > z.start && b0 >= z.start - 2 && b1 <= z.end + 2);
    if (!st) { open.push([...d, 'not inside a checksummed stream']); continue; }
    if (!byStream.has(st)) byStream.set(st, []);
    byStream.get(st).push(d);
  }
  for (const [st, ds] of byStream) {
    // candidates from a tolerant re-read: the stream verifies as it stands
    if (st.ok(bytes.subarray(st.start, st.end))) {
      for (const d of ds) fixed.push([d[0], d[1], `${st.what}: ${d[3] === 'alt' ? 'the tolerant re-read verified' : 'verified with the stream'}`]);
      continue;
    }
    if (ds.some(d => d[1] > 3)) { for (const d of ds) open.push([...d, 'a whole line lost in this stream: too many combinations']); continue; }
    const r = solve(chars, st, ds.sort((a, b) => a[0] - b[0]));
    if (r.chars) {
      chars = r.chars; bytes = b64(chars);
      for (const d of ds) fixed.push([d[0], d[1], `${st.what}: the one combination that verifies${r.neighbours ? ' (the cluster\'s left neighbour taken as unknown too)' : ''}`]);
    } else for (const d of ds) open.push([...d, r.why]);
  }
  return { chars, fixed, open };
}

const CAP = 48;                                    // survivors carried from site to site
// Candidates are PATCHES (char position → character) applied to the
// stream's bytes in place — a body is megabytes, a site is three bytes.
function solve(chars, st, ds) {
  const base = b64(chars);
  const work = Buffer.from(base.subarray(st.start, st.end));
  const quanta = patch => [...new Set([...patch.keys()].map(p => Math.floor(p / 4)))];
  const put = (patch, on) => {
    for (const q of quanta(patch)) {
      let s4 = '';
      for (let i = 0; i < 4; i++) { const p = q * 4 + i; s4 += on && patch.has(p) ? patch.get(p) : chars[p] ?? 'A'; }
      const b = Buffer.from(s4.replace(/=/g, 'A'), 'base64');
      for (let i = 0; i < 3; i++) { const at = q * 3 + i - st.start; if (at >= 0 && at < work.length) work[at] = b[i]; }
    }
  };
  for (const neighbours of [false, true]) {
    const sites = ds.map(d => {
      const slots = Array.from({ length: d[1] }, (_, k) => d[0] + k);
      if (neighbours && d[0] > 0) slots.unshift(d[0] - 1);
      return slots;
    });
    let beam = [new Map()], failed = null;
    for (let k = 0; k < sites.length && !failed; k++) {
      const last = k === sites.length - 1;
      const limit = last ? 0 : byteSpan(sites[k + 1][0], 1)[0] - st.start - 8;
      const next = [];
      for (const prev of beam) {
        put(prev, true);
        const idx = new Array(sites[k].length).fill(0);
        for (let t = 0; t < 64 ** sites[k].length; t++) {
          const patch = new Map(sites[k].map((p, i) => [p, ALPHA[idx[i]]]));
          put(patch, true);
          const ok = last ? st.ok(work) : !st.prefixOk || limit <= 0 || st.prefixOk(work.subarray(0, limit));
          put(patch, false);
          if (ok) next.push(new Map([...prev, ...patch]));
          for (let i = 0; i < idx.length; i++) { if (++idx[i] < 64) break; idx[i] = 0; }
          if (next.length > (last ? 1 : CAP)) break;
        }
        put(prev, false);
        if (next.length > (last ? 1 : CAP)) break;
      }
      if (last) {
        if (next.length === 1) {
          const a = chars.split('');
          for (const [p, c] of next[0]) a[p] = c;
          return { chars: a.join(''), neighbours };
        }
        failed = next.length ? 'several combinations verify' : 'no combination verifies';
      } else if (!next.length) failed = 'no candidate keeps the stream decodable';
      else if (next.length > CAP) failed = 'the prefix check does not narrow the candidates';
      beam = next;
    }
    if (!neighbours && failed === 'several combinations verify') return { why: failed };
    if (neighbours) return { why: failed ?? 'no combination verifies' };
  }
  return { why: 'no combination verifies' };
}
