// plan.mjs — from a scan to a read plan: which pool reads each flagged document.
//
//   node tools/b64/plan.mjs --scan <scan run> [--scan …] --out <plan dir>
//        [--known <read run> …] [--kinds attachment,message part,…] [--pools a,b,…]
//        [--workers N] [--min-free-gb 10] [--no-probe]
//
// The scan says where base64 is; it cannot say which pool reads it. So each
// flagged document's best page (most base64 lines) is read under the
// tolerance-0 pools, fast ones first, until one certifies the base64 lines the
// scan saw there (80 %; failing that, the best pool at 60 % or more: a file with
// its damage listed is better than none). A document no pool reads stays
// listed, with the best any pool managed, and is not read.
//
// R1: a page of 816×1073 has been read by no pool, exact or tolerant, in weeks
// of trying (lab/families.mjs). A document whose base64 pages are all 816×1073
// is marked R1 and not probed; a document with some such pages has them left
// out of its plan. --known: documents a read run already holds are not read again.
//
// <plan dir>/plan.json      for tools/b64/read.mjs --plan
// <plan dir>/report.tsv     every flagged document: status (read | no pool | R1 |
//                           known | not probed), kind, format, pool, how much it read
// <plan dir>/probe/<pool>/  the probes: read runs, resumable, as read.mjs leaves them
//
// Rastering goes to fixtures/raster-cache on the repo's drive: read.mjs caches
// every page of every document it is given. Probing stops when that drive falls
// under --min-free-gb, and says so.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, statfsSync, writeFileSync } from 'node:fs';
import { totalmem } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as mupdf from 'mupdf';
import { POOLS } from '../glyph-registry.mjs';
import { readRecords, streamRecords } from '../bulk/sink.mjs';
import { expandLine } from '../bulk/slim.mjs';
import { certifiedBodyLines } from './blocks.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '..', '..');

const argv = process.argv.slice(2);
const o = { scans: [], known: [], out: null, kinds: null, pools: null, workers: 10, minFreeGB: 10, probe: true };
for (let i = 0; i < argv.length; i++) {
  const a = argv[i], next = () => argv[++i];
  if (a === '--scan') o.scans.push(resolve(next()));
  else if (a === '--known') o.known.push(resolve(next()));
  else if (a === '--out') o.out = resolve(next());
  else if (a === '--kinds') o.kinds = new Set(next().split(','));
  else if (a === '--pools') o.pools = next().split(',');
  else if (a === '--workers') o.workers = +next();
  else if (a === '--min-free-gb') o.minFreeGB = +next();
  else if (a === '--no-probe') o.probe = false;
  else { console.error(`unknown arg ${a}`); process.exit(2); }
}
if (!o.scans.length || !o.out) { console.error('usage: node tools/b64/plan.mjs --scan <scan run> [--scan …] --out <plan dir> [--known <read run>] [--kinds k,k] [--pools a,b] [--workers N] [--no-probe]'); process.exit(2); }

// the kernel's cap, as tools/bulk.mjs does it: mupdf copies each PDF into a heap that never shrinks
if (!process.env.TOL0_BULK_SCOPED && process.platform === 'linux') {
  const scope = ['--user', '--scope', '--quiet'];
  if (spawnSync('systemd-run', [...scope, '--', 'true'], { stdio: 'ignore' }).status === 0) {
    for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => {});
    const cap = Math.max(2, Math.floor(totalmem() / 2 ** 31));
    const r = spawnSync('systemd-run', [...scope, '-p', `MemoryMax=${cap}G`, '-p', 'MemorySwapMax=0', '--', process.execPath, ...process.argv.slice(1)],
      { stdio: 'inherit', env: { ...process.env, TOL0_BULK_SCOPED: '1' } });
    process.exit(r.status ?? 1);
  }
}

