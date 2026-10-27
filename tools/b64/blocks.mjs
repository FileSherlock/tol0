// blocks.mjs — base64 bodies in a document's certified read: found, decoded,
// typed, named. No I/O: decode.mjs feeds it lines and writes what it returns.
//
// The input is the reader's own lines in reading order (tools/b64/read.mjs →
// expandPage), so every line carries its certificate: `fails` lists the ink
// clusters no glyph explained (their x), `unread` marks a band no set read at
// all. A body line with fails, or an unread band inside a body, is DAMAGE,
// and the decoder keeps the bytes in place around it rather than dropping it:
// a lost line shifts nothing after it, a lost character costs its 3-byte
// group only. What is damaged is recorded, char range by char range.
//
// A body is a run of base64 lines of one width W (76 for MIME; vCard photos
// 72), quote marks ('>') and spaces stripped; it may end in one shorter line,
// and padding ('=') ends it. Blank lines are neutral, so are page breaks: a
// body runs on across pages. What ends it: prose or a MIME boundary, a short
// line followed by anything, padding.
//
// The MIME headers above a body give it a declared type and name: the nearest
// Content-Type / name= / filename= in the lines since the previous body.

const QUOTE = /^\s*(?:>\s*)+/;
export const strip = s => (s || '').replace(QUOTE, '').replace(/\s+/g, '');
const B64 = /^[A-Za-z0-9+/]+={0,2}$/;
// strong: the length and alphabet mix of a wrapped attachment body
const isStrong = t => t.length >= 40 && B64.test(t) && /[a-z]/.test(t) && /[A-Z]/.test(t) && /[0-9+/]/.test(t);
export const FILL = 'A';                              // what a lost character decodes as (its bytes are marked damaged)

/** A damaged line's characters with the lost ones put back as FILL where the
 *  unexplained clusters sat: [chars, [[at, n], …]]. `W` is the body's width:
 *  a full line has W characters, so W − read is how many were lost, shared
 *  out over the clusters in proportion to the gap each sits in. */
function mend(L, t, W) {
  const g = (L.glyphs || []).filter(x => x[0] !== ' ');
  let k0 = 0; while (k0 < g.length && g[k0][0] === '>') k0++;       // quote marks are not body
  const body = g.slice(k0);
  if (body.map(x => x[0]).join('') !== t || !L.failCols?.length) return [t + FILL.repeat(Math.max(0, W - t.length)), [[t.length, Math.max(0, W - t.length)]]];
  const pens = body.map(x => x[1]);
  const steps = pens.slice(1).map((p, i) => p - pens[i]).sort((a, b) => a - b);
  const adv = steps.length ? steps[steps.length >> 1] : 8;
  const lost = Math.max(0, W - t.length);
  // where each cluster sits, and how many characters its gap could hold
  const at = L.failCols.map(x => {
    let k = 0; while (k < pens.length && pens[k] < x) k++;
    const gap = k > 0 && k < pens.length ? pens[k] - pens[k - 1] : 2 * adv;
    return { k, est: Math.max(1, Math.round(gap / adv) - (k > 0 && k < pens.length ? 1 : 0)) };
  }).sort((a, b) => a.k - b.k);
  let est = at.reduce((s, a) => s + a.est, 0);
  if (lost && est !== lost) {                          // trust the width: scale the estimates to it
    let left = lost;
    at.forEach((a, i) => { a.n = i === at.length - 1 ? left : Math.min(left, Math.max(0, Math.round(a.est * lost / est))); left -= a.n; });
  } else at.forEach(a => { a.n = lost ? a.est : 0; });
  let out = '', prev = 0;
  const ranges = [];
  for (const a of at) {
    out += t.slice(prev, a.k); prev = a.k;
    if (a.n) { ranges.push([out.length, a.n]); out += FILL.repeat(a.n); }
  }
  out += t.slice(prev);
  return [out, ranges];
}

/** lines: [{ pno, text, fails, failCols, glyphs, unread, fragOnly }] in reading order
 *  → [{ chars, damage: [[charStart, charLen, why], …], width, first: {pno, i}, last: {pno, i},
 *       lines, padded, end, declared: { type, name, filename, charset, encoding, vcard } }]
 *
 * Two passes. RUNS: consecutive base64 pieces (blank lines and page breaks
 * neutral), started by a strong clean line, ended by prose or padding.
 * LOGICAL LINES: a printer wraps a line wider than its page, so one 76-char
 * line of the e-mail can arrive as 75 + 1 or 73 + 3; pieces are summed back
 * to the body's width W (the commonest such sum). A logical line that comes
 * out short in the middle of a body lost characters without a cluster to show
 * where (or was never printed whole): its missing characters are put back as
 * FILL at its end and recorded as damage, so every later byte keeps its
 * place. A lost band (unread) is one logical line of FILL. */
