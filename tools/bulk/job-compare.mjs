// job-compare.mjs — the font lookup (engine/lookup.js) against a finished bulk
// read (`bulk.mjs read --ladder tol0`), page by page. Nothing here is a result
// to keep: the answer is how the two differ, and what each cost. The read is
// made once and compared with as often as the lookup changes.
//
//   v1    the record of that read (item.v1), its CPU time a page included
//   lk    the lookup over the whole index
//   eq    the lookup held to the fonts v1 was given (`without` = the rest), so
//         that a gain of `lk` which `eq` does not have came from MORE FONTS and
//         one that `eq` has came from the LOOKUP
//   parts config.parts: the lookup again with one of its parts switched off
//         (PARTS), counts and time only: what each part is worth
//   all   config.recallS > 0: the bands `lk` left open, on the first such page
//         of a document, read by the plain reader with every font of the index,
//         a few at a time, for at most that many CPU seconds (looked at between
//         them, `cut` where it ended the work). What it reads clean is what the
//         lookup MISSED; what it leaves is a font this library lacks.
//
// Two counts of a read, for v1 and the lookup alike:
//   clean, whole, right     no □ AND no ink left over: the engine's own `clean`,
//                           the only lines that are certified
//   unmarked, unmarkedWhole, rightUnmarked   no □, leftover ink or not: how
//                           read-report.mjs and every older bulk run count
//
// config: { glyphs: what v1 was given, recallS, parts }
// One record per document: { name, pages, right: { v1, lk, eq }, rightUnmarked, p: [ page ] }
//   page = { pno, skipped | vector } | { pno, w, h, v1, lk, eq, dLk, dEq, all? }
//   v1/lk/eq = { lines, clean, unmarked, unread, glyphs, fails, residual, whole, unmarkedWhole, cpu }, lk/eq also
//              { ms, search, levels, fonts, offered, cut, checks, reasons, won }
//   d…       = compare.mjs diff against v1: counts, and the changed lines
// Records hold text of the corpus: they stay in the run directory (bulk-out/,
// not in git); lookup-report.mjs makes counts of them.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import * as mupdf from 'mupdf';
import Engine from '../../engine/ocr-engine.js';
import { poolSetNames, SETS } from '../glyph-registry.mjs';
import { readBundle } from '../glyph-bundle.mjs';
import { pageRecord } from '../rasterize-mupdf.mjs';
import { loadSet, pageFromRecord, pageResult, paletteLUTs } from '../read-core.mjs';
import { diff } from '../lookup/compare.mjs';
import { loadIndex } from '../lookup-index.mjs';
import { expandPage } from './slim.mjs';
import { poisoned } from './job-read.mjs';

const Lookup = createRequire(import.meta.url)('../../engine/lookup.js');
export { poisoned };

export function init(config) {
  const index = loadIndex();
  if (!index) throw new Error('the lookup index is missing or stale: node tools/lookup-index.mjs');
  const have = readBundle().dir, roster = SETS.map(([n]) => n).filter(n => have.has(n)), given = new Set(poolSetNames({ glyphs: config.glyphs.join(',') }));
  // every set is unpacked before the first document: what a page costs is then the page's
  const loaded = new Map(), sets = n => { if (!loaded.has(n)) loaded.set(n, loadSet(n)); return loaded.get(n); };
  roster.forEach(sets);
  return { index, sets, roster, without: roster.filter(n => !given.has(n)), unions: new Map() };
}

const PARTS = {
  'as it is': {},                 // once more, so that all of them run with the same fonts in memory
  'no marks round': { limits: { maxMarks: 0 } },
  'no short bands': { limits: { shortBand: 0 } },
  'no taller window': { rungs: ['one by one', 'pools'] },
  'pools at once': { rungs: ['pools', 'taller window'] },
};

const cpu = () => { const u = process.cpuUsage(); return (u.user + u.system) / 1000; };
/** pageResult's lines as compare.mjs records */
const recordsOf = P => (P.lines ?? []).filter(L => !L.fragOnly).map(L => (L.unread
  ? { unread: true, top: L.top, glyphs: [], fails: 1, text: '' }
  : { baseline: L.baseline, phy: L.phy, font: L.font, text: L.text, fails: L.fails, residual: L.residual ?? 0, clean: !L.fails && !L.residual, glyphs: L.glyphs }));
export function count(recs) {
  const s = { lines: 0, clean: 0, unmarked: 0, unread: 0, glyphs: 0, fails: 0, residual: 0 };
  for (const r of recs) { if (r.unread) { s.unread++; continue; } s.lines++; s.glyphs += r.glyphs.length; s.fails += r.fails; s.residual += r.residual; if (!r.fails) s.unmarked++; if (r.clean) s.clean++; }
  s.whole = s.lines > 0 && s.clean === s.lines && !s.unread;
  s.unmarkedWhole = s.lines > 0 && s.unmarked === s.lines && !s.unread;
  return s;
}
const slimDiff = d => ({ ...d, changes: d.changes.map(({ kind, row, was, now }) => ({ kind, row, was: was && [was.font, was.fails, was.text, was.residual], now: now && [now.font, now.fails, now.text, now.residual] })) });

