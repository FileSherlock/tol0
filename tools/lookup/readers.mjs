// readers.mjs — the v1 readers a lookup read is held against, each as it runs
// today. Every one opens the page anew and returns { lines, ms, sets, pass? }.
//   all    every set on this machine, one by one, tolerance 0, the page's own
//          palette: the unrestricted reader
//   pool   the certified family pool that is known to read the page
//   app    the automatic reader as the browser app runs it (app roster, full ladder)
//   bulk   the automatic reader as the bulk runner runs it (bulk roster, byte-exact rungs)
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Engine from '../../engine/ocr-engine.js';
import { APP_ROSTER, BULK_ROSTER, POOLS, SETS } from '../glyph-registry.mjs';
import { readBundle } from '../glyph-bundle.mjs';
import { loadSet, loadSets } from '../read-core.mjs';
import { openAppPage, openPage } from './pages.mjs';

const B = createRequire(import.meta.url)('../../engine/blindocr.js');
const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

/** the registry's sets that this machine's bundle holds, in registry order */
export const rosterHere = () => { const have = readBundle().dir; return SETS.map(([n]) => n).filter(n => have.has(n)); };

const loaded = new Map();
export const setOf = n => { if (!loaded.has(n)) loaded.set(n, loadSet(n)); return loaded.get(n); };
const here = names => { const have = readBundle().dir; return names.filter(n => have.has(n)).map(setOf); };

// tolerance-0 rungs of the bulk runner's ladder (tools/bulk/job-read.mjs)
export const exactRungs = lut => (lut ? [{ tol: 0 }, { tol: 0, quant: lut }, { tol: 0, union: true }, { tol: 0, quant: lut, union: true }]
  : [{ tol: 0 }, { tol: 0, union: true }]);

export const timed = async f => { const t = performance.now(); const r = await f(); return { ...r, ms: performance.now() - t }; };

export async function readAll(p) {
  const { page, quant } = await openPage(p), sets = rosterHere().map(setOf);
  return { ...await timed(() => Engine.readPage(page, sets, { tol: 0, quant })), sets: sets.length };
}

/** the pool a page is known to be read by: { name, glyphs, tol } or null */
export function certified(p) {
  if (p.answer) {
    const { read } = JSON.parse(readFileSync(join(REPO, p.answer), 'utf8'));
    return read.pool ? { name: read.pool, tol: 0, ...POOLS[read.pool] } : { name: read.glyphs, glyphs: read.glyphs, tol: read.tol ?? 0 };
  }
  return p.pool ? { name: p.pool, tol: 0, ...POOLS[p.pool] } : null;
}

export async function readCertified(p) {
  const pool = certified(p);
  if (!pool) return null;
  const have = readBundle().dir, lacks = pool.glyphs.split(/[,+]/).filter(n => !have.has(n));
  if (lacks.length) return { skipped: `pool ${pool.name} lacks ${lacks.join(', ')}` };
  const { page, quant } = await openPage(p), sets = loadSets(pool.glyphs.split(','));
  return { ...await timed(() => Engine.readPage(page, sets, { tol: pool.tol, quant })), sets: sets.length, pool: pool.name, tol: pool.tol };
}

const auto = async (page, names, opts) => {
  const sets = here(names);
  const r = await timed(async () => { const { res, pass } = await B.readPageAuto(page, sets, opts); return { ...res, pass }; });
  return { ...r, sets: sets.length, pass: `tol ${r.pass.tol}${r.pass.quant ? ', palette' : ''}${r.pass.union ? ', mixed fonts' : ''}` };
};
export const readApp = async p => { const page = openAppPage(p); return page ? auto(page, APP_ROSTER) : { skipped: 'raster holds no colours for the app reader' }; };
export const readBulk = async p => { const { page, quant } = await openPage(p); return auto(page, BULK_ROSTER, { passes: exactRungs(quant) }); };

export const V1 = { all: readAll, pool: readCertified, app: readApp, bulk: readBulk };