// ---- the pools, fast ones first (measured on 85 best pages: 11 s to 2.3 min) ----
const FAST_FIRST = ['nimbus791', 'dejavuMono', 'dejavuserif786law', 'times833', 'courierDoc', 'corpus', 'linear', 'tahoma', 'arialEmail', 'nimbusrom942', 'nimbusrom', 'nimbusromWide'];
// read at tolerance 0 by a set with no pool of its own (the archive's faces)
const SETS_ALONE = { dejavuserif786law: { glyphs: 'dejavuserif786law' }, times833: { glyphs: 'times833' } };
const exact = Object.entries(POOLS).filter(([, p]) => (p.tol ?? 0) === 0).map(([n]) => n);
const order = (o.pools ?? [...FAST_FIRST.filter(n => exact.includes(n) || SETS_ALONE[n]), ...exact.filter(n => !FAST_FIRST.includes(n))]);
const specOf = n => (SETS_ALONE[n] ? SETS_ALONE[n] : { pool: n });

const R1 = '816x1073';
const READS = 0.8;                                   // of the scan's lines on the page, certified: the pool reads it
const PARTLY = 0.6;                                  // no pool reached READS: the best still gives a file with its damage listed

// the size of the images on a page, from their dictionaries: nothing decoded
function imageSize(doc, pno) {
  const page = doc.loadPage(pno - 1);
  let best = null;
  try {
    const res = page.getObject().getInheritable('Resources');
    res?.get?.('XObject')?.forEach?.(v => {
      try {
        const x = v.isIndirect?.() ? v.resolve() : v;
        if (x.get('Subtype')?.asName?.() !== 'Image') return;
        const w = x.get('Width')?.asNumber?.(), h = x.get('Height')?.asNumber?.();
        if (w && h && (!best || w * h > best[0] * best[1])) best = [w, h];
      } catch { /* an odd image: not the page's */ }
    });
  } finally { page.destroy?.(); }
  return best ? best.join('x') : 'no image';
}

// ---- what is flagged, what is already read ----
const known = new Set();
for (const dir of o.known) for (const r of readRecords(dir).values()) known.add(r.id);
const docs = [];
for (const dir of o.scans) {
  const runs = JSON.parse(readFileSync(join(dir, 'run.json'), 'utf8'));
  const source = runs.at(-1).source;
  for await (const r of streamRecords(dir)) {
    if (!r.b64) continue;
    const id = r.name.split('/').pop().replace(/\.pdf$/i, '');
    docs.push({ id, path: join(source, r.name), set: /DataSet (\d+)/.exec(source)?.[1] ?? '', pages: r.pages, b64: r.b64, bp: r.bp, kind: r.kind ?? '', kinds: r.kinds ?? {} });
  }
}
docs.sort((a, b) => a.id.localeCompare(b.id));
console.error(`${docs.length} flagged documents in ${o.scans.length} scan runs; ${known.size} documents already read`);
mkdirSync(o.out, { recursive: true });

// ---- R1, known, not asked for ----
let opened = 0;
for (const d of docs) {
  if (known.has(d.id)) { d.status = 'known'; continue; }
  if (o.kinds && !o.kinds.has(d.kind)) { d.status = 'not probed'; d.why = `kind ${d.kind}`; }
  let doc;
  try {
    doc = mupdf.PDFDocument.openDocument(readFileSync(d.path), 'application/pdf');
    const sizes = new Map();
    for (const [pno] of d.bp) sizes.set(pno, imageSize(doc, pno));
    const r1Pages = d.bp.map(([p]) => p).filter(p => sizes.get(p) === R1);
    const count = new Map();
    for (const s of sizes.values()) count.set(s, (count.get(s) ?? 0) + 1);
    d.format = [...count].sort((a, b) => b[1] - a[1])[0][0];
    if (r1Pages.length === d.bp.length) { d.status = 'R1'; d.format = R1; }
    else {
      // the base64 pages that can be read at all, and the best of them
      const rest = d.bp.filter(([p]) => sizes.get(p) !== R1);
      d.best = rest.reduce((m, x) => (x[1] > m[1] ? x : m));
      d.leaveOut = r1Pages;
    }
  } catch (e) { d.status = 'not probed'; d.why = `cannot open: ${String(e.message).slice(0, 60)}`; }
  finally { doc?.destroy?.(); }
  if (++opened % 200 === 0) console.error(`  ${opened} opened`);
}
const open = () => docs.filter(d => !d.status);
const tally = () => { const t = {}; for (const d of docs) { const s = d.status ?? 'to probe'; t[s] = (t[s] ?? 0) + 1; } return JSON.stringify(t); };
console.error(`status: ${tally()}`);

