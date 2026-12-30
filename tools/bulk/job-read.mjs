// Read several documents per worker. Share the decoding and recognition
// steps in ../read-core.mjs with blind-read.mjs. Load glyph sets once and
// pass each pageRecord directly to pageFromRecord. On this corpus the
// raster cache would take 60 GB to save about 8 ms per page.
//
// config.ladder selects readPageAuto. Try plain text, the PDF's /Indexed
// palette, same-size font combinations and both together. Skip palette
// steps if the page has none. Stop at the first complete read and try that
// step first on the next page. 'tol0' requires exact matches. 'all' can
// also try ±1, ±2 and ±10. See p[i].pass ("tol|palette|union").
//
// config.reader = 'site' uses the site canvas and the entire font library
// (../site-read.mjs). It retries unresolved lines with a tolerance. Pool,
// ladder and palette options do not apply. Check each line's tol, quant
// and union. The page's pass describes the weakest result on that page.
// A page over the site budget has { budget: true, lines: [] }.
//
// item.skip maps page numbers to inventory classes. Preserve each skipped
// page as { pno, skipped: class } so the report can account for it.
//
// For the ladder, check config.pageBudgetS between bands. Use CPU time so
// other jobs on the machine cannot shorten a read. On timeout set budget
// to true and keep the best completed step, if any.
// config: { reader, glyphs: [set | a+b union, …], ladder, pageBudgetS, tol, quant, palette, shadow, matchcols, union }
// One record per document:
//   { name, sha, pages, tot: { lines, clean, strict, tolerant?, unread, glyphs, fails, frags, colour, unproven },
//     p: [ slim pages — tools/bulk/slim.mjs expandPage gives blind-read's JSON back;
//          { pno, vector: true } where a page has no embedded image ] }
// clean = lines read with no unexplained cluster (□), as every bulk run has counted;
// strict = those of them that leave no unexplained ink either, the engine's own
// `clean` and the only ones that are certified; unread = bands no set read.
// By the site's reader strict counts exact lines only, and tolerant those that
// are whole at ±1 or ±2.
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import * as mupdf from 'mupdf';
import Engine from '../../engine/ocr-engine.js';
import { pageRecord } from '../rasterize-mupdf.mjs';
import { loadSets, pageFromRecord, pageResult, paletteLUTs } from '../read-core.mjs';
import { openLibrary, readSitePage, sitePage } from '../site-read.mjs';
import { slimPage } from './slim.mjs';
import { createRequire } from 'node:module';
const B = createRequire(import.meta.url)('../../engine/blindocr.js');

const passKey = p => `${p.tol}|${p.quant ? 1 : 0}|${p.union ? 1 : 0}`;
const rungs = (ladder, lut) => {
  const exact = lut ? [{ tol: 0 }, { tol: 0, quant: lut }, { tol: 0, union: true }, { tol: 0, quant: lut, union: true }]
    : [{ tol: 0 }, { tol: 0, union: true }];
  return ladder === 'all' ? [...exact, { tol: 1 }, { tol: 2 }, { tol: 2, union: true }, { tol: 10 }] : exact;
};

/** see job-inventory.mjs: a spent wasm heap fails every later document too */
export const poisoned = e => /malloc|calloc|realloc|out of memory|memory access out of bounds|table index is out of bounds|unreachable/i.test(String(e?.message || e));

export const init = config => (config.reader === 'site' ? { library: openLibrary() } : { sets: loadSets(config.glyphs, { matchcols: config.matchcols, union: config.union }) });

export async function run(item, config, { sets, library }) {
  const bytes = readFileSync(item.path);
  const doc = mupdf.PDFDocument.openDocument(bytes, 'application/pdf');
  try { return await read(item, config, sets ?? library, bytes, doc); } finally { doc.destroy?.(); }
}

const cpu = () => { const u = process.cpuUsage(); return (u.user + u.system) / 1000; };