export async function run(item, config, ctx) {
  const v1 = item.v1, bytes = readFileSync(item.path);
  if (createHash('sha256').update(bytes).digest('hex').slice(0, 16) !== v1.sha) throw new Error('not the file the saved read is of (same name, other bytes)');
  const doc = mupdf.PDFDocument.openDocument(bytes, 'application/pdf');
  try {
    const luts = await paletteLUTs(item.path), p = [];
    let recall = config.recallS > 0;
    for (const [k, P] of v1.p.entries()) {
      if (!P.lines) { p.push(P); continue; }
      const open = () => { const r = pageRecord(doc, P.pno); return pageFromRecord(r.mode, r.w, r.h, r.body, () => {}); };
      const page = open(), quant = luts?.get(P.pno) ?? null, was = recordsOf(expandPage(P));
      const out = { pno: P.pno, w: page.w, h: page.h, v1: { ...count(was), cpu: v1.pms[k], pass: P.pass, ...(P.budget ? { budget: true } : {}) } };
      const look = async (without, more = {}) => {
        const t = cpu(), r = await Lookup.readPage(ctx.index, open(), { quant, sets: ctx.sets, unions: ctx.unions, without, ...more });
        const now = recordsOf(pageResult(P.pno, r.lines, r.objects).json), { report: R } = r, reasons = {};
        for (const g of R.regions) reasons[g.reason] = (reasons[g.reason] ?? 0) + 1;
        return { now, r, s: { ...count(now), cpu: Math.round(cpu() - t), ms: Object.fromEntries(Object.entries(R.ms).map(([a, b]) => [a, Math.round(b * 10) / 10])),
          search: R.search, levels: R.levels, pens: R.pens, refusedUnderBars: R.refusedUnderBars, ambiguousUnderBars: R.ambiguousUnderBars,
          unprovenUnderBars: R.unprovenUnderBars, fonts: R.fonts.map(f => [f.set, f.evidence, f.rows, f.mark ? 1 : 0]), offered: R.offered, cut: R.cut, checks: R.checks, bands: R.bands, bandsRead: R.bandsRead, reasons, won: R.won, passes: R.passes.map(x => [x.kind, x.bands, Math.round(x.ms)]) } };
      };
      const lk = await look([]), eq = await look(ctx.without);
      Object.assign(out, { lk: lk.s, eq: eq.s, dLk: slimDiff(diff(was, lk.now)), dEq: slimDiff(diff(was, eq.now)) });
      if (config.parts) {
        out.parts = {};
        for (const [name, more] of Object.entries(PARTS)) { const x = await look([], more), { changes, ...d } = diff(lk.now, x.now); out.parts[name] = { ...count(x.now), ms: Math.round(x.r.report.ms.total), d, changes: slimDiff({ changes }).changes.slice(0, 8) }; }
      }
      if (recall && lk.r.report.regions.length) { recall = false; out.all = await unrestricted(open(), quant, lk, config, ctx); }
      p.push(out);
    }
    // a document is right as read-report.mjs has it: a whole page, and nothing else on it but empty and blank ones
    const right = {}, rightUnmarked = {};
    for (const [to, whole] of [[right, 'whole'], [rightUnmarked, 'unmarkedWhole']])
      for (const m of ['v1', 'lk', 'eq']) to[m] = p.some(x => x[m]?.[whole]) && p.every(x => (x[m] ? x[m][whole] || !(x[m].lines + x[m].unread) : x.skipped === 'blank'));
    return { name: v1.name, pages: v1.pages, right, rightUnmarked, p };
  } finally { doc.destroy?.(); }
}

const AT_ONCE = 4;
async function unrestricted(page, quant, lk, config, ctx) {
  const d = Engine.detectObjects(page), bands = Engine.findBands(page, d.mask), R = lk.r.report.regions;
  // text rows only: a picture 415 px high kept 127 fonts busy past every limit (EFTA00292261), and holds no line
  const only = bands.filter(([a, b]) => b - a <= 60 && R.some(r => r.top < b && r.bot > a));
  const read = [], t = cpu(), over = () => cpu() - t > config.recallS * 1000;
  let done = 0;
  for (const band of only) {                               // band by band, so that what is finished counts
    let best = null, k = 0;
    // The reader looks up from its work every sixth band only, and one band with
    // 127 fonts took 161 s of a budget of 20: so a few fonts at a time.
    for (; k < ctx.roster.length && !over(); k += AT_ONCE) {
      const { lines } = await Engine.readPage({ ...page, _det: { gray: page.gray, mask: d.mask, objects: d.objects, bands: [band], quant: null } },
        ctx.roster.slice(k, k + AT_ONCE).map(ctx.sets), { tol: 0, quant });
      if (!best || Lookup.worthOf(lines) > Lookup.worthOf(best)) best = lines;
      if (best.some(L => L.set) && best.every(L => (L.set ? L.clean : L.fragOnly))) { k = Infinity; break; }
    }
    if (k < ctx.roster.length) break;                      // this band was not asked of every font: it says nothing
    read.push(...best); done++;
  }
  const tops = only.slice(0, done), was = lk.r.lines.filter(L => tops.some(([a, b]) => L.top < b && L.bot > a));
  const rec = lines => recordsOf(pageResult(0, lines, []).json);
  return { bands: only.length, done, cut: done < only.length, cpu: Math.round(cpu() - t), lk: count(rec(was)), all: count(rec(read)), d: slimDiff(diff(rec(was), rec(read))) };
}

/** the index row: pages, right with v1, right with the lookup, right with the lookup on v1's fonts (certified, all three) */
export const brief = r => [r.pages, +r.right.v1, +r.right.lk, +r.right.eq];
