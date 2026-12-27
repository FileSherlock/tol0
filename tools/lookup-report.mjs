// lookup-report.mjs — what the font lookup (engine/lookup.js) gains, costs and
// misses against the reader as it is, in numbers.
//
//   node tools/lookup-report.mjs                        the measured pages, in ONE process (run it on a quiet machine)
//   node tools/lookup-report.mjs --bulk <run dir>       add up a `bulk.mjs compare` run as well
//   node tools/lookup-report.mjs --bulk <run dir> --only-bulk      …or that alone, the pages kept as last measured
//   … --sizes known=<run dir>,fresh=<run dir>           add up `bulk.mjs compare --sizes` runs: the lookup before and
//                                                       after its second tier, on each of these samples
//
// Writes docs/lookup/comparison.json: counts, times and page names, never text
// of a document. docs/lookup/REPORT.md is the same in words.
//
// The v1 reads it compares with are the saved baseline's (tools/lookup-baseline.mjs,
// their lines in gate-out/lookup/baseline.full.json). The all-sets reader is
// timed again here on the prototype's eight pages, so that its time and the
// lookup's come from one process on one machine state.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readBundle } from './glyph-bundle.mjs';
import { BASELINE, FULL, provenance } from './lookup-baseline.mjs';
import { readRecords } from './bulk/sink.mjs';
import { INDEX_DIR, loadIndex, memoryIndex, readManifest } from './lookup-index.mjs';
import { SIZES_DIR, loadSizes } from './lookup-sizes.mjs';
import { anySet } from './lookup/read.mjs';
import { FEW_GRAYS, evenGrays } from './lookup/cases.mjs';
import { diff, digest, records, score } from './lookup/compare.mjs';
import { PAGES, missing, openPage } from './lookup/pages.mjs';
import { readAll, rosterHere, setOf } from './lookup/readers.mjs';
import { BULK_ROSTER } from './glyph-registry.mjs';

const Lookup = createRequire(import.meta.url)('../engine/lookup.js');
const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const COMPARISON = join(REPO, 'docs', 'lookup', 'comparison.json');
const r1 = x => Math.round(x * 10) / 10;
const at = (xs, f) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(s.length * f))] : 0; };
const spread = xs => ({ median: r1(at(xs, .5)), p95: r1(at(xs, .95)), max: r1(Math.max(...xs)), sum: r1(xs.reduce((a, b) => a + b, 0)) });
const small = s => ({ lines: s.lines, clean: s.clean, unread: s.unread, glyphs: s.glyphs, fails: s.fails, whole: s.complete });
const sha = f => createHash('sha256').update(readFileSync(f)).digest('hex').slice(0, 16);
const turns = d => Object.fromEntries(['same', 'lost', 'gained', 'worse', 'better', 'letters', 'spacing', 'pens', 'font', 'baseline'].map(k => [k, d[k]]));

// a process that has read nothing yet: the bundle, the index, the first page; then what building the index costs
async function measureCold() {
  const t = () => performance.now(), cold = {}, p = PAGES.find(p => !missing(p));
  let a = t(); const bundle = readBundle(); cold.bundleMs = r1(t() - a);
  a = t(); const ix = loadIndex(); if (!ix) throw new Error('the lookup index is missing or stale: node tools/lookup-index.mjs'); cold.loadMs = r1(t() - a);
  const { page, quant } = await openPage(p);
  a = t(); const r = await Lookup.readPage(ix, page, { quant, sets: setOf }); cold.firstPageMs = r1(t() - a); cold.firstPage = p.id;
  cold.firstPageParts = Object.fromEntries(Object.entries(r.report.ms).map(([k, v]) => [k, r1(v)])); cold.rssMB = Math.round(process.memoryUsage().rss / 1e6);
  a = t(); memoryIndex(bundle, rosterHere()); cold.buildMs = r1(t() - a);
  cold.indexBytes = readdirSync(INDEX_DIR).reduce((n, f) => n + statSync(join(INDEX_DIR, f)).size, 0); cold.sets = ix.sets.length;
  return cold;
}

