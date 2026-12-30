// Read one cached PDF or page raster. read-core.mjs handles decoding,
// sets and output rows. ocr-engine.js finds bands, estimates baselines
// and spaces and compares glyphs with the ink.
//
//   node tools/rasterize-mupdf.mjs --pdf X.pdf
//   node tools/blind-read.mjs --pdf X.pdf --all --pool nimbusrom
//   node tools/blind-read.mjs --pdf X.pdf --page 2 --truth X.txt --json page.json
//   node tools/blind-read.mjs --raster <page.gray.gz> --glyphs times16,arial16
//
// --pdf uses the cached embedded image so rendering cannot change the
// original pixels. --pool loads a family recipe from glyph-registry.mjs.
// Later flags override it. --truth checks results after recognition.
// For RGB pages Engine.colourInk recovers coverage (LAWS §9). The summary
// counts unread coloured clusters separately.
//
// --shadow permits matches with no open ink (LAWS §8). These were wrong
// more often than right on real bars. The third glyph field counts
// covered pixels. barEvidence records visible pixels and the unproven
// flag by zero-based glyph index. The transcript retains the character.
//
// Debug scanLine with BR_DEBUG=1 for failures, BR_LINE=<baseline> for
// matches, BR_PIX=<col> for rejected pixels or BR_PROF=1 for timings.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { POOLS } from './glyph-registry.mjs';
import { readGray, paletteLUTs, loadSets, pageResult } from './read-core.mjs';
import { CACHE_DIR, cacheDirFor, pageFile } from './raster-cache.mjs';
import Engine from '../engine/ocr-engine.js';

// ---------------- args ----------------
const o = { pdf: null, raster: null, page: 1, all: false, truth: null, out: null,
  json: null, glyphs: ['times16'], tol: 0, matchcols: 0 };
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i], next = () => process.argv[++i];
  if (a === '--pdf') o.pdf = resolve(process.cwd(), next());
  else if (a === '--raster') o.raster = resolve(process.cwd(), next());
  else if (a === '--page') o.page = parseInt(next(), 10);
  else if (a === '--all') o.all = true;
  else if (a === '--truth') o.truth = resolve(process.cwd(), next());
  else if (a === '--out') o.out = resolve(process.cwd(), next());
  else if (a === '--json') o.json = resolve(process.cwd(), next());
  else if (a === '--tol') o.tol = parseInt(next(), 10);
  else if (a === '--glyphs') o.glyphs = next().split(',');
  else if (a === '--union') o.union = true;
  else if (a === '--shadow') o.shadow = true;      // shadow-only reads under boxes (LAWS §8; off by default)
  else if (a === '--quant') o.quant = true;
  else if (a === '--palette') o.palette = true;
  else if (a === '--matchcols') o.matchcols = parseInt(next(), 10);
  else if (a === '--pool') {
    const p = POOLS[next()];
    if (!p) { console.error(`unknown pool; have: ${Object.keys(POOLS).join(' ')}`); process.exit(2); }
    o.glyphs = p.glyphs.split(',');
    if (p.tol !== undefined) o.tol = p.tol;
    if (p.palette) o.palette = true;
    if (p.quant) o.quant = true;
  }
  else { console.error(`unknown arg ${a}`); process.exit(2); }
}

// ---------------- raster access ----------------
// (record decoding — every mode, the colour law — lives in read-core.mjs)
function cachePages(pdfPath) {
  const { key, dir } = cacheDirFor(pdfPath);
  if (!existsSync(join(dir, 'meta.json')))
    throw new Error(`${pdfPath} is not rasterized (no ${CACHE_DIR}/${key}/).\n` +
      `  run: node tools/rasterize-mupdf.mjs --pdf ${pdfPath}`);
  const meta = JSON.parse(readFileSync(join(dir, 'meta.json'), 'utf8'));
  return { numPages: meta.numPages, page: pno => readGray(join(dir, pageFile(pno))) };
}

