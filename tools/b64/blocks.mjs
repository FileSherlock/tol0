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
// 72), quote marks ('>') stripped; it may end in one shorter line, and padding
// ('=') ends it. Blank lines are neutral, so are page breaks: a body runs on
// across pages. What ends it: prose or a MIME boundary, a short line followed
// by anything, padding, a closing marker.
//
// What a line is to a body is pieceOf's business: its base64 may share the
// line with a MARKER that opens or closes the body (an armor line, an XML tag,
// an HTML attribute), it may end in a printer's soft hyphen, and it may hold a
// printer's spaces, but a line of prose with digits and slashes is not base64
// because its words happen to join up into the alphabet.
//
// The MIME headers above a body give it a declared type and name: the nearest
// Content-Type / name= / filename= in the lines since the previous body.

const QUOTE = /^\s*(?:>\s*)+/;
export const strip = s => (s || '').replace(QUOTE, '').replace(/\s+/g, '');
const B64 = /^[A-Za-z0-9+/]+={0,2}$/;

/** The share of neighbouring characters that change class (upper, lower, the
 *  rest). Random base64: 63 %, σ ≈ 6 % over 76 characters. A repeating JPEG or
 *  PNG fill can drop to 15–30 %, prose stays there. */
export function classChanges(t) {
  let changes = 0, prev = -1;
  for (let i = 0; i < t.length; i++) {
    const c = t.charCodeAt(i), k = c >= 65 && c <= 90 ? 0 : c >= 97 && c <= 122 ? 1 : 2;
    if (prev >= 0 && k !== prev) changes++;
    prev = k;
  }
  return t.length > 1 ? changes / (t.length - 1) : 0;
}

// strong: the length and alphabet mix of a wrapped attachment body. The lowest
// first line of a real body measured so far changes class at 28 % (a JPEG's
// fill, EFTA00679795); an unbroken name or key sits well under 20 %.
const isStrong = t => t.length >= 40 && B64.test(t) && /[a-z]/.test(t) && /[A-Z]/.test(t) && /[0-9+/]/.test(t) && classChanges(t) >= 0.2;
export const FILL = 'A';                              // what a lost character decodes as (its bytes are marked damaged)

