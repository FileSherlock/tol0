// pages.mjs — the pages the lookup is measured on, and how a page of any of
// them is loaded. One list, so that the v1 baseline, the tests and the
// comparison report all speak of the same pages.
//
// `pool` names the certified family pool (tools/glyph-registry.mjs POOLS) that
// is known to read the page; a page without one is held to the all-sets read
// alone. `quant: true` is the page-histogram palette the gate reads `email` with.
// A page whose document or raster is not on this machine is SKIPPED BY NAME.
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { gunzipSync } from 'node:zlib';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { corpusPdf } from '../pdfs.mjs';
import { cacheDirFor, pageFile } from '../raster-cache.mjs';
import { cacheDoc } from '../rasterize-mupdf.mjs';
import { paletteLUTs, readGray } from '../read-core.mjs';

const B = createRequire(import.meta.url)('../../engine/blindocr.js');
const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const doc = (name, pdf, pages, pool) => pages.map(p => ({ id: `${name} p${p}`, pdf, page: p, pool }));

export const PAGES = [
  // the eight pages of the prototype's measurements
  ...doc('EFTA00751637', 'nimbus791/EFTA00751637.pdf', [1], 'nimbus791'),
  ...doc('v3', 'v3.pdf', [2], 'corpus'),
  ...doc('courier_1', 'courier_1.pdf', [1], 'courierDoc'),
  ...doc('courier_2', 'courier_2.pdf', [1], 'courierDoc'),
  ...doc('email', 'email.pdf', [1]),
  ...doc('nimbusrom', 'nimbusrom.pdf', [3], 'nimbusrom'),
  ...doc('big', 'big.pdf', [5], 'corpus'),
  ...doc('EFTA00038617', 'calibri/EFTA00038617.pdf', [1], 'calibri'),
  // pages the prototypes never saw
  ...doc('v3', 'v3.pdf', [20], 'corpus'),
  ...doc('email', 'email.pdf', [2]),
  ...doc('courier_1', 'courier_1.pdf', [2, 12], 'courierDoc'),
  ...doc('courier_2', 'courier_2.pdf', [2, 40], 'courierDoc'),
  ...doc('nimbusrom', 'nimbusrom.pdf', [1, 5, 8], 'nimbusrom'),
  ...doc('big', 'big.pdf', [1, 200], 'corpus'),
  ...doc('EFTA01649149', 'calibri/EFTA01649149.pdf', [1], 'calibri'),
  ...doc('EFTA00173953', 'EFTA00173953.pdf', [1, 5, 24], 'nimbusrom942'),
  ...doc('EFTA00754474', 'nimbus791/EFTA00754474.pdf', [2], 'nimbus791'),
  ...doc('EFTA00756980', 'nimbus791/EFTA00756980.pdf', [1], 'nimbus791'),
  { id: 'report', raster: 'fixtures/rasters/report.gray.gz', pool: 'linear' },
  ...['email', 'memo', 'shapes'].map(n => ({ id: `synth_${n}`, synth: `synth/out/${n}.pdf`, page: 1, answer: `synth/out/${n}.answer.json` })),
];

const luts = new Map();
const rasterOf = p => (p.raster ? join(REPO, p.raster) : join(cacheDirFor(pdfOf(p)).dir, pageFile(p.page)));
/** the PDF of a page, or null for a bare raster */
export const pdfOf = p => (p.synth ? join(REPO, p.synth) : p.pdf ? corpusPdf(p.pdf) : null);

/** why this page cannot be read here, or null */
export function missing(p) {
  if (p.raster) return existsSync(join(REPO, p.raster)) ? null : `${p.raster} absent`;
  const pdf = pdfOf(p);
  if (!existsSync(pdf)) return `${p.synth ?? `fixtures/corpus/${p.pdf}`} absent`;
  if (p.synth) return null;
  return existsSync(join(cacheDirFor(pdf).dir, pageFile(p.page))) ? null : `page ${p.page} not rasterized (node tools/rasterize-mupdf.mjs --pdf …)`;
}

/** {page, quant}: a FRESH page object every time (the engine memoizes on it) and its /Indexed palette map, or null */
export async function openPage(p) {
  const pdf = pdfOf(p);
  if (p.synth) cacheDoc(pdf);
  if (pdf && !luts.has(pdf)) luts.set(pdf, await paletteLUTs(pdf));
  return { page: readGray(rasterOf(p), () => {}), quant: (pdf && luts.get(pdf).get(p.page)) ?? null };
}

/** the same page as the browser app builds it: from the colours on screen, no PDF palette at hand */
export function openAppPage(p) {
  if (p.synth) cacheDoc(pdfOf(p));
  const raw = gunzipSync(readFileSync(rasterOf(p))), [, mode, w, h] = new Uint32Array(raw.buffer, raw.byteOffset, 4);
  const body = raw.subarray(16), n = w * h;
  if (mode === 1) return { w, h, gray: Float32Array.from(body.subarray(0, n)) };
  if (mode !== 4) return null;
  const rgba = new Uint8Array(n * 4), gray = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const r = body[3 * i], g = body[3 * i + 1], b = body[3 * i + 2];
    rgba[4 * i] = r; rgba[4 * i + 1] = g; rgba[4 * i + 2] = b; rgba[4 * i + 3] = 255;
    gray[i] = (r + g + b) / 3;
  }
  return B.whitenColored({ w, h, gray }, rgba);
}