// ---------------- main ----------------
async function main() {
  const sets = loadSets(o.glyphs, { matchcols: o.matchcols, union: o.union });
  const t0 = Date.now();
  let pages;                                        // [{pno, page}]
  if (o.raster) pages = [{ pno: 0, page: readGray(o.raster) }];
  else {
    if (!o.pdf) { console.error('need --pdf or --raster'); process.exit(1); }
    const cache = cachePages(o.pdf);
    const list = o.all ? Array.from({ length: cache.numPages }, (_, i) => i + 1) : [o.page];
    pages = list.map(pno => ({ pno, page: cache.page(pno) }));
  }
  const palLuts = o.palette && o.pdf ? await paletteLUTs(o.pdf) : null;
  if (o.palette && (!palLuts || !palLuts.size)) console.error('  (--palette: no /Indexed palettes found)');
  const truth = o.truth ? readFileSync(o.truth, 'utf8').replace(/\r/g, '').split('\n') : null;
  // letters-only -> first matching truth row (the per-line linear find was
  // O(rows²) — ~20s of big.pdf's gate run was spent HERE, not reading)
  const truthByLetters = truth && new Map();
  if (truth) for (const t of truth) {
    if (!t.trim()) continue;
    const k = t.replace(/ /g, '');
    if (!truthByLetters.has(k)) truthByLetters.set(k, t);
  }

  let totLines = 0, totGlyphs = 0, totFails = 0, totFrags = 0, totColour = 0, totPictures = 0;
  let rowExact = 0, rowDiff = 0, spacedExact = 0;
  const diffs = [];
  const outLines = [];
  const jsonPages = [];
  const carry = { last: null, picks: new Map() };   // cross-page layout hints
  for (const { pno, page } of pages) {
    if (!page) continue;
    const { lines, objects } = await Engine.readPage(page, sets,
      { tol: o.tol, quant: (o.palette && palLuts?.get(pno)) || o.quant, shadow: o.shadow, carry });
    const r = pageResult(pno, lines, objects);
    jsonPages.push(r.json); outLines.push(...r.texts);
    totLines += r.tot.lines; totGlyphs += r.tot.glyphs; totFails += r.tot.fails; totFrags += r.tot.frags; totColour += r.tot.colour; totPictures += r.tot.pictures;
    if (truth) for (const jl of r.json.lines) {
      if (jl.baseline === undefined) continue;
      // row index from baseline is unknown to the reader — compare against
      // the truth row whose letters match (letters-only first, then spaced)
      const letters = jl.text.replace(/ /g, '');
      const hit = truthByLetters.get(letters);
      if (hit !== undefined) { rowExact++; if (hit.trimEnd() === jl.text.trimEnd()) spacedExact++; }
      else { rowDiff++; if (diffs.length < 12) diffs.push({ pno, base: jl.baseline, got: jl.text.slice(0, 70) }); }
    }
    process.stderr.write(`\r  page ${pno}: ${lines.length} bands`);
  }
  process.stderr.write('\n');
  for (const P of jsonPages) for (const L of P.lines) for (const b of L.barEvidence ?? []) {
    if (b.unproven) console.error(`  page ${P.pno} y${L.baseline} x${L.glyphs[b.index][1]} unproven clipped character (${b.visible} open pixel${b.visible === 1 ? '' : 's'})`);
  }
  console.log(`\n${totLines} lines, ${totGlyphs} glyphs, ${totFails} unreadable clusters (□)` +
    (totColour ? ` of which ${totColour} coloured ink` : '') +
    (totFrags ? `, ${totFrags} box fragments` : '') +
    (totPictures ? `, ${totPictures} missing-picture icon${totPictures === 1 ? '' : 's'} masked` : '') +
    `, ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  if (truth) {
    console.log(`vs truth: ${rowExact} rows letter-exact (${spacedExact} also space-exact), ${rowDiff} rows differ`);
    for (const d of diffs) console.log(`  P${d.pno} y${d.base}: ${JSON.stringify(d.got)}`);
  }
  if (o.out) { writeFileSync(o.out, outLines.join('\n') + '\n'); console.log(`wrote ${o.out}`); }
  if (o.json) { writeFileSync(o.json, JSON.stringify({ pages: jsonPages }, null, 1)); console.log(`wrote ${o.json}`); }
}
main().catch(e => { console.error(e); process.exit(1); });
