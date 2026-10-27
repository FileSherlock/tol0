// job-pages.mjs — the certified read of a few pages of one document, for the
// base64 pipeline (tools/b64/read.mjs forks it through tools/bulk/pool.mjs).
//
// The bulk read job takes a document at a time, which is right for a corpus
// of one-page e-mails and wrong for an attachment printed over 2,427 pages:
// one worker would read it for an hour while the others sit idle. Here an
// item is a CHUNK of pages, read from the raster cache (rasterize-mupdf
// cacheDoc, filled once by the front end) — no worker opens the PDF, which
// for a 468 MB file would cost every worker ~600 MB of wasm heap.
//
// The read is the reader's own: read-core's sets, page decoding and
// pageResult rows, Engine.readPage with the pool's tol and palette — the
// result of a page is byte-for-byte what blind-read --json writes, kept slim
// (tools/bulk/slim.mjs). Sets are loaded once per worker per spec.
//
// item:   { name, id, dir (the raster cache dir), pdf, pages: [pno, …],
//           spec: { glyphs: [set | a+b, …], tol, palette } }
// result: { name, id, spec, p: [ slim page | { pno, missing: true } ], pms }
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import Engine from '../../engine/ocr-engine.js';
import { pageFile } from '../raster-cache.mjs';
import { loadSets, pageResult, paletteLUTs, readGray } from '../read-core.mjs';
import { slimPage } from '../bulk/slim.mjs';

export const poisoned = e => /malloc|calloc|realloc|out of memory|memory access out of bounds|table index is out of bounds|unreachable/i.test(String(e?.message || e));

export const init = () => ({ sets: new Map(), luts: new Map() });

export async function run(item, config, state) {
  const key = item.spec.glyphs.join(',');
  if (!state.sets.has(key)) state.sets.set(key, loadSets(item.spec.glyphs));
  const sets = state.sets.get(key);
  let luts = null;
  if (item.spec.palette) {
    if (!state.luts.has(item.id)) state.luts.set(item.id, await paletteLUTs(item.pdf));
    luts = state.luts.get(item.id);
  }
  const p = [], pms = [];
  for (const pno of item.pages) {
    const f = join(item.dir, pageFile(pno));
    if (!existsSync(f)) { p.push({ pno, missing: true }); pms.push(null); continue; }   // a vector page: nothing to read
    const page = readGray(f, () => {});
    if (!page) { p.push({ pno, blank: true }); pms.push(0); continue; }
    const t = process.cpuUsage();
    const { lines, objects } = await Engine.readPage(page, sets, { tol: item.spec.tol ?? 0, quant: luts?.get(pno) || undefined });
    const r = pageResult(pno, lines, objects);
    const u = process.cpuUsage(t);
    pms.push(Math.round((u.user + u.system) / 1000));
    p.push(slimPage(r.json));
  }
  return { name: item.name, id: item.id, spec: item.spec, p, pms };
}

/** the index row: pages, lines, glyphs, unexplained clusters, unread bands */
export const brief = r => {
  let lines = 0, glyphs = 0, fails = 0, unread = 0;
  for (const P of r.p) for (const L of P.lines ?? []) {
    if (L.unread) { unread++; continue; }
    if (L.fragOnly) continue;
    lines++; glyphs += L.g ? Array.from(L.g).length : L.glyphs?.length ?? 0; fails += L.fails ?? 0;
  }
  return [r.p.length, lines, glyphs, fails, unread];
};