export function findBodies(lines) {
  // ---- runs ----
  const runs = [];
  let run = null;
  const flush = why => { if (run) { run.end = why; runs.push(run); } run = null; };
  for (let i = 0; i < lines.length; i++) {
    const L = lines[i];
    if (L.fragOnly) continue;
    if (L.unread && !L.alt) { if (run) run.pieces.push({ unread: true, i, pno: L.pno }); continue; }
    const t = strip(L.unread ? L.alt : L.text);
    if (!t) continue;                                   // blank: neutral
    if (!B64.test(t)) { if (L.unread) continue; flush('prose'); continue; }
    if (!run) {
      if (!isStrong(t) || L.fails) continue;            // a body starts on a clean, full line
      run = { pieces: [], first: { pno: L.pno, i } };
    }
    run.pieces.push({ t, L, i, pno: L.pno });
    if (t.endsWith('=')) { run.padded = true; flush('padding'); }
  }
  flush('end of document');
  // ---- logical lines ----
  const out = [];
  let floor = 0;
  for (const r of runs) {
    while (r.pieces.length && r.pieces.at(-1).unread) r.pieces.pop();   // lost bands after the body are not the body's
    const P = r.pieces.filter(p => !p.unread);
    const sums = new Map();
    for (let k = 0; k < P.length; k++) {
      if (P[k].L.fails || P[k].t.length < 20) continue;
      const nx = P[k + 1], n = P[k].t.length + (nx && !nx.L.fails && nx.t.length < 20 ? nx.t.length : 0);
      sums.set(n, (sums.get(n) || 0) + 1);
    }
    let W = 0, best = 0, all = 0;
    for (const [n, c] of sums) { all += c; if (c > best || (c === best && n > W)) { W = n; best = c; } }
    // a body sent as ONE unbroken line is re-flowed to the page by the
    // printer — 77 to 85 characters a line, no width to hold it to: it is
    // taken as it reads (EFTA00685335's HTML body)
    if (best < 0.6 * all) W = 0;
    const b = { chars: '', damage: [], width: W, first: r.first, last: null, lines: 0, padded: !!r.padded, end: r.end };
    let acc = 0;                                        // characters of the current logical line so far
    const shortEnd = why => {                           // the logical line so far is all it will get
      const miss = W - acc;
      if (acc > 0 && miss > 0) { b.damage.push([b.chars.length, miss, why]); b.chars += FILL.repeat(miss); }
      acc = 0;
    };
    for (const p of r.pieces) {
      if (p.unread) {
        shortEnd('characters lost before a band nobody read');
        b.damage.push([b.chars.length, W, 'unread band']); b.chars += FILL.repeat(W); continue;
      }
      let t = p.t;
      const want = W ? (W - acc >= t.length ? W - acc : t.length) : t.length;
      const alt = p.L.alt ? strip(p.L.alt) : null;
      if (p.L.unread) {
        // a band the exact read lost, read at tolerance: every character is a
        // candidate until a checksum says otherwise
        b.damage.push([b.chars.length, t.length, 'lost band, tolerant re-read', 'alt']);
      } else if (p.L.fails && alt && B64.test(alt) && alt.length === Math.max(want, t.length)) {
        // the same line read at tolerance, whole: the characters where it
        // differs from the exact read (the cluster's, and any neighbour the
        // exact read took for a subset of itself — an 'I' inside an 'L') are
        // candidates for the checksums; the rest is certified
        const [m] = mend(p.L, t, alt.length);
        for (let k = 0; k < alt.length; k++) {
          if (m[k] === alt[k]) continue;
          const last = b.damage.at(-1);
          if (last && last[3] === 'alt' && last[0] + last[1] === b.chars.length + k) last[1]++;
          else b.damage.push([b.chars.length + k, 1, 'unexplained cluster, tolerant re-read', 'alt']);
        }
        t = alt;
      } else if (p.L.fails) {
        const [m, ranges] = mend(p.L, t, want);
        for (const [a, n] of ranges) b.damage.push([b.chars.length + a, n, 'unexplained cluster']);
        if (!ranges.length) b.damage.push([b.chars.length, t.length, 'unexplained cluster, place unknown']);
        t = m;
      }
      if (W && acc && acc + t.length > W) shortEnd('short line inside the body');
      b.chars += t; b.lines++; b.last = { pno: p.pno, i: p.i };
      acc += t.length;
      if (W && acc >= W) acc = acc === W ? 0 : acc % W;
    }
    if (b.chars.length < 64) continue;
    b.declared = declared(lines, r.first.i, floor);
    floor = b.last.i + 1;
    out.push(b);
  }
  return out;
}