// the second tier in a process of its own: what loading it costs in time and
// memory, and what it adds to a page that asks it. The documents are the same
// measured pages, each read once without it and once with it, both warm.
async function measureSizes() {
  const mb = () => { globalThis.gc?.(); return Math.round(process.memoryUsage().rss / 1e6); }, t = () => performance.now(), out = {};
  const ix = loadIndex(), here = PAGES.filter(p => !missing(p)), unions = new Map(), ms = [[], []];
  const look = async (p, more) => { const { page, quant } = await openPage(p); return Lookup.readPage(ix, page, { quant, sets: anySet, unions, more }); };
  for (const p of here) await look(p);
  for (const p of here) ms[0].push((await look(p)).report.ms.total);
  out.rssBeforeMB = mb();
  const a = t(), second = loadSizes(); if (!second) return null;
  out.loadMs = r1(t() - a); out.rssLoadedMB = mb(); out.sets = second.sets.length; out.pictures = second.rAt.length;
  out.bundleBytes = statSync(join(SIZES_DIR, 'sizes.bin')).size; out.indexBytes = readManifest(SIZES_DIR).tiers[0].chunks.reduce((n, c) => n + c.bytes, 0);
  for (const p of here) await look(p, () => second);
  const asked = []; for (const p of here) { const { report: R } = await look(p, () => second); ms[1].push(R.ms.total); if (R.second) asked.push(R.ms.sizesProject + R.ms.sizes); }
  out.rssUsedMB = mb(); out.pages = here.length; out.pagesAsking = asked.length; out.searchMs = spread(asked); out.pageMsBefore = spread(ms[0]); out.pageMsAfter = spread(ms[1]);
  return out;
}