// ---- the probes ----
const freeGB = () => { const s = statfsSync(REPO); return s.bavail * s.bsize / 2 ** 30; };
let stopped = null;
if (o.probe) for (const pool of order) {
  const todo = open();
  if (!todo.length) break;
  if (freeGB() < o.minFreeGB) { stopped = `the drive holding the raster cache has ${freeGB().toFixed(1)} GB free (limit ${o.minFreeGB}): stopped before ${pool}`; console.error(stopped); break; }
  const planPath = join(o.out, 'probe', `${pool}.json`), run = join(o.out, 'probe', pool);
  mkdirSync(dirname(planPath), { recursive: true });
  writeFileSync(planPath, JSON.stringify(todo.map(d => ({ id: d.id, path: d.path, ...specOf(pool), pages: String(d.best[0]) }))));
  const t = Date.now();
  const r = spawnSync(process.execPath, [join(HERE, 'read.mjs'), '--plan', planPath, '--out', run, '--workers', String(o.workers), '--chunk', '1'], { stdio: ['ignore', 'ignore', 'ignore'] });
  if (r.status !== 0 && r.status !== 1) { stopped = `read.mjs exited ${r.status} on ${pool}`; console.error(stopped); break; }
  const pages = new Map();
  for (const rec of existsSync(run) ? readRecords(run).values() : []) pages.set(rec.id, rec.p?.[0]);
  let read = 0;
  for (const d of todo) {
    const P = pages.get(d.id);
    const lines = (P?.lines ?? []).map(L => (L.fails ? expandLine(L) : L));
    const got = certifiedBodyLines(lines);
    if (!d.bestTry || got > d.bestTry.lines) d.bestTry = { pool, lines: got, of: d.best[1] };
    if (got >= 3 && got >= READS * d.best[1]) { d.status = 'read'; d.pool = pool; read++; }
  }
  console.error(`${pool}: ${todo.length} probed, ${read} read — ${Math.round((Date.now() - t) / 1000)} s; ${open().length} left`);
}
for (const d of docs) {
  if (d.status) continue;
  if (o.probe && !stopped && d.bestTry?.lines >= 3 && d.bestTry.lines >= PARTLY * d.best[1]) { d.status = 'read'; d.pool = d.bestTry.pool; d.why = 'partly: its lost lines will be damage'; continue; }
  d.status = o.probe && !stopped ? 'no pool' : 'not probed';
  if (!d.why && stopped) d.why = stopped;
}

// ---- the plan ----
const ranges = (leaveOut, pages) => {
  if (!leaveOut?.length) return 'all';
  const out = new Set(leaveOut), parts = [];
  let a = null;
  for (let p = 1; p <= pages + 1; p++) {
    const keep = p <= pages && !out.has(p);
    if (keep && a === null) a = p;
    if (!keep && a !== null) { parts.push(a === p - 1 ? `${a}` : `${a}-${p - 1}`); a = null; }
  }
  return parts.join(',');
};
const plan = docs.filter(d => d.status === 'read').map(d => ({ id: d.id, path: d.path, ...specOf(d.pool), pages: ranges(d.leaveOut, d.pages), kind: d.kind }));
writeFileSync(join(o.out, 'plan.json'), JSON.stringify(plan, null, 1));
const cols = ['id', 'set', 'status', 'kind', 'kinds', 'format', 'pool', 'b64_lines', 'b64_pages', 'pages', 'best_page', 'best_page_lines', 'best_try_pool', 'best_try_lines', 'why', 'path'];
const clean = v => String(v ?? '').replace(/[\t\n]/g, ' ');
writeFileSync(join(o.out, 'report.tsv'), [cols.join('\t'), ...docs.map(d => [d.id, d.set, d.status, d.kind, Object.entries(d.kinds).map(([k, n]) => `${k}:${n}`).join(';'), d.format, d.pool, d.b64, d.bp.length, d.pages,
  d.best?.[0], d.best?.[1], d.bestTry?.pool, d.bestTry?.lines, d.why, d.path].map(clean).join('\t'))].join('\n') + '\n');
console.log(`plan: ${plan.length} documents to read → ${join(o.out, 'plan.json')}; ${tally()}${stopped ? `; ${stopped}` : ''}`);
