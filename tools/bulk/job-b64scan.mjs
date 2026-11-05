// job-b64scan.mjs — which documents carry base64: the PDF's own text layer,
// read for the wrapped bodies of attachments.
//
// An e-mail printed to PDF often carries its attachments as base64 — a run of
// 76-character lines under "Content-Transfer-Encoding: base64". Decoding one
// needs a byte-exact read of every line (tools/b64/), which costs seconds a
// page; FINDING them costs milliseconds, because every document here has an
// invisible OCR text layer (OmniPage's, misread but present). That layer is
// good enough to say where the base64 is, not what it says: it reads 0 as O
// and l as 1, so nothing is decoded from it.
//
// A base64 line, in a misread layer: quote marks ('>') and spaces stripped,
// at least 40 characters, ≥ 97 % of them in the base64 alphabet, upper AND
// lower case, and the alphabet's entropy — a change of character class
// (upper / lower / digit-or-symbol) at ≥ 45 % of positions. Random base64
// changes class at 63 % (σ ≈ 6 % over 76 characters); a URL or a word,
// mostly lower case, at 10–20 %, a file path or a CamelCase XML key at
// 30–45 %. The layer's own habits come off first: a 'J' read as '.J' or '.I',
// a printer's soft hyphen ('-', '—') at the end of a wrapped line, a marker
// the base64 shares its line with (a tag, VALUE=", ;base64,).
//
// Lines count only in a RUN: three or more consecutive base64 lines on a page
// (blank lines neutral), most of them one length (±2) — an attachment body is
// wrapped at a fixed width, a stray hash or key is not. A body wrapped with
// the printer's hyphen has no one width: the printer also breaks after a '/',
// anywhere, so that test does not apply to it. Inside a run a line needs less
// to count: what is left of a line before a marker, a short piece a soft
// hyphen ends, a JPEG's fill (`KCgoKCgo…`) whose class hardly changes, all in
// the alphabet, not long prose.
//
// Measured on 3,000 fairly drawn documents before this rule: 13 flagged, 8 of
// them XML, paths and link lists.
//
// A run has a KIND, from the lines around it (kindOfRun below): attachment,
// message part, header value, form data, link text, other. The document's kind
// is its most interesting run's: nothing of it is decoded, so a kind is a
// reading of the misread layer, never a certificate.
//
// One record per document; most have no base64, and their record is three
// fields:
//   { name, pages, b64: base64 lines in the whole document,
//     bp: [[page, base64 lines], …] pages holding any,
//     enc: [page, …] pages with a "Content-Transfer-Encoding: base64" header,
//     att: [[page, 'type' | 'name=…'], …] the MIME headers that name a part
//          (Content-Type values and file names, ≤ 40),
//     fonts: the text layer's BaseFonts (the OCR layer's, not the image face),
//     kind: the document's kind, kinds: { kind: base64 lines },
//     runs: [[page, first line, last line, lines, kind, why], …] (≤ 60) }
import { readFileSync } from 'node:fs';
import * as mupdf from 'mupdf';
import { poisoned } from './job-inventory.mjs';

export { poisoned };