async function measurePages() {
  const here = PAGES.filter(p => !missing(p)), skipped = PAGES.filter(missing).map(p => ({ page: p.id, why: missing(p) }));
  if (!existsSync(FULL)) throw new Error('no saved v1 lines: node tools/lookup-baseline.mjs');
  const v1 = JSON.parse(readFileSync(FULL, 'utf8')), base = JSON.parse(readFileSync(join(REPO, 'docs', 'lookup', 'baseline.json'), 'utf8'));
  // the saved lines must be the ones the committed baseline counted
  for (const p of here) for (const r of ['all', 'pool']) if (v1[p.id]?.[r] && JSON.stringify(digest(v1[p.id][r])) !== JSON.stringify(base.pages[p.id][r].hash)) throw new Error(`${p.id}: the saved v1 lines are not the committed baseline's`);
  const cold = JSON.parse(execFileSync(process.execPath, [fileURLToPath(import.meta.url), '--cold'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim().split('\n').at(-1));
  const ix = loadIndex(), unions = new Map(), look = async (p, o = {}) => { const { page, quant } = await openPage(p); return Lookup.readPage(ix, o.page ?? page, { quant, sets: setOf, unions, ...o }); };
  // ---- warm: every page three times, the middle one ----
  const pages = {};
  for (const p of here) {
    await look(p);                                         // unpacks the page's own fonts
    const runs = []; for (let i = 0; i < 3; i++) runs.push(await look(p));
    runs.sort((x, y) => x.report.ms.total - y.report.ms.total);
    const r = runs[1], R = r.report, recs = records(r.lines), reasons = {};
    for (const g of R.regions) reasons[g.reason] = (reasons[g.reason] ?? 0) + 1;
    const { quant } = await openPage(p), old = v1[p.id];
    const row = pages[p.id] = { palette: !!quant, levels: R.levels, search: R.search, ms: Object.fromEntries(Object.entries(R.ms).map(([k, v]) => [k, r1(v)])),
      checks: R.checks, fonts: R.fonts, pools: R.pools.filter(x => x.length > 1).length, bands: R.bands, bandsRead: R.bandsRead, won: R.won, regions: reasons,
      lookup: small(score(recs)), all: { ...small(score(old.all)), against: turns(diff(old.all, recs)) } };
    if (old.pool) row.pool = { name: base.pages[p.id].pool.pool, tol: base.pages[p.id].pool.tol, ...small(score(old.pool)), against: turns(diff(old.pool, recs)) };
    // the fonts of lines the all-sets read has clean and the lookup did not try: nominations missed
    const tried = new Set(R.fonts.map(f => f.set)), miss = {};
    for (const c of diff(old.all, recs).changes) if (c.kind === 'lost') miss[c.was.font] = (miss[c.was.font] ?? 0) + 1;
    row.lostLines = Object.fromEntries(Object.entries(miss).map(([f, n]) => [f, { lines: n, tried: tried.has(f) }]));
    // the page's main font withheld: what does not knowing it cost, and does anything false come out clean?
    const main = {}; for (const x of recs) if (!x.unread) main[x.font] = (main[x.font] ?? 0) + 1;
    const top = Object.entries(main).sort((x, y) => y[1] - x[1])[0]?.[0].split('+')[0];
    if (top) {
      const w = await look(p, { without: [top] }), wr = records(w.lines), truth = new Map();
      for (const x of recs) if (!x.unread && x.clean) for (const g of x.glyphs) truth.set((x.baseline + (x.phy ? 1 : 0)) + '|' + g[1], g[0]);
      let clean = 0, odd = 0; for (const x of wr) if (!x.unread && x.clean) { clean++; if (x.glyphs.some(g => { const c = truth.get((x.baseline + (x.phy ? 1 : 0)) + '|' + g[1]); return c !== undefined && c !== g[0]; })) odd++; }
      row.withheld = { font: top, ms: r1(w.report.ms.total), checks: w.report.checks, search: w.report.search, fonts: w.report.fonts.length, clean, cleanButOther: odd, unread: score(wr).unread };
    }
  }
  // ---- the plain reader with every font, on the prototype's pages ----
  const eight = [];
  for (const p of here.slice(0, 8)) eight.push({ page: p.id, allMs: Math.round((await readAll(p)).ms), lookupMs: pages[p.id].ms.total });
  // ---- few gray levels ----
  const p = here.find(x => x.id === FEW_GRAYS.id), grays = [];
  if (p) for (const n of [256, ...FEW_GRAYS.levels]) {
    const { page } = await openPage(p), Q = evenGrays(n), few = n === 256 ? page : { ...page, gray: page.gray.map(v => Q[v]) }, o = n === 256 ? {} : { page: few, quant: Q };
    const x = await look(p, { ...o, page: { ...few, _det: null } });
    grays.push({ levels: n, lookupMs: r1(x.report.ms.scan + x.report.ms.project + x.report.ms.nominate), checks: x.report.checks, search: x.report.search, ...small(score(records(x.lines))) });
  }
  const rows = Object.values(pages), pal = rows.filter(r => r.palette);
  return { pages: here.length, skipped, cold,
    warm: { total: spread(rows.map(r => r.ms.total)), project: spread(pal.map(r => r.ms.project)), palettePages: pal.length, scan: spread(rows.map(r => r.ms.scan)), nominate: spread(rows.map(r => r.ms.nominate)), read: spread(rows.map(r => r.ms.read)), objects: spread(rows.map(r => r.ms.objects)) },
    prototypePages: { pages: eight, allMs: eight.reduce((n, e) => n + e.allMs, 0), lookupMs: Math.round(eight.reduce((n, e) => n + e.lookupMs, 0)) },
    fewGrays: { page: FEW_GRAYS.id, rows: grays }, rssMB: Math.round(process.memoryUsage().rss / 1e6), perPage: pages };
}

// ----------------------------------------------------------------- sizes ----
/** a `bulk.mjs compare --sizes` run: the lookup without its second tier (`before`) and with it (`after`) */
export function addUpSizes(dir) {
  const run = JSON.parse(readFileSync(join(dir, 'run.json'), 'utf8')).at(-1), docs = [...readRecords(dir).values()], add = (m, k, n = 1) => { m[k] = (m[k] ?? 0) + n; };
  const modes = { before: 'lk', after: 'xl' }, F = ['lines', 'clean', 'unmarked', 'unread', 'glyphs', 'fails', 'residual'], B = { refused: 'refusedUnderBars', ambiguous: 'ambiguousUnderBars', unproven: 'unprovenUnderBars' };
  const out = { run: { started: run.started, versions: run.versions, sample: { ...run.selection, ...(run.selection.except ? { except: run.selection.except.map(d => basename(d)) } : {}) } }, documents: docs.length, renderedDocuments: 0, pages: 0, asked: 0, before: {}, after: {}, gained: [], lost: [], lines: {}, bars: { before: {}, after: {} } };
  // The two looks at a page run one after the other, and the second finds the
  // pools of the first already put together: its whole time is not comparable.
  // What the tier adds is what its own steps took, 0 on a page that did not ask it.
  const before = [], added = [], search = [], used = {}, pagesThatLost = [];
  for (const [k, m] of Object.entries(modes)) out[k].documents = docs.filter(d => d.right[m]).length;
  for (const d of docs) {
    if (d.right.xl && !d.right.lk) out.gained.push(d.name); if (d.right.lk && !d.right.xl) out.lost.push(d.name);
    if (d.p.some(p => p.xl)) out.renderedDocuments++;
    for (const p of d.p) {
      if (!p.xl) continue;
      out.pages++;
      for (const [k, m] of Object.entries(modes)) { for (const f of F) add(out[k], f, p[m][f]); if (p[m].whole) add(out[k], 'whole'); for (const [b, f] of Object.entries(B)) add(out.bars[k], b, p[m][f]); }
      const own = (p.xl.ms.sizesProject ?? 0) + (p.xl.ms.sizes ?? 0); before.push(p.lk.cpu); added.push(own + (p.xl.ms.sizesRead ?? 0));
      if (p.xl.second) { out.asked++; search.push(own); }
      for (const [f, n] of Object.entries(turns(p.dXl))) add(out.lines, f, n);
      if (p.dXl.lost) pagesThatLost.push(`${d.name} p${p.pno}`);
      for (const [n, [c, g]] of Object.entries(p.xl.sizes)) { const e = used[n] ??= { documents: new Set(), certifiedLines: 0, letters: 0 }; e.documents.add(d.name); e.certifiedLines += c; e.letters += g; }
    }
  }
  return { ...out, cpuMs: { before: spread(before), added: spread(added) }, searchMs: spread(search), pagesThatLost,
    used: Object.fromEntries(Object.entries(used).map(([n, e]) => [n, { ...e, documents: e.documents.size }]).sort((a, b) => b[1].documents - a[1].documents || b[1].certifiedLines - a[1].certifiedLines)) };
}

// ---------------------------------------------------------------- corpus ----
export function addUp(dir) {
  // a run resumed is several starts: what each ran is said, and whether they ran the same
  const runs = JSON.parse(readFileSync(join(dir, 'run.json'), 'utf8')), run = runs.at(-1), docs = readRecords(dir), of = r => JSON.stringify([r.versions, r.config]);
  const status = {}; for (const l of readFileSync(join(dir, 'done.tsv'), 'utf8').split('\n')) { const c = l.split('\t'); if (c[0]) status[c[1]] = (status[c[1]] ?? 0) + 1; }
  const inRoster = new Set(BULK_ROSTER), add = (m, k, n = 1) => { m[k] = (m[k] ?? 0) + n; };
  const out = { run: { started: runs.map(r => r.started), node: run.node, versions: run.versions, sameThroughout: runs.every(r => of(r) === of(run)) },
    selection: { documents: run.documents, unmatched: run.unmatched?.length ?? 0, workers: run.workers, glyphs: run.config.glyphs.length }, status, documents: docs.size, pages: 0, read: 0, notText: {}, right: { v1: 0, lookup: 0, sameFonts: 0, gained: [], lost: [] },
    rightUnmarked: { v1: 0, lookup: 0, sameFonts: 0 }, bars: { refused: 0, refusedDocuments: 0, ambiguous: 0, ambiguousDocuments: 0 } };
  const sum = {}, cpu = { v1: [], lookup: [], sameFonts: [] }, project = [], lines = { lookup: {}, sameFonts: {} }, extra = {}, reasons = {}, search = {}, won = {}, parts = {}, nFonts = [], lostBy = {}, recall = { limitS: run.config.recallS, documents: 0, cut: 0, cpuMaxMs: 0, bands: 0, done: 0, lookupClean: 0, allClean: 0, gained: 0, gainedLong: 0, fonts: {} };
  // Runs made before open pixels were counted cannot report zero warnings.
  const barCounts = [['refused', 'refusedUnderBars'], ['ambiguous', 'ambiguousUnderBars']];
  if ([...docs.values()].every(d => d.p.every(p => !p.lk || p.lk.unprovenUnderBars != null))) {
    barCounts.push(['unproven', 'unprovenUnderBars']);
    out.bars.unproven = out.bars.unprovenDocuments = 0;
  }
  const worse = [];
  for (const d of docs.values()) {
    if (d.right.v1) out.right.v1++; if (d.right.lk) out.right.lookup++; if (d.right.eq) out.right.sameFonts++;
    if (d.right.lk && !d.right.v1) out.right.gained.push(d.name); if (d.right.v1 && !d.right.lk) out.right.lost.push(d.name);
    if (d.rightUnmarked.v1) out.rightUnmarked.v1++; if (d.rightUnmarked.lk) out.rightUnmarked.lookup++; if (d.rightUnmarked.eq) out.rightUnmarked.sameFonts++;
    for (const [k, f] of barCounts) { const n = d.p.reduce((n, p) => n + (p.lk?.[f] ?? 0), 0); out.bars[k] += n; if (n) out.bars[k + 'Documents']++; }
    for (const p of d.p) {
      out.pages++;
      if (!p.v1) { add(out.notText, p.skipped ?? 'vector'); continue; }
      out.read++;
      for (const [k, m] of [['v1', 'v1'], ['lookup', 'lk'], ['sameFonts', 'eq']]) { const s = sum[k] ??= { whole: 0, unmarkedWhole: 0 }; for (const f of ['lines', 'clean', 'unmarked', 'unread', 'glyphs', 'fails', 'residual']) add(s, f, p[m][f]); if (p[m].whole) s.whole++; if (p[m].unmarkedWhole) s.unmarkedWhole++; cpu[k].push(p[m].cpu); }
      if (p.v1.budget) add(out, 'v1OverBudget');
      if (p.lk.ms.project > 1) project.push(p.lk.ms.project);
      for (const [k, m] of [['lookup', 'dLk'], ['sameFonts', 'dEq']]) for (const [f, n] of Object.entries(turns(p[m]))) add(lines[k], f, n);
      if (p.dLk.lost) worse.push({ page: `${d.name} p${p.pno}`, lost: p.dLk.lost, gained: p.dLk.gained });
      const tried = new Set(p.lk.fonts.map(f => f[0]));
      for (const c of p.dLk.changes) if (c.kind === 'lost') for (const f of c.was[0].split('+')) add(lostBy, tried.has(f) ? 'its font was tried' : 'its font was not tried', 1 / c.was[0].split('+').length);
      for (const c of p.dLk.changes) if (c.kind === 'gained' && c.now && c.now[0].split('+').some(f => !inRoster.has(f))) for (const f of c.now[0].split('+')) if (!inRoster.has(f)) add(extra, f);
      for (const [k, n] of Object.entries(p.lk.reasons)) add(reasons, k, n);
      for (const [k, n] of Object.entries(p.lk.won)) add(won, k, n);
      add(search, p.lk.levels < Lookup.LIMITS.minLevels ? 'NOT_LOOKED_UP' : p.lk.search); nFonts.push(p.lk.fonts.length);
      if (p.parts) for (const [k, x] of Object.entries(p.parts)) { const q = parts[k] ??= { clean: 0, unread: 0, glyphs: 0, fails: 0, whole: 0, lost: 0, gained: 0, ms: 0 }; for (const f of ['clean', 'unread', 'glyphs', 'fails', 'ms']) q[f] += x[f]; if (x.whole) q.whole++; q.lost += x.d.lost; q.gained += x.d.gained; }
      if (p.all) { const g = p.all.d.changes.filter(c => c.kind === 'gained' && c.now); recall.documents++; if (p.all.cut) recall.cut++; recall.cpuMaxMs = Math.max(recall.cpuMaxMs, p.all.cpu); recall.bands += p.all.bands; recall.done += p.all.done; recall.lookupClean += p.all.lk.clean; recall.allClean += p.all.all.clean; recall.gained += g.length; recall.gainedLong += g.filter(c => c.now[2].replace(/\s/g, '').length >= 3).length; for (const c of g) add(recall.fonts, c.now[0]); }
    }
  }
  for (const k of Object.keys(lostBy)) lostBy[k] = Math.round(lostBy[k]);
  const big = m => Object.fromEntries(Object.entries(m).sort((a, b) => b[1] - a[1]).slice(0, 20));
  return { ...out, sum, cpuMs: Object.fromEntries(Object.entries(cpu).map(([k, v]) => [k, spread(v)])), projectMs: spread(project), palettePages: project.length, lines, lostBy, linesGainedInFontsOutsideTheRoster: big(extra),
    unread: reasons, search, won, ...(Object.keys(parts).length ? { parts } : {}), fontsTried: spread(nFonts), recall: { ...recall, fonts: big(recall.fonts) }, pagesThatLost: worse.sort((a, b) => b.lost - a.lost).slice(0, 40) };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv[2] === '--cold') { console.log(JSON.stringify(await measureCold())); process.exit(0); }
  if (process.argv[2] === '--cold-sizes') { console.log(JSON.stringify(await measureSizes())); process.exit(0); }
  const argv = process.argv.slice(2), opt = n => { const i = argv.indexOf(n); return i < 0 ? null : argv[i + 1]; };
  const was = existsSync(COMPARISON) ? JSON.parse(readFileSync(COMPARISON, 'utf8')) : {}, { setsHere, ...from } = provenance();
  const out = { report: 'font lookup against the v1 reader', limits: Lookup.LIMITS, params: Lookup.PARAMS, measured: was.measured, corpus: was.corpus, sizes: was.sizes };
  // what was measured here is this checkout's; a corpus run says itself what it ran (addUp: run)
  const stamp = () => ({ made: new Date().toISOString(), ...from, sets: setsHere.length,
    files: { lookup: sha(join(REPO, 'engine', 'lookup.js')), index: sha(join(INDEX_DIR, 'manifest.json')), baseline: sha(BASELINE) } });
  if (!argv.includes('--only-bulk')) out.measured = { ...stamp(), ...await measurePages() };
  if (opt('--bulk')) out.corpus = { made: new Date().toISOString(), ...addUp(resolve(opt('--bulk'))) };
  if (opt('--sizes')) {
    const measured = JSON.parse(execFileSync(process.execPath, ['--expose-gc', fileURLToPath(import.meta.url), '--cold-sizes'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim().split('\n').at(-1));
    out.sizes = { ...stamp(), index2: sha(join(SIZES_DIR, 'manifest.json')), fonts: JSON.parse(readFileSync(join(SIZES_DIR, 'fonts.json'), 'utf8')), measured,
      ...Object.fromEntries(opt('--sizes').split(',').map(x => x.split('=')).map(([k, d]) => [k, addUpSizes(resolve(d))])) };
  }
  writeFileSync(COMPARISON, JSON.stringify(out, null, 1) + '\n');
  const { perPage, ...head } = out.measured ?? {}; void perPage;
  console.log(JSON.stringify({ measured: argv.includes('--only-bulk') ? undefined : head, corpus: opt('--bulk') ? { ...out.corpus, pagesThatLost: out.corpus.pagesThatLost.length } : undefined }, null, 1));
  console.log(`wrote ${COMPARISON}`);
}