async function read(item, config, sets, bytes, doc) {
  const pages = doc.countPages();
  const palLuts = config.palette || config.ladder ? await paletteLUTs(item.path) : null;
  const docCarry = {};                                // the ladder scopes its hints per rung inside this
  let lastPass = null;
  const carry = { last: null, picks: new Map() };     // cross-page layout hints, per document
  const tot = { lines: 0, clean: 0, strict: 0, unread: 0, glyphs: 0, fails: 0, frags: 0, colour: 0, unproven: 0, ...(config.reader === 'site' ? { tolerant: 0 } : {}) };
  const p = [], pms = [];                              // pms: CPU ms per page of `p`, in order (the speed work reads it; null = not read)
  for (let pno = 1; pno <= pages; pno++) {
    if (item.skip?.[pno]) { p.push({ pno, skipped: item.skip[pno] }); pms.push(null); continue; }
    const rec = pageRecord(doc, pno);
    if (!rec) { p.push({ pno, vector: true }); pms.push(null); continue; }
    // (the same clock for both readers: it starts once the page is prepared)
    const site = config.reader === 'site', page = site ? sitePage(rec) : pageFromRecord(rec.mode, rec.w, rec.h, rec.body, () => {});
    if (!page) continue;
    const tPage = process.cpuUsage();
    const pageMs = () => { const u = process.cpuUsage(tPage); return Math.round((u.user + u.system) / 1000); };
    let lines, objects, pass = null, overBudget = false;
    if (site) {
      const BUDGET = Symbol('over its time'), deadline = config.pageBudgetS ? cpu() + config.pageBudgetS * 1000 : Infinity;
      try {
        ({ lines, objects, pass } = await readSitePage(page, sets, { carry: docCarry, progress() { if (cpu() > deadline) throw BUDGET; } }));
      } catch (e) {
        if (e !== BUDGET) throw e;
        p.push({ pno, budget: true, lines: [] }); pms.push(pageMs()); continue;
      }
    } else if (config.ladder) {
      const lut = palLuts?.get(pno), passes = rungs(config.ladder, lut);
      // A page of which the unpooled exact rungs read NOT ONE glyph — plain,
      // and palette where the page has one — is nobody's yet: the mixed-font
      // rungs pool the very same sets and cannot pin a band none of them
      // pins. They are a third of the pages and cost three reads each for
      // nothing, so the ladder is left there (tol0 only: the tolerant rungs
      // of 'all' are exactly for such pages).
      const ran = new Map();
      const NOBODY = Symbol('nobody reads this page'), BUDGET = Symbol('over its time');
      const deadline = config.pageBudgetS ? cpu() + config.pageBudgetS * 1000 : Infinity;
      let got;
      try {
        got = await B.readPageAuto(page, sets, { passes, carry: docCarry, passHint: lastPass && passes.find(p => passKey(p) === lastPass),
          progress() { if (cpu() > deadline) throw BUDGET; },
          onPass(p, r) {
            ran.set(passKey(p), { p, r, glyphs: r.lines.reduce((n, L) => n + L.glyphs.length, 0),
              fails: B.unreadIn(r.lines) });
            if (config.ladder === 'tol0' && ran.has('0|0|0') && (!lut || ran.has('0|1|0')) && [...ran.values()].every(x => !x.glyphs)) throw NOBODY;
          } });
      } catch (e) {
        if (e !== NOBODY && e !== BUDGET) throw e;
        overBudget = e === BUDGET;
        // the best rung that FINISHED (most ink explained, earliest on a tie), if any did
        const best = [...ran.values()].sort((x, y) => (y.glyphs - y.fails) - (x.glyphs - x.fails))[0];
        if (!best) { p.push({ pno, budget: true, lines: [] }); pms.push(pageMs()); continue; }
        got = { res: best.r, pass: best.p };
      }
      ({ lines, objects } = got.res); pass = passKey(got.pass);
      if (lines.some(L => L.glyphs?.length)) lastPass = pass;       // only a rung that read something is a hint worth passing on
    } else
      ({ lines, objects } = await Engine.readPage(page, sets,
        { tol: config.tol ?? 0, quant: (config.palette && palLuts?.get(pno)) || config.quant, shadow: config.shadow, carry }));
    const r = pageResult(pno, lines, objects);
    if (pass) r.json.pass = pass;
    if (overBudget) r.json.budget = true;
    pms.push(pageMs());
    for (const k of ['lines', 'glyphs', 'fails', 'frags', 'colour', 'unproven']) tot[k] += r.tot[k];
    for (const L of r.json.lines) { if (L.unread) tot.unread++; else if (L.baseline !== undefined && !L.fails) { tot.clean++; if (!L.residual) tot[L.tol ? 'tolerant' : 'strict']++; } }
    p.push(slimPage(r.json));
  }
  return { name: item.name, sha: createHash('sha256').update(bytes).digest('hex').slice(0, 16), pages, tot, p, pms };
}

/** the index row: pages, lines, clean lines, unread bands, glyphs, unexplained clusters */
export const brief = r => [r.pages, r.tot.lines, r.tot.clean, r.tot.unread, r.tot.glyphs, r.tot.fails];