const ALPHA = /[A-Za-z0-9+/=]/;
const cls = c => (c >= 'A' && c <= 'Z' ? 0 : c >= 'a' && c <= 'z' ? 1 : 2);
const QUOTES = /^[\s>]+/;
const SOFT = /[-–—]\s*$/;
// what opens a body on its own line: tags, an attribute's value, a data: URI
const OPEN = /^(?:(?:<[A-Za-z_!?][^<>]*>\s*)+|[^<>\s]*[^A-Za-z0-9+/=<>\s"'›][^<>\s]*["'›]?\s*>\s*|.*?\bVALUE\s*=\s*["'«‹]?\s*|.*?;\s*base64\s*,\s*)/i;
// … and what closes one: a tag, a quote (the layer reads '">' as '"›')
const CLOSE = /(?:<|["'»›]).*$/;

// a line without quote marks, the marks of the page off
function unmark(s) {
  let t = s;
  if (/[<>=;]/.test(t)) { const o = OPEN.exec(t); if (o?.[0]) t = t.slice(o[0].length); }
  if (/[<"'»›]/.test(t)) { const c = CLOSE.exec(t); if (c) t = t.slice(0, c.index); }
  return t.replace(SOFT, '').trim();
}

function classShare(t) {
  let changes = 0, prev = -1;
  for (const c of t) { const k = cls(c); if (prev >= 0 && k !== prev) changes++; prev = k; }
  return t.length > 1 ? changes / (t.length - 1) : 0;
}

function strongLen(s) {
  if (s.length < 40) return 0;
  const spaces = (s.match(/\s/g) || []).length;
  if (spaces > 3) return 0;                                      // prose
  const t = s.replace(/\s+/g, '').replace(/\.(?=[JI])/g, '');    // the layer's '.J' for 'J'
  if (t.length < 40) return 0;
  let ok = 0, up = 0, lo = 0, changes = 0, prev = -1;
  for (const c of t) {
    if (ALPHA.test(c)) ok++;
    const k = cls(c);
    if (k === 0) up++; else if (k === 1) lo++;
    if (prev >= 0 && k !== prev) changes++;
    prev = k;
  }
  return ok >= 0.97 * t.length && up > 2 && lo > 2 && changes >= 0.45 * (t.length - 1) ? t.length : 0;
}

/** a line of the text layer is a base64 body line: its length, else 0 */
export function isB64Line(line) {
  const s = line.replace(QUOTES, '').trimEnd();
  if (s.length < 40) return 0;
  const n = strongLen(s.replace(SOFT, ''));
  if (n) return n;
  return /[<>"'=;]/.test(s) ? strongLen(unmark(s)) : 0;
}

// what a line needs inside a run: the alphabet, one space at most, no sentence
function weakLen(line) {
  const s = unmark(line.replace(QUOTES, '').trimEnd());
  if (!s) return 0;
  const spaces = (s.match(/\s/g) || []).length;
  const t = s.replace(/\s+/g, '').replace(/\.(?=[JI])/g, '');
  if (spaces > 1 && (spaces > 8 || t.length < 40 || classShare(t) < 0.45)) return 0;      // the layer breaks a long line; prose has words
  let bad = 0;
  for (const c of t) if (!ALPHA.test(c)) bad++;
  return bad <= Math.floor(t.length * 0.03) ? t.length : 0;
}

/** of a page's lines, the base64 runs (see the header): [{ from, to, n }] */
export function b64Runs(lines) {
  const runs = [];
  let run = null, pending = 0, longPending = 0;
  const flush = () => {
    if (run && run.strong.length >= 3) {
      const near = L => run.strong.filter(l => Math.abs(l - L) <= 2).length;
      if (run.soft * 2 >= run.strong.length || Math.max(...run.strong.map(near)) * 2 >= run.strong.length) {
        // its own first lines may have been too plain to start it (a JPEG's header and fill)
        let from = run.from, extra = 0;
        for (let k = run.from - 1, seen = 0; k >= 0 && seen < 6; k--) {
          if (!lines[k].trim()) continue;
          if (weakLen(lines[k]) < 20) break;
          from = k; extra++; seen++;
        }
        runs.push({ from, to: run.to, n: run.strong.length + run.weak + extra });
      }
    }
    run = null; pending = 0; longPending = 0;
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) continue;
    const L = isB64Line(line);
    if (L) {
      if (!run) run = { from: i, to: i, strong: [], weak: 0, soft: 0 };
      run.strong.push(L); run.weak += pending; pending = 0; longPending = 0; run.to = i;
      if (SOFT.test(line)) run.soft++;
      continue;
    }
    if (!run) continue;
    const w = weakLen(line);
    if (!w) { flush(); continue; }
    const marked = /=\s*$/.test(line) || CLOSE.test(line);       // the last of it, padding or a closing marker on the line
    if (marked) { run.weak += pending + 1; run.to = i; flush(); continue; }
    if (SOFT.test(line)) { run.weak += pending + 1; pending = 0; run.to = i; run.soft++; continue; }
    // no mark on it: it counts when the run goes on after it. Lines of a run's
    // width may be many (a fill), short ones only a few
    pending++;
    if (w >= 40) longPending++;
    if (pending - longPending > 2) flush();
  }
  flush();
  return runs;
}

/** of a page's lines, how many are in base64 runs */
export const b64Lines = lines => b64Runs(lines).reduce((n, r) => n + r.n, 0);

const ENC = /content-transfer-encod\w*\s*:?\s*ba\s*s\s*e\s*6\s*4/i;
const TYPE = /content-type\s*:\s*([a-z]+\s*\/\s*[\w.+-]+)/i;
const NAME = /\b(?:file)?name\*?\s*=\s*"?([^";]{1,120})/i;

// ---- what kind of base64 a run is, from the lines around it ----
const FORM = /\b_*\s*(?:VIEWSTATE|EVENTVALIDATION|PREVIOUSPAGE|EVENTTARGET)\b|<\s*INPUT\b/i;
const FORM_START = /^\/?wE[PWdT]/;
const MAGIC = [[/^JVBER/, 'PDF'], [/^\/9j\//, 'JPEG'], [/^iVBOR/, 'PNG'], [/^R0lGOD/, 'GIF'], [/^UEsDB/, 'ZIP'], [/^0M8R4/, 'Office'], [/^x0lGQ/, 'InfoPath'],
  [/^AAAA.{2,3}ZnR5/, 'MP4'], [/^SUQz/, 'MP3'], [/^SUkq|^TU0AK/, 'TIFF'], [/^e1xydGY/, 'RTF']];
const MIME_TEXT = /content-type\s*:\s*text\s*\//i;
const ATTACHED = /content-disposition\s*:\s*(?:attachment|inline)|\bfilename\*?\s*=|\bname\*?\s*=\s*"?[^";]+\.\w{2,5}/i;
const LINK = /https?:|\bwww\.|<\s*http|\bhref\b/i;
const LINK_TAIL = /%2F|%3A|\butm[_ ]|&amp;|[?&][\w -]{1,20}=/i;
const DKIM_TAG = /^\s*(?:bh?|[hdscatxiql]|v)\s*=/;
const SIGNED_HEADER = /DKIM-Signature|X-Gm-Message-State|ARC-(?:Seal|Message-Signature|Authentication)|X-Google-|X-Microsoft-|X-MS-|X-Forefront|thread-index|Authentication-Results|X-Received/i;
const HEADER_LINE = /^\s*[A-Za-z][\w-]*\s*:\s/;
const ARMOR = /\b(?:BEGIN|END)\s+(?:PGP|[A-Z]+\s+SECURE|CERTIFICATE|PKCS|SMIME|S\/MIME)/;

// the share of a run's first bytes that is text, misreads and all (a misread
// character costs a byte or two of a group, not the verdict: text reads 70 % and
// up in this layer, random bytes 37 %). A printer's wrap can leave a run out of
// step with the 4-character groups, so the best of the four offsets counts.
export function textShareOf(chars) {
  const t = chars.replace(/[^A-Za-z0-9+/]/g, '').slice(0, 403);
  let best = 0;
  for (let k = 0; k < 4; k++) {
    const b = Buffer.from(t.slice(k, k + 400), 'base64');
    let good = 0;
    for (const c of b) if (c === 9 || c === 10 || c === 13 || (c >= 32 && c < 127)) good++;
    if (b.length) best = Math.max(best, good / b.length);
  }
  return best;
}

/** a run of a page's lines → [kind, why] */
export function kindOfRun(lines, run) {
  const near = (from, step, k) => { const out = []; for (let i = from; i >= 0 && i < lines.length && out.length < k; i += step) if (lines[i].trim()) out.push(lines[i].trim()); return out; };
  const above = near(run.from - 1, -1, 12), below = near(run.to + 1, 1, 4);
  const body = lines.slice(run.from, run.to + 1).filter(l => l.trim()).map(l => unmark(l.replace(QUOTES, '').trimEnd()).replace(/\s+/g, '').replace(/\.(?=[JI])/g, ''));
  const head = body[0] ?? '';
  // the body's own first line may be too plain to have started the run
  const lead = above.slice(0, 2).map(l => unmark(l.replace(QUOTES, '')).replace(/\s+/g, ''));
  if (FORM_START.test(head) || lead.some(l => FORM_START.test(l)) || above.slice(0, 3).some(l => FORM.test(l))) return ['form data', 'a form\'s hidden field'];
  for (const [re, what] of MAGIC) if (re.test(head) || lead.some(l => l.length >= 20 && re.test(l))) return ['attachment', `starts as ${what}`];
  if (above.slice(0, 2).concat(below.slice(0, 2)).some(l => ARMOR.test(l))) return /PGP/.test(above.concat(below).join(' ')) ? ['other', 'PGP armor'] : ['attachment', 'armored block'];
  const encAt = above.findIndex(l => ENC.test(l));
  const texty = textShareOf(body.join('')) >= 0.7;
  if (encAt >= 0) {
    const part = above.slice(0, encAt + 6);
    if (part.some(l => ATTACHED.test(l))) return ['attachment', 'a named MIME part'];
    return part.some(l => MIME_TEXT.test(l)) || texty ? ['message part', 'a text MIME part'] : ['attachment', 'a base64 MIME part'];
  }
  // DKIM's b= and the like: a header's value, with its neighbours
  const first = lines[run.from].replace(QUOTES, '');
  if (run.n <= 40 && (DKIM_TAG.test(first) || above.slice(0, 4).some(l => DKIM_TAG.test(l)) || above.slice(0, 8).some(l => SIGNED_HEADER.test(l)) || (HEADER_LINE.test(above[0] ?? '') && HEADER_LINE.test(below[0] ?? '')))) return ['header value', 'under a mail header'];
  // a URL running on over the lines: base64-looking tokens in a link, '=' where a printed quoted-printable broke it
  // (a quoted-printable line ends in '=': base64 only ends so on its last line)
  const midEq = body.filter((l, k) => /^.{5,}=[A-Za-z0-9+/]{3,}/.test(l) || (k < body.length - 1 && /=$/.test(l))).length;
  // (an XML namespace is no link: `xmlns="http://www.w3.org/…"`)
  const linky = l => (LINK.test(l) || LINK_TAIL.test(l)) && !/xmlns|w3\.org/i.test(l);
  if (above.slice(0, 2).some(linky) || below.slice(0, 2).some(l => LINK_TAIL.test(l))) return ['link text', 'a URL running on'];
  if (midEq * 4 >= body.length) return ['link text', 'a broken link\'s = signs'];
  if (texty) return ['message part', 'decodes to text'];
  if (above.some(l => ATTACHED.test(l))) return ['attachment', 'a named part above it'];
  if (run.n >= 30) return ['attachment', 'a long run, not text'];
  return ['other', 'short, not text, nothing around it'];
}

const RANK = ['attachment', 'message part', 'form data', 'other', 'header value', 'link text'];

export function run(item) {
  const bytes = readFileSync(item.path);
  const doc = mupdf.PDFDocument.openDocument(bytes, 'application/pdf');
  try { return scan(item, doc); } finally { doc.destroy?.(); }
}

function scan(item, doc) {
  const pages = doc.countPages();
  const fonts = new Set(), bp = [], enc = [], att = [], runs = [], kinds = {};
  let b64 = 0;
  for (let pno = 1; pno <= pages; pno++) {
    let page = null, st = null;
    try {
      page = doc.loadPage(pno - 1);
      if (fonts.size < 6) {
        const res = page.getObject().getInheritable('Resources');
        res?.get?.('Font')?.forEach?.(v => { try { const o = v.isIndirect?.() ? v.resolve() : v; const bf = o.get('BaseFont')?.asName?.(); if (bf && fonts.size < 6) fonts.add(bf); } catch {} });
      }
      st = page.toStructuredText();
      const lines = st.asText().split('\n');
      const found = b64Runs(lines);
      let n = 0;
      for (const r of found) {
        const [kind, why] = kindOfRun(lines, r);
        n += r.n; kinds[kind] = (kinds[kind] ?? 0) + r.n;
        if (runs.length < 60) runs.push([pno, r.from, r.to, r.n, kind, why]);
      }
      for (const line of lines) {
        if (ENC.test(line)) { if (enc.at(-1) !== pno) enc.push(pno); continue; }
        if (att.length < 40) {
          const t = TYPE.exec(line), m = !t && NAME.exec(line);
          if (t) att.push([pno, t[1].replace(/\s+/g, '').toLowerCase()]);
          else if (m) att.push([pno, 'name=' + m[1].trim()]);
        }
      }
      if (n) { bp.push([pno, n]); b64 += n; }
    } catch (e) { if (poisoned(e)) throw e; }
    finally { st?.destroy?.(); page?.destroy?.(); }
  }
  if (!b64 && !enc.length) return { name: item.name, pages, b64: 0 };
  // short pieces on many pages add up: a body broken by the layer's misreads
  if ((kinds.other ?? 0) >= 30) { kinds.attachment = (kinds.attachment ?? 0) + kinds.other; delete kinds.other; }
  const kind = RANK.find(k => kinds[k]) ?? null;
  return { name: item.name, pages, b64, bp, enc, att, fonts: [...fonts], kind, kinds, runs };
}

/** the index row: pages, base64 lines, pages holding them, base64 headers, kind */
export const brief = r => [r.pages, r.b64, r.bp?.length ?? 0, r.enc?.length ?? 0, r.kind ?? ''];
