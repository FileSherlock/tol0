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
// 30–45 %. Lines count only in a RUN: three or more consecutive base64 lines
// on a page (blank lines neutral), most of them one length (±2) — an
// attachment body is wrapped at a fixed width, a stray hash or key is not.
// Measured on 3,000 fairly drawn documents before this rule: 13 flagged, 8 of
// them XML, paths and link lists.
//
// One record per document; most have no base64, and their record is three
// fields:
//   { name, pages, b64: base64 lines in the whole document,
//     bp: [[page, base64 lines], …] pages holding any,
//     enc: [page, …] pages with a "Content-Transfer-Encoding: base64" header,
//     att: [[page, 'type' | 'name=…'], …] the MIME headers that name a part
//          (Content-Type values and file names, ≤ 40),
//     fonts: the text layer's BaseFonts (the OCR layer's, not the image face) }
import { readFileSync } from 'node:fs';
import * as mupdf from 'mupdf';
import { poisoned } from './job-inventory.mjs';

export { poisoned };

const ALPHA = /[A-Za-z0-9+/=]/;
const cls = c => (c >= 'A' && c <= 'Z' ? 0 : c >= 'a' && c <= 'z' ? 1 : 2);

/** a line of the text layer is a base64 body line: its length, else 0 */
export function isB64Line(line) {
  const s = line.replace(/^[\s>]+/, '');
  if (s.length < 40) return false;
  const spaces = (s.match(/\s/g) || []).length;
  if (spaces > 3) return false;                                  // prose
  const t = s.replace(/\s+/g, '');
  if (t.length < 40) return false;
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

/** of a page's lines, how many are in base64 runs (see the header) */
export function b64Lines(lines) {
  let n = 0, run = [];
  const flush = () => {
    if (run.length >= 3) {
      const near = L => run.filter(l => Math.abs(l - L) <= 2).length;
      if (Math.max(...run.map(near)) * 2 >= run.length) n += run.length;
    }
    run = [];
  };
  for (const line of lines) {
    if (!line.trim()) continue;
    const L = isB64Line(line);
    if (L) run.push(L); else flush();
  }
  flush();
  return n;
}

const ENC = /content-transfer-encod\w*\s*:?\s*ba\s*s\s*e\s*6\s*4/i;
const TYPE = /content-type\s*:\s*([a-z]+\s*\/\s*[\w.+-]+)/i;
const NAME = /\b(?:file)?name\*?\s*=\s*"?([^";]{1,120})/i;

export function run(item) {
  const bytes = readFileSync(item.path);
  const doc = mupdf.PDFDocument.openDocument(bytes, 'application/pdf');
  try { return scan(item, doc); } finally { doc.destroy?.(); }
}

function scan(item, doc) {
  const pages = doc.countPages();
  const fonts = new Set(), bp = [], enc = [], att = [];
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
      const n = b64Lines(lines);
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
  return { name: item.name, pages, b64, bp, enc, att, fonts: [...fonts] };
}

/** the index row: pages, base64 lines, pages holding them, base64 headers */
export const brief = r => [r.pages, r.b64, r.bp?.length ?? 0, r.enc?.length ?? 0];
