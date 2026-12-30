// site-read.mjs — a page read exactly as the site (Recto) reads it.
//
// The site is not this repo's certified read: its page comes from a canvas,
// through BlindOCR.whitenColored; its fonts are looked up in the whole library
// (engine/readlookup.js, OCRReadLookup.readPageAuto); and a line may be read at
// a tolerance, which it says itself (`tol`). The bulk runner (bulk.mjs read
// --reader site) and the gate (gate.mjs) both read through this file, so what
// they judge is what a visitor sees.
//
//   node tools/site-read.mjs --pdf X.pdf [--pages 1,3] [--json out.json] [--sample-ms N]
//   node tools/site-read.mjs --raster page.gray.gz …
//
// Prints one row per line of text: page, baseline, how it was read, the text.
//   =    certified: tolerance 0, no □, no ink left over
//   ~1   read whole at that tolerance: read, NOT certified
//   □    open: something on it is not read, or ink is left over
//
// Three things of the site are not here. Before the read: it leaves a page out
// that is no document (Recto's page-kind.js, a photograph). After it: its
// spaces (a rule of its own; the text here is read-core.mjs's, so that it can be
// held against every other read of this repo), and which dark boxes it keeps as
// redactions (box-rules.js).
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import * as mupdf from 'mupdf';
import { readBundle } from './glyph-bundle.mjs';
import { loadIndex } from './lookup-index.mjs';
import { pageRecord } from './rasterize-mupdf.mjs';
import { pageResult } from './read-core.mjs';

const require = createRequire(import.meta.url);
const Blind = require('../engine/blindocr.js'), Library = require('../engine/library.js'), Reader = require('../engine/readlookup.js');

/** the library the site opens (glyphs/library.glz), out of the two files it is packed from */
export function openLibrary() {
  const bundle = readBundle(), index = loadIndex({ bundle });
  if (!index) throw new Error('the lookup index is missing: node tools/lookup-index.mjs');
  return Library.make(bundle, index);
}

/** a page record (rasterize-mupdf.mjs) as the site's canvas gives it: RGBA, the gray its mean (engine/core.js gray), then the colour law */
export function sitePage({ mode, w, h, body }) {
  if (mode !== 1 && mode !== 4) throw new Error(`a page record of mode ${mode} has not the page's own colours: rasterize it again`);
  const n = w * h, rgba = new Uint8ClampedArray(4 * n), gray = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const r = mode === 1 ? body[i] : body[3 * i], g = mode === 1 ? r : body[3 * i + 1], b = mode === 1 ? r : body[3 * i + 2];
    rgba[4 * i] = r; rgba[4 * i + 1] = g; rgba[4 * i + 2] = b; rgba[4 * i + 3] = 255;
    gray[i] = (r + g + b) / 3;
  }
  return Blind.whitenColored({ w, h, gray }, rgba);
}

/** a cached record (raster-cache.mjs), for a page of which only the raster is left */
export function cachedRecord(path) {
  const raw = gunzipSync(readFileSync(path)), hdr = new Uint32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + 16));
  if (hdr[0] !== 0x31595247) throw new Error(`bad GRY1 magic: ${path}`);
  return { mode: hdr[1], w: hdr[2], h: hdr[3], body: raw.subarray(16) };
}

/** page: sitePage's → { lines, objects, pass: "tol|palette|union" }, every line with its own `tol`; opts: readPageAuto's */
export async function readSitePage(page, library, opts = {}) {
  const { res, pass } = await Reader.readPageAuto(page, library, opts);
  return { lines: res.lines, objects: res.objects, pass: `${pass.tol}|${pass.quant ? 1 : 0}|${pass.union ? 1 : 0}` };
}

/** certified is what is exact and whole; the words of the transcript for the rest */
export const markOf = L => (L.fails || L.residual || L.baseline === undefined ? '□' : L.tol ? `~${L.tol}` : '=');

async function main(argv) {
  const o = { pages: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i], next = () => argv[++i];
    if (a === '--pdf') o.pdf = resolve(next());
    else if (a === '--raster') o.raster = resolve(next());
    else if (a === '--pages') o.pages = new Set(next().split(',').map(Number));
    else if (a === '--json') o.json = resolve(next());
    else if (a === '--sample-ms') o.sampleMs = +next();
    else { console.error(`unknown arg ${a}`); process.exit(2); }
  }
  if (!o.pdf === !o.raster) { console.error('need --pdf or --raster'); process.exit(2); }
  const library = openLibrary(), carry = {}, pages = [], t0 = Date.now();
  const doc = o.pdf && mupdf.PDFDocument.openDocument(readFileSync(o.pdf), 'application/pdf');
  for (let pno = o.pdf ? 1 : 0; pno <= (doc ? doc.countPages() : 0); pno++) {
    if (o.pages && !o.pages.has(pno)) continue;
    const rec = doc ? pageRecord(doc, pno) : cachedRecord(o.raster);
    if (!rec) { pages.push({ pno, vector: true }); continue; }
    const { lines, objects, pass } = await readSitePage(sitePage(rec), library, { carry, ...(o.sampleMs ? { sampleMs: o.sampleMs } : {}) });
    const json = { ...pageResult(pno, lines, objects).json, pass };
    pages.push(json);
    if (!o.json) for (const L of json.lines) if (!L.fragOnly) console.log(`p${pno} y${L.baseline ?? L.top}\t${markOf(L)}\t${L.text}`);
    process.stderr.write(`\r  page ${pno}`);
  }
  doc?.destroy?.();
  const all = pages.flatMap(P => P.lines ?? []).filter(L => !L.fragOnly).map(markOf), n = f => all.filter(f).length;
  console.log(`${n(m => m === '=')} lines certified, ${n(m => m[0] === '~')} at a tolerance, ${n(m => m === '□')} open, ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  if (o.json) writeFileSync(o.json, JSON.stringify({ pages }));
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2)).catch(e => { console.error(e); process.exit(1); });