// ---- what opens a body on its own line, and what closes one ----
const ARMOR_BEGIN = /^-{3,}\s*BEGIN\s+([^-]*?)\s*-{3,}\s*/;
const ARMOR_END = /^\s*-{3,}\s*END\b/;
const TAGS = /^(?:(?:<[A-Za-z_][^<>]*>|<!\[CDATA\[)\s*)+/;
// the end of a tag the printer wrapped, the body right after it: `…XMLSchema-instance">PD94…`.
// Something outside the alphabet in it: `Zc/2">Name` is the end of a body, not the start of one
const TAG_RAN_ON = /^[^<>\s]*[^A-Za-z0-9+/=<>\s"'][^<>\s]*["']?\s*>/;
const DATA_URI = /^.*?(?:\bdata:([\w.+/-]*))?;\s*base64\s*,/i;
const ATTR = /([A-Za-z_][\w:.-]*)\s*=\s*(["'])/g;
const STAMP = /^(?:EFTA\d{8}|HOUSE_OVERSIGHT_\d{4,})$/;     // a Bates stamp: printed on the page, not in the file

// a value in quotes: one that runs off the end of the line, its closing quote
// further on, or a closed one long enough to be a body by itself
function attrHead(s) {
  if (!s.includes('=')) return null;
  let m, best = null;
  ATTR.lastIndex = 0;
  while ((m = ATTR.exec(s))) {
    const from = m.index + m[0].length, to = s.indexOf(m[2], from);
    if (to < 0) { best = { name: m[1], from }; break; }
    const v = s.slice(from, to);
    if (v.length >= 40 && B64.test(v) && (!best || v.length > best.n)) best = { name: m[1], from, n: v.length };
    ATTR.lastIndex = to + 1;
  }
  return best;
}

// an <INPUT> field's name, `_ VIEWSTATE` as the printer left it → VIEWSTATE
function formField(s) {
  if (!/<\s*INPUT\b/i.test(s) && !/\bTYPE\s*=\s*["']?hidden/i.test(s)) return null;
  const m = /\bNAME\s*=\s*["']([^"']*)["']/i.exec(s);
  return m ? m[1].replace(/[\s_]+/g, '') || 'unnamed field' : 'unnamed field';
}

const isBodyChar = c => (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || (c >= 47 && c <= 57) || c === 43 || c === 61 || c === 32 || c === 9;

/** What a line of the read is to a base64 body, the marker and the printer's
 *  marks taken off:
 *    { blank: true }                nothing, or a Bates stamp: neutral
 *    { prose: true }                not base64
 *    { t, head, tail, soft, off, weak }
 *  t: the base64 characters (may be '' on a line that is only a marker)
 *  head: { kind: armor | xml | attr | data-uri, name, form?, type? } opens a body on this line
 *  tail: armor | xml | close-tag | quote | cdata | paren: closes one (the caller
 *        decides: a quote means nothing outside an opened attribute)
 *  soft: the printer's '-' at the end of a wrapped line (EFTA00038053's form,
 *        EFTA01594211's VIEWSTATE): not base64, and not a word's hyphen either
 *  off:  how many non-space characters of the line stand before t
 *  weak: a short line with a space in it: body only inside a run
 *  Spaces in a line of a certified read are the printer's (a body re-flowed
 *  by a mail client, one every 64 characters) or the reader's own (a gap where
 *  a wide glyph was taken for an 'I', a lost cluster): few, and between long
 *  tokens of random-looking characters. Prose has a space every few letters. */
export function pieceOf(text, fails = 0) {
  const s = (text || '').replace(QUOTE, '').trim();
  if (!s) return { blank: true };
  if (STAMP.test(s)) return { blank: true, stamp: true };
  let head = null, at = 0, m;
  if ((m = ARMOR_BEGIN.exec(s))) { head = { kind: 'armor', name: m[1] }; at = m[0].length; }
  else if (/;\s*base64\s*,/i.test(s) && (m = DATA_URI.exec(s))) { head = { kind: 'data-uri', name: m[1] || 'data', type: m[1] || undefined }; at = m[0].length; }
  else {
    const a = /["']/.test(s) ? attrHead(s) : null;
    if (a) { const form = formField(s); head = { kind: 'attr', name: a.name, ...(form ? { form } : {}) }; at = a.from; }
    else if ((m = TAGS.exec(s))) {
      const last = m[0].trim().split('<').pop();
      head = { kind: 'xml', name: last.replace(/^!\[CDATA\[$/, 'CDATA').split(/[\s>]/)[0] };
      at = m[0].length;
    } else if ((m = TAG_RAN_ON.exec(s)) && m[0].length < s.length) { head = { kind: 'xml', name: 'wrapped tag' }; at = m[0].length; }
  }
  const rest = at ? s.slice(at) : s;
  let i = 0;
  while (i < rest.length && isBodyChar(rest.charCodeAt(i))) i++;
  const body = rest.slice(0, i).trim(), after = rest.slice(i);
  let soft = false, tail = null;
  if (after === '-') soft = true;
  else if (after) {
    if (ARMOR_END.test(after)) tail = 'armor';
    else if (after.startsWith('</')) tail = 'close-tag';
    else if (after[0] === '<') tail = 'xml';
    else if (after[0] === '"' || after[0] === "'") tail = 'quote';
    else if (after.startsWith(']]>')) tail = 'cdata';
    else if (after[0] === ')') tail = 'paren';
    else return { prose: true };
  }
  const tokens = body ? body.split(/\s+/) : [];
  const t = tokens.join('');
  if (t && !B64.test(t)) return { prose: true };
  if (!t && !head && !tail) return { prose: true };          // a lone '-'
  let weak = false;
  if (tokens.length > 1) {
    const sp = tokens.length - 1, cc = classChanges(t), longest = tokens.reduce((n, x) => Math.max(n, x.length), 0);
    if (fails) { if (sp >= 4 && cc < 0.3) return { prose: true }; }
    else if (t.length >= 30) { if (sp > t.length / 20 || longest < 12 || cc < 0.4) return { prose: true }; }
    else if (sp > 1 || longest < 6 || cc < 0.3) return { prose: true };
    else weak = true;
  }
  const off = at ? s.slice(0, at).replace(/\s+/g, '').length : 0;
  return { t, head, tail, soft, off, weak };
}

// where a line's body starts among its non-space glyphs: after the quote marks and the marker
function bodyGlyphs(L, q) {
  const g = (L.glyphs || []).filter(x => x[0] !== ' ');
  let k0 = 0; while (k0 < g.length && g[k0][0] === '>') k0++;
  return g.slice(k0 + q.off, k0 + q.off + q.t.length);
}

// a line's unexplained clusters that touch its body: a cluster in the marker
// beside it (the '__' of `NAME="__VIEWSTATE"`) costs the body nothing
function failsInBody(L, q) {
  if (!L.fails || (!q.off && !q.tail && !q.soft)) return L.fails ?? 0;
  const g = bodyGlyphs(L, q);
  if (g.length !== q.t.length || !L.failCols?.length || !g.length) return L.fails;
  return L.failCols.filter(x => x >= g[0][1] - 16 && x <= g.at(-1)[1] + 16).length;
}

/** The document's ADVANCES, from its certified base64 lines (no spaces in
 *  them, so every pen step is the advance of the glyph before it): per
 *  character, the steps that hold at least 2 % of its glyphs — two values,
 *  the ¼-px lattice rounding one advance up or down — and the advance itself,
 *  their weighted mean.
 *  → { usual: Map(char → [steps]), mean: Map(char → px),
 *      fit(step, not) → the base64 characters with that step, commonest first,
 *      fitGap(gap, left) → the base64 characters c for which a gap opened by
 *        `left` holds left + c: pens sit on the ¼-px lattice, so the gap is
 *        within ¼ px of the two advances' sum } */
export function advances(lines) {
  const hist = new Map();
  for (const L of lines) {
    const q = bodyPens(L);
    if (!q || q.t.length < 40 || !B64.test(q.t)) continue;
    for (let k = 0; k + 1 < q.t.length; k++) {
      if (!hist.has(q.t[k])) hist.set(q.t[k], new Map());
      const h = hist.get(q.t[k]), st = q.pen[k + 1] - q.pen[k];
      h.set(st, (h.get(st) ?? 0) + 1);
    }
  }
  const usual = new Map(), mean = new Map();
  for (const [c, h] of hist) {
    const n = [...h.values()].reduce((x, y) => x + y, 0);
    const u = [...h].filter(([, k]) => k >= 0.02 * n);
    usual.set(c, u.map(([st]) => st));
    const m = u.reduce((x, [, k]) => x + k, 0);
    if (m) mean.set(c, u.reduce((x, [st, k]) => x + st * k, 0) / m);
  }
  const b64c = c => /^[A-Za-z0-9+/]$/.test(c);
  const fit = (st, not) => [...usual].filter(([c, us]) => c !== not && b64c(c) && us.includes(st))
    .map(([c]) => [c, hist.get(c).get(st) ?? 0]).sort((x, y) => y[1] - x[1]).map(([c]) => c);
  const fitGap = (gap, left) => {
    const a = mean.get(left);
    if (a === undefined) return [];
    return [...mean].filter(([c, m]) => b64c(c) && Math.abs(gap - a - m) <= 0.26)
      .sort((x, y) => Math.abs(gap - a - x[1]) - Math.abs(gap - a - y[1])).map(([c]) => c);
  };
  return { usual, mean, fit, fitGap };
}

// a certified line's body glyphs and pens (slim g + p, or glyphs): no spaces,
// no leading quote marks, no marker beside the body, no soft hyphen. A step
// across a space is kept: the space may be the reader's own, in the gap a
// wide glyph left (an 'L' read as 'I'), and that step is the evidence.
function bodyPens(L) {
  if (L.fails || L.unread) return null;
  const q = pieceOf(L.text);
  if (!q.t) return null;
  let ch, pen;
  if (L.g !== undefined) {
    ch = Array.from(L.g); pen = [];
    let p = 0;
    for (const d of L.p) { p += d; pen.push(p / 4); }
  } else if (L.glyphs) { ch = L.glyphs.map(x => x[0]); pen = L.glyphs.map(x => x[1]); } else return null;
  let idx = [];
  for (let k = 0; k < ch.length; k++) if (ch[k] !== ' ') idx.push(k);
  let k0 = 0; while (k0 < idx.length && ch[idx[k0]] === '>') k0++;
  idx = idx.slice(k0 + q.off, k0 + q.off + q.t.length);
  const t = idx.map(k => ch[k]).join('');
  return t === q.t ? { t, pen: idx.map(k => pen[k]) } : null;
}

// a step wider than every advance of its character, by more than a pixel
const isWide = (adv, c, st) => { const u = adv.usual.get(c); return !!u?.length && st > Math.max(...u) + 1; };

/** A damaged line's characters with the lost ones put back as FILL where the
 *  unexplained clusters sat: [chars, [[at, n, candidates?], …], wide]. `W` is
 *  the body's width: a full line has W characters, so W − read is how many
 *  were lost, shared out over the clusters in proportion to the gap each
 *  sits in. With the document's advances (`adv`), a single lost character
 *  between two read glyphs is narrowed to the characters whose advance fills
 *  the gap, and a read glyph whose own step is wide (not across a cluster) is
 *  returned in `wide` as [at, step, candidates] — the line is not certified,
 *  but its pens are. */
function mend(L, t, W, adv = null, off = 0) {
  const body = bodyGlyphs(L, { off, t });                           // quote marks and markers are not body
  if (body.map(x => x[0]).join('') !== t || !L.failCols?.length) return [t + FILL.repeat(Math.max(0, W - t.length)), [[t.length, Math.max(0, W - t.length)]], []];
  const pens = body.map(x => x[1]);
  const steps = pens.slice(1).map((p, i) => p - pens[i]).sort((a, b) => a - b);
  const med = steps.length ? steps[steps.length >> 1] : 8;
  const lost = Math.max(0, W - t.length);
  // where each cluster sits, and how many characters its gap could hold
  const at = L.failCols.map(x => {
    let k = 0; while (k < pens.length && pens[k] < x) k++;
    const gap = k > 0 && k < pens.length ? pens[k] - pens[k - 1] : 2 * med;
    return { k, est: Math.max(1, Math.round(gap / med) - (k > 0 && k < pens.length ? 1 : 0)) };
  }).sort((a, b) => a.k - b.k);
  let est = at.reduce((s, a) => s + a.est, 0);
  if (lost && est !== lost) {                          // trust the width: scale the estimates to it
    let left = lost;
    at.forEach((a, i) => { a.n = i === at.length - 1 ? left : Math.min(left, Math.max(0, Math.round(a.est * lost / est))); left -= a.n; });
  } else at.forEach(a => { a.n = lost ? a.est : 0; });
  let out = '', prev = 0;
  const ranges = [], where = [];                      // where[k]: body glyph k's place in out
  for (const a of at) {
    for (let k = prev; k < a.k; k++) where[k] = out.length + k - prev;
    out += t.slice(prev, a.k); prev = a.k;
    if (!a.n) continue;
    let cands = null;
    if (adv && a.n === 1 && a.k > 0 && a.k < pens.length) {
      // the gap holds the glyph left of it and the lost one
      cands = adv.fitGap(pens[a.k] - pens[a.k - 1], t[a.k - 1]);
      if (!cands.length) cands = null;
    }
    // where the lost glyph's pen can be: the left glyph's pen plus one of its advances
    const spot = cands && { pno: L.pno, baseline: L.baseline, phy: L.phy, font: L.font, pens: (adv.usual.get(t[a.k - 1]) ?? []).map(u => pens[a.k - 1] + u),
      prev: [t[a.k - 1], pens[a.k - 1]], next: [t[a.k], pens[a.k]], prev2: a.k > 1 ? [t[a.k - 2], pens[a.k - 2]] : null };
    ranges.push(cands ? [out.length, 1, cands, spot] : [out.length, a.n]);
    out += FILL.repeat(a.n);
  }
  for (let k = prev; k < t.length; k++) where[k] = out.length + k - prev;
  out += t.slice(prev);
  const wide = [];
  if (adv) for (let k = 0; k + 1 < pens.length; k++) {
    if (at.some(a => a.k === k + 1 && a.n)) continue;   // a step across lost characters
    const st = pens[k + 1] - pens[k];
    if (!isWide(adv, t[k], st)) continue;
    const cands = adv.fit(st, t[k]);
    if (cands.length) wide.push([where[k], st, cands, { pno: L.pno, baseline: L.baseline, phy: L.phy, font: L.font, pen: pens[k],
      prev: k ? [t[k - 1], pens[k - 1]] : null, next: [t[k + 1], pens[k + 1]] }]);
  }
  return [out, ranges, wide];
}

// a tolerant line's characters as glyphcheck sites (pens and neighbours)
function altSpots(A, text) {
  const q = bodyPens({ ...A, fails: 0, unread: false });
  if (!q || q.t !== text) return null;
  return q.t.split('').map((_, k) => ({ pno: A.pno, baseline: A.baseline, phy: A.phy, font: A.font, pen: q.pen[k],
    prev: k ? [q.t[k - 1], q.pen[k - 1]] : null, next: k + 1 < q.t.length ? [q.t[k + 1], q.pen[k + 1]] : null }));
}

/** WIDE glyphs. A base64 line has no spaces, so every pen step is the
 *  advance of the glyph before it — narrower where the face kerns ('P'
 *  before 'A'), never wider. A step wider than its character's advance means
 *  a wider glyph stood there and the exact read took a pixel SUBSET of it: an
 *  'I' inside an 'L' whose foot is too light to count as unexplained ink
 *  (EFTA01150379 p24, `hxmL9` read `hxmI9`; 250 in that document, 177 in
 *  EFTA01011526, none anywhere else). The line is certified and wrong.
 *  A wide glyph's candidates are the characters whose advance is that step
 *  (advances above). The last glyph of a line has no next pen and cannot be
 *  checked this way.
 *  lines: as findBodies takes them, certified ones with `g` + `p` (slim.mjs)
 *  → Map(line index → [[k, step, candidates, where], …]), k into the stripped
 *    text, `where` = { pno, baseline, font, pen, prev, next } for glyphcheck.mjs */
export function wideGlyphs(lines, adv = advances(lines)) {
  const out = new Map();
  for (let i = 0; i < lines.length; i++) {
    const q = bodyPens(lines[i]);
    if (!q || q.t.length < 40 || !B64.test(q.t)) continue;
    for (let k = 0; k + 1 < q.t.length; k++) {
      const st = q.pen[k + 1] - q.pen[k];
      if (!isWide(adv, q.t[k], st)) continue;
      const cands = adv.fit(st, q.t[k]);
      if (!cands.length) continue;
      if (!out.has(i)) out.set(i, []);
      out.get(i).push([k, st, cands, { pno: lines[i].pno, baseline: lines[i].baseline, phy: lines[i].phy, font: lines[i].font, pen: q.pen[k],
        prev: k ? [q.t[k - 1], q.pen[k - 1]] : null, next: [q.t[k + 1], q.pen[k + 1]] }]);
    }
  }
  return out;
}

/** lines: [{ pno, text, fails, failCols, glyphs, unread, fragOnly }] in reading order
 *  → [{ chars, damage: [[charStart, charLen, why, alt?, candidates?, where?, tolerant spots?], …],
 *       suspects: [[char, candidates, why, where], …],
 *       width, first: {pno, i}, last: {pno, i}, lines, padded, end,
 *       declared: { type, name, filename, charset, encoding, vcard } }]
 *  `suspects` are the wide glyphs (wideGlyphs): read, certified, and proved
 *  wrong by their pens; repair.mjs lets the file's checksums choose among the
 *  candidates.
 *
 * Two passes. RUNS: consecutive base64 pieces (blank lines and page breaks
 * neutral), started by a strong clean line, ended by prose or padding.
 * LOGICAL LINES: a printer wraps a line wider than its page, so one 76-char
 * line of the e-mail can arrive as 75 + 1 or 73 + 3; pieces are summed back
 * to the body's width W (the commonest such sum). A logical line that comes
 * out short in the middle of a body lost characters without a cluster to show
 * where (or was never printed whole): its missing characters are put back as
 * FILL at its end and recorded as damage, so every later byte keeps its
 * place. A lost band (unread) is one logical line of FILL.
 * A body wrapped with the printer's '-' has no width: the printer also breaks
 * after a '/', anywhere, so a short line there is not a short line (and a band
 * lost inside it is a guess at the commonest line's length, recorded as such).
 * How the body is known to start and end is kept: `opened` (a marker on the
 * line, MIME headers right above), `closed` (padding, a closing marker, a MIME
 * boundary, a short last line); either is null where nothing shows it (see
 * verdict). */
export function findBodies(lines) {
  const adv = advances(lines);
  const wide = wideGlyphs(lines, adv);
  // ---- runs ----
  const runs = [];
  let run = null, pending = null;                       // pending: a marker alone on the line above
  const flush = (why, text) => {
    if (run && (!run.head || run.strong)) {             // a marker opened it, nothing long followed: a short value, no body
      run.end = why;
      if (why === 'prose' && /^--\S{6,}$/.test((text || '').replace(QUOTE, '').trim())) run.closer = 'mime boundary';
      runs.push(run);
    }
    run = null;
  };
  const open = (L, i, head) => { run = { pieces: [], first: { pno: L.pno, i }, head: head ?? null, soft: false, strong: !head }; };
  // a closing marker counts where something opened it, or after a full line:
  // a quote or a bracket on any other line is punctuation
  const closing = (tail, t) => tail === 'armor' || isStrong(t) || (!!run?.head && (
    tail === 'close-tag' || tail === 'cdata' ? run.head.kind === 'xml'
    : tail === 'quote' ? run.head.kind === 'attr' || run.head.kind === 'data-uri'
    : tail === 'paren' ? run.head.kind === 'data-uri' : false));
  for (let i = 0; i < lines.length; i++) {
    const L = lines[i];
    if (L.fragOnly) continue;
    if (L.unread && !L.alt) { if (run) run.pieces.push({ unread: true, i, pno: L.pno }); continue; }
    const q = pieceOf(L.unread ? L.alt : L.text, L.fails ?? 0);
    if (q.blank) continue;                              // blank: neutral
    // padding the printer wrapped onto a line of its own closes the body it belongs to
    if (run && !L.unread && /^={1,2}$/.test((L.text || '').replace(QUOTE, '').trim())) {
      run.pieces.push({ t: L.text.replace(QUOTE, '').trim(), q: { t: '', off: 0, soft: false, tail: null, head: null }, L, i, pno: L.pno });
      run.padded = true; flush('padding'); pending = null; continue;
    }
    if (q.prose) { if (L.unread) continue; flush('prose', L.text); pending = null; continue; }
    const { t, tail } = q;
    if (q.head) {                                       // a marker opens a body here: whatever ran before it has ended
      flush('prose', L.text);
      pending = t ? null : q.head;
      if (!t || q.weak) continue;
      open(L, i, q.head);
    } else if (!run) {
      const from = pending && t && !tail ? pending : null;
      pending = null;
      if (!from && (!t || L.fails || !isStrong(t))) continue;   // a body starts on a clean, full line
      open(L, i, from);
    } else if (tail && !closing(tail, t)) { flush('prose', L.text); continue; }
    // a word's hyphen is no soft wrap: only a body already wrapped that way, or a full line, says so
    else if (q.soft && !run.soft && !run.head && !isStrong(t)) { flush('prose', L.text); continue; }
    if (t) {
      run.pieces.push({ t, q, L, i, pno: L.pno });
      if (isStrong(t)) run.strong = true;
      if (q.soft) run.soft = true;
    }
    if (tail) {
      if (t.endsWith('=')) run.padded = true;
      if (closing(tail, t)) run.tail = tail;
      flush('marker');
    } else if (t.endsWith('=')) { run.padded = true; flush('padding'); }
  }
  flush('end of document');
  // ---- logical lines ----
  const out = [];
  let floor = 0;
  // a line of quoted-printable ends in '=' as well: one such line, with another
  // beside it, is a mail's soft break and not a padded body of one line
  const softBreak = i => (lines[i]?.text ?? '').trim().endsWith('=');
  const besideOne = (i, step) => { for (let k = i + step; k >= 0 && k < lines.length; k += step) if ((lines[k].text ?? '').trim()) return softBreak(k); return false; };
  for (const r of runs) {
    while (r.pieces.length && r.pieces.at(-1).unread) r.pieces.pop();   // lost bands after the body are not the body's
    if (!r.pieces.length) continue;
    if (r.pieces.length === 1 && r.padded && (besideOne(r.pieces[0].i, -1) || besideOne(r.pieces[0].i, 1))) continue;
    const P = r.pieces.filter(p => !p.unread);
    const sums = new Map();
    for (let k = 0; k < P.length; k++) {
      if (P[k].L.fails || P[k].t.length < 20 || P[k].q.head || P[k].q.tail) continue;   // a line shared with a marker holds what is left of a line
      const nx = P[k + 1], n = P[k].t.length + (nx && !nx.L.fails && nx.t.length < 20 ? nx.t.length : 0);
      sums.set(n, (sums.get(n) || 0) + 1);
    }
    let W = 0, best = 0, all = 0;
    for (const [n, c] of sums) { all += c; if (c > best || (c === best && n > W)) { W = n; best = c; } }
    // a body sent as ONE unbroken line is re-flowed to the page by the
    // printer — 77 to 85 characters a line, no width to hold it to: it is
    // taken as it reads (EFTA00685335's HTML body)
    const widest = W;                                   // what a lost line of a soft-wrapped body is taken to hold
    if (best < 0.6 * all || r.soft) W = 0;
    const form = r.head?.form ?? null;
    const b = { chars: '', damage: [], suspects: [], width: W, first: r.first, last: null, lines: 0, padded: !!r.padded, end: r.end,
      ...(r.soft ? { softWrapped: true } : {}) };
    let acc = 0;                                        // characters of the current logical line so far
    const shortEnd = why => {                           // the logical line so far is all it will get
      const miss = W - acc;
      if (acc > 0 && miss > 0) { b.damage.push([b.chars.length, miss, why]); b.chars += FILL.repeat(miss); }
      acc = 0;
    };
    for (const p of r.pieces) {
      if (p.unread) {
        shortEnd('characters lost before a band nobody read');
        // a form field is not a file: nothing depends on the bytes keeping their place
        if (form) { b.damage.push([b.chars.length, 0, 'unread band']); continue; }
        if (r.soft && !W) { b.damage.push([b.chars.length, widest, 'unread band, its length a guess: what follows may be out of place']); b.chars += FILL.repeat(widest); continue; }
        b.damage.push([b.chars.length, W, 'unread band']); b.chars += FILL.repeat(W); continue;
      }
      let t = p.t;
      const want = W ? (W - acc >= t.length ? W - acc : t.length) : t.length;
      const alt = p.L.alt ? (pieceOf(p.L.alt).t ?? null) : null;
      const failing = failsInBody(p.L, p.q);
      // where each character of the tolerant line sits (glyphcheck.mjs reads them again exactly)
      const spots = p.L.altLine ? altSpots(p.L.altLine, alt) : null;
      if (p.L.unread) {
        // a band the exact read lost, read at tolerance: every character is a
        // candidate until a checksum says otherwise
        b.damage.push([b.chars.length, t.length, 'lost band, tolerant re-read', 'alt', null, null, spots?.length === t.length ? spots : null]);
      } else if (failing && alt && B64.test(alt) && alt.length === Math.max(want, t.length)) {
        // the same line read at tolerance, whole: the characters where it
        // differs from the exact read (the cluster's, and any neighbour the
        // exact read took for a subset of itself — an 'I' inside an 'L') are
        // candidates for the checksums; the rest is certified
        const [m] = mend(p.L, t, alt.length);
        for (let k = 0; k < alt.length; k++) {
          if (m[k] === alt[k]) continue;
          const last = b.damage.at(-1), spot = spots?.length === alt.length ? spots[k] : null;
          if (last && last[3] === 'alt' && last[0] + last[1] === b.chars.length + k) { last[1]++; if (last[6]) { if (spot) last[6].push(spot); else last[6] = null; } }
          else b.damage.push([b.chars.length + k, 1, 'unexplained cluster, tolerant re-read', 'alt', null, null, spot ? [spot] : null]);
        }
        t = alt;
      } else if (failing) {
        const [m, ranges, wd] = mend(p.L, t, want, adv, p.q.off);
        // [c0, n, why, alt flag, candidates for a single lost character (its gap's width)]
        for (const [a, n, cands, where] of ranges) b.damage.push([b.chars.length + a, n, 'unexplained cluster', ...(cands ? [null, cands, where] : [])]);
        if (!ranges.length) b.damage.push([b.chars.length, t.length, 'unexplained cluster, place unknown']);
        if (W && acc && acc + m.length > W) shortEnd('short line inside the body');
        for (const [k, st, cands, where] of wd) b.suspects.push([b.chars.length + k, cands, `'${m[k]}' read where the pen steps ${st} px: a wider glyph`, where]);
        t = m;
      }
      if (W && acc && acc + t.length > W) shortEnd('short line inside the body');
      if (t === p.t) for (const [k, st, cands, where] of wide.get(p.i) ?? [])
        b.suspects.push([b.chars.length + k, cands, `'${t[k]}' read where the pen steps ${st} px: a wider glyph`, where]);
      b.chars += t; b.lines++; b.last = { pno: p.pno, i: p.i };
      acc += t.length;
      if (p.q.head) acc = 0;                            // what is left of a line after a marker: the next one starts fresh
      if (W && acc >= W) acc = acc === W ? 0 : acc % W;
    }
    if (b.chars.length < 64) continue;
    b.adv = { usual: Object.fromEntries(adv.usual), mean: Object.fromEntries(adv.mean) };   // for glyphcheck.mjs
    b.declared = declared(lines, r.first.i, floor);
    // right under a part that says it is not base64: the text of that part
    if (b.declared.near && b.declared.encoding !== 'base64' && !r.head) continue;
    if (r.head) {
      // what stands above a marker is no part's header: a `name=` there belongs to some other element
      if (!b.declared.near) for (const k of ['name', 'filename', 'type', 'charset', 'encoding']) delete b.declared[k];
      b.declared.marker = r.head.kind;
      if (r.head.kind === 'xml' || r.head.kind === 'attr') b.declared.element = r.head.name;
      if (r.head.kind === 'armor') b.declared.armor = r.head.name;
      if (r.head.type && !b.declared.type) b.declared.type = r.head.type.toLowerCase();
    }
    // ASP.NET's own state, wherever its marker went: a serialized page, not a file
    const state = form ?? (/^\/?wE[PWdT]/.test(b.chars) && !b.declared.encoding && !b.declared.type && !b.declared.name ? 'ASP.NET state' : null);
    if (state) b.declared.form = state;
    b.opened = r.head ? `marker: ${r.head.kind}` : b.declared.encoding === 'base64' && b.declared.near ? 'mime header' : b.declared.vcard ? 'vcard property' : null;
    b.closed = r.padded ? 'padding' : r.tail && r.tail !== 'xml' ? `marker: ${r.tail}` : r.closer ?? (W && acc > 0 ? 'short last line' : null);
    delete b.declared.near;
    floor = b.last.i + 1;
    out.push(b);
  }
  return out;
}

// the lines a part's headers can take below its Content-Transfer-Encoding:
// another header, a parameter, a name wrapped onto a line of its own. Prose has spaces.
const HEADERISH = /^[\w-]+\s*:|^[\w*-]+\s*=|^\S+$/;

// the MIME headers that declare a body: the nearest ones above it, no
// further up than the previous body
function declared(lines, start, floor) {
  const d = {};
  let encodingAt = -1;
  for (let i = start - 1; i >= Math.max(floor, start - 40); i--) {
    const t = (lines[i]?.text || '').replace(QUOTE, '').trim();
    const next = i + 1 < start ? (lines[i + 1]?.text || '').replace(QUOTE, '').trim() : '';
    const joined = t + ' ' + next;
    // the header itself, not its name in a DKIM signature's list of signed headers (`h=…content-transfer-encoding:message-id:…`)
    if (!d.encoding) { const m = /^content-transfer-encoding\s*:\s*([\w-]+)/i.exec(t); if (m) { d.encoding = m[1].toLowerCase(); encodingAt = i; } }
    if (!d.type) { const m = /content-type\s*:\s*([\w.+-]+\/[\w.+-]+)/i.exec(t); if (m) d.type = m[1].toLowerCase(); }
    if (!d.charset) { const m = /charset\s*=\s*"?([\w.-]+)/i.exec(joined); if (m) d.charset = m[1].toLowerCase(); }
    if (!d.filename) { const m = /\bfilename\*?\s*=\s*(?:"([^"]+)"?|([^\s";]+))/i.exec(joined); if (m) d.filename = (m[1] ?? m[2]).trim(); }
    if (!d.name) { const m = /(?:^|[\s;])name\*?\s*=\s*(?:"([^"]+)"?|([^\s";]+))/i.exec(joined); if (m) d.name = (m[1] ?? m[2]).trim(); }
    if (!d.vcard) { const m = /^(PHOTO|LOGO|SOUND|KEY)[;:].*ENCODING=b/i.exec(t); if (m) d.vcard = m[1].toUpperCase(); }
    if (/^--\S{6,}$/.test(t) && (d.type || d.encoding)) break;        // the part's boundary: its headers are below it
  }
  const name = cleanName(d.filename || d.name);
  // the header stands right above the body, nothing but headers between: it declares THIS body
  let near = encodingAt >= 0;
  for (let i = encodingAt + 1; near && i < start; i++) {
    const t = (lines[i]?.text || '').replace(QUOTE, '').trim();
    if (t && !HEADERISH.test(t)) near = false;
  }
  return { ...d, name: name || undefined, near };
}

/** How many of a page's lines a read certified as full base64 lines: what a
 *  pool has to show for itself on a page the scan flagged (plan.mjs). */
export function certifiedBodyLines(lines) {
  let n = 0;
  for (const L of lines) {
    if (L.unread || L.fragOnly) continue;
    const q = pieceOf(L.text, L.fails ?? 0);
    if (q.t && isStrong(q.t) && !failsInBody(L, q)) n++;
  }
  return n;
}

/** A decoded text file's lines, as findBodies takes them: no pens, no
 *  certificates, what the file says it says. A tag starts a new line, so a
 *  form saved as one long line is read element by element. */
export function textLines(bytes, pno = 0) {
  const out = [];
  for (const line of bytes.toString('latin1').split(/\r\n|\r|\n/)) {
    if (line.length < 200 || !line.includes('<')) out.push({ pno, text: line });
    else for (const part of line.split(/(?=<)/)) out.push({ pno, text: part });
  }
  return out;
}

const NOT_A_START = new Set(['txt', 'jpgpart', 'bin', 'viewstate']);

/** What a decoded body may be called. Every character it holds is certified
 *  unless `damaged` says otherwise; what is left to ask is whether the body is
 *  the whole file.
 *    exact       a reader of the format accepted it, or both of its ends are
 *                proven: `opened`/a declared size/the format's magic number
 *                at byte 0, and `closed`/a declared size/the format's own end
 *    incomplete  a reader refused it, a declared size is more than the body
 *                holds, the bytes say they are a fragment, or the last base64
 *                group is not whole: the body was cut short
 *    unproven    nothing refuses it and nothing proves it: its characters are
 *                exact, whether they are all of the file is not known
 *    damaged     some characters were not read
 *  b: from findBodies; kind: sniff.mjs; c: check.mjs's result; bytes: the
 *  file's size; wrap: a container's { size } (InfoPath); surplus: bytes past that size.
 *  → { status, start, end, why } */
export function verdict({ b, kind, c, damaged = false, bytes, wrap = null, surplus = 0, formatEnd = false }) {
  const start = b.opened ?? (wrap ? 'attachment header' : !NOT_A_START.has(kind.ext) ? 'magic number' : null);
  const end = wrap && !surplus && bytes === wrap.size ? 'declared size' : formatEnd ? 'format end' : wrap ? null : b.closed ?? null;
  const out = (status, why) => ({ status, start, end, why });
  if (damaged) return out('damaged', 'some characters were not read');
  if (c?.ok === false) return out('incomplete', c.note || 'the format\'s reader refuses it');
  if (wrap && bytes < wrap.size) return out('incomplete', `${bytes} of ${wrap.size} declared bytes`);
  if (kind.ext === 'jpgpart') return out('incomplete', 'starts mid-attachment: scan data with no JPEG header');
  if (c?.ok === true && c.tool && c.tool !== 'text') return out('exact', `checked by ${c.tool}`);
  if (!b.padded && b.chars.length % 4 !== 0) return out('incomplete', 'the last base64 group is not whole: cut short');
  if (start && end) return out('exact', `opens by ${start}, ends by ${end}`);
  return out('unproven', `no check covers it; ${start ? `opens by ${start}` : 'nothing shows where it starts'}, ${end ? `ends by ${end}` : 'nothing shows where it ends'}`);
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
