// Cache the largest embedded page image using MuPDF Image.toPixmap.
// Rendering the page again could change the pixels used for certification.
// Report pages with no image as vector and leave them uncached.
//
//   node tools/rasterize-mupdf.mjs --pdf x.pdf   # add --force to replace
//   cacheDoc(pdfPath, opts) → { key, numPages, written, cached, vector }
//
// Store page-NNNN.gray.gz and meta.json in fixtures/raster-cache/<sha256[:16]>/.
// Use mode 1 for gray and mode 4 for RGB so the reader can recover coloured
// ink (LAWS §9). Modes 2 and 3 remain readable for older caches.
// See raster-cache.mjs for the format and fixtures/gate-ref/README.md
// for the comparison with the earlier Chrome caches.
import * as mupdf from 'mupdf';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { join, resolve, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cacheDirFor, pageFile } from './raster-cache.mjs';

// largest embedded image on the page — the producer's page raster
export function pageImageRef(page) {
  const xo = page.getObject()?.get('Resources')?.get('XObject');
  let best = null, bestPx = -1;
  xo?.forEach?.(val => {
    try {
      const im = val.isIndirect?.() ? val.resolve() : val;
      if (im.get('Subtype')?.asName?.() !== 'Image') return;
      const px = (im.get('Width')?.asNumber?.() ?? 0) * (im.get('Height')?.asNumber?.() ?? 0);
      if (px > bestPx) { bestPx = px; best = val; }
    } catch {}
  });
  return best;
}

function encode(mode, w, h, body) {
  const hdr = Buffer.alloc(16);
  hdr.writeUInt32LE(0x31595247, 0);          // 'GRY1'
  hdr.writeUInt32LE(mode, 4);
  hdr.writeUInt32LE(w, 8);
  hdr.writeUInt32LE(h, 12);
  return gzipSync(Buffer.concat([hdr, body]));
}

/** One page as the record it is cached as, before the gzip: {mode, w, h, body}
 *  (mode 1 = u8 gray, mode 4 = u8 R,G,B — see the header), or null for a page
 *  with no embedded image. cacheDoc writes it; the bulk runner (tools/bulk/)
 *  hands it straight to the reader, so a bulk read sees the cached bytes
 *  without the cache. */
export function pageRecord(doc, pno) {
  const page = doc.loadPage(pno - 1);
  const ref = pageImageRef(page);
  if (!ref) { page.destroy?.(); return null; }
  // mupdf's objects live in the wasm heap and are only collected when JS's GC
  // gets round to their wrappers — which, in a worker that decodes a million
  // pages and allocates almost nothing on the JS side, is never soon enough
  // (2026-09: the heap filled and every later document failed with "malloc
  // failed"). Everything made here is destroyed here.
  const img = doc.loadImage(ref);
  let pix = null, rec;
  try {
  pix = img.toPixmap();
  const w = pix.getWidth(), h = pix.getHeight(), n = pix.getNumberOfComponents();
  const px = pix.getPixels();
  if (n === 1) {
    rec = { mode: 1, w, h, body: Buffer.from(Buffer.from(px.buffer ?? px, px.byteOffset ?? 0, w * h)) };
  } else {
    // Multi-component: keep the CHANNELS. The reader reads coloured text as
    // coverage through its pen and needs R, G, B per pixel to recover it
    // (LAWS §9); the retired mode 3 carried only sum + spread, enough to
    // whiten colour but not to read it. Emit mode 1 when every pixel really
    // is neutral, so an all-gray RGB page keeps the compact form.
    const rgb = Buffer.alloc(w * h * 3);
    let anySpread = false;
    for (let i = 0; i < w * h; i++) {
      const r = px[i * n], g = px[i * n + 1], b = px[i * n + 2];
      rgb[i * 3] = r; rgb[i * 3 + 1] = g; rgb[i * 3 + 2] = b;
      if (r !== g || g !== b) anySpread = true;
    }
    if (anySpread) rec = { mode: 4, w, h, body: rgb };
    else {
      const gray = Buffer.alloc(w * h);
      for (let i = 0; i < w * h; i++) gray[i] = px[i * n];
      rec = { mode: 1, w, h, body: gray };
    }
  }
  } finally { pix?.destroy?.(); img.destroy?.(); page.destroy?.(); }
  return rec;
}

/** Cache every embedded-image page of pdfPath; identical bytes to the CLI. */
export function cacheDoc(pdfPath, { force = false, quiet = true } = {}) {
  const bytes = readFileSync(pdfPath);
  const { sha, key, dir } = cacheDirFor(pdfPath);
  mkdirSync(dir, { recursive: true });
  const pagePath = pno => join(dir, pageFile(pno));

  const doc = mupdf.PDFDocument.openDocument(bytes, 'application/pdf');
  const numPages = doc.countPages();

  let written = 0, cached = 0, vector = 0;
  for (let pno = 1; pno <= numPages; pno++) {
    if (!force && existsSync(pagePath(pno))) { cached++; continue; }
    const rec = pageRecord(doc, pno);
    if (!rec) { vector++; continue; }
    const buf = encode(rec.mode, rec.w, rec.h, rec.body);
    writeFileSync(pagePath(pno), buf);
    written++;
    if (!quiet && written % 25 === 0) process.stderr.write(`\r  ${written} pages written…   `);
  }
  if (!quiet && written >= 25) process.stderr.write('\n');
  doc.destroy?.();

  writeFileSync(join(dir, 'meta.json'), JSON.stringify({
    pdf: basename(pdfPath), sha256: sha, numPages,
    format: 'gzip(GRY1 mode 1 u8 gray | mode 4 u8 R,G,B) — written by rasterize-mupdf.mjs (embedded-image decode; see tools/raster-cache.mjs)',
  }, null, 2));
  return { key, numPages, written, cached, vector };
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const args = process.argv.slice(2);
  const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
  const PDF = opt('pdf', null);
  if (!PDF) { console.error('usage: node tools/rasterize-mupdf.mjs --pdf <file.pdf> [--force] [--quiet]'); process.exit(2); }
  const r = cacheDoc(PDF, { force: args.includes('--force'), quiet: args.includes('--quiet') });
  console.log(`${r.key}: ${r.written} rasterized, ${r.cached} already cached` +
    (r.vector ? `, ${r.vector} VECTOR pages skipped (no embedded image to decode)` : ''));
}
