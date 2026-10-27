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
import { crc32, inflateRawSync, inflateSync } from 'node:zlib';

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
      ok: d => { try { inflateSync(d); return true; } catch { return false; } } });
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
      } });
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

/** chars: the body's base64 (FILL in damaged places), damage: [[c0, n, why], …]
 *  streams: from a locator above, on the decoded bytes
 *  → { chars, fixed: [[c0, n, how]], open: [[c0, n, why, reason]] } */
export function repairStreams(chars, damage, streams) {
  let bytes = b64(chars);
  const fixed = [], open = [];
  const byStream = new Map();
  for (const d of damage) {
    const [b0, b1] = byteSpan(d[0], d[1]);
    const st = streams.find(z => b0 < z.end && b1 > z.start && b0 >= z.start - 2 && b1 <= z.end + 2);
    if (!st) { open.push([...d, 'not inside a checksummed stream']); continue; }
    if (!byStream.has(st)) byStream.set(st, []);
    byStream.get(st).push(d);
  }
  for (const [st, ds] of byStream) {
    // candidates from a tolerant re-read: the stream verifies as it stands
    if (ds.some(d => d[3] === 'alt') && st.ok(bytes.subarray(st.start, st.end))) {
      for (const d of ds) fixed.push([d[0], d[1], `${st.what}: ${d[3] === 'alt' ? 'the tolerant re-read verified' : 'verified with the stream'}`]);
      continue;
    }
    const n = ds.reduce((s, d) => s + d[1], 0);
    if (64 ** n > MAX_TRIES) { for (const d of ds) open.push([...d, `${n} unknown characters in one stream: too many combinations`]); continue; }
    const r = tryAll(chars, ds.flatMap(d => Array.from({ length: d[1] }, (_, k) => d[0] + k)), st);
    if (r) { chars = r; bytes = b64(chars); for (const d of ds) fixed.push([d[0], d[1], `${st.what}: the one candidate of ${64 ** n}`]); continue; }
    // one lost character whose place the reader estimated from pen gaps: it
    // may be a glyph or two off — try the slot moved (its certified
    // neighbours shift by one)
    let moved = null;
    if (n === 1)
      for (const dk of [-1, 1, -2, 2]) {
        const p = ds[0][0], q = p + dk;
        if (q < 0 || q >= chars.length) continue;
        const a = chars.split('');
        const [x] = a.splice(p, 1); a.splice(q, 0, x);
        moved = tryAll(a.join(''), [q], st);
        if (moved) { chars = moved; bytes = b64(chars); fixed.push([q, 1, `${st.what}: the one candidate of 64, the lost character ${Math.abs(dk)} place${Math.abs(dk) > 1 ? 's' : ''} ${dk < 0 ? 'left' : 'right'} of the estimate`]); break; }
      }
    if (!moved) for (const d of ds) open.push([...d, 'no single candidate verifies']);
  }
  return { chars, fixed, open };

  // every combination of the characters at `slots`; the chars with the ONE
  // combination that verifies the stream, or null (none, or more than one)
  function tryAll(cs, slots, st) {
    const c0 = Math.floor(Math.min(...slots) / 4) * 4, c1 = Math.ceil((Math.max(...slots) + 1) / 4) * 4;
    const sub = cs.slice(c0, c1).split('');
    const b0 = c0 / 4 * 3;
    const base = b64(cs);
    const work = Buffer.from(base.subarray(st.start, st.end));
    const idx = new Array(slots.length).fill(0);
    let hit = null, hits = 0;
    for (let t = 0; t < 64 ** slots.length; t++) {
      for (let k = 0; k < slots.length; k++) sub[slots[k] - c0] = ALPHA[idx[k]];
      const patch = Buffer.from(sub.join(''), 'base64');
      for (let i = 0; i < patch.length; i++) { const at = b0 + i - st.start; if (at >= 0 && at < work.length) work[at] = patch[i]; }
      if (st.ok(work)) { hits++; hit = idx.map(i => ALPHA[i]); if (hits > 1) return null; }
      for (let k = 0; k < idx.length; k++) { if (++idx[k] < 64) break; idx[k] = 0; }
    }
    if (hits !== 1) return null;
    const a = cs.split('');
    slots.forEach((p, k) => { a[p] = hit[k]; });
    return a.join('');
  }
}