// the MIME headers that declare a body: the nearest ones above it, no
// further up than the previous body
function declared(lines, start, floor) {
  const d = {};
  for (let i = start - 1; i >= Math.max(floor, start - 40); i--) {
    const t = (lines[i]?.text || '').replace(QUOTE, '').trim();
    const next = i + 1 < start ? (lines[i + 1]?.text || '').replace(QUOTE, '').trim() : '';
    const joined = t + ' ' + next;
    if (!d.encoding) { const m = /content-transfer-encoding\s*:\s*([\w-]+)/i.exec(t); if (m) d.encoding = m[1].toLowerCase(); }
    if (!d.type) { const m = /content-type\s*:\s*([\w.+-]+\/[\w.+-]+)/i.exec(t); if (m) d.type = m[1].toLowerCase(); }
    if (!d.charset) { const m = /charset\s*=\s*"?([\w.-]+)/i.exec(joined); if (m) d.charset = m[1].toLowerCase(); }
    if (!d.filename) { const m = /\bfilename\*?\s*=\s*(?:"([^"]+)"?|([^\s";]+))/i.exec(joined); if (m) d.filename = (m[1] ?? m[2]).trim(); }
    if (!d.name) { const m = /(?:^|[\s;])name\*?\s*=\s*(?:"([^"]+)"?|([^\s";]+))/i.exec(joined); if (m) d.name = (m[1] ?? m[2]).trim(); }
    if (!d.vcard) { const m = /^(PHOTO|LOGO|SOUND|KEY)[;:].*ENCODING=b/i.exec(t); if (m) d.vcard = m[1].toUpperCase(); }
    if (/^--\S{6,}$/.test(t) && (d.type || d.encoding)) break;        // the part's boundary: its headers are below it
  }
  const name = cleanName(d.filename || d.name);
  return { ...d, name: name || undefined };
}

/** a declared name made safe to save under: RFC 2231 charset'' prefix and
 *  %-escapes undone, RFC 2047 =?utf-8?…?= words decoded, no path, no characters
 *  a file system refuses */
export function cleanName(raw) {
  if (!raw) return null;
  let n = raw.trim().replace(/"+$/, '');
  const ext = n.match(/^[\w-]+'[\w-]*'(.*)$/);
  if (ext) { try { n = decodeURIComponent(ext[1]); } catch { n = ext[1]; } }
  n = n.replace(/=\?([\w-]+)\?([bq])\?([^?]*)\?=/gi, (m, cs, enc, txt) => {
    try {
      const bytes = enc.toLowerCase() === 'b' ? Buffer.from(txt, 'base64')
        : Buffer.from(txt.replace(/_/g, ' ').replace(/=([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))), 'latin1');
      return new TextDecoder(/^utf-?8$/i.test(cs) ? 'utf-8' : 'latin1').decode(bytes);
    } catch { return m; }
  });
  n = n.split(/[\\/]/).pop().replace(/[:*?"<>|\x00-\x1f]/g, '_').replace(/^\.+/, '').trim();
  return n && n.length <= 200 ? n : null;
}

/** base64 → bytes. Only trailing padding is stripped; an '=' mid-stream is a
 *  misread and decodes as 'A' so every later byte keeps its place. Damaged
 *  char ranges become the byte ranges they touch. */
export function decodeBody(b) {
  let s = b.chars.replace(/=+$/, '');
  s = s.replace(/=/g, 'A');
  const stray = s.length % 4 === 1;
  if (stray) s = s.slice(0, -1);
  const bytes = Buffer.from(s, 'base64');
  const damage = b.damage.map(([c0, n, why]) => {
    const b0 = Math.floor(c0 / 4) * 3, b1 = Math.min(bytes.length, Math.ceil((c0 + n) / 4) * 3);
    return [b0, b1 - b0, why];
  });
  return { bytes, damage, stray };
}
